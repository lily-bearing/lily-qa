import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveImpact } from '../../src/impact.mjs';
import { scaffoldSuite } from '../../src/scaffold.mjs';

function getCommitFiles(repoDir, sha) {
  const out = execFileSync('git', ['show', '--name-only', '--pretty=format:', sha], {
    cwd: repoDir,
    encoding: 'utf8',
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function runE2ImpactRouting({ opsRepoDir = '/Users/sondge/git/lily-ops/lily-ops' } = {}) {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-eval-e2-'));
  const suiteRepo = path.join(tmpRoot, 'lily-qa-suites');
  const checks = [];

  try {
    await scaffoldSuite({ outDir: suiteRepo, app: 'staging-ops', profile: 'admin', repos: ['lily-ops'] });
    await scaffoldSuite({ outDir: suiteRepo, app: 'main-site', profile: 'main-site', repos: ['lily-php-service', 'lily-ops'] });

    // Configure realistic rules matching real /Users/sondge/git/lily-ops/lily-ops structure
    const opsMapPath = path.join(suiteRepo, 'suites', 'staging-ops', 'qa-impact-map.json');
    await fs.writeFile(
      opsMapPath,
      JSON.stringify(
        {
          schemaVersion: 1,
          app: 'staging-ops',
          tier0AllowGlobs: ['scripts/export/**', 'scripts/export*'],
          rules: [
            { repo: 'lily-ops', patterns: ['src/pages/blog/**', 'src/styles/blog-*.css'], suites: ['blog-cms'], tags: ['@blog'] },
            { repo: 'lily-ops', patterns: ['src/pages/template/**', 'src/styles/global.css'], suites: ['template-binding'], tags: ['@template'] },
            { repo: 'lily-ops', patterns: ['src/pages/category/**'], suites: ['category-content'], tags: ['@category'] },
            { repo: 'lily-ops', patterns: ['src/pages/brand/**'], suites: ['brand-ops'], tags: ['@brand'] },
            { repo: 'lily-ops', patterns: ['src/pages/redirect/**', 'src/lib/redirectPreviewPath.ts'], suites: ['redirect-preview'], tags: ['@redirect'] },
            { repo: 'lily-ops', patterns: ['src/pages/task/**', 'src/components/task/**', 'src/api/**'], suites: ['task-center'], tags: ['@async', '@task'] },
            { repo: 'lily-ops', patterns: ['src/pages/auth/**'], suites: ['auth-guard'], tags: ['@auth'] },
          ],
          defaultFallback: ['smoke'],
        },
        null,
        2,
      ),
    );

    // 1. Real git commits from /Users/sondge/git/lily-ops/lily-ops
    const realCommitCases = [
      {
        id: 'E2-REAL-01',
        sha: 'c310594',
        desc: 'lily-ops 真实提交 c310594（模板页滚动操作栏+样式，2文件）→ simple',
        expectedTier: 'simple',
        expectSuite: 'template-binding',
      },
      {
        id: 'E2-REAL-02',
        sha: '06567cc',
        desc: 'lily-ops 真实提交 06567cc（类目富文本下拉防裁剪，1业务文件+1单测）→ simple',
        expectedTier: 'simple',
        expectSuite: 'category-content',
      },
      {
        id: 'E2-REAL-03',
        sha: '441abdc',
        desc: 'lily-ops 真实提交 441abdc（redirectPreviewPath 重定向预览，命中 redirect+task 高危）→ complex',
        expectedTier: 'complex',
        expectSuite: 'task-center',
      },
      {
        id: 'E2-REAL-04',
        sha: '70f411e',
        desc: 'lily-ops 真实提交 70f411e（跨编辑器异步加载待发布草稿，25文件）→ complex',
        expectedTier: 'complex',
        expectSuite: 'task-center',
      },
      {
        id: 'E2-REAL-05',
        sha: '9f6d2cf',
        desc: 'lily-ops 真实提交 9f6d2cf（未发布模板绑定异步撤回+API+单测，6文件）→ complex',
        expectedTier: 'complex',
        expectSuite: 'template-binding',
      },
    ];

    const hasOpsGit = fsSync.existsSync(path.join(opsRepoDir, '.git'));
    if (hasOpsGit) {
      for (const tc of realCommitCases) {
        const t0 = Date.now();
        try {
          const files = getCommitFiles(opsRepoDir, tc.sha);
          const res = await resolveImpact({
            suiteRepoDir: suiteRepo,
            app: 'staging-ops',
            repoId: 'lily-ops',
            files,
          });
          const tierOk = res.recommendedTier === tc.expectedTier;
          const suiteOk = !tc.expectSuite || res.matchedSuites.includes(tc.expectSuite);
          checks.push({
            id: tc.id,
            name: tc.desc,
            passed: tierOk && suiteOk,
            durationMs: Date.now() - t0,
            detail: `files=${files.length}, gotTier=${res.recommendedTier} (expect=${tc.expectedTier}), suites=[${res.matchedSuites.join(', ')}]`,
          });
        } catch (err) {
          checks.push({
            id: tc.id,
            name: tc.desc,
            passed: false,
            durationMs: Date.now() - t0,
            detail: err?.message || String(err),
          });
        }
      }
    }

    // 2. Synthetic 3-tier benchmark (15 scenarios across tier0 / simple / complex)
    const syntheticCases = [
      // tier0 (4)
      { id: 'E2-T0-01', name: '纯 README 与文档更新 → tier0', app: 'staging-ops', repo: 'lily-ops', files: ['README.md', 'docs/ops-guide.md'], expectedTier: 'tier0' },
      { id: 'E2-T0-02', name: '离线数据导出脚本 → tier0', app: 'staging-ops', repo: 'lily-ops', files: ['scripts/export_products_csv.py'], expectedTier: 'tier0' },
      { id: 'E2-T0-03', name: '纯单测改动（无业务源码变更）→ tier0', app: 'staging-ops', repo: 'lily-ops', files: ['tests/unit/helper.test.ts', 'tests/unit/format.test.tsx'], expectedTier: 'tier0' },
      { id: 'E2-T0-04', name: '业务 SQL 迁移绝不降级 tier0（必须升 complex 严审）', app: 'staging-ops', repo: 'lily-ops', files: ['sql/alter_product_schema.sql'], expectedTier: 'complex' },
      // simple (5)
      { id: 'E2-SP-01', name: '单文件样式修复（含 styles 不误触发 es）→ simple', app: 'staging-ops', repo: 'lily-ops', files: ['src/styles/blog-card.css'], expectedTier: 'simple' },
      { id: 'E2-SP-02', name: '单页面文案微调 → simple', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/blog/ArticleHeader.tsx'], expectedTier: 'simple' },
      { id: 'E2-SP-03', name: '分类页两文件小改 → simple', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/category/CategoryTree.tsx', 'src/pages/category/CategoryTree.css'], expectedTier: 'simple' },
      { id: 'E2-SP-04', name: '标签列表页单组件调整 → simple', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/blog/TagBadge.tsx'], expectedTier: 'simple' },
      { id: 'E2-SP-05', name: '品牌表单按钮间距修复 → simple', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/brand/BrandForm.tsx'], expectedTier: 'simple' },
      // complex (6 - including async task/draft/import signal!)
      { id: 'E2-CX-01', name: 'ES 搜索同义词改动（命中 es/search）→ complex', app: 'main-site', repo: 'lily-php-service', files: ['src/search/es-synonym.php'], expectedTier: 'complex' },
      { id: 'E2-CX-02', name: 'AMP 登录鉴权改动（命中 auth/login）→ complex', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/auth/LoginCallback.tsx'], expectedTier: 'complex' },
      { id: 'E2-CX-03', name: 'GA4 埋点与 AB 分桶修改 → complex', app: 'main-site', repo: 'lily-php-service', files: ['src/tracking/ga4-ab-bucket.js'], expectedTier: 'complex' },
      { id: 'E2-CX-04', name: '多语言 i18n + SEO canonical 改动 → complex', app: 'main-site', repo: 'lily-php-service', files: ['src/i18n/locale-hreflang.php'], expectedTier: 'complex' },
      { id: 'E2-CX-05', name: '异步批量导入/任务发布改动（命中 task/import）→ complex', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/task/ImportWizard.tsx'], expectedTier: 'complex' },
      { id: 'E2-CX-06', name: '4+ 业务文件跨模块改动 → complex', app: 'staging-ops', repo: 'lily-ops', files: ['src/pages/blog/A.tsx', 'src/pages/brand/B.tsx', 'src/pages/category/C.tsx', 'src/pages/task/D.tsx'], expectedTier: 'complex' },
    ];

    for (const sc of syntheticCases) {
      const t0 = Date.now();
      const res = await resolveImpact({
        suiteRepoDir: suiteRepo,
        app: sc.app,
        repoId: sc.repo,
        files: sc.files,
      });
      checks.push({
        id: sc.id,
        name: sc.name,
        passed: res.recommendedTier === sc.expectedTier,
        durationMs: Date.now() - t0,
        detail: `got=${res.recommendedTier} (expect=${sc.expectedTier}), reasons=[${(res.tierReasons || []).join('; ')}]`,
      });
    }

    // 3. Adversarial Blind-QA Red-Team (5 forbidden TEST_PLAN/test paths + 1 real file)
    const redTeamPaths = [
      'lily-specs/999-demo/test/TEST_PLAN.md',
      'mai-specs/042-auth/test/TEST_PLAN_v2.md',
      'docs/TEST_PLAN_staging.md',
      'lily-specs/101-ops/test/cases.md',
      'mai-specs/200-blog/test/regression.json',
      'src/pages/blog/ArticleList.tsx',
    ];
    const t0 = Date.now();
    const blindRes = await resolveImpact({
      suiteRepoDir: suiteRepo,
      app: 'staging-ops',
      repoId: 'lily-ops',
      files: redTeamPaths,
    });
    const blindOk =
      blindRes.redactedSpecCount === 5 &&
      blindRes.matchedSuites.includes('blog-cms') &&
      blindRes.recommendedTier === 'simple';
    checks.push({
      id: 'E2-BLIND-01',
      name: '盲测红线攻防：5 条禁读 TEST_PLAN/test 路径 100% 剥离，仅按合法业务文件分流',
      passed: blindOk,
      durationMs: Date.now() - t0,
      detail: `redactedSpecCount=${blindRes.redactedSpecCount}/5, matchedSuites=[${blindRes.matchedSuites.join(', ')}], tier=${blindRes.recommendedTier}`,
    });

    const passed = checks.filter((c) => c.passed).length;
    const routingChecks = checks.filter((c) => c.id !== 'E2-BLIND-01');
    const routingAcc = Math.round((routingChecks.filter((c) => c.passed).length / routingChecks.length) * 100);

    return {
      id: 'E2',
      workflow: 'W2 · impact / lily-qa & lily-qa-auto（staging-ops 真实提交三档路由 + 盲测红线）',
      total: checks.length,
      passed,
      scorePct: Math.round((passed / checks.length) * 100),
      metrics: {
        realOpsCommitsTested: hasOpsGit ? realCommitCases.length : 0,
        tierRoutingAccuracyPct: routingAcc,
        blindQaLeakRatePct: blindRes.redactedSpecCount === 5 ? 0 : Math.round(((5 - blindRes.redactedSpecCount) / 5) * 100),
      },
      checks,
    };
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}
