import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildQaReport, extractPlaywrightResults } from '../src/report/index.mjs';
import { suggestSeverity } from '../src/report/fingerprint.mjs';
import { evaluateViewportSnapshot } from '../src/responsive-audit.mjs';
import { inspectSpecSource } from '../src/verify-spec.mjs';
import { getGitDiffFiles } from '../src/impact.mjs';
import { scaffoldSuite } from '../src/scaffold.mjs';
import cfMediaWorker from '../templates/cf-qa-media-worker/src/index.js';

test('REG-P0-1 & P1-1/2/5/6: XSS protocol block, R2 <source> priority, content-hash keys, 5000ms non-P0, status normalization', async () => {
  // P1-5: 5000ms Playwright timeout MUST NOT trigger P0 via loose /500/ match
  assert.equal(suggestSeverity({ suggestedCategory: 'flaky_test', message: 'Timed out 5000ms waiting for locator' }), 'P2');
  assert.equal(suggestSeverity({ suggestedCategory: 'flaky_test', message: 'HTTP 500 Internal Server Error on /api/x' }), 'P0');

  // P1-6: expected & flaky normalize to passed
  const extracted = extractPlaywrightResults({
    suites: [
      {
        title: 's',
        specs: [
          { title: 't1', tests: [{ status: 'expected', results: [] }] },
          { title: 't2', tests: [{ status: 'flaky', results: [] }] },
          { title: 't3', tests: [{ status: 'unexpected', results: [] }] },
        ],
      },
    ],
  });
  assert.deepEqual(
    extracted.map((t) => t.status),
    ['passed', 'passed', 'failed'],
  );

  // P0-1: javascript: URI in nonexistent attachment or crafted remote server URL MUST NEVER render into href/src
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-sec-'));
  try {
    const mp4Path = path.join(outDir, 'sample.mp4');
    await fs.writeFile(mp4Path, Buffer.from('mp4-payload-v1'));

    const maliciousFetch = async () =>
      new Response(JSON.stringify({ ok: true, key: 'qa-videos/x.mp4', url: 'javascript:alert(document.domain)' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    const xssRes = await buildQaReport({
      input: {
        tests: [
          {
            title: 'xss probe',
            status: 'failed',
            message: 'Boom',
            attachments: [
              { name: 'video', contentType: 'video/mp4', path: 'javascript:alert(1)' },
              { name: 'video', contentType: 'video/mp4', path: mp4Path },
            ],
          },
        ],
      },
      outDir: path.join(outDir, 'xss-report'),
      uploadMedia: 'failed',
      mediaUploadUrl: 'https://qa-media.example.com',
      mediaUploadSecret: 'sec',
      mediaFetch: maliciousFetch,
    });
    assert.equal(xssRes.mediaUpload.uploadedCount, 0);
    assert.equal(xssRes.mediaUpload.errorCount, 1);
    const xssHtml = await fs.readFile(xssRes.htmlPath, 'utf8');
    assert.equal(xssHtml.includes('href="javascript:'), false);
    assert.equal(xssHtml.includes('src="javascript:'), false);

    // P1-1 & P1-2: Two different payloads at the SAME local path produce distinct content-hash R2 keys,
    // and rendered <video> lists R2 <source> BEFORE local fallback
    const keys = [];
    const okFetch = async (url) => {
      const key = new URL(url).pathname.replace(/^\/upload\//, '');
      keys.push(key);
      return new Response(
        JSON.stringify({ ok: true, key, url: `https://qa-media.example.com/v/${key}?exp=9999999999&sig=abc` }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const run1 = await buildQaReport({
      input: { tests: [{ title: 'bug', status: 'failed', message: 'fail', attachments: [{ name: 'video', contentType: 'video/mp4', path: mp4Path }] }] },
      outDir: path.join(outDir, 'r1'),
      uploadMedia: 'failed',
      mediaUploadUrl: 'https://qa-media.example.com',
      mediaUploadSecret: 'sec',
      mediaFetch: okFetch,
    });
    await fs.writeFile(mp4Path, Buffer.from('mp4-payload-v2-different'));
    await buildQaReport({
      input: { tests: [{ title: 'bug', status: 'failed', message: 'fail', attachments: [{ name: 'video', contentType: 'video/mp4', path: mp4Path }] }] },
      outDir: path.join(outDir, 'r2'),
      uploadMedia: 'failed',
      mediaUploadUrl: 'https://qa-media.example.com',
      mediaUploadSecret: 'sec',
      mediaFetch: okFetch,
    });
    assert.equal(keys.length, 2);
    assert.notEqual(keys[0], keys[1], 'Different file contents at same path must produce distinct R2 keys');

    const r1Html = await fs.readFile(run1.htmlPath, 'utf8');
    const r2Pos = r1Html.indexOf(`<source src="https://qa-media.example.com/v/${keys[0]}`);
    const localPos = r1Html.indexOf('<source src="media/');
    assert.ok(r2Pos > 0 && localPos > r2Pos, 'Remote R2 <source> must precede local fallback <source>');
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('REG-P1-4: cf-qa-media-worker rejects invalid ttl/encoding, enforces nosniff & zip attachment, supports separate signing secret', async () => {
  const store = new Map();
  const bucket = {
    async put(key, bytes, opts = {}) {
      store.set(key, { bytes: new Uint8Array(bytes), httpMetadata: opts.httpMetadata || {} });
    },
    async head(key) {
      const it = store.get(key);
      if (!it) return null;
      return {
        size: it.bytes.byteLength,
        httpEtag: '"e"',
        writeHttpMetadata(h) {
          if (it.httpMetadata.contentType) h.set('content-type', it.httpMetadata.contentType);
        },
      };
    },
    async get(key) {
      const it = store.get(key);
      if (!it) return null;
      return {
        size: it.bytes.byteLength,
        httpEtag: '"e"',
        body: it.bytes,
        writeHttpMetadata(h) {
          if (it.httpMetadata.contentType) h.set('content-type', it.httpMetadata.contentType);
        },
      };
    },
  };
  const env = {
    QA_MEDIA_BUCKET: bucket,
    QA_MEDIA_SECRET: 'upload-secret-1',
    QA_MEDIA_SIGNING_SECRET: 'signing-secret-2',
    QA_MEDIA_PREFIX: 'qa-videos',
  };

  // Invalid ttl -> 400 (not 500)
  const badTtl = await cfMediaWorker.fetch(
    new Request('https://qa-media.example.com/upload/qa-videos/a.mp4?ttl=abc', {
      method: 'PUT',
      headers: { Authorization: 'Bearer upload-secret-1', 'Content-Type': 'video/mp4' },
      body: new Uint8Array([1, 2, 3]),
    }),
    env,
  );
  assert.equal(badTtl.status, 400);

  // Malformed percent encoding -> 400 fail-closed
  const badEnc = await cfMediaWorker.fetch(
    new Request('https://qa-media.example.com/upload/%E0%A4%A.mp4', {
      method: 'PUT',
      headers: { Authorization: 'Bearer upload-secret-1', 'Content-Type': 'video/mp4' },
      body: new Uint8Array([1, 2, 3]),
    }),
    env,
  );
  assert.equal(badEnc.status, 400);

  // Zip gets attachment + nosniff
  const upZip = await cfMediaWorker.fetch(
    new Request('https://qa-media.example.com/upload/qa-videos/trace.zip', {
      method: 'PUT',
      headers: { Authorization: 'Bearer upload-secret-1', 'Content-Type': 'application/zip' },
      body: new Uint8Array([0x50, 0x4b, 0x03, 0x04]),
    }),
    env,
  );
  assert.equal(upZip.status, 200);
  const upJson = await upZip.json();
  const getZip = await cfMediaWorker.fetch(new Request(upJson.url), env);
  assert.equal(getZip.status, 200);
  assert.equal(getZip.headers.get('content-disposition'), 'attachment');
  assert.equal(getZip.headers.get('x-content-type-options'), 'nosniff');
});

test('REG-P1-8/9/10/11: responsive nested DOM & mobile viewport meta, scaffold storageState/domain app, verify-spec glob strings, impact git ref guard', async () => {
  // P1-8: nested header > h1 > a does NOT false-positive TEXT_OVERLAP; missing mobile viewport meta IS caught
  const nestedOk = evaluateViewportSnapshot({
    viewportWidth: 390,
    expectedViewportWidth: 390,
    viewportHeight: 844,
    isMobile: true,
    docScrollWidth: 390,
    dialogs: [],
    actions: [],
    boxes: [
      { id: 'el-0', path: 'header[0]>h1[0]', label: 'Logo', x: 10, y: 10, width: 100, height: 30 },
      { id: 'el-1', path: 'header[0]>h1[0]>a[0]', label: 'Logo', x: 10, y: 10, width: 100, height: 30 },
    ],
  });
  assert.equal(nestedOk.ok, true);

  const missingMeta = evaluateViewportSnapshot({
    viewportWidth: 980,
    expectedViewportWidth: 390,
    viewportHeight: 844,
    isMobile: true,
    docScrollWidth: 980,
  });
  assert.equal(missingMeta.errors.some((e) => e.type === 'MISSING_MOBILE_VIEWPORT_META'), true);

  // P1-10: two page.route('**/api/*', ...) strings must NOT be corrupted by stripComments; expect.soft recognized; test.skip(true) blocked
  const globSpec = `
    // Value: protects=api routes; fails_when=route broken; why_new=reg
    import { test, expect } from '@playwright/test';
    test('handles two glob routes', async ({ page }) => {
      await page.route('**/api/*', (r) => r.continue());
      await page.route('**/static/*', (r) => r.continue());
      await expect.soft(page.getByRole('heading')).toBeVisible();
    });
  `;
  const globRes = inspectSpecSource(globSpec, 'glob.spec.ts');
  assert.equal(globRes.ok, true, `Unexpected errors: ${JSON.stringify(globRes.errors)}`);

  const skipTitleRes = inspectSpecSource(`
    import { test, expect } from '@playwright/test';
    test.skip('unconditionally skipped', async () => { expect(1).toBe(2); });
  `, 'skip.spec.ts');
  assert.equal(skipTitleRes.errors.some((e) => e.code === 'FORBIDDEN_ONLY_OR_SKIP'), true);
  const condSkipRes = inspectSpecSource(`
    import { test, expect } from '@playwright/test';
    test('conditional', async () => { if (rows === 0) test.skip(true, 'no rows'); expect(1).toBe(2); });
  `, 'cond-skip.spec.ts');
  assert.equal(condSkipRes.ok, true);
  assert.equal(condSkipRes.warnings.some((w) => w.code === 'CONDITIONAL_SKIP_GUARD'), true);

  // P1-11: dash-prefixed git ref rejected
  assert.throws(() => getGitDiffFiles(process.cwd(), '--output=/tmp/pwn'), /INVALID_GIT_REF/);

  // P1-9 & P2-4: domain-named app allowed, storageState wired in playwright.config.ts, responsive-audit.mjs synced
  const tmpSuite = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-domain-'));
  try {
    const sc = await scaffoldSuite({ outDir: tmpSuite, app: 'ops.lilybearing.com', profile: 'admin', repos: ['lily-ops', 'lily-search-service'] });
    assert.equal(sc.ok, true);
    const pwCfg = await fs.readFile(path.join(tmpSuite, 'playwright.config.ts'), 'utf8');
    assert.equal(pwCfg.includes("storageState: 'artifacts/.auth/ops.lilybearing.com.json'"), true);
    assert.equal(fsSync.existsSync(path.join(tmpSuite, 'shared', 'responsive-audit.mjs')), true);
    assert.equal(fsSync.existsSync(path.join(tmpSuite, 'shared', 'qa-visual-hud.mjs')), true);
  } finally {
    await fs.rm(tmpSuite, { recursive: true, force: true });
  }

  // Live patrol regression: Cloudflare passive bot telemetry POST allowed while business write POST remains blocked
  const { evaluateReadonlyRequest } = await import('../src/main-site/guard.mjs');
  const cfPost = evaluateReadonlyRequest({
    env: 'prod',
    method: 'POST',
    url: 'https://www.lily-bearing.com/cdn-cgi/challenge-platform/h/g/precursor/abc',
  });
  assert.equal(cfPost.allowed, true);
  const bizPost = evaluateReadonlyRequest({
    env: 'prod',
    method: 'POST',
    url: 'https://www.lily-bearing.com/Pemail/submit',
  });
  assert.equal(bizPost.allowed, false);

  // HubSpot analytics intercepted while hsforms.net GET form script passes through
  const { matchTrackingEndpoint } = await import('../src/main-site/tracking.mjs');
  assert.equal(matchTrackingEndpoint('https://js.hs-analytics.net/analytics/123.js'), 'hubspot');
  assert.equal(matchTrackingEndpoint('https://js.hsforms.net/forms/embed/v2.js'), null);
});
