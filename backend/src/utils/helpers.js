import crypto from 'crypto';

export const isObjectId = (v) => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v);

export const slugify = (title) => {
  const base = String(title)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${base || 'event'}-${crypto.randomBytes(3).toString('hex')}`;
};

/** 8-character human-readable fallback code, e.g. EH94B21C */
export const generateTicketCode = () => `EH${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

export const formatTimeIST = (date) =>
  new Date(date).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' });
