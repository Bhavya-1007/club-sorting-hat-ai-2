import test from 'node:test';
import assert from 'node:assert/strict';
import { emailTicket, readEmailTicket, allowEmail } from '../lib/email-delivery.js';
import { createEmailHandler } from '../api/email-recommendations.js';

const env = { RESEND_API_KEY: 'test-key', EMAIL_FROM: 'Clubs <clubs@example.org>', EMAIL_SIGNING_SECRET: 'test-secret-'.repeat(4) };
const payload = { message: 'Non-AI matching', recommendations: [{ club: { name: 'Service Club', officialUrl: 'https://example.org/service' }, score: 64, explanation: 'A service match.' }] };

test('signed email tickets preserve results and reject tampering, expiry and missing configuration', () => {
  assert.equal(emailTicket(payload, {}), null);
  assert.equal(emailTicket(payload, { ...env, VERCEL: '1' }), null);
  const ticket = emailTicket(payload, env, 1000);
  assert.match(readEmailTicket(ticket, env, 1001).text, /Service Club/);
  assert.throws(() => readEmailTicket(`x${ticket}`, env, 1001));
  assert.throws(() => readEmailTicket(ticket, env, 86401000));
  assert.throws(() => readEmailTicket(ticket, { ...env, EMAIL_SIGNING_SECRET: 'different' }, 1001));
});

async function invoke(handler, body, headers = {}, method = 'POST') {
  let output;
  const res = { setHeader() {}, end(value) { output = JSON.parse(value); } };
  await handler({ method, body, headers: { 'content-type': 'application/json', ...headers }, socket: { remoteAddress: 'test' } }, res);
  return { status: res.statusCode, ...output };
}

test('email endpoint sends the signed results to one recipient and uses a stable idempotency key', async () => {
  const sent = [];
  const handler = createEmailHandler({ env, limit: async () => true, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails'); sent.push(options); return { ok: true, json: async () => ({ id: 'email-test' }) };
  } });
  const body = { email: 'student@example.org', ticket: emailTicket(payload, env) };
  for (let i = 0; i < 2; i++) assert.equal((await invoke(handler, body)).status, 200);
  assert.deepEqual(JSON.parse(sent[0].body).to, ['student@example.org']);
  assert.match(JSON.parse(sent[0].body).text, /64% estimated non-AI compatibility/);
  assert.equal(sent[0].headers['Idempotency-Key'], sent[1].headers['Idempotency-Key']);
  assert.ok(!JSON.parse(sent[0].body).text.includes('test-secret'));
});

test('email endpoint rejects invalid recipients and requests before calling provider', async () => {
  let calls = 0;
  const handler = createEmailHandler({ env, limit: async () => true, fetchImpl: async () => { calls++; throw new Error(); } });
  const ticket = emailTicket(payload, env);
  for (const email of ['bad', 'a@example.org,b@example.org', 'a@example.org\r\nBcc: victim@example.org']) {
    assert.equal((await invoke(handler, { email, ticket })).status, 400);
  }
  assert.equal((await invoke(handler, { email: 'a@example.org', ticket: 'forged' })).status, 400);
  assert.equal((await invoke(handler, '{')).status, 400);
  assert.equal((await invoke(handler, 'x'.repeat(65537))).status, 413);
  assert.equal((await invoke(handler, {}, {}, 'GET')).status, 405);
  assert.equal((await invoke(handler, {}, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await invoke(handler, {}, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal(calls, 0);
});

test('email endpoint reports unavailable delivery and rate limits honestly', async () => {
  const body = { email: 'a@example.org', ticket: emailTicket(payload, env) };
  assert.equal((await invoke(createEmailHandler({ env: {} }), body)).status, 503);
  assert.equal((await invoke(createEmailHandler({ env, limit: async () => false }), body)).status, 429);
  for (const fetchImpl of [async () => ({ ok: false }), async () => { throw new Error('private provider details'); }]) {
    const response = await invoke(createEmailHandler({ env, limit: async () => true, fetchImpl }), body);
    assert.equal(response.status, 503); assert.ok(!response.error.includes('private'));
  }
});

test('email limits share recipient and global counts and fail closed in production', async () => {
  for (let i = 0; i < 3; i++) assert.equal(await allowEmail('local-test', 'limit@example.org', { env, now: 1000 }), true);
  assert.equal(await allowEmail('another-ip', 'limit@example.org', { env, now: 1000 }), false);
  await assert.rejects(allowEmail('ip', 'x@example.org', { env: { ...env, VERCEL: '1' } }));
  const sharedEnv = { ...env, VERCEL: '1', UPSTASH_REDIS_REST_URL: 'https://test.upstash.io', UPSTASH_REDIS_REST_TOKEN: 'redis-test' };
  const fetchImpl = async (url, options) => {
    assert.ok(!options.body.includes('x@example.org'));
    return { ok: true, json: async () => [{ result: 1 }, { result: 1 }, { result: 1 }, { result: 1 }, { result: 101 }, { result: 1 }] };
  };
  assert.equal(await allowEmail('ip', 'x@example.org', { env: sharedEnv, fetchImpl }), false);
  await assert.rejects(allowEmail('ip', 'x@example.org', { env: sharedEnv, fetchImpl: async () => ({ ok: true, json: async () => [] }) }));
});
