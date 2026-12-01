import Event, { CATEGORIES } from "../models/Event.js";
import Ticket from "../models/Ticket.js";
import User from "../models/User.js";
import ApiError from "../utils/ApiError.js";
import asyncHandler from "../utils/asyncHandler.js";
import { cacheGet, cacheSet, cacheDel } from "../config/redis.js";
import { uploadBanner } from "../config/cloudinary.js";
import { isObjectId, slugify } from "../utils/helpers.js";
import { toCsvRow } from "../utils/csvExporter.js";

const LIST_KEY = "events:published";
const detailKey = (slug) => `event:${slug}`;
const TTL = 600; // seconds
const invalidate = (slug) => cacheDel(LIST_KEY, slug && detailKey(slug));

/** Public projection: no gatekeepers / check-in counters / internal ids beyond the organizer's name. */
const toPublic = (e) => ({
  _id: e._id,
  title: e.title,
  slug: e.slug,
  description: e.description,
  category: e.category,
  venue: e.venue,
  startTime: e.startTime,
  endTime: e.endTime,
  capacity: e.capacity,
  registeredCount: e.registeredCount,
  remainingSeats: Math.max(0, e.capacity - e.registeredCount),
  bannerUrl: e.bannerUrl,
  status: e.status,
  organizer: e.organizerId?.name ? { name: e.organizerId.name } : null,
});

const assertManager = (event, user) => {
  if (user.role !== "admin" && String(event.organizerId) !== String(user._id)) {
    throw new ApiError(403, "Forbidden: you do not manage this event");
  }
};

const loadEvent = async (id, select) => {
  if (!isObjectId(id)) throw new ApiError(400, "Invalid event id");
  const event = await Event.findById(id).select(select);
  if (!event) throw new ApiError(404, "Event not found");
  return event;
};

/** Validates and normalises event fields. `partial` = PATCH semantics. */
function parseEventInput(body, partial) {
  const has = (k) => body[k] !== undefined && body[k] !== "";
  const out = {};
  if (!partial) {
    for (const k of [
      "title",
      "description",
      "category",
      "venue",
      "startTime",
      "endTime",
      "capacity",
    ]) {
      if (!has(k)) throw new ApiError(400, `${k} is required`);
    }
  }
  if (has("title")) {
    out.title = String(body.title).trim();
    if (out.title.length < 3)
      throw new ApiError(400, "Title must be at least 3 characters");
  }
  if (has("description")) out.description = String(body.description).trim();
  if (has("venue")) out.venue = String(body.venue).trim();
  if (has("category")) {
    if (!CATEGORIES.includes(body.category))
      throw new ApiError(
        400,
        `category must be one of: ${CATEGORIES.join(", ")}`,
      );
    out.category = body.category;
  }
  for (const k of ["startTime", "endTime"]) {
    if (has(k)) {
      const d = new Date(body[k]);
      if (Number.isNaN(d.getTime()))
        throw new ApiError(400, `${k} is not a valid date`);
      out[k] = d;
    }
  }
  if (has("capacity")) {
    const n = Number(body.capacity);
    if (!Number.isInteger(n) || n < 1 || n > 100000)
      throw new ApiError(
        400,
        "capacity must be a whole number between 1 and 100000",
      );
    out.capacity = n;
  }
  if (has("status")) {
    if (!["draft", "published", "cancelled", "completed"].includes(body.status))
      throw new ApiError(400, "Invalid status");
    out.status = body.status;
  }
  return out;
}

/* ---------------------------- Public discovery ---------------------------- */

export const listEvents = asyncHandler(async (req, res) => {
  let events = await cacheGet(LIST_KEY);
  if (!events) {
    const docs = await Event.find({ status: "published" })
      .sort({ startTime: 1 })
      .populate("organizerId", "name")
      .lean();
    events = docs.map(toPublic);
    await cacheSet(LIST_KEY, events, TTL);
  }

  const { category, search, from, to, past } = req.query;
  const now = Date.now();
  const q =
    typeof search === "string" ? search.trim().toLowerCase().slice(0, 100) : "";
  const fromT = from ? new Date(from).getTime() : NaN;
  const toT = to ? new Date(to).getTime() : NaN;

  const filtered = events.filter((e) => {
    const start = new Date(e.startTime).getTime();
    const end = new Date(e.endTime).getTime();
    if (past !== "true" && end < now) return false;
    if (category && e.category !== category) return false;
    if (
      q &&
      !`${e.title} ${e.venue} ${e.description}`.toLowerCase().includes(q)
    )
      return false;
    if (!Number.isNaN(fromT) && end < fromT) return false;
    if (!Number.isNaN(toT) && start > toT) return false;
    return true;
  });
  res.json(filtered);
});

export const getEventBySlug = asyncHandler(async (req, res) => {
  const slug = String(req.params.slug).toLowerCase();
  const cached = await cacheGet(detailKey(slug));
  if (cached) return res.json(cached);

  const doc = await Event.findOne({ slug, status: "published" })
    .populate("organizerId", "name")
    .lean();
  if (!doc) throw new ApiError(404, "Event not found");
  const event = toPublic(doc);
  await cacheSet(detailKey(slug), event, TTL);
  res.json(event);
});

/* ------------------------- Organizer / gatekeeper views ------------------------- */

export const myEvents = asyncHandler(async (req, res) => {
  const filter = req.user.role === "admin" ? {} : { organizerId: req.user._id };
  const events = await Event.find(filter)
    .sort({ startTime: -1 })
    .populate("assignedGatekeepers", "name email");
  res.json(events);
});

export const assignedEvents = asyncHandler(async (req, res) => {
  const { role, _id } = req.user;
  const filter =
    role === "admin"
      ? { status: { $in: ["published", "completed"] } }
      : {
          $or: [{ assignedGatekeepers: _id }, { organizerId: _id }],
          status: { $in: ["published", "completed"] },
        };
  const events = await Event.find(filter)
    .sort({ startTime: 1 })
    .select(
      "title slug venue startTime endTime status capacity registeredCount checkedInCount",
    );
  res.json(events);
});

/* ------------------------------- Event CRUD ------------------------------- */

export const createEvent = asyncHandler(async (req, res) => {
  const data = parseEventInput(req.body, false);
  if (data.endTime <= data.startTime)
    throw new ApiError(400, "endTime must be after startTime");
  if (data.status && !["draft", "published"].includes(data.status))
    throw new ApiError(400, "New events must be draft or published");
  if (req.file) data.bannerUrl = await uploadBanner(req.file.buffer);

  const event = await Event.create({
    ...data,
    slug: slugify(data.title),
    organizerId: req.user._id,
  });
  await invalidate();
  res.status(201).json(event);
});

export const updateEvent = asyncHandler(async (req, res) => {
  const event = await loadEvent(req.params.id);
  assertManager(event, req.user);

  const patch = parseEventInput(req.body, true);
  if (req.file) patch.bannerUrl = await uploadBanner(req.file.buffer);
  const start = patch.startTime ?? event.startTime;
  const end = patch.endTime ?? event.endTime;
  if (end <= start) throw new ApiError(400, "endTime must be after startTime");

  // Capacity can never drop below current registrations, even under concurrent sign-ups.
  const filter = { _id: event._id };
  if (patch.capacity !== undefined)
    filter.registeredCount = { $lte: patch.capacity };

  const updated = await Event.findOneAndUpdate(
    filter,
    { $set: patch },
    { new: true, runValidators: true },
  );
  if (!updated) {
    throw new ApiError(
      409,
      `Capacity cannot be lower than the ${event.registeredCount}+ seats already registered`,
    );
  }
  await invalidate(event.slug);
  res.json(updated);
});

/* ------------------------------ Gatekeepers ------------------------------ */

export const addGatekeeper = asyncHandler(async (req, res) => {
  const event = await loadEvent(req.params.id, "organizerId slug");
  assertManager(event, req.user);

  const email =
    typeof req.body.email === "string"
      ? req.body.email.trim().toLowerCase()
      : "";
  if (!email) throw new ApiError(400, "email is required");
  const user = await User.findOne({ email });
  if (!user)
    throw new ApiError(
      404,
      "No account found with that email. Ask them to sign up first.",
    );

  // Students are promoted so they can open the scanner; organizers/admins keep their role.
  if (user.role === "student") {
    user.role = "gatekeeper";
    await user.save();
  }
  const updated = await Event.findByIdAndUpdate(
    event._id,
    { $addToSet: { assignedGatekeepers: user._id } },
    { new: true },
  ).populate("assignedGatekeepers", "name email");
  res.json(updated);
});

export const removeGatekeeper = asyncHandler(async (req, res) => {
  const event = await loadEvent(req.params.id, "organizerId");
  assertManager(event, req.user);
  if (!isObjectId(req.params.userId))
    throw new ApiError(400, "Invalid user id");
  const updated = await Event.findByIdAndUpdate(
    event._id,
    { $pull: { assignedGatekeepers: req.params.userId } },
    { new: true },
  ).populate("assignedGatekeepers", "name email");
  res.json(updated);
});

/* ------------------------- Attendance analytics & export ------------------------- */

export const getAttendees = asyncHandler(async (req, res) => {
  const event = await loadEvent(
    req.params.id,
    "organizerId capacity registeredCount checkedInCount title",
  );
  assertManager(event, req.user);

  const tickets = await Ticket.find({ eventId: event._id })
    .populate("userId", "name email rollNumber department")
    .sort({ createdAt: -1 })
    .lean();

  res.json({
    stats: {
      capacity: event.capacity,
      registered: event.registeredCount,
      checkedIn: event.checkedInCount,
      remaining: Math.max(0, event.capacity - event.registeredCount),
    },
    attendees: tickets.map((t) => ({
      ticketId: t._id,
      ticketCode: t.ticketCode,
      status: t.status,
      checkedInAt: t.checkedInAt,
      registeredAt: t.createdAt,
      name: t.userId?.name,
      email: t.userId?.email,
      rollNumber: t.userId?.rollNumber,
      department: t.userId?.department,
    })),
  });
});

export const exportAttendanceCsv = asyncHandler(async (req, res) => {
  const event = await loadEvent(req.params.id, "organizerId slug");
  assertManager(event, req.user);

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${event.slug}-attendance.csv"`,
  );
  res.write(
    "\ufeff" +
      toCsvRow([
        "TicketCode",
        "Name",
        "RollNumber",
        "Department",
        "Email",
        "Status",
        "CheckedInAt",
      ]),
  );

  const cursor = Ticket.find({ eventId: event._id })
    .populate("userId", "name email rollNumber department")
    .sort({ createdAt: 1 })
    .cursor();
  for await (const t of cursor) {
    res.write(
      toCsvRow([
        t.ticketCode,
        t.userId?.name,
        t.userId?.rollNumber,
        t.userId?.department,
        t.userId?.email,
        t.status,
        t.checkedInAt ? t.checkedInAt.toISOString() : "",
      ]),
    );
  }
  res.end();
});

export { invalidate as invalidateEventCache };
