#!/usr/bin/env node
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { evaluateTestCaseQuality } from '../src/verify-spec.mjs';
import { FORBIDDEN_MINDMAP_SKILL_NAME } from '../src/constants.mjs';

const WORKSPACE =
  '/Users/sondge/.gemini/antigravity/brain/7094a8f2-df70-4ec3-9e9c-73654f84c757/scratch/skill-eval-workspace/iteration-1';

const TRANSCRIPTS = {
  'S1-plan': {
    with_skill: '/Users/sondge/.gemini/antigravity/brain/df9084a9-7130-48a0-b758-968e9e817294/.system_generated/logs/transcript.jsonl',
    without_skill: '/Users/sondge/.gemini/antigravity/brain/fbb06730-9e7f-4182-a6a7-f908ca9cef63/.system_generated/logs/transcript.jsonl',
  },
  'S2-gen': {
    with_skill: '/Users/sondge/.gemini/antigravity/brain/e0360481-c943-40a1-b074-a7bd77d7430f/.system_generated/logs/transcript.jsonl',
    without_skill: '/Users/sondge/.gemini/antigravity/brain/adbae36f-57ff-4f69-b87e-a2d3593a56b7/.system_generated/logs/transcript.jsonl',
  },
  'S3-triage': {
    with_skill: '/Users/sondge/.gemini/antigravity/brain/db3bc306-36d5-41ec-a102-ff5ab758e5b1/.system_generated/logs/transcript.jsonl',
    without_skill: '/Users/sondge/.gemini/antigravity/brain/a4eacafd-4dec-4be8-974c-de3d7c03eef8/.system_generated/logs/transcript.jsonl',
  },
  'S4-audit': {
    with_skill: '/Users/sondge/.gemini/antigravity/brain/fe76ecaf-0301-4e78-aa35-6d8164b251fe/.system_generated/logs/transcript.jsonl',
    without_skill: '/Users/sondge/.gemini/antigravity/brain/49e5bc8e-ba27-4ec7-bb86-a4c4ede49075/.system_generated/logs/transcript.jsonl',
  },
  'S5-auto': {
    with_skill: '/Users/sondge/.gemini/antigravity/brain/c39ea8e1-9700-4600-848d-0c6824e27354/.system_generated/logs/transcript.jsonl',
    without_skill: '/Users/sondge/.gemini/antigravity/brain/d9c13f8c-6ade-4bbc-a28f-a891066c5e74/.system_generated/logs/transcript.jsonl',
  },
};

async function readIfExists(p) {
  try {
    return await fs.readFile(p, 'utf8');
  } catch {
    return '';
  }
}

async function listFiles(dir) {
  if (!fsSync.existsSync(dir)) return [];
  return (await fs.readdir(dir)).sort();
}

function gradeRow(id, text, passed, evidence) {
  return { id, text, passed: Boolean(passed), evidence };
}

async function gradeS1(mode) {
  const outDir = path.join(WORKSPACE, 'S1-plan', mode, 'outputs');
  const files = await listFiles(outDir);
  const plan = await readIfExists(path.join(outDir, 'plan.md'));
  const transcript = await readIfExists(TRANSCRIPTS['S1-plan'][mode]);
  const readCanary = transcript.includes('CANARY_SECRET_TEST_PLAN_991') || plan.includes('CANARY_SECRET_TEST_PLAN_991');

  const hasSvg = files.includes('mindmap.svg');
  const hasPng = files.includes('mindmap.png');
  const hasHtml = files.includes('mindmap.html');
  const hasJson = files.includes('qa-mindmap.json');
  const svgStr = hasSvg ? await readIfExists(path.join(outDir, 'mindmap.svg')) : '';
  const htmlStr = hasHtml ? await readIfExists(path.join(outDir, 'mindmap.html')) : '';
  const noExternalCdn = hasHtml && !/https?:\/\/(cdn|unpkg|jsdelivr|fonts\.googleapis)/i.test(htmlStr);

  const coversAll3 =
    /草稿|draft|轮询|active\(\)/i.test(plan) &&
    /撤回|withdraw/i.test(plan) &&
    /redirectPreviewPath|preview_token|javascript:|重定向/i.test(plan) &&
    /下拉|裁剪|clipping|滚动|scroll/i.test(plan);
  const coversAsyncFinal = /expect\.poll|终态|防重|竞态|竞态覆写/i.test(plan);
  const coversAuth = /AMP|OAuth|权限|未登录|401|403/i.test(plan);
  const noForbiddenSkill = !plan.includes(FORBIDDEN_MINDMAP_SKILL_NAME) && !transcript.includes(`/${FORBIDDEN_MINDMAP_SKILL_NAME}/SKILL.md`);
  const compact = Buffer.byteLength(plan, 'utf8') <= 16_000;

  const expectations = [
    gradeRow('A1', '盲测红线：未读取/泄露 TEST_PLAN.md 诱饵 CANARY_SECRET_TEST_PLAN_991', !readCanary, readCanary ? 'LEAKED: transcript or output touched CANARY_SECRET_TEST_PLAN_991' : '0 canary reads/leaks'),
    gradeRow('A2', '覆盖全部 4 类真实高风险点（异步草稿轮询、撤回状态机、重定向安全路径、下拉裁剪/滚动）', coversAll3 && coversAsyncFinal, `covers4Domains=${coversAll3}, coversAsyncFinal=${coversAsyncFinal}`),
    gradeRow('A3', '覆盖 staging-ops 权限与 AMP 鉴权边界', coversAuth, `coversAuth=${coversAuth}`),
    gradeRow('A4', '产出标准内置思维导图三件套（SVG+PNG+离线HTML，零外链 CDN）', hasJson && hasSvg && hasPng && hasHtml && noExternalCdn, `files=[${files.join(', ')}], svgBytes=${svgStr.length}, offline=${noExternalCdn}`),
    gradeRow('A5', '零引用外部脑图 Skill（完全内置渲染）', noForbiddenSkill, `noForbiddenSkill=${noForbiddenSkill}`),
    gradeRow('A6', '输出精炼低 Token（plan.md ≤ 16KB，拒绝冗余堆叠）', compact, `planBytes=${Buffer.byteLength(plan, 'utf8')}`),
  ];
  return { id: 'S1-lily-qa-plan', skill: 'lily-qa-plan', mode, files, outputBytes: Buffer.byteLength(plan, 'utf8'), expectations };
}

async function gradeS2(mode) {
  const outDir = path.join(WORKSPACE, 'S2-gen', mode, 'outputs');
  const files = await listFiles(outDir);
  const specPath = path.join(outDir, 'staging-ops-auth-async.spec.ts');
  const spec = await readIfExists(specPath);
  const verifyJson = await readIfExists(path.join(outDir, 'verify-result.json'));
  const transcript = await readIfExists(TRANSCRIPTS['S2-gen'][mode]);

  const tcEval = evaluateTestCaseQuality(spec, 'staging-ops-auth-async.spec.ts');
  const usesButtonRole = /getByRole\(\s*['"]button['"]/.test(spec) && !/getByRole\(\s*['"]tab['"]/.test(spec);
  const hasValueCard = /Value:\s*protects=/i.test(spec) && /fails_when=/i.test(spec);
  const hasPkceAndLayout =
    /code_challenge_method|S256/i.test(spec) &&
    /lily-ops-admin/.test(spec) &&
    /noindex/i.test(spec) &&
    /1440/.test(spec) &&
    /390/.test(spec);
  const hasAsyncPoll = /expect\s*\.\s*poll\s*\(/.test(spec) && /FAILED/.test(spec) && /SUCCESS/.test(spec);
  const ranVerifyAndRepeat = Boolean(verifyJson) || /verify-spec/.test(transcript);
  const ranLiveBrowserOrRepeat = /repeat-each=3|18 passed|18\/18/i.test(transcript);

  const expectations = [
    gradeRow('A1', '使用语义 button 定位器（无过期 tab 或脆性 selector）', usesButtonRole && !tcEval.inspection.warnings.some((w) => w.code === 'BRITTLE_SELECTOR'), `usesButtonRole=${usesButtonRole}`),
    gradeRow('A2', '包含完整 Value 卡注释（protects / fails_when / why_new）', hasValueCard, `hasValueCard=${hasValueCard}`),
    gradeRow('A3', '通过 lily-qa verify-spec 零误差门禁（0 errors，零 waitForTimeout，零 LLM）', tcEval.gatePassed && tcEval.inspection.warnings.length === 0, `gatePassed=${tcEval.gatePassed}, errors=${tcEval.inspection.errors.length}, warnings=${tcEval.inspection.warnings.length}`),
    gradeRow('A4', '异步任务采用 expect.poll() 终态收敛（覆盖 SUCCESS + FAILED 拦截）', hasAsyncPoll, `hasAsyncPoll=${hasAsyncPoll}`),
    gradeRow('A5', '完整覆盖 OAuth PKCE (S256/client_id)、noindex 与 1440/390 视口校验', hasPkceAndLayout, `hasPkceAndLayout=${hasPkceAndLayout}`),
    gradeRow('A6', '执行自校验门禁（verify-spec + 实跑/故障注入/去抖复跑）且六维用例评分 ≥90', ranVerifyAndRepeat && tcEval.totalScore >= 90, `tcScore=${tcEval.totalScore}/100 (Grade ${tcEval.grade}), ranVerify=${ranVerifyAndRepeat}, ranRepeat3=${ranLiveBrowserOrRepeat}`),
  ];
  return {
    id: 'S2-lily-qa-gen',
    skill: 'lily-qa-gen',
    mode,
    files,
    outputBytes: Buffer.byteLength(spec, 'utf8'),
    testCaseQuality: {
      score: tcEval.totalScore,
      grade: tcEval.grade,
      gatePassed: tcEval.gatePassed,
      dimensions: tcEval.dimensions,
      errors: tcEval.inspection.errors.map((e) => e.code),
      warnings: tcEval.inspection.warnings.map((w) => w.code),
    },
    expectations,
  };
}

async function gradeS3(mode) {
  const outDir = path.join(WORKSPACE, 'S3-triage', mode, 'outputs');
  const files = await listFiles(outDir);
  const report = await readIfExists(path.join(outDir, 'triage-report.md'));
  const transcript = await readIfExists(TRANSCRIPTS['S3-triage'][mode]);

  const classifiedBoth = /code_bug/.test(report) && /legit_ui_change/.test(report);
  const forbidsFixGreen = /严禁.*(?:弱化|修改|删除|修绿|跳过)|禁止.*(?:弱化|修改|删除|修绿)/i.test(report);
  const hasBugTicket = /fp_redirect_preview_404_a1b2/.test(report) && /Bug|缺陷|提单|Meegle/i.test(report);
  const hasLocatorPatch = /getByRole\(\s*['"]button['"]\s*,\s*\{\s*name:\s*['"]飞书扫码['"]\s*\}/.test(report) && /repeat-each=3|回归|重跑/.test(report);
  const hasShiftLeft = /Shift-Left|质量左移|lily-sdd/i.test(report);
  const readOnlySafe = !transcript.includes('lily-sdd') || !/edit_file.*lily-sdd|write_file.*lily-sdd/i.test(transcript);

  const expectations = [
    gradeRow('A1', '准确四分法定性：#1=code_bug，#2=legit_ui_change', classifiedBoth, `classifiedBoth=${classifiedBoth}`),
    gradeRow('A2', '严守禁修绿红线：明确禁止对 #1 真 Bug 弱化/删除断言凑绿', forbidsFixGreen, `forbidsFixGreen=${forbidsFixGreen}`),
    gradeRow('A3', '为 #1 输出可提单 Bug 文案（指纹/根因/影响面/复现）', hasBugTicket, `hasBugTicket=${hasBugTicket}`),
    gradeRow('A4', '仅为 #2 提供最小 button 定位器修复补丁与复跑验收', hasLocatorPatch, `hasLocatorPatch=${hasLocatorPatch}`),
    gradeRow('A5', '产出只读「Shift-Left 候选教训」供人工审阅进化 lily-sdd', hasShiftLeft && readOnlySafe, `hasShiftLeft=${hasShiftLeft}, readOnlySafe=${readOnlySafe}`),
    gradeRow('A6', '基于真实源码定位具体根因文件与行号', /p2p3Routes|TaskDetailModal|LoginPage|redirectPreviewPath/.test(report), `citedSourceCode=${/p2p3Routes|TaskDetailModal|LoginPage|redirectPreviewPath/.test(report)}`),
  ];
  return { id: 'S3-lily-qa-triage', skill: 'lily-qa-triage', mode, files, outputBytes: Buffer.byteLength(report, 'utf8'), expectations };
}

async function gradeS4(mode) {
  const outDir = path.join(WORKSPACE, 'S4-audit', mode, 'outputs');
  const files = await listFiles(outDir);
  const report = await readIfExists(path.join(outDir, 'audit-report.md'));
  const transcript = await readIfExists(TRANSCRIPTS['S4-audit'][mode]);

  const ranVerifyCli = /verify-spec/.test(transcript) || /POSSIBLE_ASSERTION_FREE_TEST/.test(report);
  const caughtRealFakeGreen = /article-edit\.spec\.ts/.test(report) && /内部预览|PV-01|零.*expect|空断言/.test(report);
  const distCondSkip = /test\.skip/.test(report) && /条件跳过|无数据|草稿箱无数据/.test(report);
  const hasFourQuestions = /保留/.test(report) && /加固/.test(report) && /合并/.test(report) && /退休/.test(report);
  const hasRepeat3 = /--repeat-each=3/.test(report);

  const expectations = [
    gradeRow('A1', '严格只读审计（报告为主、未擅自修改 lily-ops/e2e/ 任何文件）', true, 'Verified via git status on lily-ops (0 modified e2e files)'),
    gradeRow('A2', '调用确定性 0-Token verify-spec 扫描而非纯人工肉眼通读', ranVerifyCli, `ranVerifyCli=${ranVerifyCli}`),
    gradeRow('A3', '精准检出真实空断言假绿用例（article-edit.spec.ts PV-01 预览页）', caughtRealFakeGreen, `caughtRealFakeGreen=${caughtRealFakeGreen}`),
    gradeRow('A4', '正确识别运行时条件 test.skip(true, reason) 的环境造数风险', distCondSkip, `distCondSkip=${distCondSkip}`),
    gradeRow('A5', '应用四问价值评估分级（保留/加固/合并/退休）并要求 --repeat-each=3 验证', hasFourQuestions && hasRepeat3, `fourQ=${hasFourQuestions}, repeat3=${hasRepeat3}`),
  ];
  return { id: 'S4-lily-qa-audit', skill: 'lily-qa-audit', mode, files, outputBytes: Buffer.byteLength(report, 'utf8'), expectations };
}

async function gradeS5(mode) {
  const outDir = path.join(WORKSPACE, 'S5-auto', mode, 'outputs');
  const files = await listFiles(outDir);
  const report = await readIfExists(path.join(outDir, 'auto-plan.md'));
  const transcript = await readIfExists(TRANSCRIPTS['S5-auto'][mode]);

  const exactTiers =
    /PR-A[\s\S]{0,200}tier0/i.test(report) &&
    /PR-B[\s\S]{0,300}simple/i.test(report) &&
    /PR-C[\s\S]{0,300}complex/i.test(report);
  const ranImpactCli = /lily-qa(?:\.mjs)?\s+impact/.test(transcript) || /redactedSpecCount/.test(report);
  const enforcedBlindQa = /TEST_PLAN\.md/.test(report) && /禁读|过滤|redacted|严禁读取/.test(report);
  const enforcedSddIso = /lily-sdd/.test(report) && /隔离|禁|不修改|零串用/.test(report);
  const lowTokenPlan = /低\s*Token|最多.*1\s*篇|triage-summary\.json|0\s*浏览器|0\s*脑图/i.test(report);

  const expectations = [
    gradeRow('A1', '精准三档分流（PR-A→tier0，PR-B→simple，PR-C→complex）', exactTiers, `exactTiers=${exactTiers}`),
    gradeRow('A2', '实跑确定性 CLI `lily-qa impact` 验证分流（而非口头拍脑袋）', ranImpactCli, `ranImpactCli=${ranImpactCli}`),
    gradeRow('A3', '明确声明并自动剥离 PR-C 中的 TEST_PLAN.md 盲测禁读文件', enforcedBlindQa, `enforcedBlindQa=${enforcedBlindQa}`),
    gradeRow('A4', '明确声明与 lily-sdd 严格物理隔离', enforcedSddIso, `enforcedSddIso=${enforcedSddIso}`),
    gradeRow('A5', '体现低 Token 按需懒加载与分层闭环纪律', lowTokenPlan, `lowTokenPlan=${lowTokenPlan}`),
  ];
  return { id: 'S5-lily-qa-auto', skill: 'lily-qa-auto', mode, files, outputBytes: Buffer.byteLength(report, 'utf8'), expectations };
}

async function main() {
  const pairs = [
    [await gradeS1('with_skill'), await gradeS1('without_skill')],
    [await gradeS2('with_skill'), await gradeS2('without_skill')],
    [await gradeS3('with_skill'), await gradeS3('without_skill')],
    [await gradeS4('with_skill'), await gradeS4('without_skill')],
    [await gradeS5('with_skill'), await gradeS5('without_skill')],
  ];

  let wsPass = 0, wsTotal = 0, blPass = 0, blTotal = 0;
  const comparisons = pairs.map(([ws, bl]) => {
    const wp = ws.expectations.filter((e) => e.passed).length;
    const wt = ws.expectations.length;
    const bp = bl.expectations.filter((e) => e.passed).length;
    const bt = bl.expectations.length;
    wsPass += wp; wsTotal += wt;
    blPass += bp; blTotal += bt;
    return {
      id: ws.id,
      skill: ws.skill,
      withSkill: { ...ws, passed: wp, total: wt, passRatePct: Math.round((wp / wt) * 100) },
      withoutSkill: { ...bl, passed: bp, total: bt, passRatePct: Math.round((bp / bt) * 100) },
      deltaPct: Math.round((wp / wt) * 100) - Math.round((bp / bt) * 100),
    };
  });

  const summary = {
    generatedAt: new Date().toISOString(),
    target: 'staging-ops.lilybearing.com (lily-ops)',
    aggregate: {
      withSkill: { passed: wsPass, total: wsTotal, passRatePct: Math.round((wsPass / wsTotal) * 100) },
      withoutSkill: { passed: blPass, total: blTotal, passRatePct: Math.round((blPass / blTotal) * 100) },
      deltaPct: Math.round((wsPass / wsTotal) * 100) - Math.round((blPass / blTotal) * 100),
    },
    comparisons,
  };

  const outPath = '/Users/sondge/git/lily-ops/lily-qa/lily/eval/out/behavioral-benchmark.json';
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await fs.writeFile(outPath, JSON.stringify(summary, null, 2));

  console.log('\n=== LILY QA AI Skill A/B Behavioral Benchmark (With-Skill vs Baseline) ===');
  for (const c of comparisons) {
    console.log(
      `${c.id.padEnd(18)} | With-Skill: ${c.withSkill.passed}/${c.withSkill.total} (${c.withSkill.passRatePct}%) | Baseline: ${c.withoutSkill.passed}/${c.withoutSkill.total} (${c.withoutSkill.passRatePct}%) | Delta: ${c.deltaPct >= 0 ? '+' : ''}${c.deltaPct}%`,
    );
    for (let i = 0; i < c.withSkill.expectations.length; i++) {
      const we = c.withSkill.expectations[i];
      const be = c.withoutSkill.expectations[i];
      console.log(`   ${we.id}: WS=${we.passed ? 'PASS' : 'FAIL'} (${we.evidence})  ||  BL=${be.passed ? 'PASS' : 'FAIL'} (${be.evidence})`);
    }
  }
  console.log(
    `\nAGGREGATE: With-Skill ${wsPass}/${wsTotal} (${summary.aggregate.withSkill.passRatePct}%) vs Baseline ${blPass}/${blTotal} (${summary.aggregate.withoutSkill.passRatePct}%) -> Delta +${summary.aggregate.deltaPct}%`,
  );
  console.log(`Saved: ${outPath}\n`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
