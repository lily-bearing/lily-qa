import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORBIDDEN_MINDMAP_SKILL_NAME } from './constants.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const CURATED_QASKILLS = Object.freeze([
  'playwright-e2e',
  'playwright-api',
  'negative-test-generator',
  'boundary-value-generator',
  'state-machine-test-generator',
  'flaky-test-doctor',
]);

const LEADING_FRONTMATTER_RE = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/;

/**
 * Strip ONLY a leading YAML frontmatter block anchored at line 0,
 * preserving any horizontal rules (`---`) inside the Markdown body.
 */
export function stripFrontmatter(markdown) {
  return String(markdown ?? '').replace(LEADING_FRONTMATTER_RE, '').trimStart();
}

export function sha256Hex(content) {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

export async function verifyReferencesManifest(lilyRoot = path.resolve(__dirname, '..')) {
  const refsDir = path.join(lilyRoot, 'references');
  const upstreamPath = path.join(refsDir, 'UPSTREAM.json');
  const upstream = JSON.parse(await fs.readFile(upstreamPath, 'utf8'));
  const issues = [];

  for (const slug of CURATED_QASKILLS) {
    const rel = path.join('qaskills', `${slug}.md`);
    const abs = path.join(refsDir, rel);
    try {
      const content = await fs.readFile(abs, 'utf8');
      if (LEADING_FRONTMATTER_RE.test(content)) {
        issues.push(`FRONTMATTER_PRESENT: ${rel}`);
      }
      if (content.includes(FORBIDDEN_MINDMAP_SKILL_NAME)) {
        issues.push(`FORBIDDEN_REF: ${rel}`);
      }
      const record = upstream.sources?.[slug];
      if (!record) {
        issues.push(`MISSING_UPSTREAM_RECORD: ${slug}`);
      } else if (record.sha256 && record.sha256 !== sha256Hex(content)) {
        issues.push(`SHA256_MISMATCH: ${slug}`);
      }
    } catch {
      issues.push(`MISSING_FILE: ${rel}`);
    }
  }

  return {
    ok: issues.length === 0,
    upstreamPath,
    checkedCount: CURATED_QASKILLS.length,
    issues,
  };
}

export async function syncCuratedQaskills({
  lilyRoot = path.resolve(__dirname, '..'),
  apply = false,
  apiBase = 'https://qaskills.sh/api/skills',
  fetcher = globalThis.fetch,
} = {}) {
  if (!apply) {
    return verifyReferencesManifest(lilyRoot);
  }
  const refsDir = path.join(lilyRoot, 'references');
  const qaDir = path.join(refsDir, 'qaskills');
  const upstreamPath = path.join(refsDir, 'UPSTREAM.json');
  const upstream = JSON.parse(await fs.readFile(upstreamPath, 'utf8'));
  await fs.mkdir(qaDir, { recursive: true });

  const updated = [];
  for (const slug of CURATED_QASKILLS) {
    const url = `${apiBase}/${slug}`;
    const res = await fetcher(url);
    if (!res.ok) {
      throw new Error(`SYNC_FETCH_FAILED: ${url} -> HTTP ${res.status}`);
    }
    const payload = await res.json();
    const rawBody = payload.content || payload.markdown || payload.body || '';
    if (!rawBody) throw new Error(`SYNC_EMPTY_CONTENT: ${slug}`);
    const cleaned = `${stripFrontmatter(rawBody).trim()}\n`;
    if (Buffer.byteLength(cleaned, 'utf8') > 16384) {
      throw new Error(`SYNC_SIZE_EXCEEDED: ${slug} exceeds 16KB budget`);
    }
    const dest = path.join(qaDir, `${slug}.md`);
    await fs.writeFile(dest, cleaned, 'utf8');
    upstream.sources = upstream.sources || {};
    upstream.sources[slug] = {
      source: url,
      license: 'MIT',
      file: `qaskills/${slug}.md`,
      syncedAt: new Date().toISOString().slice(0, 10),
      sha256: sha256Hex(cleaned),
    };
    updated.push(slug);
  }

  upstream.updatedAt = new Date().toISOString().slice(0, 10);
  await fs.writeFile(upstreamPath, `${JSON.stringify(upstream, null, 2)}\n`, 'utf8');
  return { ok: true, updated, upstreamPath };
}
