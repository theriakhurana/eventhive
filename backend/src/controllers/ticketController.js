import mongoose from 'mongoose';
import Event from '../models/Event.js';
import Ticket from '../models/Ticket.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { signTicket, verifyTicket as verifyQrToken } from '../utils/qrSigner.js';
import { generateTicketCode, isObjectId, formatTimeIST } from '../utils/helpers.js';
import { invalidateEventCache } from './eventController.js';

const ACTIVE = ['valid', 'checked_in'];

/* ----------------------------- Atomic registration ----------------------------- */

export const registerForEvent = asyncHandler(async (req, res) => {
  const { id } = req.params;
  if (!isObjectId(id)) throw new ApiError(400, 'Invalid event id');

  const event = await Event.findById(id).select('status endTime slug');
  if (!event || event.status !== 'published') throw new ApiError(404, 'Event not found or not open for registration');
  if (event.endTime <= new Date()) throw new ApiError(400, 'Registration closed: this event has already ended');

  if (await Ticket.exists({ eventId: id, userId: req.user._id, status: { $in: ACTIVE } })) {
    throw new ApiError(409, 'Already Registered for this event', { code: 'ALREADY_REGISTERED' });
  }

  // 1) Reserve a seat atomically: the conditional update only matches while seats remain,
  //    so concurrent requests for the last seat are serialised by MongoDB.
  const reserved = await Event.findOneAndUpdate(
    { _id: id, status: 'published', endTime: { $gt: new Date() }, $expr: { $lt: ['$registeredCount', '$capacity'] } },
    { $inc: { registeredCount: 1 } },
    { new: true, projection: { _id: 1 } }
  );
  if (!reserved) throw new ApiError(400, 'Event Full', { code: 'EVENT_FULL' });

  // 2) Create the ticket + signed QR. Any failure releases the reserved seat.
  try {
    let ticket;
    for (let attempt = 0; attempt < 4 && !ticket; attempt += 1) {
      const ticketId = new mongoose.Types.ObjectId();
      const ticketCode = generateTicketCode();
      const qrToken = signTicket({ ticketId, eventId: id, userId: req.user._id, ticketCode });
      try {
        ticket = await Ticket.create({ _id: ticketId, ticketCode, qrToken, eventId: id, userId: req.user._id });
      } catch (err) {
        const isCodeCollision = err.code === 11000 && err.keyPattern?.ticketCode;
        if (!isCodeCollision) throw err;
      }
    }
    if (!ticket) throw new ApiError(500, 'Could not allocate a unique ticket code. Please retry.');

    await invalidateEventCache(event.slug);
    return res.status(201).json({
      ticket: { _id: ticket._id, ticketCode: ticket.ticketCode, qrToken: ticket.qrToken, status: ticket.status },
    });
  } catch (err) {
    await Event.updateOne({ _id: id, registeredCount: { $gt: 0 } }, { $inc: { registeredCount: -1 } });
    if (err.code === 11000 && err.keyPattern?.eventId) {
      throw new ApiError(409, 'Already Registered for this event', { code: 'ALREADY_REGISTERED' });
    }
    throw err;
  }
});

/* --------------------------------- Student wallet --------------------------------- */

export const myPasses = asyncHandler(async (req, res) => {
  const tickets = await Ticket.find({ userId: req.user._id })
    .sort({ createdAt: -1 })
    .populate('eventId', 'title slug venue startTime endTime bannerUrl status')
    .lean();
  res.json(tickets.filter((t) => t.eventId)); // drop tickets whose event was deleted
});

export const cancelTicket = asyncHandler(async (req, res) => {
  if (!isObjectId(req.params.id)) throw new ApiError(400, 'Invalid ticket id');
  const ticket = await Ticket.findOne({ _id: req.params.id, userId: req.user._id }).populate('eventId', 'startTime slug');
  if (!ticket) throw new ApiError(404, 'Ticket not found');
  if (ticket.status === 'checked_in') throw new ApiError(409, 'Checked-in tickets cannot be cancelled');
  if (ticket.status === 'cancelled') throw new ApiError(409, 'Ticket is already cancelled');
  if (ticket.eventId.startTime <= new Date()) throw new ApiError(400, 'Cannot cancel after the event has started');

  const cancelled = await Ticket.findOneAndUpdate({ _id: ticket._id, status: 'valid' }, { $set: { status: 'cancelled' } }, { new: true });
  if (!cancelled) throw new ApiError(409, 'Ticket state changed; please refresh');

  await Event.updateOne({ _id: ticket.eventId._id, registeredCount: { $gt: 0 } }, { $inc: { registeredCount: -1 } });
  await invalidateEventCache(ticket.eventId.slug);
  res.json({ success: true, ticket: { _id: cancelled._id, status: cancelled.status } });
});

/* ------------------------- Gatekeeper check-in (idempotent lock) ------------------------- */

const attendeeOf = (t) => ({ name: t.userId?.name, rollNumber: t.userId?.rollNumber, department: t.userId?.department });

export const verifyTicket = asyncHandler(async (req, res) => {
  const { eventId, qrToken, ticketCode } = req.body;
  if (!isObjectId(eventId)) throw new ApiError(400, 'A valid eventId is required');
  if (typeof qrToken !== 'string' && typeof ticketCode !== 'string') throw new ApiError(400, 'Provide a qrToken or ticketCode');

  // Role & event authorisation: assigned gatekeeper, owning organizer, or admin.
  const event = await Event.findById(eventId).select('organizerId assignedGatekeepers status title');
  if (!event) throw new ApiError(404, 'Event not found');
  const uid = String(req.user._id);
  const authorised =
    req.user.role === 'admin' || String(event.organizerId) === uid || event.assignedGatekeepers.some((g) => String(g) === uid);
  if (!authorised) throw new ApiError(403, 'You are not assigned to scan for this event');
  if (event.status === 'cancelled') throw new ApiError(400, 'This event has been cancelled', { code: 'EVENT_CANCELLED' });

  let ticketId;
  if (typeof qrToken === 'string' && qrToken) {
    // Cryptographic verification (HMAC-SHA256)
    let decoded;
    try {
      decoded = verifyQrToken(qrToken);
    } catch {
      throw new ApiError(400, 'Invalid Ticket Signature', { code: 'INVALID_SIGNATURE' });
    }
    if (decoded.eid !== String(eventId)) throw new ApiError(400, 'Ticket Not Valid For This Event', { code: 'WRONG_EVENT' });
    ticketId = decoded.tid;
  } else {
    // Manual fallback by 8-character code
    const code = String(ticketCode).trim().toUpperCase();
    const found = await Ticket.findOne({ ticketCode: code }).select('_id eventId');
    if (!found) throw new ApiError(400, 'Ticket code not recognised', { code: 'INVALID_CODE' });
    if (String(found.eventId) !== String(eventId)) throw new ApiError(400, 'Ticket Not Valid For This Event', { code: 'WRONG_EVENT' });
    ticketId = found._id;
  }

  // Atomic valid -> checked_in transition: exactly one concurrent scan can win.
  const ticket = await Ticket.findOneAndUpdate(
    { _id: ticketId, eventId, status: 'valid' },
    { $set: { status: 'checked_in', checkedInAt: new Date(), checkedInBy: req.user._id } },
    { new: true }
  ).populate('userId', 'name rollNumber department');

  if (ticket) {
    await Event.updateOne({ _id: eventId }, { $inc: { checkedInCount: 1 } });
    return res.json({
      success: true,
      message: 'Check-in verified successfully',
      ticket: { ticketCode: ticket.ticketCode, status: ticket.status, checkedInAt: ticket.checkedInAt },
      attendee: attendeeOf(ticket),
    });
  }

  // Lost the race or ticket not usable: find out why.
  const existing = await Ticket.findById(ticketId).populate('userId', 'name rollNumber department');
  if (!existing || String(existing.eventId) !== String(eventId)) {
    throw new ApiError(400, 'Invalid Ticket', { code: 'INVALID_TICKET' });
  }
  if (existing.status === 'checked_in') {
    throw new ApiError(409, `Pass already scanned at ${formatTimeIST(existing.checkedInAt)}`, {
      code: 'ALREADY_CHECKED_IN',
      checkedInAt: existing.checkedInAt,
      attendee: attendeeOf(existing),
    });
  }
  throw new ApiError(400, 'This ticket was cancelled', { code: 'TICKET_CANCELLED', attendee: attendeeOf(existing) });
});
