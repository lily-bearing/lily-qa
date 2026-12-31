import PostalMime from 'postal-mime';

function jsonNoStore(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

function timingSafeEqualStr(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

function isAllowedSender(fromAddr, env) {
  const raw = String(env.ALLOWED_SENDER_DOMAINS || env.ALLOWED_SENDERS || '').trim();
  if (!raw) return true;
  const sender = String(fromAddr || '').trim().toLowerCase();
  const domain = sender.includes('@') ? sender.split('@').pop() : '';
  const entries = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return entries.some((entry) => (entry.includes('@') ? sender === entry : domain === entry || domain.endsWith(`.${entry}`)));
}

function hasPassingEmailAuth(message, env) {
  if (String(env.REQUIRE_EMAIL_AUTH || 'true').toLowerCase() === 'false') return true;
  const authResults = String(message.headers?.get?.('authentication-results') || '').toLowerCase();
  if (!authResults) return false;
  return /\b(?:spf|dkim|dmarc)=pass\b/.test(authResults);
}

/**
 * Extract 6-char uppercase alphanumeric OTP matching lily-auth-amp LoginOtpEmailBodies.java:
 * 1) Prefer exact AMP HTML span with letter-spacing: 0.35em
 * 2) Contextual keyword match (验证码 / verification code / OTP)
 * 3) Standalone 6-char line containing at least one digit (avoids ordinary English words like THANKS/NOTICE)
 */
export function extractAmpOtp(text, html) {
  const mHtml = String(html || '').match(/letter-spacing:\s*0\.35em[^>]*>\s*([A-Z0-9]{6})\s*</i);
  if (mHtml) return mHtml[1].toUpperCase();

  const plain = String(text || '');
  const mContext = plain.match(/(?:验证码|verification\s+code|login\s+code|otp)[\s:：\-–—\r\n]{0,40}([A-Z0-9]{6})\b/i);
  if (mContext) return mContext[1].toUpperCase();

  const mLine = plain.match(/^\s*([A-Z0-9]{6})\s*$/gm);
  if (mLine) {
    for (const candidate of mLine) {
      const code = candidate.trim();
      if (/\d/.test(code)) return code;
    }
  }
  return null;
}

export default {
  async email(message, env) {
    if (!env.QA_OTP_KV) {
      console.error('QA OTP Worker: missing QA_OTP_KV binding');
      return;
    }
    if (!isAllowedSender(message.from, env)) {
      console.warn('QA OTP Worker: rejected untrusted sender', message.from);
      return;
    }
    if (!hasPassingEmailAuth(message, env)) {
      console.warn('QA OTP Worker: rejected email without passing SPF/DKIM/DMARC auth from', message.from);
      return;
    }

    const rawBuf = await new Response(message.raw).arrayBuffer();
    const parsed = await new PostalMime().parse(rawBuf);
    const code = extractAmpOtp(parsed.text, parsed.html);
    if (!code) {
      console.warn('QA OTP Worker: no 6-char AMP OTP matched for', message.to);
      return;
    }

    const to = String(message.to || '').trim().toLowerCase();
    const payload = {
      code,
      to,
      subject: parsed.subject || '',
      receivedAt: Date.now(),
    };
    // TTL 300s (AMP code lasts 30m, short KV TTL minimizes exposure)
    await env.QA_OTP_KV.put(`otp:${to}`, JSON.stringify(payload), { expirationTtl: 300 });
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      if (request.method !== 'GET') {
        return jsonNoStore({ ok: false, error: 'Method Not Allowed' }, 405);
      }
      return jsonNoStore({ ok: true, service: 'qa-amp-otp-receiver' });
    }

    if (request.method !== 'GET') {
      return jsonNoStore({ ok: false, error: 'Method Not Allowed' }, 405);
    }

    if (!env.QA_OTP_KV) {
      return jsonNoStore({ ok: false, error: 'Worker missing QA_OTP_KV binding' }, 500);
    }

    const secret = env.QA_OTP_SECRET || '';
    const auth = request.headers.get('Authorization') || '';
    if (!secret || !timingSafeEqualStr(auth, `Bearer ${secret}`)) {
      return jsonNoStore({ ok: false, error: 'Unauthorized' }, 401);
    }

    if (url.pathname !== '/otp') {
      return jsonNoStore({ ok: false, error: 'Not Found' }, 404);
    }

    const email = (url.searchParams.get('email') || '').trim().toLowerCase();
    if (!email) {
      return jsonNoStore({ ok: false, error: 'Missing email query param' }, 400);
    }

    const sinceRaw = url.searchParams.get('since');
    let since = 0;
    if (sinceRaw !== null && sinceRaw !== '') {
      if (!/^\d+$/.test(sinceRaw)) {
        return jsonNoStore({ ok: false, error: 'Invalid since query param (expected non-negative epoch ms)' }, 400);
      }
      since = Number(sinceRaw);
    }

    const key = `otp:${email}`;
    const raw = await env.QA_OTP_KV.get(key);
    if (!raw) {
      return jsonNoStore({ found: false }, 404);
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      await env.QA_OTP_KV.delete(key);
      return jsonNoStore({ found: false, corrupted: true }, 404);
    }

    if (since > 0 && Number(data.receivedAt || 0) < since) {
      return jsonNoStore({ found: false, stale: true }, 404);
    }

    // One-time read-and-delete to prevent replay
    await env.QA_OTP_KV.delete(key);
    return jsonNoStore({ found: true, code: data.code, receivedAt: data.receivedAt });
  },
};
