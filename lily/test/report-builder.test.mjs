import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildQaReport, buildRemoteMediaKey, suggestFailureCategory } from '../src/report/index.mjs';
import cfMediaWorker from '../templates/cf-qa-media-worker/src/index.js';

test('AC-07: zero-LLM report builder deduplicates 19 failures, preserves route 404 as code_bug, escapes </script>, and links mindmap', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-report-'));
  try {
    const tests = [];
    // 14 duplicate TypeError failures across different SKUs/ports/query strings -> MUST collapse into 1 fingerprint
    for (let i = 1; i <= 14; i++) {
      tests.push({
        title: `pdp renders SKU 620500${i}`,
        file: 'suites/main-site/pdp/detail.spec.ts',
        status: 'failed',
        url: `https://www.lily-bearing.com/products/620500${i}`,
        message: `TypeError: Cannot read properties of undefined (reading 'schemaMap') at http://127.0.0.1:${3000 + i}/p?ts=17932669${i} </script><img onerror=alert(1)>`,
        stack: 'TypeError: schemaMap\n' + 'at renderDetail (detail.js:42:11)\n'.repeat(30),
      });
    }
    // 3 fake-200 broken images -> 1 legacy_data fingerprint
    for (let i = 1; i <= 3; i++) {
      tests.push({
        title: `image check ${i}`,
        file: 'suites/main-site/pdp/media.spec.ts',
        status: 'failed',
        url: `https://www.lily-bearing.com/products/img-${i}`,
        message: `FAKE_200_BROKEN_IMAGE: naturalWidth === 0 for /img/p${10000 + i}.jpg`,
      });
    }
    // 2 page route 404 failures -> MUST classify as code_bug (NOT legacy_data!)
    tests.push(
      {
        title: 'route /category/new-line returns 200',
        file: 'suites/main-site/category/list.spec.ts',
        status: 'failed',
        url: 'https://www.lily-bearing.com/category/new-line',
        message: 'Expected HTTP 200 but received 404 on page route',
      },
      {
        title: 'route /category/new-line-2 returns 200',
        file: 'suites/main-site/category/list.spec.ts',
        status: 'failed',
        url: 'https://www.lily-bearing.com/category/new-line-2',
        message: 'Expected HTTP 200 but received 404 on page route',
      },
    );
    // 10 passing tests
    for (let i = 1; i <= 10; i++) {
      tests.push({ title: `pass ${i}`, status: 'passed' });
    }

    assert.equal(suggestFailureCategory({ message: 'Expected HTTP 200 but received 404 on page route' }), 'code_bug');
    assert.equal(suggestFailureCategory({ message: 'FAKE_200_BROKEN_IMAGE naturalWidth=0' }), 'legacy_data');

    const mindmapInput = {
      type: 'mindmap',
      title: '报告联动脑图',
      root: {
        id: 'r',
        label: '主站巡检',
        children: [
          { id: 'b1', label: 'PDP 详情页', priority: 'P0', status: 'fail' },
          { id: 'b2', label: '分类列表页', priority: 'P1', status: 'pass' },
        ],
      },
    };

    const res = await buildQaReport({
      input: { tests },
      outDir,
      app: 'main-site',
      env: 'prod',
      branch: 'main',
      commit: 'a3f91c2',
      dimensionsInput: {
        totalCategories: 2,
        newSchemaCount: 1,
        totalAnomalies: 0,
        newSchemas: [{ slug: 'crossed-roller', schemaHash: 'sh_new123', skuCount: 126 }],
        categories: [
          { slug: 'deep-groove', name: 'Deep Groove', skuCount: 42810, schemaHash: 'sh_9a4f2c', anomalyCount: 0, status: 'PASS' },
          { slug: 'crossed-roller', name: 'Crossed Roller', skuCount: 126, schemaHash: 'sh_new123', anomalyCount: 0, status: 'NEW' },
        ],
      },
      mindmapInput,
      mindmapPng: true,
    });

    assert.equal(res.ok, true);
    assert.equal(res.summary.rawFailureCount, 19);
    assert.equal(res.summary.uniqueFingerprintCount, 3);

    const html = await fs.readFile(res.htmlPath, 'utf8');
    assert.equal(html.includes('--navy:#0f2942'), true);
    assert.equal(html.includes('href="mindmap.html"'), true);
    assert.equal(fsSync.existsSync(path.join(outDir, 'mindmap.html')), true);
    assert.equal(fsSync.existsSync(path.join(outDir, 'mindmap.png')), true);

    // Embedded #qa-report-data JSON must parse cleanly even with </script> in failure message
    const m = /<script type="application\/json" id="qa-report-data">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(m, 'Missing #qa-report-data script');
    const embedded = JSON.parse(m[1]);
    assert.equal(embedded.meta.zeroLlm, true);
    assert.equal(embedded.summary.rawFailureCount, 19);
    assert.equal(embedded.fingerprints.length, 3);

    // Triage summary must truncate stack <= 400 chars
    const triage = JSON.parse(await fs.readFile(res.triagePath, 'utf8'));
    assert.equal(triage.topFingerprints.length, 3);
    assert.ok(triage.topFingerprints[0].stackExcerpt.length <= 400);

    // P1-6: Empty 0-test run MUST NOT report PASS 100%
    const emptyDir = path.join(outDir, 'empty');
    const emptyRes = await buildQaReport({ input: { suites: [] }, outDir: emptyDir, app: 'main-site', env: 'prod' });
    assert.equal(emptyRes.summary.passRate, null);
    const emptyHtml = await fs.readFile(emptyRes.htmlPath, 'utf8');
    assert.equal(emptyHtml.includes('class="badge badge-p1">NO TESTS (0)</span>'), true);
    assert.equal(emptyHtml.includes('class="badge badge-ok"'), false);

    // Nested Playwright JSON suites structure extraction
    const nestedDir = path.join(outDir, 'nested');
    const nestedRes = await buildQaReport({
      input: {
        suites: [
          {
            title: 'pdp.spec.ts',
            specs: [{ title: 'loads', tests: [{ status: 'unexpected', results: [] }] }],
          },
        ],
      },
      outDir: nestedDir,
    });
    assert.equal(nestedRes.summary.failed, 1);

    // Video attachment staging + <video controls> embedding in HTML report & triage summary
    const videoSrc = path.join(outDir, 'sample-failure.webm');
    await fs.writeFile(videoSrc, Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x00, 0x01]));
    const videoReportDir = path.join(outDir, 'with-video');
    const videoRes = await buildQaReport({
      input: {
        suites: [
          {
            title: 'staging-ops',
            specs: [
              {
                title: 'async publish fails',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        duration: 420,
                        error: { message: 'Expected terminal status SUCCESS, got FAILED' },
                        attachments: [{ name: 'video', contentType: 'video/webm', path: videoSrc }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      outDir: videoReportDir,
      app: 'staging-ops',
      env: 'staging',
    });
    const videoHtml = await fs.readFile(videoRes.htmlPath, 'utf8');
    const videoTriage = JSON.parse(await fs.readFile(videoRes.triagePath, 'utf8'));
    assert.equal(videoTriage.recordingCount, 1);
    assert.equal(videoTriage.topFingerprints[0].videos.length, 1);
    assert.equal(videoHtml.includes('<video controls'), true);
    assert.equal(videoHtml.includes('id="qa-video-lightbox"'), true);
    assert.equal(videoHtml.includes('data-open-lightbox'), true);
    assert.equal(videoHtml.includes('新窗口真全屏'), true);
    assert.equal(fsSync.existsSync(path.join(videoReportDir, videoTriage.topFingerprints[0].videos[0])), true);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('AC-08: Cloudflare R2 media worker jails prefix, signs URLs, serves 206 Range, and integrates with buildQaReport Bug markdown', async () => {
  const store = new Map();
  const mockBucket = {
    async put(key, body, opts = {}) {
      const bytes = new Uint8Array(body);
      store.set(key, { bytes, httpMetadata: opts.httpMetadata || {}, customMetadata: opts.customMetadata || {} });
    },
    async head(key) {
      const item = store.get(key);
      if (!item) return null;
      return {
        size: item.bytes.byteLength,
        httpEtag: '"etag-mock"',
        writeHttpMetadata(headers) {
          if (item.httpMetadata.contentType) headers.set('content-type', item.httpMetadata.contentType);
          if (item.httpMetadata.contentDisposition) headers.set('content-disposition', item.httpMetadata.contentDisposition);
        },
      };
    },
    async get(key, opts = {}) {
      const item = store.get(key);
      if (!item) return null;
      const slice = opts.range
        ? item.bytes.slice(opts.range.offset, opts.range.offset + opts.range.length)
        : item.bytes;
      return {
        size: item.bytes.byteLength,
        body: slice,
      };
    },
  };

  const env = {
    QA_MEDIA_BUCKET: mockBucket,
    QA_MEDIA_SECRET: 'unit-test-media-secret-xyz',
    QA_MEDIA_PREFIX: 'qa-videos',
    PUBLIC_BASE_URL: 'https://qa-media.lilybearing.com',
  };

  // Health & unauthorized & traversal guards
  const healthRes = await cfMediaWorker.fetch(new Request('https://qa-media.lilybearing.com/health'), env);
  assert.equal(healthRes.status, 200);
  const unauthRes = await cfMediaWorker.fetch(
    new Request('https://qa-media.lilybearing.com/upload/qa-videos/a.mp4', { method: 'PUT', body: new Uint8Array([1, 2, 3]) }),
    env,
  );
  assert.equal(unauthRes.status, 401);
  const traversalRes = await cfMediaWorker.fetch(
    new Request('https://qa-media.lilybearing.com/upload/..%2Fsecret.mp4', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${env.QA_MEDIA_SECRET}`, 'Content-Type': 'video/mp4' },
      body: new Uint8Array([1, 2, 3]),
    }),
    env,
  );
  assert.equal(traversalRes.status, 400);

  // Wire buildQaReport -> cfMediaWorker via mediaFetch (only failed video uploaded when mode='failed')
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-r2-'));
  try {
    const failedMp4 = path.join(outDir, 'fail.mp4');
    const passedMp4 = path.join(outDir, 'pass.mp4');
    await fs.writeFile(failedMp4, Buffer.from('0123456789abcdef'));
    await fs.writeFile(passedMp4, Buffer.from('passed-video-bytes'));

    const mediaFetch = (url, init) => cfMediaWorker.fetch(new Request(url, init), env);
    const res = await buildQaReport({
      input: {
        suites: [
          {
            title: 'staging-ops',
            specs: [
              {
                title: 'search fails',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        error: { message: 'Expected 200 on /search/synonyms' },
                        attachments: [{ name: 'video', contentType: 'video/mp4', path: failedMp4 }],
                      },
                    ],
                  },
                ],
              },
              {
                title: 'product passes',
                tests: [
                  {
                    status: 'expected',
                    results: [
                      {
                        status: 'passed',
                        attachments: [{ name: 'video', contentType: 'video/mp4', path: passedMp4 }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      outDir: path.join(outDir, 'report'),
      app: 'staging-ops',
      env: 'staging',
      uploadMedia: 'failed',
      mediaUploadUrl: 'https://qa-media.lilybearing.com',
      mediaUploadSecret: env.QA_MEDIA_SECRET,
      mediaFetch,
    });

    assert.equal(res.mediaUpload.mode, 'failed');
    assert.equal(res.mediaUpload.uploadedCount, 1);
    assert.equal(res.mediaUpload.errorCount, 0);

    // Verify stored key is jailed inside qa-videos/staging-ops/staging/<YYYY-MM-DD>/...
    const keys = [...store.keys()];
    assert.equal(keys.length, 1);
    assert.match(keys[0], /^qa-videos\/staging-ops\/staging\/\d{4}-\d{2}-\d{2}\//);

    const triage = JSON.parse(await fs.readFile(res.triagePath, 'utf8'));
    const signedUrl = triage.topFingerprints[0].remoteVideos[0].url;
    assert.ok(signedUrl.startsWith('https://qa-media.lilybearing.com/v/qa-videos/'));

    // Verify HTML embeds copy-bug button & R2 playback link
    const html = await fs.readFile(res.htmlPath, 'utf8');
    assert.equal(html.includes('复制 Meegle Bug 文案'), true);
    assert.equal(html.includes('打开 R2 在线录屏'), true);
    assert.equal(html.includes(signedUrl.replaceAll('&', '&amp;')), true);

    // Verify signed URL serves 206 Partial Content for HTTP Range playback and rejects tampered sig
    const rangeRes = await cfMediaWorker.fetch(new Request(signedUrl, { headers: { Range: 'bytes=0-3' } }), env);
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-3/16');
    assert.equal(rangeRes.headers.get('content-disposition'), 'inline');
    assert.equal(rangeRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    assert.equal(await rangeRes.text(), '0123');

    const badSigRes = await cfMediaWorker.fetch(new Request(`${signedUrl}0`), env);
    assert.equal(badSigRes.status, 403);

    // Key builder sanity
    assert.match(buildRemoteMediaKey({ prefix: '/qa-videos/', app: 'My App', env: 'staging', fileName: 'a.mp4' }), /^qa-videos\/my-app\/staging\/\d{4}-\d{2}-\d{2}\/a\.mp4$/);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('AC-10: structured reproSteps (QA_STEP + 404 fallback) render in HTML, Meegle Bug copy, AI packet, and triage-summary.json', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-repro-'));
  try {
    const res = await buildQaReport({
      input: {
        suites: [
          {
            title: '2. 多语言首页巡检',
            file: 'suites/www.lily-bearing.com/patrol/navigation-and-i18n.spec.ts',
            specs: [
              {
                title: 'I18N-404-ZH-CN',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        stdout: [
                          { text: '[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/zh-cn/","status":200}\n' },
                          { text: '[QA_STEP] {"action":"click","label":"精密旋转台","target":"/zh-cn/product/applications/yrt-rotary-table-bearings/","toUrl":"https://www.lily-bearing.com/zh-cn/product/applications/yrt-rotary-table-bearings/","status":404}\n' },
                        ],
                        error: { message: 'zh-cn 首页发现 404 死链' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      outDir,
      app: 'www.lily-bearing.com',
      env: 'prod',
      uploadMedia: 'none',
    });

    const triage = JSON.parse(await fs.readFile(res.triagePath, 'utf8'));
    const fp = triage.topFingerprints[0];
    assert.equal(fp.reproSteps.length, 2);
    assert.equal(fp.reproSteps[1].action, 'click');
    assert.equal(fp.reproSteps[1].label, '精密旋转台');
    assert.equal(fp.reproSteps[1].status, 404);
    assert.equal(fp.sampleUrls.includes('https://www.lily-bearing.com/zh-cn/product/applications/yrt-rotary-table-bearings/'), true);

    const html = await fs.readFile(res.htmlPath, 'utf8');
    assert.equal(html.includes('复现步骤与操作轨迹'), true);
    assert.equal(html.includes('精密旋转台'), true);
    assert.equal(html.includes('复现步骤（含点击文案与路由）'), true);
    assert.equal(html.includes('"reproSteps"'), true);

    // Verify P0 vs P1 severity split: 404 dead link = P0, layout overflow & brokenImgs = P1
    assert.equal(fp.severity, 'P0');
    const p1Res = await buildQaReport({
      input: {
        tests: [
          { title: 'FLT-01', status: 'failed', message: 'PAGE_HORIZONTAL_OVERFLOW scrollWidth=1220px > viewport=1200px' },
          { title: 'PAGE-LP', status: 'failed', message: '/thank-you/ -> brokenImgs(1): img#big-logo(alt="Logo", src="")' },
        ],
      },
      outDir: path.join(outDir, 'p1-check'),
      app: 'www.lily-bearing.com',
      env: 'prod',
      uploadMedia: 'none',
    });
    assert.equal(p1Res.summary.p0Count, 0);
    assert.equal(p1Res.summary.p1Count, 2);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('Human-facing HTML report strips .spec.ts prefixes, runner tags, and <NUM> placeholders while keeping dev details collapsed', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-human-report-'));
  try {
    const res = await buildQaReport({
      input: {
        suites: [
          {
            title: 'suites/www.lily-bearing.com/patrol/fp11-13-series-skf-lp.spec.ts',
            file: 'suites/www.lily-bearing.com/patrol/fp11-13-series-skf-lp.spec.ts',
            suites: [
              {
                title: 'FP-11 角接触轴承系列营销页与实时筛选',
                specs: [
                  {
                    title: '[FP-11.I01] 角接触系列页 /series/angular/7308/ 实时筛选触发 /filter/ @core',
                    file: 'suites/www.lily-bearing.com/patrol/fp11-13-series-skf-lp.spec.ts',
                    tests: [
                      {
                        status: 'unexpected',
                        results: [
                          {
                            status: 'timedOut',
                            duration: 60000,
                            error: { message: 'Test timeout of 60000ms exceeded.' },
                          },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      outDir,
      app: 'www.lily-bearing.com',
      env: 'prod',
      uploadMedia: 'none',
    });

    const html = await fs.readFile(res.htmlPath, 'utf8');
    // Headline must be clean Chinese test title without .spec.ts or @core
    assert.match(html, /<h3 class="fp-title">FP-11 角接触轴承系列营销页与实时筛选 › \[FP-11\.I01\] 角接触系列页 \/series\/angular\/7308\/ 实时筛选触发 \/filter\/<\/h3>/);
    // Diagnosis card must display human-readable 3-row diagnosis with real 60s / 60000ms, never <NUM>
    assert.equal(html.includes('<div class="fp-diag">'), true);
    assert.equal(html.includes('执行超时：等待页面或交互响应超过 60 秒（60000ms）'), true);
    assert.equal(html.includes('Test timeout of &lt;NUM&gt;ms exceeded.'), false);
    // Top badge row must NOT expose raw .spec.ts filename or fp_ hash badge
    assert.equal(html.includes('class="fp-file"'), false);
    assert.equal(html.includes('class="fp-id"'), false);
    // Ledger row title must also strip .spec.ts prefix and show Chinese status label
    assert.match(html, /<div class="row-title">FP-11 角接触轴承系列营销页与实时筛选 › \[FP-11\.I01\] 角接触系列页 \/series\/angular\/7308\/ 实时筛选触发 \/filter\/<\/div>/);
    assert.match(html, /<span class="status-txt failed">失败<\/span>/);
    // Collapsed dev details and #qa-report-data still retain full script path for engineering/AI triage
    assert.equal(html.includes('展开研发排查信息（脚本位置 / 指纹 / 原始堆栈）'), true);
    assert.equal(html.includes('脚本位置：suites/www.lily-bearing.com/patrol/fp11-13-series-skf-lp.spec.ts'), true);
    // Timeout should classify as flaky_test (P2), not code_bug (P0)
    const triage = JSON.parse(await fs.readFile(res.triagePath, 'utf8'));
    assert.equal(triage.topFingerprints[0].suggestedCategory, 'flaky_test');
    assert.equal(triage.topFingerprints[0].humanSummary.includes('60 秒'), true);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('Feature 997 AC-01~03: diagnosis card, P1 broken-img/soft-404 vs P0 auth/deadlink, reproStep merge & URL cleanup, XSS safety', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-997-'));
  try {
    const res = await buildQaReport({
      input: {
        suites: [
          {
            title: 'patrol/fp01.spec.ts',
            specs: [
              {
                // 1) Dead link with goto(301)->goto(404) before click + duplicate [404 LIST] + 2nd unclicked dead link
                title: '[FP-01.B01] 中文首页死链 @core',
                file: 'patrol/fp01.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        stdout: [
                          '[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/zh-cn/","status":200}\n',
                          '[FP-01.B01 404 LIST] [{"url":"https://www.lily-bearing.com/zh-cn/product/applications/yrt-rotary-table-bearings/","status":404,"text":"精密旋转台","area":"main"},{"url":"https://www.lily-bearing.com/zh-cn/dead-2/","status":404,"text":"坏链2","area":"footer"}]\n',
                          '[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/zh-cn/product/applications/yrt-rotary-table-bearings/","status":404}\n',
                          '[QA_STEP] {"action":"click","label":"精密旋转台","target":"/zh-cn/product/applications/yrt-rotary-table-bearings/","fromUrl":"https://www.lily-bearing.com","toUrl":"https://www.lily-bearing.com/zh-cn/product/applications/yrt-rotary-table-bearings/","status":301}\n',
                        ],
                        error: {
                          message:
                            'Error: /zh-cn/ found 404/5xx links\n\nexpect(received).toEqual(expected)\n- Array []\n+ Array [\n+   Object { "status": 404, "text": "精密旋转台", "url": "https://www.lily-bearing.com/zh-cn/product/applications/yrt-rotary-table-bearings/" }\n+ ]',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                // 2) No-id broken image on EN root "/" with escaped quote trailing backslash
                title: '[FP-08.P01] 裂图分级与根路径保留 @form',
                file: 'patrol/fp08.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        stdout: ['[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/","status":200}\n'],
                        error: {
                          message:
                            'Error: expect(received).toEqual(expected)\n+ Array [\n+   "img(alt=\\"Logo\\", src=\\"\\", data-src=\\"https://www.lily-bearing.com/images/green.png\\")",\n+ ]',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                // 3) Soft 404 -> seo_perf P1
                title: '[FP-09.B01] 博客不存在标签软404 @core',
                file: 'patrol/fp09.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        error: {
                          message:
                            'Error: https://www.lily-bearing.com/resources/blog/tag/nonexistent-tag-qa 预期返回 HTTP 404，实际返回 HTTP 200\n\nExpected: 404\nReceived: 200',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                // 4) Security preview bypass returning 200 -> MUST stay code_bug P0 (NOT soft-404 P1)
                title: '[FP-09.S01] 博客草稿预览无鉴权拦截 @core',
                file: 'patrol/fp09.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        error: {
                          message:
                            'Error: https://www.lily-bearing.com/resources/blog/preview/secret 预期返回 HTTP 404，实际返回 HTTP 200 (无鉴权拦截失败)',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                // 5) Dirty template leak co-occurring with broken_img step -> MUST diagnose dirty template (NOT broken_img) + XSS escaped
                title: '[FP-05.P01] 模板泄漏不被裂图日志掩盖 @smoke',
                file: 'patrol/fp05.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        stdout: [
                          '[QA_STEP] {"action":"broken_img","url":"https://www.lily-bearing.com/products/6205/","label":"img#x","detail":"发现 1 张裂图"}\n',
                        ],
                        error: {
                          message:
                            'Error: 页面存在脏字 ["unparsed_template"] <img src=x onerror=alert(1)>',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                // 6) String-array dead links (FP-02.B01 format)
                title: '[FP-02.B01] 导航死链字符串数组格式 @core',
                file: 'patrol/fp02.spec.ts',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        error: {
                          message:
                            'Error: expect(received).toEqual(expected)\n+ Array [\n+   "404 https://www.lily-bearing.com/broken-nav/",\n+ ]',
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      outDir,
      app: 'www.lily-bearing.com',
      env: 'prod',
      uploadMedia: 'none',
    });

    const triage = JSON.parse(await fs.readFile(res.triagePath, 'utf8'));
    const byTitle = (kw) => triage.topFingerprints.find((f) => f.title.includes(kw));

    // 1) Dead link: merged goto+click (keeping status 404 from goto over 301), deduped 1st link, kept 2nd link, stripped bare origin
    const fpDead = byTitle('FP-01.B01');
    assert.equal(fpDead.severity, 'P0');
    assert.equal(fpDead.suggestedCategory, 'code_bug');
    assert.equal(fpDead.sampleUrls.includes('https://www.lily-bearing.com'), false);
    assert.equal(fpDead.reproSteps[0].action, 'goto');
    assert.equal(fpDead.reproSteps[1].action, 'click');
    assert.equal(fpDead.reproSteps[1].label, '精密旋转台');
    assert.equal(fpDead.reproSteps[1].status, 404);
    assert.equal(fpDead.reproSteps.filter((s) => s.toUrl?.includes('yrt-rotary-table-bearings')).length, 1);
    assert.equal(fpDead.reproSteps.some((s) => s.toUrl?.includes('dead-2')), true);
    assert.equal(fpDead.humanSummary.includes('精密旋转台'), true);

    // 2) No-id broken img: legacy_data P1, clean URL (no trailing backslash), preserved EN homepage "/"
    const fpImg = byTitle('FP-08.P01');
    assert.equal(fpImg.severity, 'P1');
    assert.equal(fpImg.suggestedCategory, 'legacy_data');
    assert.equal(fpImg.sampleUrls.includes('https://www.lily-bearing.com/'), true);
    assert.equal(fpImg.sampleUrls.some((u) => u.endsWith('\\')), false);
    assert.equal(fpImg.humanSummary.includes('无法加载'), true);

    // 3) Soft 404 -> seo_perf P1
    const fpSoft = byTitle('FP-09.B01');
    assert.equal(fpSoft.severity, 'P1');
    assert.equal(fpSoft.suggestedCategory, 'seo_perf');
    assert.equal(fpSoft.humanSummary.includes('实际返回 HTTP 200'), true);

    // 4) Security preview bypass -> MUST remain code_bug P0
    const fpSec = byTitle('FP-09.S01');
    assert.equal(fpSec.severity, 'P0');
    assert.equal(fpSec.suggestedCategory, 'code_bug');

    // 5) Dirty template leak NOT masked by broken_img step
    const fpDirty = byTitle('FP-05.P01');
    assert.equal(fpDirty.humanSummary.includes('模板'), true);
    assert.equal(fpDirty.humanSummary.includes('无法加载'), false);

    // 6) String-array dead link diagnosed cleanly
    const fpNavDead = byTitle('FP-02.B01');
    assert.equal(fpNavDead.humanSummary.includes('https://www.lily-bearing.com/broken-nav/'), true);

    // HTML XSS safety: raw <img src=x onerror=alert(1)> must be escaped, never injected
    const html = await fs.readFile(res.htmlPath, 'utf8');
    assert.equal(html.includes('<img src=x onerror=alert(1)>'), false);
    assert.equal(html.includes('&lt;img src=x onerror=alert(1)&gt;'), true);

    // Code Review Round 1 P1-1/P1-3/P2-1 regressions:
    // - img with "Preview" and "502" in filename MUST diagnose as broken image P1 (not 5xx or security)
    // - "404 https://.../products/502/" MUST diagnose as 404 dead link P0 (not 5xx)
    // - "404 https://.../blog/canonical-guide/" MUST stay code_bug P0 (not seo_perf P1)
    // - double-hop goto(301,/old)->goto(404,/new)->click(target=/old,toUrl=/new,status=301) + [404 LIST] /old merges cleanly
    // - relative path "/zh-cn/" deduped when "https://www.lily-bearing.com/zh-cn/" is present
    const crRes = await buildQaReport({
      input: {
        suites: [
          {
            title: 'patrol/cr.spec.ts',
            specs: [
              {
                title: '[CR-P1-1A] CAD Preview 裂图含 502 不误诊',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        error: {
                          message:
                            'Error: 页面 https://www.lily-bearing.com/products/502/ 发现 1 张裂图\n+ Array [ "img(alt=\\"CAD Preview\\", src=\\"\\", data-src=\\"https://img.lily-bearing.com/preview-502.png\\")" ]',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                title: '[CR-P1-1B] SKU 502 与 canonical 404 死链精准定级 P0',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        error: {
                          message:
                            'Error: expect(received).toEqual(expected)\n+ Array [ "404 https://www.lily-bearing.com/products/502/", "404 https://www.lily-bearing.com/blog/canonical-guide/" ]',
                        },
                      },
                    ],
                  },
                ],
              },
              {
                title: '[CR-P1-3] 双跳重定向链 goto(301)->goto(404)->click 归并去重',
                tests: [
                  {
                    status: 'unexpected',
                    results: [
                      {
                        status: 'failed',
                        stdout: [
                          '[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/zh-cn/","status":200}\n',
                          '[FP-01 404 LIST] [{"url":"https://www.lily-bearing.com/zh-cn/old-link/","status":404,"text":"旧入口","area":"main"}]\n',
                          '[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/zh-cn/old-link/","status":301}\n',
                          '[QA_STEP] {"action":"goto","url":"https://www.lily-bearing.com/zh-cn/new-404/","status":404}\n',
                          '[QA_STEP] {"action":"click","label":"旧入口","target":"/zh-cn/old-link/","fromUrl":"https://www.lily-bearing.com/zh-cn/","toUrl":"https://www.lily-bearing.com/zh-cn/new-404/","status":301}\n',
                        ],
                        error: {
                          message: 'Error: /zh-cn/ found 404/5xx links\n+ Array [ { "status": 404, "text": "旧入口", "url": "https://www.lily-bearing.com/zh-cn/old-link/" } ]',
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      outDir: path.join(outDir, 'cr-regressions'),
      app: 'www.lily-bearing.com',
      env: 'prod',
      uploadMedia: 'none',
    });

    const crTriage = JSON.parse(await fs.readFile(crRes.triagePath, 'utf8'));
    const crBy = (kw) => crTriage.topFingerprints.find((f) => f.title.includes(kw));

    const p1a = crBy('CR-P1-1A');
    assert.equal(p1a.severity, 'P1');
    assert.equal(p1a.suggestedCategory, 'legacy_data');
    assert.equal(p1a.humanSummary.includes('无法加载'), true);
    assert.equal(p1a.humanSummary.includes('服务端错误'), false);
    assert.equal(p1a.humanSummary.includes('安全/只读'), false);

    const p1b = crBy('CR-P1-1B');
    assert.equal(p1b.severity, 'P0');
    assert.equal(p1b.suggestedCategory, 'code_bug');
    assert.equal(p1b.humanSummary.includes('HTTP 404'), true);
    assert.equal(p1b.humanSummary.includes('服务端错误'), false);

    const p13 = crBy('CR-P1-3');
    assert.equal(p13.reproSteps.length, 2);
    assert.equal(p13.reproSteps[0].action, 'goto');
    assert.equal(p13.reproSteps[1].action, 'click');
    assert.equal(p13.reproSteps[1].status, 404);
    assert.equal(p13.sampleUrls.includes('/zh-cn/'), false);
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});
