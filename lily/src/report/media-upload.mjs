import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import { spawnSync } from 'node:child_process';

let cachedFfmpegAvailable = null;

export function hasFfmpeg() {
  if (cachedFfmpegAvailable !== null) return cachedFfmpegAvailable;
  const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 5_000 });
  cachedFfmpegAvailable = res.status === 0;
  return cachedFfmpegAvailable;
}

export function transcodeWebmToMp4(webmPath, mp4Path, { crf = Number(process.env.LILY_QA_MP4_CRF || 18) } = {}) {
  if (!hasFfmpeg()) {
    return { ok: false, reason: 'ffmpeg_not_found' };
  }
  const safeCrf = Number.isFinite(crf) ? Math.min(32, Math.max(12, Math.round(crf))) : 18;
  const res = spawnSync(
    'ffmpeg',
    [
      '-y',
      '-v',
      'error',
      '-i',
      webmPath,
      '-c:v',
      'libx264',
      '-preset',
      'medium',
      '-crf',
      String(safeCrf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      '-an',
      mp4Path,
    ],
    { encoding: 'utf8', timeout: 60_000 },
  );
  if (res.status !== 0 || !fsSync.existsSync(mp4Path) || fsSync.statSync(mp4Path).size === 0) {
    try {
      if (fsSync.existsSync(mp4Path)) fsSync.unlinkSync(mp4Path);
    } catch {
      // ignore cleanup errors
    }
    return { ok: false, reason: (res.stderr || res.error?.message || 'ffmpeg_failed').trim().slice(0, 200) };
  }
  return { ok: true, path: mp4Path, contentType: 'video/mp4' };
}

function safeSegment(raw, fallback = 'default') {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || fallback;
}

export function buildRemoteMediaKey({
  prefix = 'qa-videos',
  app = 'app',
  env = 'staging',
  fileName = 'video.mp4',
  date = new Date(),
} = {}) {
  const cleanPrefix = String(prefix || 'qa-videos')
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.\./g, '') || 'qa-videos';
  const day = date.toISOString().slice(0, 10);
  return `${cleanPrefix}/${safeSegment(app, 'app')}/${safeSegment(env, 'staging')}/${day}/${safeSegment(fileName, 'video.mp4')}`;
}

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024; // 50 MB

function isSafeHttpUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ''));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export async function uploadMediaFile({
  filePath,
  key,
  contentType = 'video/mp4',
  uploadUrl,
  secret,
  ttlDays = 30,
  timeoutMs = 30_000,
  fetchImpl = fetch,
}) {
  if (!uploadUrl || !secret) {
    return { ok: false, error: 'Missing QA_MEDIA_URL or QA_MEDIA_SECRET' };
  }
  if (!isSafeHttpUrl(uploadUrl)) {
    return { ok: false, error: `Invalid QA_MEDIA_URL protocol: ${uploadUrl}` };
  }
  const base = String(uploadUrl).replace(/\/$/, '');
  const encodedKey = String(key)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const ttlSeconds = Math.max(300, Math.floor(Number(ttlDays || 30) * 86400));
  const endpoint = `${base}/upload/${encodedKey}?ttl=${ttlSeconds}`;

  try {
    const st = await fs.stat(filePath);
    if (st.size <= 0) {
      return { ok: false, error: 'Refusing to upload empty media file' };
    }
    if (st.size > MAX_UPLOAD_BYTES) {
      return { ok: false, error: `Media file exceeds ${MAX_UPLOAD_BYTES} bytes (${st.size})` };
    }
    const buf = await fs.readFile(filePath);
    const res = await fetchImpl(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': contentType,
      },
      body: buf,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    if (!res.ok || !data?.ok || !data?.url) {
      return {
        ok: false,
        error: data?.error || `HTTP ${res.status}: ${text.slice(0, 180)}`,
      };
    }
    if (!isSafeHttpUrl(data.url)) {
      return { ok: false, error: `Rejected unsafe remote media URL protocol: ${data.url}` };
    }
    return {
      ok: true,
      key: data.key || key,
      url: data.url,
      expiresAt: data.expiresAt || null,
      size: data.size || buf.byteLength,
      contentType: data.contentType || contentType,
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}
