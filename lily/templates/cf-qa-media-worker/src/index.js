const ALLOWED_CONTENT_TYPES = new Set([
  'video/mp4',
  'video/webm',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/zip',
]);

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

function normalizePrefix(raw) {
  const cleaned = String(raw || 'qa-videos')
    .trim()
    .replace(/^\/+|\/+$/g, '');
  if (!cleaned || cleaned.includes('..') || !/^[a-zA-Z0-9/_-]+$/.test(cleaned)) {
    return 'qa-videos';
  }
  return cleaned;
}

function sanitizeKey(rawPath, prefix) {
  const segments = [];
  for (const seg of String(rawPath || '').split('/')) {
    if (!seg) continue;
    let dec;
    try {
      dec = decodeURIComponent(seg);
    } catch {
      return null; // Fail closed on malformed percent-encoding
    }
    if (!dec || dec === '.' || dec === '..' || dec.includes('..') || dec.includes('/') || dec.includes('\\')) {
      return null;
    }
    segments.push(dec);
  }
  if (segments.length === 0) return null;
  const decoded = segments.join('/');
  if (!/^[a-zA-Z0-9._/-]+$/.test(decoded)) {
    return null;
  }

  // Strictly jail every object inside <prefix>/
  const key = decoded.startsWith(`${prefix}/`) ? decoded : `${prefix}/${decoded}`;
  if (!key.startsWith(`${prefix}/`) || key.length > 320) return null;
  return key;
}

function timingSafeEqual(a, b) {
  const enc = new TextEncoder();
  const ba = enc.encode(String(a || ''));
  const bb = enc.encode(String(b || ''));
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) diff |= ba[i] ^ bb[i];
  return diff === 0;
}

async function signPayload(secret, payload) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return [...new Uint8Array(sigBuf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function parseSingleRange(rangeHeader, totalSize) {
  if (!rangeHeader || !/^bytes=/i.test(rangeHeader)) return null;
  const spec = rangeHeader.replace(/^bytes=/i, '').split(',')[0].trim();
  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { invalid: true };
  let start;
  let end;
  if (match[1] === '' && match[2] === '') return { invalid: true };
  if (match[1] === '') {
    const suffixLen = Number(match[2]);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { invalid: true };
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? totalSize - 1 : Math.min(totalSize - 1, Number(match[2]));
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return { invalid: true };
  }
  return { offset: start, length: end - start + 1, start, end };
}

function inferContentType(key, headerCt) {
  const baseCt = String(headerCt || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (ALLOWED_CONTENT_TYPES.has(baseCt)) return baseCt;
  if (/\.mp4$/i.test(key)) return 'video/mp4';
  if (/\.webm$/i.test(key)) return 'video/webm';
  if (/\.png$/i.test(key)) return 'image/png';
  if (/\.jpe?g$/i.test(key)) return 'image/jpeg';
  if (/\.webp$/i.test(key)) return 'image/webp';
  if (/\.zip$/i.test(key)) return 'application/zip';
  return null;
}

function dispositionFor(contentType) {
  return contentType === 'application/zip' ? 'attachment' : 'inline';
}

async function readBoundedBody(request, maxBytes) {
  if (!request.body) return { error: 'Empty body', status: 400 };
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel('Payload too large');
        } catch {
          // ignore
        }
        return { error: `File too large (max ${maxBytes} bytes)`, status: 413 };
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (total === 0) return { error: 'Empty body', status: 400 };
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return { bytes: out, size: total };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const prefix = normalizePrefix(env.QA_MEDIA_PREFIX);

    if (request.method === 'GET' && url.pathname === '/health') {
      return json({ ok: true, service: 'qa-media-store', prefix });
    }

    const uploadSecret = env.QA_MEDIA_SECRET || '';
    const signingSecret = env.QA_MEDIA_SIGNING_SECRET || uploadSecret;
    if (!uploadSecret || !env.QA_MEDIA_BUCKET) {
      return json({ ok: false, error: 'Worker missing QA_MEDIA_SECRET or QA_MEDIA_BUCKET binding' }, 500);
    }

    // 1) Authenticated upload: PUT /upload/<relative-or-prefixed-key>?ttl=<seconds>
    if (request.method === 'PUT' && url.pathname.startsWith('/upload/')) {
      const auth = request.headers.get('authorization') || '';
      const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!timingSafeEqual(token, uploadSecret)) {
        return json({ ok: false, error: 'Unauthorized' }, 401);
      }

      const rawKey = url.pathname.slice('/upload/'.length);
      const key = sanitizeKey(rawKey, prefix);
      if (!key) {
        return json({ ok: false, error: `Invalid key; must stay inside ${prefix}/` }, 400);
      }

      const contentType = inferContentType(key, request.headers.get('content-type'));
      if (!contentType) {
        return json({ ok: false, error: 'Unsupported media content-type' }, 415);
      }

      const clHeader = request.headers.get('content-length');
      if (clHeader !== null && Number(clHeader) > MAX_UPLOAD_BYTES) {
        return json({ ok: false, error: `File too large (max ${MAX_UPLOAD_BYTES} bytes)` }, 413);
      }

      const defaultTtlDays = Math.max(1, Number(env.DEFAULT_TTL_DAYS || 30));
      const maxTtlDays = Math.max(defaultTtlDays, Number(env.MAX_TTL_DAYS || 90));
      const ttlParam = url.searchParams.get('ttl');
      let requestedTtl = defaultTtlDays * 86400;
      if (ttlParam !== null && ttlParam !== '') {
        const parsedTtl = Number(ttlParam);
        if (!Number.isFinite(parsedTtl) || parsedTtl <= 0) {
          return json({ ok: false, error: 'Invalid ttl query param (expected positive seconds)' }, 400);
        }
        requestedTtl = parsedTtl;
      }

      const bounded = await readBoundedBody(request, MAX_UPLOAD_BYTES);
      if (bounded.error) {
        return json({ ok: false, error: bounded.error }, bounded.status);
      }

      const ttlSeconds = Math.min(Math.max(300, Math.floor(requestedTtl)), maxTtlDays * 86400);
      const exp = Math.floor(Date.now() / 1000) + ttlSeconds;

      await env.QA_MEDIA_BUCKET.put(key, bounded.bytes, {
        httpMetadata: {
          contentType,
          contentDisposition: dispositionFor(contentType),
        },
        customMetadata: {
          uploadedAt: new Date().toISOString(),
          expiresAt: new Date(exp * 1000).toISOString(),
        },
      });

      const sig = await signPayload(signingSecret, `${key}:${exp}`);
      const baseOrigin = (env.PUBLIC_BASE_URL || url.origin).replace(/\/$/, '');
      const encodedKey = key
        .split('/')
        .map((s) => encodeURIComponent(s))
        .join('/');
      const signedUrl = `${baseOrigin}/v/${encodedKey}?exp=${exp}&sig=${sig}`;

      return json({
        ok: true,
        key,
        url: signedUrl,
        expiresAt: new Date(exp * 1000).toISOString(),
        ttlSeconds,
        size: bounded.size,
        contentType,
      });
    }

    // 2) Signed playback with HTTP Range (206 Partial Content): GET|HEAD /v/<key>?exp=...&sig=...
    if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname.startsWith('/v/')) {
      const rawKey = url.pathname.slice('/v/'.length);
      const key = sanitizeKey(rawKey, prefix);
      if (!key) return json({ ok: false, error: 'Not found' }, 404);

      const exp = Number(url.searchParams.get('exp') || 0);
      const sig = url.searchParams.get('sig') || '';
      if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
        return json({ ok: false, error: 'Signed link expired' }, 403);
      }

      const expectedSig = await signPayload(signingSecret, `${key}:${exp}`);
      if (!timingSafeEqual(sig, expectedSig)) {
        return json({ ok: false, error: 'Invalid signature' }, 403);
      }

      const buildHeaders = (metaObj) => {
        const headers = new Headers();
        if (typeof metaObj.writeHttpMetadata === 'function') metaObj.writeHttpMetadata(headers);
        const rawCt = String(headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const safeCt = ALLOWED_CONTENT_TYPES.has(rawCt) ? rawCt : inferContentType(key, '') || 'application/octet-stream';
        headers.set('content-type', safeCt);
        headers.set('content-disposition', dispositionFor(safeCt));
        headers.set('accept-ranges', 'bytes');
        if (metaObj.httpEtag) headers.set('etag', metaObj.httpEtag);
        headers.set('cache-control', 'private, max-age=3600');
        headers.set('x-robots-tag', 'noindex, nofollow');
        headers.set('x-content-type-options', 'nosniff');
        return headers;
      };

      if (request.method === 'HEAD') {
        const head = await env.QA_MEDIA_BUCKET.head(key);
        if (!head) return json({ ok: false, error: 'Media not found' }, 404);
        const headers = buildHeaders(head);
        headers.set('content-length', String(head.size));
        return new Response(null, { status: 200, headers });
      }

      const rangeHeader = request.headers.get('range');
      if (rangeHeader) {
        const head = await env.QA_MEDIA_BUCKET.head(key);
        if (!head) return json({ ok: false, error: 'Media not found' }, 404);
        const headers = buildHeaders(head);
        const parsed = parseSingleRange(rangeHeader, head.size);
        if (!parsed || parsed.invalid) {
          headers.set('content-range', `bytes */${head.size}`);
          return new Response(null, { status: 416, headers });
        }
        const rangedObj = await env.QA_MEDIA_BUCKET.get(key, {
          range: { offset: parsed.offset, length: parsed.length },
        });
        if (!rangedObj) return json({ ok: false, error: 'Media not found' }, 404);
        headers.set('content-range', `bytes ${parsed.start}-${parsed.end}/${head.size}`);
        headers.set('content-length', String(parsed.length));
        return new Response(rangedObj.body, { status: 206, headers });
      }

      // Single R2 read for non-range GET (eliminates double-read TOCTOU)
      const obj = await env.QA_MEDIA_BUCKET.get(key);
      if (!obj) return json({ ok: false, error: 'Media not found' }, 404);
      const headers = buildHeaders(obj);
      headers.set('content-length', String(obj.size));
      return new Response(obj.body, { status: 200, headers });
    }

    return json({ ok: false, error: 'Not found' }, 404);
  },
};
