import User from '../models/User.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const str = (v) => (typeof v === 'string' ? v.trim() : '');

export const register = asyncHandler(async (req, res) => {
  const name = str(req.body.name);
  const email = str(req.body.email).toLowerCase();
  const rollNumber = str(req.body.rollNumber);
  const department = str(req.body.department);
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (!name || !email || !rollNumber || !department || !password) {
    throw new ApiError(400, 'name, email, password, rollNumber and department are required');
  }
  if (!EMAIL_RE.test(email)) throw new ApiError(400, 'Enter a valid email address');
  const domain = (process.env.ALLOWED_EMAIL_DOMAIN || '').trim().toLowerCase();
  if (domain && !email.endsWith(`@${domain}`)) throw new ApiError(400, `Use your university email (@${domain})`);
  if (password.length < 8 || password.length > 72) throw new ApiError(400, 'Password must be 8-72 characters');
  if (await User.exists({ email })) throw new ApiError(409, 'An account with this email already exists');

  // Role is never taken from the request: everyone starts as a student; admins promote.
  const user = await User.create({
    name,
    email,
    rollNumber,
    department,
    passwordHash: await User.hashPassword(password),
    role: 'student',
  });
  res.status(201).json({ token: user.generateAuthToken(), user });
});

export const login = asyncHandler(async (req, res) => {
  const email = str(req.body.email).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  if (!email || !password) throw new ApiError(400, 'Email and password are required');

  const user = await User.findOne({ email }).select('+passwordHash');
  // Same message for unknown email and wrong password to avoid account enumeration.
  if (!user || !(await user.comparePassword(password))) throw new ApiError(401, 'Invalid email or password');
  res.json({ token: user.generateAuthToken(), user });
});

export const me = asyncHandler(async (req, res) => {
  res.json(req.user);
});
