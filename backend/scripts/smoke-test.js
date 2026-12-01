// End-to-end checks against a RUNNING API (seeded DB): npm run smoke
// Covers test-plan cases TC-01..TC-06 and TC-08. Restart the API between runs (auth rate limiter).
const BASE = process.env.API_URL || 'http://localhost:5000/api';
let failed = 0;

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = null;
  try { data = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, data };
};
const check = (name, cond, extra = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${cond ? '' : extra}`);
  if (!cond) failed += 1;
};
const login = async (email) => (await call('POST', '/auth/login', { body: { email, password: 'Password@123' } })).data.token;

const run = async () => {
  const org = await login('organizer@eventhive.dev');
  const gate = await login('gatekeeper@eventhive.dev');
  const stu = await login('aarav@eventhive.dev');

  const r1 = await call('POST', '/events', { token: stu, body: { title: 'x' } });
  check('TC-01 student cannot create events (403)', r1.status === 403, r1.status);

  const mk = async (title, capacity) => {
    const { data } = await call('POST', '/events', {
      token: org,
      body: { title, description: 'smoke test', category: 'Technical', venue: 'Lab', capacity,
        startTime: new Date(Date.now() + 3600e3).toISOString(), endTime: new Date(Date.now() + 4 * 3600e3).toISOString() },
    });
    await call('POST', `/events/${data._id}/gatekeepers`, { token: org, body: { email: 'gatekeeper@eventhive.dev' } });
    return data;
  };
  const tag = Date.now();
  const solo = await mk(`Smoke capacity-1 ${tag}`, 1);

  const students = [];
  for (let i = 0; i < 5; i += 1) {
    const { data } = await call('POST', '/auth/register', {
      body: { name: `Smoke ${i}`, email: `smoke${tag}${i}@test.dev`, password: 'Password@123', rollNumber: `S${i}`, department: 'CSE' },
    });
    students.push(data.token);
  }
  const results = await Promise.all(students.map((t) => call('POST', `/events/${solo._id}/register`, { token: t })));
  const ok = results.filter((r) => r.status === 201);
  const full = results.filter((r) => r.status === 400);
  check('TC-02 exactly 1 of 5 concurrent registrations wins', ok.length === 1 && full.length === 4, results.map((r) => r.status).join(','));

  const winnerIdx = results.findIndex((r) => r.status === 201);
  const dup = await call('POST', `/events/${solo._id}/register`, { token: students[winnerIdx] });
  check('TC-03 duplicate registration rejected (409 or full)', [409, 400].includes(dup.status), dup.status);

  const qr = ok[0].data.ticket.qrToken;
  const v1 = await call('POST', '/tickets/verify', { token: gate, body: { eventId: solo._id, qrToken: qr } });
  check('TC-04 valid scan returns 200 + attendee', v1.status === 200 && v1.data.attendee?.name, v1.status);
  const v2 = await call('POST', '/tickets/verify', { token: gate, body: { eventId: solo._id, qrToken: qr } });
  check('TC-05 re-scan returns 409 ALREADY_CHECKED_IN', v2.status === 409 && v2.data.code === 'ALREADY_CHECKED_IN', v2.status);
  const tampered = qr.slice(0, -3) + (qr.endsWith('AAA') ? 'BBB' : 'AAA');
  const v3 = await call('POST', '/tickets/verify', { token: gate, body: { eventId: solo._id, qrToken: tampered } });
  check('TC-06 tampered QR rejected (400)', v3.status === 400 && v3.data.code === 'INVALID_SIGNATURE', v3.status);

  const other = await mk(`Smoke manual ${tag}`, 5);
  const reg = await call('POST', `/events/${other._id}/register`, { token: students[0] });
  const v4 = await call('POST', '/tickets/verify', { token: gate, body: { eventId: other._id, ticketCode: reg.data.ticket.ticketCode.toLowerCase() } });
  check('TC-08 manual ticketCode fallback checks in (200)', v4.status === 200, v4.status);
  const v5 = await call('POST', '/tickets/verify', { token: gate, body: { eventId: solo._id, qrToken: reg.data.ticket.qrToken } });
  check('Wrong-event ticket rejected (400 WRONG_EVENT)', v5.status === 400 && v5.data.code === 'WRONG_EVENT', v5.status);

  console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll checks passed');
  process.exit(failed ? 1 : 0);
};
run().catch((e) => { console.error(e); process.exit(1); });
