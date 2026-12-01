import 'dotenv/config';
import app from './src/app.js';
import { connectDB } from './src/config/db.js';
import { connectRedis } from './src/config/redis.js';

const required = ['MONGO_URI', 'JWT_SECRET', 'QR_SECRET'];
const missing = required.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`Missing required environment variables: ${missing.join(', ')}`);
  process.exit(1);
}
if (process.env.JWT_SECRET === process.env.QR_SECRET) {
  console.error('JWT_SECRET and QR_SECRET must be different (key separation).');
  process.exit(1);
}

const PORT = process.env.PORT || 5000;

async function start() {
  await connectDB(process.env.MONGO_URI);
  await connectRedis(process.env.REDIS_URL);
  const server = app.listen(PORT, () => console.log(`EventHive API listening on :${PORT}`));

  const shutdown = (sig) => {
    console.log(`${sig} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10000).unref();
  };
  ['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => shutdown(s)));
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
