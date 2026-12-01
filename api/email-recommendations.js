import { emailConfigured, readEmailTicket, allowEmail, deliverEmail } from '../lib/email-delivery.js';

export function createEmailHandler({ env = process.env, fetchImpl = fetch, limit = allowEmail } = {}) {
  return async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json');
    const send = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(405, { error: 'Use POST.' }); }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(415, { error: 'Use application/json.' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Cross-site requests are not allowed.' });
    if (!emailConfigured(env)) return send(503, { error: 'Email delivery is not configured yet. Please save the official club links for now.' });
    let body;
    try {
      body = req.body;
      if (body === undefined) {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += Buffer.byteLength(chunk); if (size > 65536) return send(413, { error: 'Request too large.' }); chunks.push(Buffer.from(chunk)); }
        body = Buffer.concat(chunks).toString();
      }
      if (Buffer.byteLength(typeof body === 'string' ? body : JSON.stringify(body)) > 65536) return send(413, { error: 'Request too large.' });
      if (typeof body === 'string') body = JSON.parse(body);
      if (!body || Array.isArray(body) || Object.keys(body).some(key => !['email', 'ticket'].includes(key))) throw new Error();
      if (typeof body.email !== 'string') throw new Error();
      body.email = body.email.trim();
      if (body.email.length > 254 || !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?\.[a-zA-Z]{2,}$/.test(body.email)) throw new Error();
    } catch { return send(400, { error: 'Enter a valid email address.' }); }
    let email;
    try { email = readEmailTicket(body.ticket, env); }
    catch { return send(400, { error: 'These results can no longer be emailed. Retake the quiz to get a fresh set.' }); }
    try {
      const ip = env.VERCEL ? String(req.headers['x-vercel-forwarded-for'] || 'unknown').split(',')[0].trim() : req.socket?.remoteAddress || 'local';
      if (!(await limit(ip, body.email, { env, fetchImpl }))) {
        res.setHeader('Retry-After', '86400');
        return send(429, { error: 'The email sending limit has been reached. Please try again tomorrow.' });
      }
      await deliverEmail(body.email, body.ticket, email, { env, fetchImpl });
      return send(200, { message: 'Your recommendations have been submitted for delivery. Check your inbox and spam folder.' });
    } catch { return send(503, { error: 'We could not confirm email delivery. Please try again shortly.' }); }
  };
}

export default createEmailHandler();
