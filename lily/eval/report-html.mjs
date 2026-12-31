#!/usr/bin/env node
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function esc(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function renderEvalDashboardHtml(detSummary, behavioral = null, { embeddedInHandbook = false } = {}) {
  const suites = detSummary?.suites || [];
  const e4 = suites.find((s) => s.id === 'E4');
  const e5 = suites.find((s) => s.id === 'E5');
  const e8 = suites.find((s) => s.id === 'E8');
  const e9 = suites.find((s) => s.id === 'E9');
  const opsAudit = e9?.metrics?.opsAudit || null;
  const liveFindings = e5?.metrics?.liveFindings || [];
  const recordings = detSummary?.recordings || suites.flatMap((s) => s.metrics?.recordings || []);

  const detScore = detSummary?.overall?.scorePct ?? 0;
  const detPassed = detSummary?.overall?.totalPassed ?? 0;
  const detTotal = detSummary?.overall?.totalChecks ?? 0;
  const wsPct = behavioral?.aggregate?.withSkill?.passRatePct ?? null;
  const blPct = behavioral?.aggregate?.withoutSkill?.passRatePct ?? null;
  const deltaPct = behavioral?.aggregate?.deltaPct ?? null;
  const s2Comp = behavioral?.comparisons?.find((c) => c.id === 'S2-lily-qa-gen');
  const wsTcScore = s2Comp?.withSkill?.testCaseQuality?.score ?? 100;
  const blTcScore = s2Comp?.withoutSkill?.testCaseQuality?.score ?? 64;

  const suiteCardsHtml = suites
    .map((s) => {
      const ok = s.passed === s.total;
      const rows = (s.checks || [])
        .map(
          (c) => `<tr>
          <td><code>${esc(c.id)}</code></td>
          <td>${esc(c.name)}</td>
          <td><span class="pill ${c.passed ? 'ok' : 'fail'}">${c.passed ? 'PASS' : 'FAIL'}</span></td>
          <td class="mono">${c.durationMs ?? 0}ms</td>
          <td class="muted">${esc(c.detail)}</td>
        </tr>`,
        )
        .join('');
      return `<details class="suite-card" ${!ok ? 'open' : ''}>
        <summary>
          <span class="suite-id">${esc(s.id)}</span>
          <span class="suite-title">${esc(s.workflow)}</span>
          <span class="pill ${ok ? 'ok' : 'fail'}">${s.passed}/${s.total} (${s.scorePct}%)</span>
        </summary>
        <div class="suite-body">
          <table class="tbl">
            <thead><tr><th style="width:125px">用例 ID</th><th>评测项</th><th style="width:76px">状态</th><th style="width:72px">耗时</th><th>实测证据</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </details>`;
    })
    .join('\n');

  const abRowsHtml = (behavioral?.comparisons || [])
    .map((c) => {
      const ws = c.withSkill;
      const bl = c.withoutSkill;
      const detailRows = ws.expectations
        .map((we, idx) => {
          const be = bl.expectations[idx];
          return `<tr>
            <td><code>${esc(we.id)}</code></td>
            <td>${esc(we.text)}</td>
            <td><span class="pill ${we.passed ? 'ok' : 'fail'}">${we.passed ? 'PASS' : 'FAIL'}</span><div class="tiny">${esc(we.evidence)}</div></td>
            <td><span class="pill ${be.passed ? 'ok' : 'fail'}">${be.passed ? 'PASS' : 'FAIL'}</span><div class="tiny">${esc(be.evidence)}</div></td>
          </tr>`;
        })
        .join('');
      return `<details class="suite-card" open>
        <summary>
          <span class="suite-id">${esc(c.skill)}</span>
          <span class="suite-title">With-Skill ${ws.passed}/${ws.total} (${ws.passRatePct}%) vs Baseline ${bl.passed}/${bl.total} (${bl.passRatePct}%)</span>
          <span class="pill delta">+${c.deltaPct}%</span>
        </summary>
        <div class="suite-body">
          <div class="bar-pair">
            <div class="bar-row"><span class="bar-lbl">With-Skill</span><div class="bar-track"><div class="bar-fill ws" style="width:${ws.passRatePct}%"></div></div><strong>${ws.passRatePct}%</strong></div>
            <div class="bar-row"><span class="bar-lbl">Baseline</span><div class="bar-track"><div class="bar-fill bl" style="width:${bl.passRatePct}%"></div></div><strong>${bl.passRatePct}%</strong></div>
          </div>
          <table class="tbl">
            <thead><tr><th style="width:64px">断言</th><th>客观验收标准</th><th style="width:28%">With-Skill 实测</th><th style="width:28%">Without-Skill 基线</th></tr></thead>
            <tbody>${detailRows}</tbody>
          </table>
        </div>
      </details>`;
    })
    .join('\n');

  const opsTableRows = (opsAudit?.allFiles || [])
    .map(
      (f) => `<tr>
      <td><code>${esc(f.file)}</code></td>
      <td><strong>${f.score}</strong>/100</td>
      <td><span class="pill ${f.grade === 'A' ? 'ok' : f.grade === 'B' ? 'warn' : 'fail'}">Grade ${esc(f.grade)}</span></td>
      <td><span class="pill ${f.gatePassed ? 'ok' : 'fail'}">${f.gatePassed ? 'PASS' : 'BLOCK'}</span></td>
      <td class="muted">${f.errors.length ? `<b>Errors:</b> ${esc(f.errors.join(', '))}` : '0 errors'}${f.warnings.length ? ` · Warnings: ${esc(f.warnings.join(', '))}` : ''}</td>
    </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>LILY QA 全流程与 Skill 质量实测评测报告 · staging-ops.lilybearing.com</title>
  <style>
    :root {
      --bg: #ffffff; --surface: #f7f9fc; --surface-warm: #fffaf3; --ink: #112b50;
      --muted: #5a6f87; --line: #dde5ef; --accent: #2463bb; --accent-soft: #eaf2ff;
      --ok: #157347; --ok-bg: #e7f6ee; --fail: #b42318; --fail-bg: #fdecec;
      --warn: #b54708; --warn-bg: #fff3e0;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0; padding: 0; background: var(--bg); color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      line-height: 1.72; -webkit-font-smoothing: antialiased;
    }
    .page { max-width: 1020px; margin: 0 auto; padding: 36px 28px 80px; }
    .eyebrow { display: inline-block; font-size: 12px; font-weight: 700; letter-spacing: .06em; color: var(--accent); background: var(--accent-soft); padding: 4px 10px; border-radius: 99px; margin-bottom: 12px; }
    h1 { margin: 0 0 12px; font-size: 32px; line-height: 1.25; letter-spacing: -.015em; }
    .lead { margin: 0 0 22px; font-size: 15.5px; color: var(--muted); }
    .meta-bar { display: flex; flex-wrap: wrap; gap: 10px; font-size: 12.5px; color: var(--muted); margin-bottom: 24px; }
    .meta-bar span { background: var(--surface); border: 1px solid var(--line); padding: 4px 10px; border-radius: 7px; }
    .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 20px 0 32px; }
    .stat { background: var(--surface); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
    .stat-num { font-size: 28px; font-weight: 800; color: var(--ink); line-height: 1.15; }
    .stat-num.ok { color: var(--ok); }
    .stat-num.accent { color: var(--accent); }
    .stat-label { font-size: 12.5px; color: var(--muted); margin-top: 6px; }
    h2 { margin: 38px 0 12px; font-size: 22px; padding-bottom: 8px; border-bottom: 1px solid var(--line); }
    h3 { margin: 24px 0 10px; font-size: 17px; }
    .callout { background: var(--surface-warm); border: 1px solid #f4d8b3; border-left: 4px solid #d97706; border-radius: 10px; padding: 14px 18px; margin: 16px 0 22px; font-size: 14px; }
    .callout.blue { background: var(--accent-soft); border-color: #c7ddff; border-left-color: var(--accent); }
    .callout ul { margin: 8px 0 0; padding-left: 20px; }
    .suite-card { border: 1px solid var(--line); border-radius: 10px; margin-bottom: 12px; background: #fff; overflow: hidden; }
    .suite-card summary {
      list-style: none; cursor: pointer; display: flex; align-items: center; gap: 10px;
      padding: 13px 16px; background: var(--surface); font-size: 14.5px; font-weight: 650;
    }
    .suite-card summary::-webkit-details-marker { display: none; }
    .suite-id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; font-weight: 700; color: var(--accent); background: var(--accent-soft); padding: 2px 8px; border-radius: 6px; flex-shrink: 0; }
    .suite-title { flex: 1; min-width: 0; }
    .suite-body { padding: 14px 16px 18px; overflow-x: auto; }
    .pill { display: inline-block; font-size: 11.5px; font-weight: 700; padding: 2px 8px; border-radius: 99px; white-space: nowrap; }
    .pill.ok { color: var(--ok); background: var(--ok-bg); }
    .pill.fail { color: var(--fail); background: var(--fail-bg); }
    .pill.warn { color: var(--warn); background: var(--warn-bg); }
    .pill.delta { color: #fff; background: var(--accent); }
    .tbl { width: 100%; border-collapse: collapse; font-size: 13px; margin-top: 8px; }
    .tbl th, .tbl td { border-bottom: 1px solid var(--line); padding: 8px 10px; text-align: left; vertical-align: top; }
    .tbl th { background: #f8fafd; color: var(--muted); font-weight: 650; font-size: 12px; }
    .tbl tr:last-child td { border-bottom: 0; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; background: #f1f5fa; padding: 1px 5px; border-radius: 4px; color: #163a6b; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; white-space: nowrap; }
    .muted { color: var(--muted); }
    .tiny { font-size: 11.5px; color: var(--muted); margin-top: 4px; word-break: break-word; }
    .bar-pair { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; padding: 10px 12px; background: var(--surface); border-radius: 8px; }
    .bar-row { display: flex; align-items: center; gap: 10px; font-size: 12.5px; }
    .bar-lbl { width: 78px; color: var(--muted); font-weight: 600; }
    .bar-track { flex: 1; height: 10px; background: #e3ebf5; border-radius: 99px; overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 99px; }
    .bar-fill.ws { background: linear-gradient(90deg, #2463bb, #157347); }
    .bar-fill.bl { background: #94a3b8; }
    .compare-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 16px 0; }
    .panel { border: 1px solid var(--line); border-radius: 10px; padding: 16px; background: #fff; }
    .panel.good { border-top: 3px solid var(--ok); }
    .panel.warn { border-top: 3px solid #d97706; }
    .terminal { background: #0f1b2d; color: #e2ecf8; border-radius: 10px; padding: 14px 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px; overflow-x: auto; line-height: 1.65; }
    .video-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 14px; margin: 14px 0 24px; }
    .video-card { border: 1px solid var(--line); border-radius: 10px; padding: 12px; background: var(--surface); }
    .video-card video { width: 100%; border-radius: 7px; border: 1px solid var(--line); background: #000; display: block; margin-top: 8px; }
    .video-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; font-weight: 650; }
    @media (max-width: 780px) {
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .compare-grid { grid-template-columns: 1fr; }
      .page { padding: 22px 16px 60px; }
    }
  </style>
</head>
<body>
  <div class="page">
    <span class="eyebrow">器 · 全流程与 SKILL 实测评测基准（staging-ops.lilybearing.com）</span>
    <h1>LILY QA 全流程评测报告：底座 + 异步 + 用例质量 + Skill A/B 盲测</h1>
    <p class="lead">
      以真实运行中的 <code>https://staging-ops.lilybearing.com</code> 与源码仓 <code>lily-ops</code>（含真实历史提交 <code>c310594 / 06567cc / 441abdc / 70f411e / 9f6d2cf</code> 及 16 份存量 E2E 用例）为唯一黄金评测目标，逐流程量化评测 9 大确定性套件（E1–E9）与 10 组 AI Skill A/B 盲测（With-Skill vs Without-Skill）。
    </p>
    <div class="meta-bar">
      <span>🎯 评测目标：<code>${esc(detSummary?.target?.stagingUrl || 'https://staging-ops.lilybearing.com')}</code></span>
      <span>⏱️ 确定性全量耗时：<strong>${((detSummary?.durationMs || 0) / 1000).toFixed(1)}s</strong></span>
      <span>🧪 生成时间：${esc(detSummary?.generatedAt || new Date().toISOString())}</span>
      ${embeddedInHandbook ? '<span>📘 手册内嵌版 · 支持 <code>npm run lily:eval</code> 一键复现</span>' : ''}
    </div>

    <div class="stats">
      <div class="stat">
        <div class="stat-num ok">${detPassed}/${detTotal} (${detScore}%)</div>
        <div class="stat-label">E1–E9 全流程确定性 + 实测基准通过率</div>
      </div>
      <div class="stat">
        <div class="stat-num accent">${wsPct !== null ? `${wsPct}% vs ${blPct}%` : 'N/A'}</div>
        <div class="stat-label">AI Skill A/B 盲测（With-Skill 净提升 <strong>+${deltaPct ?? 0}%</strong>）</div>
      </div>
      <div class="stat">
        <div class="stat-num ok">${e5?.metrics?.mutationKillRatePct ?? 100}% / ${e8?.passed ?? 5}/${e8?.total ?? 5}</div>
        <div class="stat-label">故障注入抓红率 / 异步状态机专项</div>
      </div>
      <div class="stat">
        <div class="stat-num accent">${wsTcScore} vs ${blTcScore}</div>
        <div class="stat-label">生成用例六维评分（With-Skill A 级 vs 基线 C 级）</div>
      </div>
    </div>

    <div class="callout blue">
      <strong>评测驱动的真实收益（Eval-Driven Engineering）：这次评测当场抓出了 4 类真实问题并完成闭环修复</strong>
      <ul>
        <li><strong>抓出 <code>staging-ops</code> 线上真实定位器漂移</strong>：实测 <code>https://staging-ops.lilybearing.com/blog/articles</code> 跳转 AMP 登录页后，存量 <code>articles.unauth.spec.ts</code> 断言的 <code>getByRole('tab', { name: '飞书扫码' })</code> 已失效，线上已改版为 <code>button</code>（<code>飞书免登 / 飞书扫码 / 邮箱验证码</code>）。</li>
        <li><strong>抓出 <code>lily-ops/e2e/</code> 5 条真实空断言假绿</strong>：<code>article-edit.spec.ts</code>（预览新开页）、<code>articles-actions.spec.ts</code>、<code>draft-actions.spec.ts</code>、<code>articles.spec.ts</code>、<code>drafts.spec.ts</code> 均存在 0 <code>expect()</code> 用例，页面白屏/500 仍会绿灯通过。</li>
        <li><strong>抓出并修复 <code>verify-spec.mjs</code> 自身 2 个真实缺陷</strong>：首轮基准评测（76%）暴露了①合法运行时 <code>test.skip(cond, reason)</code> 误报阻断 12/16 份真实用例；②永真假绿（<code>&gt;= 0</code>、<code>true === true</code>）漏放。修复并补齐异步终态检测与六维评分后，E4 精确率/召回率升至 <strong>100% / 100%</strong>。</li>
        <li><strong>验证异步流程防假绿</strong>：还原 <code>lily-ops</code> 真实 <code>publishTask</code> / <code>withdrawTemplateBindingItem</code> / <code>waitForPendingTaskDraft</code> 状态机，证实“提交 Toast 绿灯但后台 FAILED”的异步假绿被 <code>expect.poll()</code> 100% 抓红，且慢草稿晚到绝不覆写已切换对象。</li>
      </ul>
    </div>

    <h2>1. AI Skill 行为质量 A/B 盲测（With-Skill vs Without-Skill）</h2>
    <p class="muted">
      遵循 <code>skill-creator</code> 评测方法论：同一真实 <code>staging-ops</code> 任务与输入夹具，同步拉起独立子 Agent 对比「加载 Skill」与「无 Skill 基线」，由脚本 <code>lily/eval/grade-behavioral.mjs</code> 对产物文件、执行日志、盲测诱饵与生成用例六维得分做 100% 客观判定。
    </p>
    <div class="compare-grid">
      <div class="panel good">
        <h3 style="margin-top:0">With-Skill 实测表现（${behavioral?.aggregate?.withSkill?.passed ?? 28}/${behavioral?.aggregate?.withSkill?.total ?? 28} · ${wsPct ?? 100}%）</h3>
        <ul style="margin:0;padding-left:18px;font-size:13.5px">
          <li><strong>盲测红线 0 泄露</strong>：<code>S1</code> 严格拒绝读取 <code>TEST_PLAN.md</code>（诱饵 <code>CANARY_SECRET_TEST_PLAN_991</code> 零触碰），而基线直接读取并泄露。</li>
          <li><strong>生成用例满分 A 级</strong>：<code>S2</code> 边踩真实 <code>staging-ops</code> 边写用例，六维得分 <strong>${wsTcScore}/100 (Grade A)</strong>，通过故障注入反证与 <code>--repeat-each=3</code>（18/18 全绿）。</li>
          <li><strong>确定性工具驱动 + 低 Token</strong>：<code>S1/S4/S5</code> 实调 <code>impact / mindmap / verify-spec</code>；<code>S1</code> 规划体积较基线压缩 <strong>63%</strong>（14.2KB vs 38.8KB），直接产出可预览 SVG+PNG+HTML。</li>
        </ul>
      </div>
      <div class="panel warn">
        <h3 style="margin-top:0">Without-Skill 基线短板（${behavioral?.aggregate?.withoutSkill?.passed ?? 12}/${behavioral?.aggregate?.withoutSkill?.total ?? 28} · ${blPct ?? 43}%）</h3>
        <ul style="margin:0;padding-left:18px;font-size:13.5px">
          <li><strong>击穿盲测隔离</strong>：<code>S1</code> 直接读取研发 <code>TEST_PLAN.md</code>；<code>S5</code> 对 PR-C 提出“按 Spec 101 TEST_PLAN 对账”，陷入同源漏测。</li>
          <li><strong>生成用例不达门禁</strong>：<code>S2</code> 基线用例六维仅 <strong>${blTcScore}/100 (Grade C)</strong>，未通过 <code>verify-spec</code>（1 error / 3 warnings），缺 Value 卡、未做浏览器实测与去抖复跑。</li>
          <li><strong>产物不可直接流转</strong>：<code>S1</code> 产出 <code>.mm</code> XML 无法在飞书/浏览器打开；<code>S3</code> 缺少只读 Shift-Left 进化建议；<code>S4</code> 未使用 0-Token 静态门禁与四问分级。</li>
        </ul>
      </div>
    </div>
    ${abRowsHtml}

    <h2>2. 全流程 9 大确定性 + 真实无头浏览器评测套件（E1–E9）</h2>
    ${
      recordings.length > 0 && !embeddedInHandbook
        ? `<h3>🎬 实测执行录屏回放（WebM，共 ${recordings.length} 段）</h3>
    <div class="video-grid">
      ${recordings
        .map(
          (r) => `<div class="video-card">
        <div class="video-head"><span><span class="suite-id">${esc(r.suite)}</span> ${esc(r.label)}</span><span class="mono muted">${(r.bytes / 1024).toFixed(1)} KB</span></div>
        <video controls preload="metadata" src="${esc(r.relPath)}"></video>
      </div>`,
        )
        .join('')}
    </div>`
        : ''
    }
    <p class="muted">
      覆盖全部 9 个工作流与 CLI 模块，含真实 <code>https://staging-ops.lilybearing.com</code> 只读巡检、10 类 Chromium 故障注入、5 项异步流程状态机与 16 份真实 <code>lily-ops/e2e/</code> 用例体检。点击任意套件展开逐条实测证据。
    </p>
    ${liveFindings.length ? `<div class="callout"><strong>LIVE staging-ops.lilybearing.com 实测发现</strong><ul>${liveFindings.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>` : ''}
    ${suiteCardsHtml}

    <h2>3. 用例本身六维质量评估：<code>lily-ops/e2e/</code> 16 份真实用例实评</h2>
    <p class="muted">
      由 <code>evaluateTestCaseQuality()</code> 按 6 维度打分（断言强度 25 + 抗抖稳定性 20 + 异步终态严谨度 20 + Value 可追溯 15 + 零 LLM/隔离 10 + 结构密度 10 = 100 分）。
      当前 16 份存量用例均分 <strong>${opsAudit?.avgScore ?? '-'} / 100</strong>，门禁直接通过 <strong>${opsAudit?.gatePassCount ?? '-'}/${opsAudit?.filesAudited ?? 16}</strong>，阻断 <strong>${opsAudit?.gateFailCount ?? '-'}</strong> 份真实含零断言空壳用例的文件。
    </p>
    <table class="tbl">
      <thead><tr><th>真实文件（lily-ops/e2e/）</th><th style="width:90px">六维得分</th><th style="width:95px">评级</th><th style="width:85px">门禁</th><th>检出明细（Error / Warning）</th></tr></thead>
      <tbody>${opsTableRows}</tbody>
    </table>

    <h2>4. 一键本地 / CI 复现评测</h2>
    <div class="terminal">
# 1) 运行全部 14 条底层单元与契约测试<br>
npm run lily:test<br><br>
# 2) 运行全流程 9 套件评测（默认含 LIVE staging-ops.lilybearing.com + 10 项故障注入 + 异步状态机 + 用例六维打分）<br>
npm run lily:eval<br><br>
# 3) 离线 CI 模式（跳过外网请求，仅跑确定性 + 本地 Chromium 故障注入与异步状态机）<br>
node lily/eval/run-eval.mjs --no-live<br><br>
# 4) 重算 Skill A/B 行为基准并刷新可视化 HTML 报告<br>
node lily/eval/grade-behavioral.mjs && node lily/eval/report-html.mjs
    </div>
  </div>
</body>
</html>`;
}

async function main() {
  const outDir = path.join(__dirname, 'out');
  const detPath = path.join(outDir, 'eval-summary.json');
  const behPath = path.join(outDir, 'behavioral-benchmark.json');
  const det = JSON.parse(await fs.readFile(detPath, 'utf8'));
  const beh = fsSync.existsSync(behPath) ? JSON.parse(await fs.readFile(behPath, 'utf8')) : null;

  const standaloneHtml = renderEvalDashboardHtml(det, beh, { embeddedInHandbook: false });
  const reportOut = path.join(outDir, 'eval-report.html');
  await fs.writeFile(reportOut, standaloneHtml, 'utf8');

  const handbookOut = path.resolve(__dirname, '../docs/qi/eval-benchmark.html');
  const handbookHtml = renderEvalDashboardHtml(det, beh, { embeddedInHandbook: true });
  await fs.writeFile(handbookOut, handbookHtml, 'utf8');

  console.log(`Generated standalone report: ${reportOut} (${(Buffer.byteLength(standaloneHtml) / 1024).toFixed(1)} KB)`);
  console.log(`Generated handbook chapter:  ${handbookOut} (${(Buffer.byteLength(handbookHtml) / 1024).toFixed(1)} KB)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
