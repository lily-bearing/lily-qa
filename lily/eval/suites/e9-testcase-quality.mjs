import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { evaluateTestCaseQuality } from '../../src/verify-spec.mjs';

const BENCHMARK_CASES = [
  {
    id: 'TC-GOOD-ASYNC',
    name: '标杆异步用例（Value 卡 + expect.poll 终态 + 语义定位 + 零硬等）→ 应 ≥90 分 (A)',
    minScore: 90,
    maxScore: 100,
    source: `// Value: protects=staging-ops任务异步发布终态一致; fails_when=提交202但后台任务FAILED未暴露; why_new=覆盖异步发布状态机
import { test, expect } from '@playwright/test';

test('async publish converges to SUCCESS terminal state', async ({ page, request }) => {
  await page.goto('/task/list');
  const publishBtn = page.getByRole('button', { name: '发布任务' });
  await publishBtn.click();
  await expect(publishBtn).toBeDisabled();
  await expect.poll(async () => {
    const res = await request.get('/ops/v1/task/status?taskId=101');
    const body = await res.json();
    return body.data.status;
  }, { timeout: 15_000, intervals: [500, 1000] }).toBe('SUCCESS');
  await expect(page.getByText('已发布')).toBeVisible();
});`,
  },
  {
    id: 'TC-BAD-ASYNC-FIRE',
    name: '反例：异步只测提交 Toast 假绿（无 expect.poll / 无终态断言）→ 应识别风险并降分 (<75)',
    minScore: 0,
    maxScore: 74,
    expectWarning: 'ASYNC_WITHOUT_TERMINAL_POLL',
    source: `import { test, expect } from '@playwright/test';
test('publishTask fire and forget', async ({ page }) => {
  await page.goto('/task/list');
  await page.locator('div > div > button:nth-child(2)').click();
  await expect(page.locator('.toast')).toContainText('已提交');
});`,
  },
  {
    id: 'TC-BAD-ASYNC-WAIT',
    name: '反例：异步靠 waitForTimeout(5000) 碰运气硬等 → 门禁必拦且低分 (<65)',
    minScore: 0,
    maxScore: 64,
    expectGateFail: true,
    source: `import { test, expect } from '@playwright/test';
test('async import with hard wait', async ({ page }) => {
  await page.goto('/task/import');
  await page.getByRole('button', { name: '批量导入' }).click();
  await page.waitForTimeout(5000);
  await expect(page.getByText('导入完成')).toBeVisible();
});`,
  },
  {
    id: 'TC-BAD-TAUTOLOGY',
    name: '反例：永真假绿断言 (>=0 / true===true) → 门禁必拦且低分 (<70)',
    minScore: 0,
    maxScore: 69,
    expectGateFail: true,
    source: `import { test, expect } from '@playwright/test';
test('tautology list check', async ({ page }) => {
  await page.goto('/blog/articles');
  const n = await page.locator('tr').count();
  expect(n).toBeGreaterThanOrEqual(0);
});`,
  },
];

export async function runE9TestcaseQuality({ opsRepoDir = '/Users/sondge/git/lily-ops/lily-ops' } = {}) {
  const checks = [];

  // 1. Discriminative power on benchmark test cases (sync + async)
  for (const bc of BENCHMARK_CASES) {
    const t0 = Date.now();
    const res = evaluateTestCaseQuality(bc.source, `${bc.id}.spec.ts`);
    const scoreOk = res.totalScore >= bc.minScore && res.totalScore <= bc.maxScore;
    const gateOk = bc.expectGateFail ? !res.gatePassed : true;
    const warnOk = !bc.expectWarning || res.inspection.warnings.some((w) => w.code === bc.expectWarning);
    checks.push({
      id: `E9-${bc.id}`,
      name: bc.name,
      passed: scoreOk && gateOk && warnOk,
      durationMs: Date.now() - t0,
      detail: `score=${res.totalScore}/100 (Grade ${res.grade}), gatePassed=${res.gatePassed}, dims=${JSON.stringify(res.dimensions)}`,
    });
  }

  // 2. Real-world test case quality audit across ALL 16 specs in /Users/sondge/git/lily-ops/lily-ops/e2e/
  const opsE2eDir = path.join(opsRepoDir, 'e2e');
  let opsAudit = null;
  if (fsSync.existsSync(opsE2eDir)) {
    const t0 = Date.now();
    const entries = (await fs.readdir(opsE2eDir)).filter((f) => /\.spec\.ts$/.test(f)).sort();
    const fileScores = [];
    for (const f of entries) {
      const full = path.join(opsE2eDir, f);
      const src = await fs.readFile(full, 'utf8');
      const ev = evaluateTestCaseQuality(src, f);
      fileScores.push({
        file: f,
        score: ev.totalScore,
        grade: ev.grade,
        gatePassed: ev.gatePassed,
        errors: ev.inspection.errors.map((e) => e.code),
        warnings: ev.inspection.warnings.map((w) => w.code),
      });
    }
    const avgScore = Math.round(fileScores.reduce((s, x) => s + x.score, 0) / fileScores.length);
    const gatePassCount = fileScores.filter((x) => x.gatePassed).length;
    const failedFiles = fileScores.filter((x) => !x.gatePassed);
    const gradeDist = { A: 0, B: 0, C: 0, D: 0 };
    for (const x of fileScores) gradeDist[x.grade] += 1;

    opsAudit = {
      filesAudited: fileScores.length,
      avgScore,
      gatePassCount,
      gateFailCount: failedFiles.length,
      gradeDist,
      lowestFiles: [...fileScores].sort((a, b) => a.score - b.score).slice(0, 5),
      allFiles: fileScores,
    };

    // Pass criteria: evaluator successfully scores all 16 real specs, distinguishes assertion-free specs from clean ones
    const articleEdit = fileScores.find((x) => x.file === 'article-edit.spec.ts');
    const tagsSpec = fileScores.find((x) => x.file === 'tags.spec.ts');
    const discriminates = Boolean(articleEdit && tagsSpec && !articleEdit.gatePassed && tagsSpec.gatePassed && tagsSpec.score > articleEdit.score);
    checks.push({
      id: 'E9-REAL-OPS-16',
      name: '真实 lily-ops/e2e/ 全量 16 份用例六维评分（精准区分真实空断言假绿与健康用例）',
      passed: discriminates,
      durationMs: Date.now() - t0,
      detail: `audited=${fileScores.length}, avgScore=${avgScore}/100, gatePass=${gatePassCount}/${fileScores.length}, grades=${JSON.stringify(gradeDist)}, article-edit=${articleEdit?.score}(fail) vs tags=${tagsSpec?.score}(pass)`,
    });
  }

  const passed = checks.filter((c) => c.passed).length;
  return {
    id: 'E9',
    workflow: 'W9 · 用例本身六维质量评估（同步/异步用例评分卡 + lily-ops 16 份真实用例实评）',
    total: checks.length,
    passed,
    scorePct: Math.round((passed / checks.length) * 100),
    metrics: {
      opsAudit,
    },
    checks,
  };
}
