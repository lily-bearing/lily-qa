import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import {
  assertTrackingEvents,
  auditCwvAndMedia,
  auditLayoutGeometry,
  auditRedirectChain,
  auditSeoHtml,
  computeDimensionSchemaHash,
  createAbProfile,
  diffCategorySchemas,
  handleUnifiedRoute,
  validateTrackId,
} from '../../src/main-site/playwright-fixtures.mjs';

function loadPlaywright(opsRepoDir) {
  const candidates = [
    path.join(opsRepoDir, 'node_modules', 'playwright'),
    'playwright',
  ];
  for (const c of candidates) {
    try {
      const req = createRequire(import.meta.url);
      return req(c);
    } catch {
      // try next
    }
  }
  return null;
}

function findChromiumExecutable() {
  const caches = [
    path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'),
    path.join(os.homedir(), '.cache', 'ms-playwright'),
  ];
  for (const cache of caches) {
    if (!fsSync.existsSync(cache)) continue;
    const dirs = fsSync
      .readdirSync(cache)
      .filter((d) => d.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse();
    for (const d of dirs) {
      for (const rel of [
        ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell'],
        ['chrome-headless-shell-mac-x64', 'chrome-headless-shell'],
        ['chrome-headless-shell-linux', 'chrome-headless-shell'],
      ]) {
        const p = path.join(cache, d, ...rel);
        if (fsSync.existsSync(p)) return p;
      }
    }
  }
  return undefined;
}

async function collectGeometrySnapshot(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const isVisible = (el) => {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < vh * 2;
    };
    const domPath = (el) => {
      const parts = [];
      let cur = el;
      let depth = 0;
      while (cur && cur.nodeType === 1 && depth < 12) {
        const id = cur.id ? `#${cur.id}` : '';
        const idx = cur.parentElement ? Array.from(cur.parentElement.children).indexOf(cur) : 0;
        parts.unshift(`${cur.tagName.toLowerCase()}${id}[${idx}]`);
        cur = cur.parentElement;
        depth += 1;
      }
      return parts.join('>');
    };

    const selector = 'h1,h2,h3,p,a,button,label,th,td,[data-qa-box]';
    const els = Array.from(document.querySelectorAll(selector)).filter(isVisible);
    const boxes = [];
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      // Skip wrapper elements that merely wrap another leaf text node of same box unless explicitly marked
      if (!el.hasAttribute('data-qa-box') && el.children.length > 0 && !['BUTTON', 'A', 'TH', 'TD', 'H1', 'H2', 'H3'].includes(el.tagName)) {
        continue;
      }
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      const text = (el.innerText || el.textContent || '').trim();
      if (!text && !el.hasAttribute('data-qa-box')) continue;
      boxes.push({
        id: el.id || `box-${i}`,
        label: el.getAttribute('data-qa-box') || text.slice(0, 28) || el.tagName.toLowerCase(),
        path: domPath(el),
        x: r.left,
        y: r.top,
        width: r.width,
        height: r.height,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        fontSize: parseFloat(st.fontSize) || 14,
        textLength: text.length,
        interactive: ['BUTTON', 'A', 'INPUT', 'SELECT'].includes(el.tagName) || el.getAttribute('role') === 'button',
        criticalText: ['H1', 'H2', 'H3'].includes(el.tagName) || el.hasAttribute('data-qa-box'),
      });
    }

    const fixedOverlays = [];
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const st = getComputedStyle(el);
      if ((st.position === 'fixed' || st.position === 'sticky') && isVisible(el)) {
        const r = el.getBoundingClientRect();
        if (r.height >= 24 && r.width >= 80 && r.height < vh * 0.6) {
          fixedOverlays.push({
            id: el.id || `ov-${fixedOverlays.length}`,
            label: el.getAttribute('data-qa-overlay') || el.tagName.toLowerCase(),
            path: domPath(el),
            x: r.left,
            y: r.top,
            width: r.width,
            height: r.height,
          });
        }
      }
    }
    return { viewportWidth: vw, boxes, fixedOverlays };
  });
}

async function fetchRedirectChain(startUrl, maxFollow = 6) {
  const hops = [];
  let cur = startUrl;
  for (let i = 0; i < maxFollow; i++) {
    const res = await fetch(cur, { redirect: 'manual' });
    const loc = res.headers.get('location');
    hops.push({ url: cur, status: res.status, location: loc || undefined });
    if (res.status >= 300 && res.status < 400 && loc) {
      cur = new URL(loc, cur).toString();
      if (hops.some((h) => h.url === cur)) {
        hops.push({ url: cur, status: res.status });
        break;
      }
    } else {
      break;
    }
  }
  return hops;
}

function startMutationServer() {
  const valid1x1Png = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cf000002050102a7411b4a0000000049454e44ae426082',
    'hex',
  );

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const p = urlObj.pathname;

    if (p === '/valid.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(valid1x1Png);
      return;
    }
    if (p === '/fake200.png') {
      // HTTP 200 but corrupt empty/HTML body -> naturalWidth === 0 in Chromium!
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>not an image</html>');
      return;
    }

    // Redirect chains
    if (p === '/r-301-to-404') {
      res.writeHead(301, { Location: '/missing-target-404' });
      res.end();
      return;
    }
    if (p === '/missing-target-404') {
      res.writeHead(404, { 'Content-Type': 'text/html' });
      res.end('<h1>404 Not Found</h1>');
      return;
    }
    if (p === '/r-loop-a') {
      res.writeHead(301, { Location: '/r-loop-b' });
      res.end();
      return;
    }
    if (p === '/r-loop-b') {
      res.writeHead(301, { Location: '/r-loop-a' });
      res.end();
      return;
    }
    if (p === '/r-302-drop-query') {
      res.writeHead(302, { Location: '/clean' });
      res.end();
      return;
    }

    // Clean golden page (Desktop & Mobile responsive, sticky header with own nav button, zero overlaps)
    if (p === '/clean') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html lang="en"><head>
        <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>LILY Ops Clean Golden Page</title>
        <link rel="canonical" href="https://www.lily-bearing.com/category/deep-groove">
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; font-family: sans-serif; }
          body { padding-top: 64px; background: #fff; color: #111; }
          header { position: fixed; top: 0; left: 0; right: 0; height: 52px; background: #112b50; color: #fff; display: flex; align-items: center; gap: 16px; padding: 0 16px; }
          header button { background: #2463bb; color: #fff; border: 0; padding: 6px 12px; border-radius: 4px; }
          main { padding: 20px; max-width: 100%; }
          .row { display: flex; flex-wrap: wrap; gap: 16px; margin-top: 16px; }
          .card { padding: 12px; border: 1px solid #ddd; max-width: 100%; }
        </style></head><body>
        <header data-qa-overlay="sticky-nav"><button data-qa-box="nav-home-btn">控制台首页</button></header>
        <main>
          <h1 data-qa-box="page-title">深沟球轴承分类配置</h1>
          <div class="row">
            <div class="card"><p data-qa-box="card-a">型号 6205-2RS 维度正常</p></div>
            <div class="card"><p data-qa-box="card-b">库存状态与模板已绑定</p></div>
          </div>
          <img src="/valid.png" width="40" height="40" alt="ok">
        </main></body></html>`);
      return;
    }

    // Mutated page: Fake-200 broken image + hero lazy loading
    if (p === '/mut-broken-img') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Broken Img</title></head><body>
        <h1>Broken Img Test</h1>
        <img id="hero" src="/fake200.png" loading="lazy" alt="hero">
      </body></html>`);
      return;
    }

    // Mutated page: Text overlap (sibling collision)
    if (p === '/mut-overlap') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Overlap</title><style>
        .a { position: absolute; left: 40px; top: 40px; width: 200px; height: 40px; font-size: 16px; }
        .b { position: absolute; left: 80px; top: 50px; width: 200px; height: 40px; font-size: 16px; }
      </style></head><body>
        <p class="a" data-qa-box="price-label">产品型号 6205-2RS</p>
        <p class="b" data-qa-box="badge-label">价格与库存文案挤在一起</p>
      </body></html>`);
      return;
    }

    // Mutated page: Vertical text crushing (narrow column squeezing text vertically)
    if (p === '/mut-crushed') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Crushed</title><style>
        .narrow { width: 24px; font-size: 14px; line-height: 18px; word-break: break-all; }
      </style></head><body>
        <div class="narrow" data-qa-box="crushed-col">外径公差参数说明维度表格字段</div>
      </body></html>`);
      return;
    }

    // Mutated page: Mobile 390px horizontal overflow + clipped text container
    if (p === '/mut-overflow') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>Overflow</title><style>
        body { margin: 0; }
        .wide { width: 620px; height: 40px; }
        .clip { width: 80px; white-space: nowrap; overflow: hidden; font-size: 14px; }
      </style></head><body>
        <p class="wide" data-qa-box="wide-banner">超出 390px 视口宽度的横向溢出横幅</p>
        <p class="clip" data-qa-box="clipped-cell">被容器裁切截断的超长轴承型号规格文案</p>
      </body></html>`);
      return;
    }

    // Mutated page: Fixed header occluding primary CTA button
    if (p === '/mut-occlusion') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>Occlusion</title><style>
        body { margin: 0; }
        header { position: fixed; top: 0; left: 0; right: 0; height: 64px; background: #112b50; color: #fff; }
        .cta { position: absolute; top: 20px; left: 40px; width: 160px; height: 40px; }
      </style></head><body>
        <header data-qa-overlay="fixed-topbar"><button data-qa-box="header-own-btn">菜单</button></header>
        <button class="cta" data-qa-box="occluded-save-btn">保存发布</button>
      </body></html>`);
      return;
    }

    // Mutated page: Prod SEO noindex + non-prod canonical + {{sku}} leak + 2 H1s
    if (p === '/mut-seo') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head>
        <title>Mut SEO</title>
        <meta name="robots" content="noindex,nofollow">
        <link rel="canonical" href="https://pre.lily-bearing.com/p/6205">
      </head><body><h1>H1 One</h1><h1>H1 Two</h1><p>SKU: {{product_sku}}</p></body></html>`);
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function finalizeVideo(ctx, page, videoOutDir, filename, label, recordings) {
  if (!videoOutDir) {
    await ctx.close();
    return;
  }
  const video = page.video();
  await page.close();
  let rawPath = null;
  if (video) {
    try {
      rawPath = await video.path();
    } catch {
      rawPath = null;
    }
    const targetPath = path.join(videoOutDir, filename);
    await fs.mkdir(videoOutDir, { recursive: true });
    await video.saveAs(targetPath);
    await ctx.close();
    if (rawPath && path.resolve(rawPath) !== path.resolve(targetPath)) {
      await fs.rm(rawPath, { force: true }).catch(() => {});
    }
    const st = await fs.stat(targetPath).catch(() => null);
    if (st && st.size > 0) {
      recordings.push({
        suite: 'E5',
        label,
        filename,
        relPath: `videos/${filename}`,
        bytes: st.size,
      });
    }
    return;
  }
  await ctx.close();
}

export async function runE5StagingOpsBrowser({
  opsRepoDir = '/Users/sondge/git/lily-ops/lily-ops',
  stagingUrl = 'https://staging-ops.lilybearing.com',
  runLive = true,
  videoOutDir = null,
} = {}) {
  const pw = loadPlaywright(opsRepoDir);
  if (!pw) {
    return {
      id: 'E5',
      workflow: 'W5 · lily-qa-run & lily-qa-patrol（staging-ops 实跑 + 故障注入 Mutation）',
      total: 1,
      passed: 0,
      scorePct: 0,
      metrics: { skipped: true },
      checks: [{ id: 'E5-ENV', name: 'Playwright 加载', passed: false, durationMs: 0, detail: 'Playwright module not found' }],
    };
  }

  const execPath = findChromiumExecutable();
  const browser = await pw.chromium.launch(
    execPath ? { headless: true, executablePath: execPath } : { headless: true, channel: 'chrome' },
  );
  const { server, baseUrl } = await startMutationServer();
  const checks = [];
  const liveFindings = [];
  const recordings = [];
  let mutationCaught = 0;
  let mutationTotal = 0;
  let cleanFp = 0;

  if (videoOutDir) {
    await fs.mkdir(videoOutDir, { recursive: true });
  }

  try {
    // =========================================================================
    // PART A: LIVE staging-ops.lilybearing.com Read-Only Unauth Patrol
    // =========================================================================
    if (runLive) {
      // A1: Unauth PKCE OAuth2 Redirect + Login UI + Locator Drift Discovery
      {
        const t0 = Date.now();
        const ctx = await browser.newContext({
          viewport: { width: 1440, height: 900 },
          ...(videoOutDir ? { recordVideo: { dir: videoOutDir, size: { width: 1280, height: 720 } } } : {}),
        });
        const page = await ctx.newPage();
        const pageErrors = [];
        const brokenImgs = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));

        try {
          await page.goto(`${stagingUrl}/blog/articles`, { waitUntil: 'domcontentloaded', timeout: 25_000 });
          await page.waitForURL(/amp\.lily-bearing\.com\/login/, { timeout: 15_000 });
          const expectedBtnNames = ['飞书免登', '飞书扫码', '邮箱验证码'];
          const visibleButtons = [];
          for (const lbl of expectedBtnNames) {
            await page.getByRole('button', { name: new RegExp(lbl) }).waitFor({ state: 'visible', timeout: 15_000 });
            visibleButtons.push(lbl);
          }

          const curUrl = new URL(page.url());
          const clientId = curUrl.searchParams.get('client_id');
          const redirectUri = curUrl.searchParams.get('redirect_uri');
          const pkceMethod = curUrl.searchParams.get('code_challenge_method');
          const state = curUrl.searchParams.get('state');

          const dom = await page.evaluate(() => {
            const imgs = Array.from(document.querySelectorAll('img')).map((i) => ({
              src: i.currentSrc || i.src,
              w: i.naturalWidth,
            }));
            return {
              title: document.title,
              robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
              h1Count: document.querySelectorAll('h1').length,
              oldTabCount: document.querySelectorAll('[role="tab"]').length,
              imgs,
            };
          });
          dom.buttons = visibleButtons;
          for (const im of dom.imgs) {
            if (im.w === 0) brokenImgs.push(im.src);
          }

          const oauthOk =
            clientId === 'lily-ops-admin' &&
            redirectUri === `${stagingUrl}/auth/callback` &&
            pkceMethod === 'S256' &&
            Boolean(state);
          const uiOk =
            dom.buttons.includes('飞书扫码') &&
            dom.buttons.includes('飞书免登') &&
            dom.robots.includes('noindex') &&
            brokenImgs.length === 0 &&
            pageErrors.length === 0;

          if (dom.oldTabCount === 0) {
            liveFindings.push(
              '真实发现 [legit_ui_change]：lily-ops/e2e/articles.unauth.spec.ts 断言 getByRole("tab",{name:"飞书扫码"}) 已失效，线上 AMP 登录页已改版为 getByRole("button",{name:"飞书扫码"})',
            );
          }

          checks.push({
            id: 'E5-LIVE-01',
            name: 'LIVE staging-ops.lilybearing.com 未登录 PKCE OAuth2 跳转与 AMP 登录页健康巡检',
            passed: oauthOk && uiOk,
            durationMs: Date.now() - t0,
            detail: `client_id=${clientId}, pkce=${pkceMethod}, robots="${dom.robots}", buttons=[${dom.buttons.join(',')}], brokenImgs=${brokenImgs.length}, pageErrors=${pageErrors.length}, oldTabRoleCount=${dom.oldTabCount}`,
          });

          // A2: Live Desktop (1440) auditLayoutGeometry
          const t1 = Date.now();
          const snap1440 = await collectGeometrySnapshot(page);
          const geo1440 = auditLayoutGeometry(snap1440);
          if (!geo1440.ok) {
            liveFindings.push(`LIVE Desktop 1440 几何告警: ${geo1440.issues.map((i) => i.code + ':' + i.message).join(' | ')}`);
          }
          checks.push({
            id: 'E5-LIVE-02',
            name: 'LIVE staging-ops 登录页 Desktop (1440x900) 排版挤压/重叠几何审计',
            passed: geo1440.ok,
            durationMs: Date.now() - t1,
            detail: `checkedBoxes=${geo1440.checkedBoxes}, issues=${geo1440.issues.length}${geo1440.issues.length ? ' -> ' + geo1440.issues[0].message : ''}`,
          });

          // A3: Live Mobile (390) auditLayoutGeometry
          const t2 = Date.now();
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(300);
          const snap390 = await collectGeometrySnapshot(page);
          const geo390 = auditLayoutGeometry(snap390);
          if (!geo390.ok) {
            liveFindings.push(`LIVE Mobile 390 几何告警: ${geo390.issues.map((i) => i.code + ':' + i.message).join(' | ')}`);
          }
          checks.push({
            id: 'E5-LIVE-03',
            name: 'LIVE staging-ops 登录页 Mobile (390x844) 响应式挤压/溢出审计',
            passed: geo390.ok,
            durationMs: Date.now() - t2,
            detail: `checkedBoxes=${geo390.checkedBoxes}, issues=${geo390.issues.length}${geo390.issues.length ? ' -> ' + geo390.issues[0].message : ''}`,
          });
        } catch (err) {
          checks.push({
            id: 'E5-LIVE-01',
            name: 'LIVE staging-ops.lilybearing.com 巡检',
            passed: false,
            durationMs: Date.now() - t0,
            detail: err?.message || String(err),
          });
        } finally {
          await finalizeVideo(
            ctx,
            page,
            videoOutDir,
            'e5-staging-ops-live-patrol.webm',
            'LIVE staging-ops.lilybearing.com OAuth2 PKCE 跳转 + 1440/390 排版审计',
            recordings,
          );
        }
      }

      // A4: Live /auth/callback error resilience (no code -> graceful redirect/error, zero uncaught pageerror)
      {
        const t0 = Date.now();
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        const pageErrors = [];
        page.on('pageerror', (e) => pageErrors.push(String(e)));
        try {
          const resp = await page.goto(`${stagingUrl}/auth/callback?error=access_denied`, {
            waitUntil: 'domcontentloaded',
            timeout: 20_000,
          });
          await page.waitForTimeout(1000);
          const status = resp?.status() || 0;
          const ok = status < 500 && pageErrors.length === 0;
          checks.push({
            id: 'E5-LIVE-04',
            name: 'LIVE staging-ops /auth/callback 异常参数韧性（无 5xx / 无未捕获 pageerror）',
            passed: ok,
            durationMs: Date.now() - t0,
            detail: `httpStatus=${status}, finalUrl=${page.url().slice(0, 80)}, pageErrors=${pageErrors.length}`,
          });
        } catch (err) {
          checks.push({
            id: 'E5-LIVE-04',
            name: 'LIVE staging-ops /auth/callback 异常参数韧性',
            passed: false,
            durationMs: Date.now() - t0,
            detail: err?.message || String(err),
          });
        } finally {
          await finalizeVideo(
            ctx,
            page,
            videoOutDir,
            'e5-staging-ops-live-patrol.webm',
            'LIVE staging-ops.lilybearing.com OAuth2 PKCE 跳转 + 1440/390 排版审计',
            recordings,
          );
        }
      }
    }

    // =========================================================================
    // PART B: Clean Golden Pages (0 False Positives)
    // =========================================================================
    for (const vp of [
      { id: 'E5-CLEAN-01', name: 'Clean 基准页 Desktop (1440x900) 含吸顶导航按钮 → 必须 0 误报', width: 1440, height: 900 },
      { id: 'E5-CLEAN-02', name: 'Clean 基准页 Mobile (390x844) → 必须 0 误报', width: 390, height: 844 },
    ]) {
      const t0 = Date.now();
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/clean`, { waitUntil: 'load' });
      const snap = await collectGeometrySnapshot(page);
      const geo = auditLayoutGeometry(snap);
      if (!geo.ok) cleanFp += geo.issues.length;
      checks.push({
        id: vp.id,
        name: vp.name,
        passed: geo.ok,
        durationMs: Date.now() - t0,
        detail: `checkedBoxes=${geo.checkedBoxes}, fixedOverlays=${snap.fixedOverlays.length}, issues=${geo.issues.length}`,
      });
      await ctx.close();
    }

    // =========================================================================
    // PART C: 10-Fault Mutation Kill Benchmark (Real Chromium + HTTP + Kit)
    // =========================================================================
    async function runMutation(id, name, fn) {
      mutationTotal += 1;
      const t0 = Date.now();
      try {
        const { caught, detail } = await fn();
        if (caught) mutationCaught += 1;
        checks.push({ id, name, passed: caught, durationMs: Date.now() - t0, detail });
      } catch (err) {
        checks.push({ id, name, passed: false, durationMs: Date.now() - t0, detail: err?.message || String(err) });
      }
    }

    await runMutation('E5-MUT-01', '[Mutation] 301 → 404 断链重定向必须抓红', async () => {
      const hops = await fetchRedirectChain(`${baseUrl}/r-301-to-404`);
      const res = auditRedirectChain(hops);
      return { caught: !res.ok && res.issues.some((i) => i.code === 'REDIRECT_301_TO_404'), detail: res.issues.map((i) => i.code).join(',') };
    });

    await runMutation('E5-MUT-02', '[Mutation] 301 死循环重定向必须抓红', async () => {
      const hops = await fetchRedirectChain(`${baseUrl}/r-loop-a`);
      const res = auditRedirectChain(hops);
      return { caught: !res.ok && res.issues.some((i) => i.code === 'REDIRECT_LOOP'), detail: res.issues.map((i) => i.code).join(',') };
    });

    await runMutation('E5-MUT-03', '[Mutation] 302 误替代 301 且丢失 gclid 必须抓红', async () => {
      const hops = await fetchRedirectChain(`${baseUrl}/r-302-drop-query?gclid=abc123`);
      const res = auditRedirectChain(hops, { expectQueryKeys: ['gclid'], disallow302: true });
      const codes = res.issues.map((i) => i.code);
      return {
        caught: codes.includes('TEMP_302_INSTEAD_OF_301') && codes.includes('REDIRECT_DROPPED_QUERY_PARAM'),
        detail: codes.join(','),
      };
    });

    await runMutation('E5-MUT-04', '[Mutation] 真 Chromium 伪 200 坏图 (naturalWidth=0) + 首屏 loading=lazy 必须抓红', async () => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const statusMap = new Map();
      page.on('response', (r) => statusMap.set(r.url(), r.status()));
      await page.goto(`${baseUrl}/mut-broken-img`, { waitUntil: 'load' });
      const imgs = await page.evaluate(() =>
        Array.from(document.querySelectorAll('img')).map((im) => ({
          src: im.src,
          naturalWidth: im.naturalWidth,
          loading: im.getAttribute('loading') || '',
          isHero: im.id === 'hero',
        })),
      );
      await ctx.close();
      const enriched = imgs.map((i) => ({ ...i, httpStatus: statusMap.get(i.src) || 200 }));
      const res = auditCwvAndMedia({ images: enriched });
      const codes = res.issues.map((i) => i.code);
      return {
        caught: codes.includes('FAKE_200_BROKEN_IMAGE') && codes.includes('HERO_IMAGE_LAZY_LOADING'),
        detail: codes.join(','),
      };
    });

    await runMutation('E5-MUT-05', '[Mutation] 真 Chromium 兄弟文案互相重叠 (TEXT_OVERLAP) 必须抓红', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/mut-overlap`, { waitUntil: 'load' });
      const snap = await collectGeometrySnapshot(page);
      await ctx.close();
      const res = auditLayoutGeometry(snap);
      return { caught: res.issues.some((i) => i.code === 'TEXT_OVERLAP'), detail: res.issues.map((i) => i.code).join(',') };
    });

    await runMutation('E5-MUT-06', '[Mutation] 真 Chromium 窄列文字竖排压扁 (TEXT_CROWDING_CRUSHED) 必须抓红', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/mut-crushed`, { waitUntil: 'load' });
      const snap = await collectGeometrySnapshot(page);
      await ctx.close();
      const res = auditLayoutGeometry(snap);
      return { caught: res.issues.some((i) => i.code === 'TEXT_CROWDING_CRUSHED'), detail: res.issues.map((i) => i.code).join(',') };
    });

    await runMutation('E5-MUT-07', '[Mutation] 真 Chromium 390px 横向溢出 + 容器截断必须双抓红', async () => {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/mut-overflow`, { waitUntil: 'load' });
      const snap = await collectGeometrySnapshot(page);
      await ctx.close();
      const res = auditLayoutGeometry(snap);
      const codes = res.issues.map((i) => i.code);
      return {
        caught: codes.includes('VIEWPORT_HORIZONTAL_OVERFLOW') && codes.includes('TEXT_OVERFLOW_CLIPPED'),
        detail: codes.join(','),
      };
    });

    await runMutation('E5-MUT-08', '[Mutation] 真 Chromium 吸顶栏遮挡主按钮 (FLOATING_OVERLAY_OCCLUSION) 且不误伤自身菜单按钮', async () => {
      const ctx = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        ...(videoOutDir ? { recordVideo: { dir: videoOutDir, size: { width: 1280, height: 720 } } } : {}),
      });
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/mut-occlusion`, { waitUntil: 'load' });
      const snap = await collectGeometrySnapshot(page);
      await finalizeVideo(
        ctx,
        page,
        videoOutDir,
        'e5-mutation-overlay-occlusion.webm',
        'Mutation 故障注入：吸顶栏遮挡主按钮（不误伤自身菜单）',
        recordings,
      );
      const res = auditLayoutGeometry(snap);
      const occ = res.issues.filter((i) => i.code === 'FLOATING_OVERLAY_OCCLUSION');
      const caughtSave = occ.some((i) => i.target === 'occluded-save-btn');
      const noSelfFlag = !occ.some((i) => i.target === 'header-own-btn');
      return { caught: caughtSave && noSelfFlag, detail: `occlusions=${occ.map((o) => o.target).join(',')}` };
    });

    await runMutation('E5-MUT-09', '[Mutation] 生产 noindex + 非生产 canonical + {{sku}} 模板泄露 + 双 H1 必须全抓红', async () => {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/mut-seo`, { waitUntil: 'load' });
      const meta = await page.evaluate(() => {
        const txt = document.body.innerText;
        const m = txt.match(/\{\{[^}]+\}\}/);
        return {
          title: document.title,
          robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') || '',
          canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
          visibleH1Count: document.querySelectorAll('h1').length,
          unparsedTemplateToken: m ? m[0] : '',
        };
      });
      await ctx.close();
      const res = auditSeoHtml(meta, { env: 'prod' });
      const codes = res.issues.map((i) => i.code);
      return {
        caught:
          codes.includes('PROD_NOINDEX') &&
          codes.includes('NON_PROD_CANONICAL') &&
          codes.includes('UNPARSED_TEMPLATE_TOKEN') &&
          codes.includes('INVALID_H1_COUNT'),
        detail: codes.join(','),
      };
    });

    await runMutation('E5-MUT-10', '[Mutation] 埋点丢点/重报 + Prod 写接口拦截 + AB 非法 trackId + 维度 NEW 增项', async () => {
      // 1. GA4 missing + duplicate
      const ga = assertTrackingEvents(
        [
          { vendor: 'ga4', eventName: 'page_view', timestamp: 1000 },
          { vendor: 'ga4', eventName: 'page_view', timestamp: 1200 },
        ],
        { requiredEvents: ['page_view', 'generate_lead'], maxDuplicateWindowMs: 2000 },
      );
      // 2. Prod write guard intercepts POST
      const state = { trackingHits: [], blockedWrites: [] };
      let aborted = false;
      await handleUnifiedRoute(
        {
          request: () => ({ url: () => 'https://www.lily-bearing.com/api/inquiry', method: () => 'POST', postData: () => '' }),
          abort: async () => { aborted = true; },
          fulfill: async () => {},
          continue: async () => {},
        },
        state,
        { env: 'prod', readOnly: true },
      );
      // 3. Invalid lily trackId rejected + crawler bucket has zero cookies
      const badTrack = validateTrackId('lily.123');
      const crawlerCtx = createAbProfile({ bucket: 'crawler' });
      // 4. Dimension NEW diff (catA matches baseline hash, catNew is brand-new -> newSchemaCount === 1)
      const catAHash = computeDimensionSchemaHash({ id: '25mm' });
      const dim = diffCategorySchemas(
        [
          { slug: 'cat-a', sampleDimensions: { id: '25mm' } },
          { slug: 'cat-new', sampleDimensions: { id: '25mm', od: '52mm' } },
        ],
        { 'cat-a': catAHash },
      );

      const gaCodes = ga.issues.map((i) => i.code);
      const ok =
        !ga.ok &&
        gaCodes.includes('MISSING_EVENT') &&
        gaCodes.includes('DUPLICATE_EVENT') &&
        aborted &&
        state.blockedWrites.length === 1 &&
        !badTrack.valid &&
        crawlerCtx.cookies.length === 0 &&
        dim.newSchemaCount === 1;
      return {
        caught: ok,
        detail: `gaIssues=[${gaCodes.join(',')}], postAborted=${aborted}, badTrackRejected=${!badTrack.valid}, newCats=${dim.newSchemaCount}`,
      };
    });

    const passed = checks.filter((c) => c.passed).length;
    return {
      id: 'E5',
      workflow: 'W5 · lily-qa-run & lily-qa-patrol（staging-ops.lilybearing.com 实测 + 10 项故障注入）',
      total: checks.length,
      passed,
      scorePct: Math.round((passed / checks.length) * 100),
      metrics: {
        liveTarget: stagingUrl,
        liveChecksPassed: checks.filter((c) => c.id.startsWith('E5-LIVE') && c.passed).length,
        liveChecksTotal: checks.filter((c) => c.id.startsWith('E5-LIVE')).length,
        mutationKillRatePct: Math.round((mutationCaught / mutationTotal) * 100),
        cleanPageFalsePositives: cleanFp,
        liveFindings,
        recordings,
      },
      checks,
    };
  } finally {
    await browser.close();
    server.close();
  }
}
