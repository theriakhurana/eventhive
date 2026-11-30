import jwt from 'jsonwebtoken';

// QR passes are signed with QR_SECRET, which is deliberately separate from JWT_SECRET
// so rotating session keys never invalidates already-issued tickets.
const ISSUER = 'eventhive-ticket';
const OPTIONS = { algorithm: 'HS256', issuer: ISSUER };

export function signTicket({ ticketId, eventId, userId, ticketCode }) {
  return jwt.sign(
    { tid: String(ticketId), eid: String(eventId), uid: String(userId), code: ticketCode },
    process.env.QR_SECRET,
    OPTIONS
  );
}

/** Returns the decoded payload or throws if the signature is invalid / token malformed. */
export function verifyTicket(token) {
  return jwt.verify(String(token), process.env.QR_SECRET, { algorithms: ['HS256'], issuer: ISSUER });
}
