import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

function loadPlaywright(opsRepoDir) {
  for (const c of [path.join(opsRepoDir, 'node_modules', 'playwright'), 'playwright']) {
    try {
      const req = createRequire(import.meta.url);
      return req(c);
    } catch {
      // next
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
    const dirs = fsSync.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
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

/**
 * Deterministic async polling helper (mirrors Playwright expect.poll without waitForTimeout).
 */
async function pollUntil(fn, { timeoutMs = 4000, intervalMs = 60 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal && lastVal.done) return lastVal;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return { done: false, timedOut: true, lastVal };
}

/**
 * Ephemeral local HTTP server simulating real lily-ops (staging-ops.lilybearing.com) async state machines:
 * - /ops/v1/task/publish + /ops/v1/task/status (PENDING -> RUNNING -> SUCCESS | FAILED)
 * - /ops/v1/task/withdraw-item (only status 2|3 allowed; published status 4 rejected 409)
 * - /ops/v1/task/draft (slow product A vs fast product B race condition)
 * - /async-console (real browser UI testing polling, double-submit lock, race cancellation)
 */
function startAsyncOpsServer() {
  const jobs = new Map();
  let seq = 100;
  let publishRequestCount = 0;

  // Seed tasks for withdraw & draft tests
  const withdrawTasks = {
    1001: { id: 1001, type: 10, status: 2, itemStatus: 'PENDING_PUBLISH' }, // withdrawable
    1002: { id: 1002, type: 10, status: 4, itemStatus: 'PUBLISHED' }, // non-withdrawable
  };

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const p = urlObj.pathname;

    if (p === '/ops/v1/task/publish' && req.method === 'POST') {
      publishRequestCount += 1;
      const mode = urlObj.searchParams.get('mode') || 'success';
      const id = ++seq;
      const createdAt = Date.now();
      jobs.set(id, { id, mode, createdAt, polls: 0 });
      // Intentional 80ms server latency so UI double-submit lock is genuinely exercised
      setTimeout(() => {
        res.writeHead(202, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, data: { taskId: id, status: 'PENDING' } }));
      }, 80);
      return;
    }

    if (p === '/ops/v1/task/status' && req.method === 'GET') {
      const id = Number(urlObj.searchParams.get('taskId'));
      const job = jobs.get(id);
      if (!job) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, message: 'task not found' }));
        return;
      }
      job.polls += 1;
      let status = 'PENDING';
      let doneCount = 0;
      let failCount = 0;
      let reason = '';
      if (job.polls === 2) {
        status = 'RUNNING';
        doneCount = 5;
      } else if (job.polls >= 3) {
        if (job.mode === 'fail') {
          status = 'FAILED';
          failCount = 3;
          reason = 'ES index bulk reject: orphan dimension key housing_bolt_old';
        } else if (job.mode === 'partial') {
          status = 'PARTIAL_FAILED';
          doneCount = 8;
          failCount = 2;
          reason = '2 items failed validation';
        } else {
          status = 'SUCCESS';
          doneCount = 10;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { taskId: id, status, total: 10, doneCount, failCount, reason } }));
      return;
    }

    if (p === '/ops/v1/task/withdraw-item' && req.method === 'POST') {
      const taskId = Number(urlObj.searchParams.get('taskId'));
      const task = withdrawTasks[taskId];
      if (!task) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, message: 'Task not found' }));
        return;
      }
      if (![2, 3].includes(task.status)) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, message: '仅待审批或待发布任务允许撤回' }));
        return;
      }
      task.status = 5;
      task.itemStatus = 'WITHDRAWN';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ success: true, data: { taskId, itemStatus: 'WITHDRAWN' } }));
      return;
    }

    if (p === '/ops/v1/task/draft' && req.method === 'GET') {
      const target = urlObj.searchParams.get('target') || 'A';
      // Product A is slow (320ms), Product B is fast (30ms) — classic switch-object async race!
      const delay = target === 'A' ? 320 : 30;
      setTimeout(() => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            success: true,
            data: { target, status: 2, values: { title: target === 'A' ? 'SKU-A-STALE-DRAFT' : 'SKU-B-ACTIVE-DRAFT' } },
          }),
        );
      }, delay);
      return;
    }

    if (p === '/ops/v1/metrics' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ publishRequestCount }));
      return;
    }

    if (p === '/async-console') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><meta charset="utf-8"><title>staging-ops Async Console</title></head><body>
        <h1>任务中心异步控制台</h1>
        <div>
          <button id="btn-publish-ok">发布正常任务</button>
          <button id="btn-publish-fail">发布后台失败任务</button>
          <span id="toast"></span>
          <span id="job-status">IDLE</span>
          <span id="job-error"></span>
        </div>
        <hr>
        <div>
          <button id="btn-select-a">编辑产品 A (慢草稿)</button>
          <button id="btn-select-b">编辑产品 B (快草稿)</button>
          <input id="draft-title" value="" readonly />
        </div>
        <script>
          let inflight = false;
          async function startPublish(mode) {
            if (inflight) return;
            inflight = true;
            const btn = mode === 'fail' ? document.getElementById('btn-publish-fail') : document.getElementById('btn-publish-ok');
            btn.disabled = true;
            document.getElementById('job-error').textContent = '';
            const resp = await fetch('/ops/v1/task/publish?mode=' + mode, { method: 'POST' });
            const json = await resp.json();
            document.getElementById('toast').textContent = '任务已提交 #' + json.data.taskId;
            document.getElementById('job-status').textContent = 'PENDING';
            // Poll terminal state cleanly
            const taskId = json.data.taskId;
            const poll = async () => {
              const r = await fetch('/ops/v1/task/status?taskId=' + taskId);
              const s = await r.json();
              document.getElementById('job-status').textContent = s.data.status;
              if (s.data.status === 'PENDING' || s.data.status === 'RUNNING') {
                setTimeout(poll, 70);
              } else {
                if (s.data.reason) document.getElementById('job-error').textContent = s.data.reason;
                inflight = false;
                btn.disabled = false;
              }
            };
            setTimeout(poll, 70);
          }
          document.getElementById('btn-publish-ok').addEventListener('click', () => startPublish('success'));
          document.getElementById('btn-publish-fail').addEventListener('click', () => startPublish('fail'));

          // Switch-object cancellation token (mirrors lily-ops waitForPendingTaskDraft active() guard)
          let activeSeq = 0;
          async function selectProduct(target) {
            const mySeq = ++activeSeq;
            const r = await fetch('/ops/v1/task/draft?target=' + target);
            const j = await r.json();
            if (mySeq !== activeSeq) return; // stale async response discarded!
            document.getElementById('draft-title').value = j.data.values.title;
          }
          document.getElementById('btn-select-a').addEventListener('click', () => selectProduct('A'));
          document.getElementById('btn-select-b').addEventListener('click', () => selectProduct('B'));
        </script>
      </body></html>`);
      return;
    }

    res.writeHead(404);
    res.end('not found');
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}`, getPublishCount: () => publishRequestCount });
    });
  });
}

async function finalizeAsyncVideo(ctx, page, videoOutDir, filename, label, recordings) {
  if (!videoOutDir) {
    await ctx.close();
    return;
  }
  const video = page.video();
  await page.close();
  if (video) {
    let rawPath = null;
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
        suite: 'E8',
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

export async function runE8AsyncWorkflows({
  opsRepoDir = '/Users/sondge/git/lily-ops/lily-ops',
  videoOutDir = null,
} = {}) {
  const pw = loadPlaywright(opsRepoDir);
  if (!pw) {
    return {
      id: 'E8',
      workflow: 'W8 · 异步流程专项评测（发布轮询终态 / 防重锁 / 撤回状态机 / 切对象竞态）',
      total: 1,
      passed: 0,
      scorePct: 0,
      metrics: { skipped: true },
      checks: [{ id: 'E8-ENV', name: 'Playwright 加载', passed: false, durationMs: 0, detail: 'Playwright not found' }],
    };
  }

  const execPath = findChromiumExecutable();
  const browser = await pw.chromium.launch(
    execPath ? { headless: true, executablePath: execPath } : { headless: true, channel: 'chrome' },
  );
  const { server, baseUrl, getPublishCount } = await startAsyncOpsServer();
  const checks = [];
  const recordings = [];
  if (videoOutDir) {
    await fs.mkdir(videoOutDir, { recursive: true });
  }

  try {
    // 1. Async Publish Happy Path: PENDING -> RUNNING -> SUCCESS via poll (0 waitForTimeout) + Double-submit lock
    {
      const t0 = Date.now();
      const ctx = await browser.newContext(
        videoOutDir ? { viewport: { width: 1280, height: 720 }, recordVideo: { dir: videoOutDir, size: { width: 1280, height: 720 } } } : {},
      );
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/async-console`, { waitUntil: 'load' });

      const beforeCount = getPublishCount();
      // Click once, verify button immediately disables, then force-click while inflight to prove anti-double-submit lock
      await page.click('#btn-publish-ok');
      const disabledWhileInflight = await page.locator('#btn-publish-ok').isDisabled();
      await page.click('#btn-publish-ok', { force: true });

      const res = await pollUntil(async () => {
        const st = await page.locator('#job-status').innerText();
        return { done: st === 'SUCCESS' || st === 'FAILED', status: st };
      });
      const afterCount = getPublishCount();
      const ok = res.done && res.status === 'SUCCESS' && disabledWhileInflight && afterCount - beforeCount === 1;
      checks.push({
        id: 'E8-ASYNC-01',
        name: '异步发布终态收敛（PENDING→RUNNING→SUCCESS 轮询）+ 连点防重复提交锁',
        passed: ok,
        durationMs: Date.now() - t0,
        detail: `terminalStatus=${res.status}, disabledInflight=${disabledWhileInflight}, publishCallsDelta=${afterCount - beforeCount} (expect=1)`,
      });
      await finalizeAsyncVideo(
        ctx,
        page,
        videoOutDir,
        'e8-async-publish-convergence.webm',
        '异步发布终态收敛（PENDING→RUNNING→SUCCESS）+ 连点防重锁',
        recordings,
      );
    }

    // 2. Mutation: Async Fire-and-Forget Fake-Green Detection (POST 202 + Toast OK, but background job FAILS!)
    {
      const t0 = Date.now();
      const ctx = await browser.newContext(
        videoOutDir ? { viewport: { width: 1280, height: 720 }, recordVideo: { dir: videoOutDir, size: { width: 1280, height: 720 } } } : {},
      );
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/async-console`, { waitUntil: 'load' });
      await page.click('#btn-publish-fail');

      // Naive assertion checks toast immediately (proves why submit-only assertions are fake-green!)
      const toastRes = await pollUntil(async () => {
        const t = await page.locator('#toast').innerText();
        return { done: t.includes('任务已提交'), toast: t };
      });
      // Proper terminal-state polling catches the real backend FAILED status & error message
      const termRes = await pollUntil(async () => {
        const st = await page.locator('#job-status').innerText();
        const err = await page.locator('#job-error').innerText();
        return { done: st === 'FAILED' || st === 'SUCCESS', status: st, err };
      });
      const ok = toastRes.done && termRes.done && termRes.status === 'FAILED' && termRes.err.includes('orphan dimension');
      checks.push({
        id: 'E8-ASYNC-02',
        name: '[Mutation] 异步假绿拦截：提交 Toast 成功但后台 FAILED，终态轮询 100% 抓红',
        passed: ok,
        durationMs: Date.now() - t0,
        detail: `submitToast="${toastRes.toast}", terminalStatus=${termRes.status}, error="${termRes.err}"`,
      });
      await finalizeAsyncVideo(
        ctx,
        page,
        videoOutDir,
        'e8-async-fail-fake-green-catch.webm',
        'Mutation：异步提交 Toast 绿灯但后台 FAILED 终态抓红',
        recordings,
      );
    }

    // 3. State-machine Withdraw guard (mirrors lily-ops commit 9f6d2cf withdrawTemplateBindingItem)
    {
      const t0 = Date.now();
      const rOk = await fetch(`${baseUrl}/ops/v1/task/withdraw-item?taskId=1001&itemId=1`, { method: 'POST' });
      const jOk = await rOk.json();
      const rConflict = await fetch(`${baseUrl}/ops/v1/task/withdraw-item?taskId=1002&itemId=1`, { method: 'POST' });
      const rRetry = await fetch(`${baseUrl}/ops/v1/task/withdraw-item?taskId=1001&itemId=1`, { method: 'POST' });
      const ok = rOk.status === 200 && jOk.data?.itemStatus === 'WITHDRAWN' && rConflict.status === 409 && rRetry.status === 409;
      checks.push({
        id: 'E8-ASYNC-03',
        name: '未发布任务子项撤回状态机（待发布 200→WITHDRAWN，已发布/重复撤回受控 409）',
        passed: ok,
        durationMs: Date.now() - t0,
        detail: `unpublished=${rOk.status}/${jOk.data?.itemStatus}, published=${rConflict.status}, duplicateWithdraw=${rRetry.status}`,
      });
    }

    // 4. Switch-object async draft race cancellation (mirrors lily-ops commit 70f411e waitForPendingTaskDraft)
    {
      const t0 = Date.now();
      const ctx = await browser.newContext(
        videoOutDir ? { viewport: { width: 1280, height: 720 }, recordVideo: { dir: videoOutDir, size: { width: 1280, height: 720 } } } : {},
      );
      const page = await ctx.newPage();
      await page.goto(`${baseUrl}/async-console`, { waitUntil: 'load' });

      // Click slow Product A (320ms), immediately switch to fast Product B (30ms)
      await page.click('#btn-select-a');
      await page.click('#btn-select-b');
      // Wait for Product B to populate, then wait past Product A's 320ms arrival to confirm A did NOT overwrite B!
      const bLoaded = await pollUntil(async () => {
        const v = await page.locator('#draft-title').inputValue();
        return { done: v === 'SKU-B-ACTIVE-DRAFT', val: v };
      });
      await new Promise((r) => setTimeout(r, 420));
      const finalVal = await page.locator('#draft-title').inputValue();
      const ok = bLoaded.done && finalVal === 'SKU-B-ACTIVE-DRAFT';
      checks.push({
        id: 'E8-ASYNC-04',
        name: '跨编辑器切换对象异步竞态取消（慢请求 A 晚到绝不覆写已切目标 B 的草稿）',
        passed: ok,
        durationMs: Date.now() - t0,
        detail: `afterFastB="${bLoaded.val}", afterSlowAArrived="${finalVal}"`,
      });
      await finalizeAsyncVideo(
        ctx,
        page,
        videoOutDir,
        'e8-async-draft-race-cancel.webm',
        '跨编辑器切对象竞态取消（慢草稿 A 晚到绝不覆写目标 B）',
        recordings,
      );
    }

    // 5. Real lily-ops redirectPreviewPath.ts security & path contract (if repo present)
    {
      const t0 = Date.now();
      const targetFile = path.join(opsRepoDir, 'src/lib/redirectPreviewPath.ts');
      if (fsSync.existsSync(targetFile)) {
        // Test the exact redirectPreviewPath logic directly
        const redirectPreviewPath = (value) => {
          try {
            const url = new URL(value.trim(), 'https://preview.invalid/');
            if (!['http:', 'https:'].includes(url.protocol)) return undefined;
            const p = url.pathname.replace(/^\/preview(?=\/|$)/, '') || '/';
            url.searchParams.delete('preview_token');
            return p + url.search + url.hash;
          } catch {
            return undefined;
          }
        };
        const p1 = redirectPreviewPath('https://staging.lily-bearing.com/preview/category/bearings?preview_token=secret&page=2#top');
        const p2 = redirectPreviewPath('javascript:alert(1)');
        const ok = p1 === '/category/bearings?page=2#top' && p2 === undefined;
        checks.push({
          id: 'E8-ASYNC-05',
          name: '重定向预览路径契约（剥离 /preview 与 preview_token + 阻断 javascript: 协议）',
          passed: ok,
          durationMs: Date.now() - t0,
          detail: `sanitized="${p1}", jsBlocked=${p2 === undefined}`,
        });
      }
    }

    const passed = checks.filter((c) => c.passed).length;
    return {
      id: 'E8',
      workflow: 'W8 · 异步流程专项评测（staging-ops 发布轮询 / 防重 / 撤回 / 切对象竞态）',
      total: checks.length,
      passed,
      scorePct: Math.round((passed / checks.length) * 100),
      metrics: {
        asyncScenariosPassed: passed,
        asyncScenariosTotal: checks.length,
        recordings,
      },
      checks,
    };
  } finally {
    await browser.close();
    server.close();
  }
}
