import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { inspectSpecSource, verifySpecTarget } from '../../src/verify-spec.mjs';

/**
 * Curated 24-sample labeled corpus (12 GOOD specs + 12 BAD specs) + real lily-ops/e2e/ audit.
 * Measures Precision, Recall, F1, and real-repo false-positive / true-positive accuracy.
 */
const LABELED_CORPUS = [
  // === 12 GOOD SPECS (expected ok = true) ===
  {
    id: 'G01',
    expectOk: true,
    name: '标准语义定位 + Value 卡 + Web-first 断言',
    source: `// Value: protects=AMP登录跳转; fails_when=未登录未跳AMP; why_new=哨兵
import { test, expect } from '@playwright/test';
test('unauth redirects to AMP login', async ({ page }) => {
  await page.goto('/blog/articles');
  await expect(page).toHaveURL(/\\/login/);
  await expect(page.getByRole('button', { name: '飞书扫码' })).toBeVisible();
});`,
  },
  {
    id: 'G02',
    expectOk: true,
    name: '合法运行时条件跳过 test.skip(cond, reason)（staging-ops 真实模式）',
    source: `// Value: protects=草稿编辑; fails_when=草稿编辑器白屏; why_new=核心流
import { test, expect } from '@playwright/test';
test('edit first draft when data exists', async ({ page }) => {
  await page.goto('/blog/drafts');
  const rows = await page.locator('tbody tr').count();
  if (rows === 0) {
    test.skip(true, '草稿箱无数据');
  }
  await expect(page.getByRole('button', { name: '保存草稿' })).toBeVisible();
});`,
  },
  {
    id: 'G03',
    expectOk: true,
    name: '单行条件 test.skip(count === 0, reason)',
    source: `// Value: protects=作者编辑; fails_when=详情路由404; why_new=核心流
import { test, expect } from '@playwright/test';
test('edit author', async ({ page }) => {
  await page.goto('/blog/authors');
  test.skip((await page.getByRole('button', { name: '编辑' }).count()) === 0, '无数据');
  await expect(page.getByRole('heading', { name: '作者库' })).toBeVisible();
});`,
  },
  {
    id: 'G04',
    expectOk: true,
    name: '注释里提及 waitForTimeout 但代码未调用',
    source: `// Value: protects=搜索结果; fails_when=搜索结果为空; why_new=重构去抖
// Note: removed waitForTimeout(1000) and test.only() in favor of web-first expect
import { test, expect } from '@playwright/test';
test('search bearings', async ({ page }) => {
  await page.goto('/search?q=6205');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('6205');
});`,
  },
  {
    id: 'G05',
    expectOk: true,
    name: '多 test() 块且每块均有独立 expect',
    source: `// Value: protects=模板绑定; fails_when=滚动丢失按钮; why_new=c310594回归
import { test, expect } from '@playwright/test';
test('sticky bar visible', async ({ page }) => {
  await page.goto('/template');
  await expect(page.getByRole('button', { name: '保存' })).toBeVisible();
});
test('withdraw draft works', async ({ page }) => {
  await page.goto('/template');
  await expect(page.getByRole('button', { name: '撤回' })).toBeEnabled();
});`,
  },
  {
    id: 'G06',
    expectOk: true,
    name: '多行链式 expect 断言',
    source: `// Value: protects=分类弹窗; fails_when=下拉被裁切; why_new=06567cc回归
import { test, expect } from '@playwright/test';
test('dropdown popup not clipped', async ({ page }) => {
  await page.goto('/category');
  await expect(
    page.getByRole('listbox'),
  ).toBeVisible();
});`,
  },
  {
    id: 'G07',
    expectOk: true,
    name: '带 URL 协议注释（http://）不破坏注释剥离',
    source: `// Value: protects=301预览; fails_when=预览跳404; why_new=441abdc回归
import { test, expect } from '@playwright/test';
test('redirect preview', async ({ page }) => {
  await page.goto('https://staging-ops.lilybearing.com/redirect');
  await expect(page).toHaveURL(/staging-ops/);
});`,
  },
  {
    id: 'G08',
    expectOk: true,
    name: '包含 toBeGreaterThan(0) 非零断言（有效）',
    source: `// Value: protects=列表非空; fails_when=接口返回空数组; why_new=回归
import { test, expect } from '@playwright/test';
test('category has rows', async ({ page }) => {
  await page.goto('/category');
  const n = await page.locator('tbody tr').count();
  expect(n).toBeGreaterThan(0);
});`,
  },
  {
    id: 'G09',
    expectOk: true,
    name: 'API 状态码精确断言 expect(res.status()).toBe(200)',
    source: `// Value: protects=健康检查接口; fails_when=返回500; why_new=哨兵
import { test, expect } from '@playwright/test';
test('health api 200', async ({ request }) => {
  const res = await request.get('/api/health');
  expect(res.status()).toBe(200);
});`,
  },
  {
    id: 'G10',
    expectOk: true,
    name: '使用 test.slow() 标记重型导入用例',
    source: `// Value: protects=批量导入; fails_when=导入卡死; why_new=大文件边界
import { test, expect } from '@playwright/test';
test.slow();
test('import excel', async ({ page }) => {
  await page.goto('/task/import');
  await expect(page.getByText('导入完成')).toBeVisible();
});`,
  },
  {
    id: 'G11',
    expectOk: true,
    name: '零值精确断言 toBe(0)（例如 0 个报错）',
    source: `// Value: protects=零控制台错误; fails_when=出现pageerror; why_new=不变量
import { test, expect } from '@playwright/test';
test('zero page errors', async ({ page }) => {
  const errs = [];
  page.on('pageerror', (e) => errs.push(e));
  await page.goto('/login');
  expect(errs.length).toBe(0);
});`,
  },
  {
    id: 'G12',
    expectOk: true,
    name: '含 test.describe 嵌套多用例',
    source: `// Value: protects=博客标签; fails_when=标签不可删; why_new=CRUD
import { test, expect } from '@playwright/test';
test.describe('tags', () => {
  test('list loads', async ({ page }) => {
    await page.goto('/blog/tags');
    await expect(page.getByRole('table')).toBeVisible();
  });
});`,
  },

  // === 12 BAD SPECS (expected ok = false) ===
  {
    id: 'B01',
    expectOk: false,
    expectCode: 'POSSIBLE_ASSERTION_FREE_TEST',
    name: '完全无 expect() 断言（空壳假绿）',
    source: `import { test } from '@playwright/test';
test('just opens preview tab and screenshots', async ({ page }) => {
  await page.goto('/blog/drafts');
  await page.screenshot({ path: 'out.png' });
});`,
  },
  {
    id: 'B02',
    expectOk: false,
    expectCode: 'POSSIBLE_ASSERTION_FREE_TEST',
    name: '同文件兄弟掩护（第 1 条有 3 个 expect，第 2 条 0 个 expect）',
    source: `import { test, expect } from '@playwright/test';
test('good sibling', async ({ page }) => {
  await page.goto('/a');
  await expect(page).toHaveURL(/a/);
  await expect(page.locator('h1')).toBeVisible();
  expect(1 + 1).toBe(2);
});
test('fake green sibling', async ({ page }) => {
  await page.goto('/b');
});`,
  },
  {
    id: 'B03',
    expectOk: false,
    expectCode: 'POSSIBLE_ASSERTION_FREE_TEST',
    name: '注释掉的 // expect(...) 企图蒙混过关',
    source: `import { test, expect } from '@playwright/test';
test('commented out expect', async ({ page }) => {
  await page.goto('/blog/articles');
  // await expect(page.getByRole('heading')).toBeVisible();
});`,
  },
  {
    id: 'B04',
    expectOk: false,
    expectCode: 'FORBIDDEN_HARD_WAIT',
    name: '硬等待 page.waitForTimeout(3000)',
    source: `import { test, expect } from '@playwright/test';
test('flaky wait', async ({ page }) => {
  await page.goto('/blog/articles');
  await page.waitForTimeout(3000);
  await expect(page).toHaveURL(/articles/);
});`,
  },
  {
    id: 'B05',
    expectOk: false,
    expectCode: 'FORBIDDEN_HARD_WAIT',
    name: '自定义 sleep(2000) 硬等待',
    source: `import { test, expect } from '@playwright/test';
test('sleep wait', async ({ page }) => {
  await sleep(2000);
  await expect(page).toHaveURL(/ok/);
});`,
  },
  {
    id: 'B06',
    expectOk: false,
    expectCode: 'FORBIDDEN_ONLY_OR_SKIP',
    name: '残留 test.only() 聚焦运行',
    source: `import { test, expect } from '@playwright/test';
test.only('focused only', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/.+/);
});`,
  },
  {
    id: 'B07',
    expectOk: false,
    expectCode: 'FORBIDDEN_ONLY_OR_SKIP',
    name: '无条件跳过整条用例 test.skip("title", fn)',
    source: `import { test, expect } from '@playwright/test';
test.skip('permanently skipped test', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/.+/);
});`,
  },
  {
    id: 'B08',
    expectOk: false,
    expectCode: 'FORBIDDEN_ONLY_OR_SKIP',
    name: '无条件跳过整组 describe.skip("suite", fn)',
    source: `import { test, expect } from '@playwright/test';
test.describe.skip('dead suite', () => {
  test('never runs', async ({ page }) => {
    await expect(page).toHaveURL(/.+/);
  });
});`,
  },
  {
    id: 'B09',
    expectOk: false,
    expectCode: 'FORBIDDEN_RUNTIME_LLM',
    name: '违规在测试运行时引入 openai SDK',
    source: `import { test, expect } from '@playwright/test';
import OpenAI from 'openai';
test('uses llm at runtime', async ({ page }) => {
  const client = new OpenAI();
  expect(client).toBeTruthy();
});`,
  },
  {
    id: 'B10',
    expectOk: false,
    expectCode: 'WEAK_OR_TAUTOLOGY_ASSERTION',
    name: '永真假绿断言 expect(true).toBe(true)',
    source: `import { test, expect } from '@playwright/test';
test('tautology always green', async ({ page }) => {
  await page.goto('/blog/articles');
  expect(true).toBe(true);
});`,
  },
  {
    id: 'B11',
    expectOk: false,
    expectCode: 'WEAK_OR_TAUTOLOGY_ASSERTION',
    name: '非负计数假绿 expect(count).toBeGreaterThanOrEqual(0)',
    source: `import { test, expect } from '@playwright/test';
test('count >= 0 fake green', async ({ page }) => {
  await page.goto('/blog/articles');
  const count = await page.locator('tr').count();
  expect(count).toBeGreaterThanOrEqual(0);
});`,
  },
  {
    id: 'B12',
    expectOk: false,
    expectCode: 'NO_TEST_CASES',
    name: '空 spec 文件无任何 test() 定义',
    source: `import { expect } from '@playwright/test';
export const helper = () => expect(1).toBe(1);`,
  },
];

export async function runE4VerifySpec({ opsRepoDir = '/Users/sondge/git/lily-ops/lily-ops' } = {}) {
  const checks = [];
  let tp = 0; // bad spec caught (ok === false)
  let fp = 0; // good spec wrongly flagged (ok === false)
  let tn = 0; // good spec passed (ok === true)
  let fn = 0; // bad spec missed (ok === true)

  for (const sample of LABELED_CORPUS) {
    const res = inspectSpecSource(sample.source, `${sample.id}.spec.ts`);
    const codes = res.errors.map((e) => e.code);
    let passed;
    if (sample.expectOk) {
      passed = res.ok === true;
      if (passed) tn += 1;
      else fp += 1;
    } else {
      const codeOk = !sample.expectCode || codes.includes(sample.expectCode);
      passed = res.ok === false && codeOk;
      if (res.ok === false) tp += 1;
      else fn += 1;
    }
    checks.push({
      id: `E4-${sample.id}`,
      name: `${sample.expectOk ? '[正例]' : '[反例]'} ${sample.name}`,
      passed,
      durationMs: 1,
      detail: `ok=${res.ok}, errors=[${codes.join(', ')}], warnings=[${res.warnings.map((w) => w.code).join(', ')}]`,
    });
  }

  // Also audit REAL /Users/sondge/git/lily-ops/lily-ops/e2e/ directory!
  const opsE2eDir = path.join(opsRepoDir, 'e2e');
  let realOpsSummary = null;
  if (fsSync.existsSync(opsE2eDir)) {
    const t0 = Date.now();
    const realRes = await verifySpecTarget(opsE2eDir);
    // In real lily-ops/e2e, article-edit.spec.ts genuinely has 1 assertion-free test (PV-01 preview tab),
    // while author-form.spec.ts only has conditional runtime test.skip(true, '作者库无数据') and MUST NOT be hard-failed!
    const articleEdit = realRes.results.find((r) => r.file.endsWith('article-edit.spec.ts'));
    const authorForm = realRes.results.find((r) => r.file.endsWith('author-form.spec.ts'));
    const caughtRealFakeGreen = Boolean(articleEdit?.errors.some((e) => e.code === 'POSSIBLE_ASSERTION_FREE_TEST'));
    const noFalseHardSkip = Boolean(authorForm && !authorForm.errors.some((e) => e.code === 'FORBIDDEN_ONLY_OR_SKIP'));
    realOpsSummary = {
      checkedFiles: realRes.checkedFiles,
      totalErrors: realRes.totalErrors,
      totalWarnings: realRes.totalWarnings,
      caughtRealFakeGreen,
      noFalseHardSkip,
    };
    checks.push({
      id: 'E4-REAL-OPS',
      name: '真实 lily-ops/e2e/ 16 份存量用例体检：检出真实空断言假绿 + 放行合法条件 test.skip',
      passed: caughtRealFakeGreen && noFalseHardSkip,
      durationMs: Date.now() - t0,
      detail: `files=${realRes.checkedFiles}, errors=${realRes.totalErrors}, warnings=${realRes.totalWarnings}, caughtArticleEditFakeGreen=${caughtRealFakeGreen}, noFalseHardSkipOnAuthorForm=${noFalseHardSkip}`,
    });
  }

  const precision = tp + fp === 0 ? 0 : Math.round((tp / (tp + fp)) * 100);
  const recall = tp + fn === 0 ? 0 : Math.round((tp / (tp + fn)) * 100);
  const f1 = precision + recall === 0 ? 0 : Math.round((2 * precision * recall) / (precision + recall));
  const passed = checks.filter((c) => c.passed).length;

  return {
    id: 'E4',
    workflow: 'W4 · lily-qa-gen + verify-spec（断言门禁精确率/召回率 + lily-ops 存量体检）',
    total: checks.length,
    passed,
    scorePct: Math.round((passed / checks.length) * 100),
    metrics: {
      precisionPct: precision,
      recallPct: recall,
      f1Pct: f1,
      falsePositiveCount: fp,
      falseNegativeCount: fn,
      realOpsSummary,
    },
    checks,
  };
}
