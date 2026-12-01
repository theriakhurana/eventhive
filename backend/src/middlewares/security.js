import rateLimit from 'express-rate-limit';
import ApiError from '../utils/ApiError.js';

// Reject MongoDB operator injection ({"email": {"$gt": ""}}) before it reaches any query.
const hasOperator = (v) => {
  if (Array.isArray(v)) return v.some(hasOperator);
  if (v && typeof v === 'object') {
    return Object.entries(v).some(([k, val]) => k.startsWith('$') || k.includes('.') || hasOperator(val));
  }
  return false;
};

export const rejectOperators = (req, _res, next) =>
  hasOperator(req.body) || hasOperator(req.query) ? next(new ApiError(400, 'Request contains illegal characters')) : next();

const limiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ success: false, message }),
  });

// Credential brute-force protection
export const authLimiter = limiter(15 * 60 * 1000, 30, 'Too many attempts. Please try again in a few minutes.');
// Ticket-code guessing protection (4 gates x ~15 scans/min fits comfortably)
export const verifyLimiter = limiter(60 * 1000, 150, 'Too many verification requests. Slow down.');
