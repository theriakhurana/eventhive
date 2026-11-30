import { createClient } from 'redis';

// Cache-aside helpers. If Redis is not configured or is down, every helper
// degrades to a no-op so the API keeps working straight from MongoDB.
let client = null;
let ready = false;
let errorLogged = false;

export function connectRedis(url) {
  if (!url) {
    console.warn('REDIS_URL not set - running without cache.');
    return Promise.resolve(false);
  }
  client = createClient({
    url,
    socket: { reconnectStrategy: (retries) => Math.min(retries * 250, 5000) },
  });
  client.on('error', (err) => {
    ready = false;
    if (!errorLogged) {
      console.warn(`Redis unavailable (${err.message}) - serving without cache.`);
      errorLogged = true;
    }
  });
  client.on('ready', () => {
    ready = true;
    errorLogged = false;
    console.log('Redis connected');
  });
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 3000);
    client.once('ready', () => {
      clearTimeout(timer);
      resolve(true);
    });
    client.connect().catch(() => {});
  });
}

export async function cacheGet(key) {
  if (!ready) return null;
  try {
    const raw = await client.get(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function cacheSet(key, value, ttlSeconds = 600) {
  if (!ready) return;
  try {
    await client.set(key, JSON.stringify(value), { EX: ttlSeconds });
  } catch {
    /* cache failures are non-fatal */
  }
}

export async function cacheDel(...keys) {
  const list = keys.filter(Boolean);
  if (!ready || !list.length) return;
  try {
    await client.del(list);
  } catch {
    /* non-fatal */
  }
}

export async function cacheDelPrefix(prefix) {
  if (!ready) return;
  try {
    const keys = [];
    for await (const k of client.scanIterator({ MATCH: `${prefix}*`, COUNT: 100 })) keys.push(k);
    if (keys.length) await client.del(keys);
  } catch {
    /* non-fatal */
  }
}

export async function disconnectRedis() {
  if (client) await client.quit().catch(() => {});
}
