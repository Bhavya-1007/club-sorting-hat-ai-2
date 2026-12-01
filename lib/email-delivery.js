import { createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { recommendationEmail } from './recommendation-email.js';

export function emailConfigured(env = process.env) {
  return Boolean(env.RESEND_API_KEY?.trim() && env.EMAIL_FROM?.trim() && env.EMAIL_SIGNING_SECRET?.length >= 32 &&
    (!env.VERCEL || (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN)));
}

function signature(data, env) {
  return createHmac('sha256', env.EMAIL_SIGNING_SECRET).update(data).digest('base64url');
}

export function emailTicket(payload, env = process.env, now = Date.now()) {
  if (!emailConfigured(env) || !payload.recommendations?.length) return null;
  const email = recommendationEmail(payload.recommendations, payload);
  const data = Buffer.from(JSON.stringify({ ...email, expires: now + 86400000 })).toString('base64url');
  return `${data}.${signature(data, env)}`;
}

export function readEmailTicket(ticket, env = process.env, now = Date.now()) {
  if (typeof ticket !== 'string' || ticket.length > 60000) throw new Error('Invalid ticket');
  const [data, supplied, extra] = ticket.split('.');
  const expected = signature(data || '', env);
  if (extra !== undefined || !supplied || supplied.length !== expected.length ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) throw new Error('Invalid ticket');
  const email = JSON.parse(Buffer.from(data, 'base64url').toString());
  if (!Number.isFinite(email.expires) || email.expires <= now || typeof email.text !== 'string' || typeof email.subject !== 'string') throw new Error('Expired ticket');
  return email;
}

const localLimits = new Map();
export async function allowEmail(ip, recipient, { env = process.env, fetchImpl = fetch, now = Date.now() } = {}) {
  const hash = value => createHash('sha256').update(value).digest('hex');
  const day = Math.floor(now / 86400000);
  const keys = [`email:ip:${Math.floor(now / 600000)}:${hash(ip)}`, `email:recipient:${day}:${hash(recipient.toLowerCase())}`, `email:daily:${day}`];
  const limits = [3, 3, 100];
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    const response = await fetchImpl(`${env.UPSTASH_REDIS_REST_URL}/pipeline`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.UPSTASH_REDIS_REST_TOKEN}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(3000), body: JSON.stringify(keys.flatMap(key => [['INCR', key], ['EXPIRE', key, 90000]])),
    });
    if (!response.ok) throw new Error('Email controls unavailable');
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length !== 6 || rows.some(r => r.error) || keys.some((_, i) => !Number.isInteger(rows[i * 2]?.result))) throw new Error('Email controls unavailable');
    return limits.every((limit, i) => rows[i * 2].result <= limit);
  }
  if (env.VERCEL) throw new Error('Shared email controls required');
  for (const [key, value] of localLimits) if (value.expires <= now) localLimits.delete(key);
  if (localLimits.size > 10000) return false;
  return keys.map(key => {
    const value = localLimits.get(key) || { count: 0, expires: now + 86400000 };
    value.count++; localLimits.set(key, value); return value.count;
  }).every((count, i) => count <= limits[i]);
}

export async function deliverEmail(recipient, ticket, email, { env = process.env, fetchImpl = fetch } = {}) {
  const response = await fetchImpl('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json',
      'Idempotency-Key': createHash('sha256').update(`${recipient.toLowerCase()}:${ticket}`).digest('hex') },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [recipient], subject: email.subject, text: email.text }),
  });
  if (!response.ok || !(await response.json()).id) throw new Error('Email provider unavailable');
}
