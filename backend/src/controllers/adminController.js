import User, { ROLES } from '../models/User.js';
import Event from '../models/Event.js';
import Ticket from '../models/Ticket.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isObjectId } from '../utils/helpers.js';

export const listUsers = asyncHandler(async (req, res) => {
  const filter = {};
  if (typeof req.query.role === 'string' && ROLES.includes(req.query.role)) filter.role = req.query.role;
  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const rx = new RegExp(req.query.search.trim().slice(0, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { email: rx }, { rollNumber: rx }];
  }
  res.json(await User.find(filter).sort({ createdAt: -1 }).limit(100));
});

export const updateUserRole = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { role } = req.body;
  if (!isObjectId(id)) throw new ApiError(400, 'Invalid user id');
  if (!ROLES.includes(role)) throw new ApiError(400, `role must be one of: ${ROLES.join(', ')}`);
  if (String(req.user._id) === id) throw new ApiError(400, 'You cannot change your own role');
  const user = await User.findByIdAndUpdate(id, { $set: { role } }, { new: true, runValidators: true });
  if (!user) throw new ApiError(404, 'User not found');
  res.json(user);
});

export const platformStats = asyncHandler(async (_req, res) => {
  const [users, events, tickets, checkedIn] = await Promise.all([
    User.countDocuments(),
    Event.countDocuments(),
    Ticket.countDocuments({ status: { $in: ['valid', 'checked_in'] } }),
    Ticket.countDocuments({ status: 'checked_in' }),
  ]);
  res.json({ users, events, tickets, checkedIn });
});
