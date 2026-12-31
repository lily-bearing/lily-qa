import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { validateMindmapModel } from '../src/mindmap/schema.mjs';
import { renderMindmap } from '../src/mindmap/index.mjs';
import { buildIdMatcher, checkCoverage, normalizeRoutePath } from '../src/check-coverage.mjs';
import { actAndObserve } from '../src/act-and-observe.mjs';
import { scaffoldSuite } from '../src/scaffold.mjs';
import { buildQaReport, extractPlaywrightResults, extractQaWarnings } from '../src/report/index.mjs';
import { inspectSpecSource } from '../src/verify-spec.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LILY_ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(LILY_ROOT, 'bin', 'lily-qa.mjs');

async function makeTempDir(prefix = 'lily-qa-998-') {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

function runCli(args, { cliPath = CLI_PATH, env = process.env } = {}) {
  try {
    const stdout = execFileSync(process.execPath, [cliPath, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    return { exitCode: 0, stdout, stderr: '' };
  } catch (err) {
    return {
      exitCode: err.status ?? 1,
      stdout: String(err.stdout || ''),
      stderr: String(err.stderr || ''),
    };
  }
}

function makeFiveTypeMindmap() {
  return {
    title: '主站核心覆盖矩阵',
    layout: 'four-way',
    root: {
      id: 'root',
      label: 'www.lily-bearing.com',
      children: [
        {
          id: 'FP-01',
          label: '首页与多语种入口',
          nodeKind: 'feature',
          routes: ['/unused-feature-only-route/'],
          children: [
            {
              id: 'FP-01.T1',
              label: 'EN 首页 200 渲染',
              nodeKind: 'case',
              caseType: 'positive',
              priority: 'P0',
              status: 'done',
              route: '/',
            },
            {
              id: 'FP-01.T2',
              label: '不存在语种路径返回 404',
              nodeKind: 'case',
              caseType: 'boundary',
              priority: 'P1',
              status: 'done',
              routes: ['/xx-yy/'],
            },
            {
              id: 'FP-01.T3',
              label: '语种切换器点击跳转到 /zh-cn/',
              nodeKind: 'case',
              caseType: 'interaction',
              priority: 'P0',
              status: 'done',
              routes: ['/zh-cn/'],
            },
            {
              id: 'FP-01.T4',
              label: '只读守卫与 GA4 204 零污染',
              nodeKind: 'case',
              caseType: 'security_tracking',
              priority: 'P0',
              status: 'done',
              routes: ['/tracking-check/'],
            },
            {
              id: 'FP-01.T5',
              label: '首页无需支付表单验证',
              nodeKind: 'case',
              caseType: 'layout_seo',
              priority: 'P2',
              status: 'na',
              naReason: '该静态页无额外 SEO 覆盖（示范 </script><img onerror=alert(1)> 转义）',
              routes: ['/legacy-na-route/'],
            },
          ],
        },
      ],
    },
  };
}

test('AC-01: mindmap schema supports 5 caseTypes, na+naReason, routes, png:true, XSS-safe html, MAX_NODES=1200, and legacy compatibility', async () => {
  const dir = await makeTempDir('lily-qa-mm-');
  try {
    const mm = makeFiveTypeMindmap();
    const model = validateMindmapModel(mm);
    assert.equal(model.nodeCount, 7);
    const leaves = model.root.children[0].children;
    assert.equal(leaves[0].caseType, 'positive');
    assert.deepEqual(leaves[0].routes, ['/']);
    assert.equal(leaves[4].status, 'na');
    assert.ok(leaves[4].naReason.includes('示范'));

    // Render SVG + PNG + HTML with N/A badge cleanly (zero overlap, SVG safety gate passes, </script> escaped in html)
    const rendered = await renderMindmap(mm, { outDir: dir, png: true });
    assert.equal(rendered.ok, true);
    assert.equal(fsSync.existsSync(rendered.pngPath), true);
    const svg = await fs.readFile(rendered.svgPath, 'utf8');
    const html = await fs.readFile(rendered.htmlPath, 'utf8');
    assert.ok(svg.includes('>N/A<'), 'SVG should render N/A status badge');
    const mmDataMatch = /<script type="application\/json" id="mm-data">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(mmDataMatch, 'mindmap.html must contain #mm-data');
    const parsedHtmlModel = JSON.parse(mmDataMatch[1]);
    assert.equal(parsedHtmlModel.nodeCount, 7);

    // Reject status: 'na' without naReason or whitespace-only naReason
    const missingNaReason = structuredClone(mm);
    delete missingNaReason.root.children[0].children[4].naReason;
    assert.throws(() => validateMindmapModel(missingNaReason), /MINDMAP_NA_REASON_REQUIRED/);

    const blankNaReason = structuredClone(mm);
    blankNaReason.root.children[0].children[4].naReason = '   ';
    assert.throws(() => validateMindmapModel(blankNaReason), /MINDMAP_NA_REASON_REQUIRED/);

    // Whitespace-only raw.id falls back to auto n_<count>
    const blankId = { title: 't', root: { id: 'root', label: 'root', children: [{ id: '   ', label: 'leaf' }] } };
    assert.equal(validateMindmapModel(blankId).root.children[0].id, 'n_2');

    // Reject invalid caseType / nodeKind
    const badCaseType = structuredClone(mm);
    badCaseType.root.children[0].children[0].caseType = 'unknown_type';
    assert.throws(() => validateMindmapModel(badCaseType), /MINDMAP_INVALID_CASE_TYPE/);

    const badNodeKind = structuredClone(mm);
    badNodeKind.root.children[0].nodeKind = 'epic';
    assert.throws(() => validateMindmapModel(badNodeKind), /MINDMAP_INVALID_NODE_KIND/);

    // MAX_NODES=1200: 450 nodes pass, 1201 nodes throw
    const makeBulk = (n) => ({
      title: 'bulk',
      root: {
        id: 'r',
        label: 'root',
        children: Array.from({ length: n - 1 }, (_, i) => ({ id: `c_${i}`, label: `node ${i}` })),
      },
    });
    assert.equal(validateMindmapModel(makeBulk(450)).nodeCount, 450);
    assert.throws(() => validateMindmapModel(makeBulk(1201)), /MINDMAP_NODE_LIMIT/);

    // Legacy mindmap without new metadata fields stays 100% compatible
    const legacy = { title: 'legacy', root: { id: 'r', label: 'root', children: [{ id: 'a', label: 'leaf', status: 'done' }] } };
    const legacyModel = validateMindmapModel(legacy);
    assert.equal(legacyModel.root.children[0].status, 'done');
    assert.equal(legacyModel.root.children[0].caseType, undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('AC-02: buildIdMatcher prevents dotted/prefix false positives and normalizeRoutePath collapses slashes', () => {
  const mFp01 = buildIdMatcher('FP-01');
  const mT1 = buildIdMatcher('FP-01.T1');

  assert.equal(mFp01.test('[FP-01] feature test'), true);
  assert.equal(mFp01.test('[FP-01.T1] leaf test'), false);
  assert.equal(mT1.test('[FP-01.T1] EN homepage'), true);
  assert.equal(mT1.test('verify FP-01.T1.'), true);
  assert.equal(mT1.test('[FP-01.T10] tenth test'), false);
  assert.equal(mT1.test('[FP-01.T1.1] nested test'), false);

  assert.equal(normalizeRoutePath('/'), '/');
  assert.equal(normalizeRoutePath('https://www.lily-bearing.com//ZH-CN/product/?q=1#top'), '/zh-cn/product');
  assert.equal(normalizeRoutePath('about/'), '/about');
});

test('AC-02: check-coverage CLI enforces 1:1 mapping, anti-packing, phantomDone, routes, 5-types, --listed, --results, and P1-1~P1-4 regressions', async () => {
  const dir = await makeTempDir('lily-qa-cov-');
  try {
    const mmPath = path.join(dir, 'qa-mindmap.json');
    const specDir = path.join(dir, 'specs');
    const routesTxt = path.join(dir, 'routes.txt');
    const routesJson = path.join(dir, 'routes.json');
    const outCov = path.join(dir, 'coverage.json');
    await fs.mkdir(specDir, { recursive: true });
    await fs.writeFile(mmPath, JSON.stringify(makeFiveTypeMindmap(), null, 2), 'utf8');
    await fs.writeFile(routesTxt, '# routes\n/\n//zh-cn/\n/xx-yy/\n/tracking-check/\n/legacy-na-route/\n', 'utf8');
    await fs.writeFile(
      routesJson,
      JSON.stringify([{ path: '/' }, { route: '/zh-cn/' }, { url: 'https://www.lily-bearing.com/xx-yy/' }, '/tracking-check/', '/legacy-na-route/']),
      'utf8',
    );

    const fullSpecPath = path.join(specDir, 'home.spec.ts');
    const fullSpec = `
import { test, expect } from '@playwright/test';
test('[FP-01.T1] EN homepage 200', async () => { expect(200).toBe(200); });
test('[FP-01.T2] Invalid locale 404', async () => { expect(404).toBe(404); });
test('[FP-01.T3] Switcher navigates to /zh-cn/', async () => { expect(true).toBe(true); });
test('[FP-01.T4] Readonly guard & GA4 204', async () => { expect(true).toBe(true); });
`;
    await fs.writeFile(fullSpecPath, fullSpec, 'utf8');

    // 1) Full 1:1 aligned PASS (exit 0) + writes coverage.json
    const passRes = runCli([
      'check-coverage',
      '--mindmap', mmPath,
      '--specs', specDir,
      '--routes', routesTxt,
      '--strict-types',
      '--out', outCov,
    ]);
    assert.equal(passRes.exitCode, 0, passRes.stdout + passRes.stderr);
    const passJson = JSON.parse(await fs.readFile(outCov, 'utf8'));
    assert.equal(passJson.ok, true);
    assert.equal(passJson.summary.activeLeaves, 4);
    assert.equal(passJson.summary.naLeaves, 1);
    assert.equal(passJson.summary.coveredLeaves, 4);
    assert.equal(passJson.summary.coverageRate, 100);

    // Also verify JSON routes file
    const passJsonRoutes = await checkCoverage({ mindmapPath: mmPath, specsTarget: specDir, routesPath: routesJson, strictTypes: true });
    assert.equal(passJsonRoutes.ok, true);

    // 2) Route ONLY on feature.routes must NOT count as covered
    const loopholeRoutes = path.join(dir, 'routes-loophole.txt');
    await fs.writeFile(loopholeRoutes, '/\n/unused-feature-only-route/\n', 'utf8');
    const loopholeRes = await checkCoverage({ mindmapPath: mmPath, specsTarget: specDir, routesPath: loopholeRoutes });
    assert.equal(loopholeRes.ok, false);
    assert.deepEqual(loopholeRes.uncoveredRoutes, ['/unused-feature-only-route']);

    // 3) Missing 1 task + phantomDone + describe/comment/test.skip/test.fixme isolation + missing-leaf route anti-loophole
    const isolatedSpec = `
import { test, expect } from '@playwright/test';
// FP-01.T4 mentioned in comment must NOT count
test.describe('FP-01.T4 describe title must NOT count', () => {
  test('[FP-01.T1] EN homepage 200', async () => { expect(200).toBe(200); });
  test('[FP-01.T2] Invalid locale 404', async () => { expect(404).toBe(404); });
  test('[FP-01.T3] Switcher navigates to /zh-cn/', async () => { expect(true).toBe(true); });
  test.skip('[FP-01.T4] skipped test must NOT count', async () => { expect(true).toBe(true); });
  test.fixme('[FP-01.T4] fixme test must NOT count', async () => { expect(true).toBe(true); });
});
`;
    await fs.writeFile(fullSpecPath, isolatedSpec, 'utf8');
    const missRes = runCli(['check-coverage', '--mindmap', mmPath, '--specs', specDir, '--routes', routesTxt]);
    assert.equal(missRes.exitCode, 1);
    const missJson = JSON.parse(missRes.stdout);
    assert.deepEqual(missJson.missingTasks.map((m) => m.id), ['FP-01.T4']);
    assert.deepEqual(missJson.phantomDone.map((p) => p.id), ['FP-01.T4']);
    // Missing leaf's route '/tracking-check' must NOT count as covered!
    assert.deepEqual(missJson.uncoveredRoutes, ['/tracking-check']);

    // 4) Packed 2 task IDs into 1 test() -> packedTasks (exit 1), deduplicated across --specs + --results
    const packedSpec = `
import { test, expect } from '@playwright/test';
test('[FP-01.T1] [FP-01.T2] combined lazy test', async () => { expect(1).toBe(1); });
test('[FP-01.T3] switcher', async () => { expect(1).toBe(1); });
test('[FP-01.T4] guard', async () => { expect(1).toBe(1); });
`;
    await fs.writeFile(fullSpecPath, packedSpec, 'utf8');
    const packResultsPath = path.join(dir, 'packed-results.json');
    await fs.writeFile(
      packResultsPath,
      JSON.stringify({
        suites: [
          {
            file: 'home.spec.ts', // relative path vs absolute path in --specs
            specs: [
              { title: '[FP-01.T1] [FP-01.T2] combined lazy test', tests: [{ results: [{ status: 'passed' }] }] },
              { title: '[FP-01.T3] switcher', tests: [{ results: [{ status: 'passed' }] }] },
              { title: '[FP-01.T4] guard', tests: [{ results: [{ status: 'passed' }] }] },
            ],
          },
        ],
      }),
      'utf8',
    );
    const packRes = runCli(['check-coverage', '--mindmap', mmPath, '--specs', specDir, '--results', packResultsPath]);
    assert.equal(packRes.exitCode, 1);
    const packJson = JSON.parse(packRes.stdout);
    assert.equal(packJson.packedTasks.length, 1, 'packedTasks must be deduplicated across --specs & --results');
    assert.deepEqual(packJson.packedTasks[0].taskIds.sort(), ['FP-01.T1', 'FP-01.T2']);

    // 5) Dynamic data-driven outer loop: --specs reports dynamicTestTitlesDetected; --listed passes cleanly
    const dynSpec = `
import { test, expect } from '@playwright/test';
const CASES = [{ id: 'FP-01.T1' }, { id: 'FP-01.T2' }, { id: 'FP-01.T3' }, { id: 'FP-01.T4' }];
for (const c of CASES) {
  test(\`[\${c.id}] dynamic route\`, async () => { expect(true).toBe(true); });
}
`;
    await fs.writeFile(fullSpecPath, dynSpec, 'utf8');
    const dynStatic = await checkCoverage({ mindmapPath: mmPath, specsTarget: specDir });
    assert.equal(dynStatic.ok, false);
    assert.equal(dynStatic.dynamicTestTitlesDetected, 1);

    const listedJson = {
      suites: [
        {
          file: 'home.spec.ts',
          specs: ['FP-01.T1', 'FP-01.T2', 'FP-01.T3', 'FP-01.T4'].map((id) => ({
            title: `[${id}] dynamic route`,
            ok: true,
            tests: [{ projectName: 'main-site', results: [] }],
          })),
        },
      ],
    };
    const listedPath = path.join(dir, 'pw-list.json');
    await fs.writeFile(listedPath, JSON.stringify(listedJson), 'utf8');

    const dynListed = await checkCoverage({ mindmapPath: mmPath, specsTarget: specDir, listedPath, routesPath: routesTxt });
    assert.equal(dynListed.ok, true);
    assert.equal(dynListed.sourceMode, 'listed');

    // Passing --list manifest (empty results: []) to --results MUST NOT fake-pass!
    const fakeResults = await checkCoverage({ mindmapPath: mmPath, resultsPath: listedPath });
    assert.equal(fakeResults.ok, false);
    assert.equal(fakeResults.unexecutedTasks.length, 4);

    // 6) P1-2 regression: --results catches BOTH all-skipped AND 0-hit filtered tests in unexecutedTasks,
    //    and distinguishes written-but-unexecuted (when --specs also supplied) from missingTasks;
    //    multi-project (1 passed + 1 skipped, or 1 passed + 1 failed) preserves failed > passed > skipped > unexecuted
    await fs.writeFile(fullSpecPath, fullSpec, 'utf8');
    const multiProjectResults = {
      suites: [
        {
          file: 'home.spec.ts',
          specs: [
            {
              title: '[FP-01.T1] EN homepage',
              tests: [
                { projectName: 'main-site', results: [{ status: 'passed' }] },
                { projectName: 'main-site-mobile', results: [{ status: 'skipped' }] },
              ],
            },
            {
              title: '[FP-01.T2] 404',
              tests: [
                { projectName: 'main-site', results: [{ status: 'passed' }] },
                { projectName: 'main-site-mobile', results: [{ status: 'failed' }] },
              ],
            },
            // FP-01.T3 completely omitted from results (e.g. --grep filtered out)
            { title: '[FP-01.T4] guard', tests: [{ projectName: 'main-site', results: [{ status: 'skipped' }] }] },
          ],
        },
      ],
    };
    const resPath = path.join(dir, 'pw-results.json');
    await fs.writeFile(resPath, JSON.stringify(multiProjectResults), 'utf8');
    const multiRes = await checkCoverage({ mindmapPath: mmPath, specsTarget: specDir, resultsPath: resPath });
    assert.equal(multiRes.ok, false);
    assert.deepEqual(multiRes.unexecutedTasks.map((u) => u.id).sort(), ['FP-01.T3', 'FP-01.T4']);
    assert.equal(multiRes.missingTasks.length, 0, 'FP-01.T3 exists in --specs so it is unexecuted, not missing');
    const byId = Object.fromEntries(multiRes.items.map((it) => [it.id, it]));
    assert.equal(byId['FP-01.T1'].executionStatus, 'passed');
    assert.equal(byId['FP-01.T2'].executionStatus, 'failed');
    assert.equal(byId['FP-01.T3'].executionStatus, 'unexecuted');
    assert.equal(byId['FP-01.T4'].executionStatus, 'skipped');

    // 7) P1-1 regression: L1 domain group -> L2 explicit feature -> L3 subgroup -> L4 leaves under --strict-types
    const deepNestedMm = {
      title: '分层业务域脑图',
      root: {
        id: 'root',
        label: 'Site',
        children: [
          {
            id: 'DOM-01',
            label: '产品域分组',
            children: [
              {
                id: 'FP-02',
                label: '详情页功能点',
                nodeKind: 'feature',
                children: [
                  {
                    id: 'GRP-CORE',
                    label: '核心分组',
                    children: [
                      { id: 'FP-02.T1', label: 'p', caseType: 'positive', status: 'done' },
                      { id: 'FP-02.T2', label: 'b', caseType: 'boundary', status: 'done' },
                      { id: 'FP-02.T3', label: 'i', caseType: 'interaction', status: 'done' },
                      { id: 'FP-02.T4', label: 's', caseType: 'security_tracking', status: 'done' },
                      { id: 'FP-02.T5', label: 'l', caseType: 'layout_seo', status: 'na', naReason: '由公共巡检覆盖' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    };
    const deepSpecPath = path.join(dir, 'deep.spec.ts');
    await fs.writeFile(
      deepSpecPath,
      ['FP-02.T1', 'FP-02.T2', 'FP-02.T3', 'FP-02.T4'].map((id) => `test('[${id}] ok', () => { expect(1).toBe(1); });`).join('\n'),
      'utf8',
    );
    const deepOk = await checkCoverage({ mindmapPath: deepNestedMm, specsTarget: deepSpecPath, strictTypes: true });
    assert.equal(deepOk.ok, true, `L1 group -> L2 feature under --strict-types should pass: ${JSON.stringify(deepOk.incompleteFeatureTypes)}`);

    // 8) P1-3 regression: empty mindmap (0 leaves) MUST FAIL (ok: false, exitCode: 1)
    const emptyMmPath = path.join(dir, 'empty-mm.json');
    await fs.writeFile(emptyMmPath, JSON.stringify({ title: 'empty', root: { id: 'root', label: 'Empty', children: [] } }), 'utf8');
    const emptyRes = runCli(['check-coverage', '--mindmap', emptyMmPath, '--specs', specDir]);
    assert.equal(emptyRes.exitCode, 1);
    const emptyJson = JSON.parse(emptyRes.stdout);
    assert.equal(emptyJson.ok, false);
    assert.equal(emptyJson.emptyMindmap, true);
    assert.equal(emptyJson.summary.coverageRate, null);

    // 9) P1-4 regression: explicit "n_2" colliding with auto-generated n_2 is caught in duplicateNodeIds
    const collideMm = {
      title: 'collide',
      root: {
        id: 'root',
        label: 'Root',
        children: [
          { label: 'Auto ID leaf (becomes n_2)' },
          { id: 'n_2', label: 'Explicit n_2 leaf' },
        ],
      },
    };
    const collideSpec = path.join(dir, 'collide.spec.ts');
    await fs.writeFile(collideSpec, "test('[n_2] only one test', () => { expect(1).toBe(1); });", 'utf8');
    const collideRes = await checkCoverage({ mindmapPath: collideMm, specsTarget: collideSpec });
    assert.equal(collideRes.ok, false);
    assert.deepEqual(collideRes.duplicateNodeIds, ['n_2']);

    // 9.5) Multi-route batch leaf anti-.slice() guard: must expand EVERY declared route in test titles
    const batchMm = {
      title: 'batch',
      root: {
        id: 'root',
        label: 'Site',
        children: [
          { id: 'FP-B.ALL', label: 'All 3 batch routes', routes: ['/r1/', '/r2/', '/r3/'], status: 'done' },
        ],
      },
    };
    const batchRoutesPath = path.join(dir, 'batch-routes.txt');
    await fs.writeFile(batchRoutesPath, '/r1/\n/r2/\n/r3/\n', 'utf8');
    const slicedSpec = path.join(dir, 'sliced.spec.ts');
    await fs.writeFile(slicedSpec, "test('[FP-B.ALL] /r1/', () => { expect(1).toBe(1); });", 'utf8');
    const slicedRes = await checkCoverage({ mindmapPath: batchMm, specsTarget: slicedSpec, routesPath: batchRoutesPath });
    assert.equal(slicedRes.ok, false);
    assert.deepEqual(slicedRes.uncoveredRoutes, ['/r2', '/r3']);

    await fs.writeFile(
      slicedSpec,
      ['/r1/', '/r2/', '/r3/'].map((r) => `test('[FP-B.ALL] ${r}', () => { expect(1).toBe(1); });`).join('\n'),
      'utf8',
    );
    const fullBatchRes = await checkCoverage({ mindmapPath: batchMm, specsTarget: slicedSpec, routesPath: batchRoutesPath });
    assert.equal(fullBatchRes.ok, true);

    // 10) Missing all of --specs/--listed/--results throws MISSING_ARG
    await assert.rejects(() => checkCoverage({ mindmapPath: mmPath }), /MISSING_ARG/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('AC-03 & AC-05 (Mutation Proof): actAndObserve enforces real delta, transient tolerance, strict truthiness, QA_STEP->report integration, verify-spec compatibility, and scaffold dynamic import', async () => {
  const logs = [];
  const fakePage = { url: () => 'https://www.lily-bearing.com/products/?page=2' };

  // 1) Async convergence + transient error on poll #1 + default after=before + expect-style (undefined return)
  let polls = 0;
  let state = 'page=1';
  const okRes = await actAndObserve(fakePage, {
    label: '点击分页第 2 页',
    before: () => state,
    act: () => {
      setTimeout(() => { state = 'page=2'; }, 35);
    },
    after: () => {
      polls += 1;
      if (polls === 1) throw new Error('Execution context was destroyed during navigation');
      return state;
    },
    assertDelta: (b, a) => {
      assert.notEqual(a, b);
    },
    timeoutMs: 1000,
    intervalMs: 25,
    logger: (line) => logs.push(line),
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.before, 'page=1');
  assert.equal(okRes.after, 'page=2');
  assert.equal(logs.length, 1);
  assert.ok(logs[0].startsWith('[QA_STEP] '));

  // 2) Mutation proof: broken click handler (no state change) MUST FAIL RED; fixed click handler PASSES GREEN
  let brokenState = 'count=10';
  await assert.rejects(
    () =>
      actAndObserve(fakePage, {
        label: '应用筛选项（变异：按钮失效）',
        before: () => brokenState,
        act: () => {},
        assertDelta: (b, a) => b !== a,
        timeoutMs: 120,
        intervalMs: 25,
        logger: (line) => logs.push(line),
      }),
    /ACT_AND_OBSERVE_NO_DELTA/,
  );

  // 3) Strict truthiness: returning 0 / '' / null MUST NOT fake-pass
  for (const badVal of [0, '', null, false]) {
    await assert.rejects(
      () =>
        actAndObserve(fakePage, {
          label: '假值不得假绿',
          before: () => 0,
          act: () => {},
          assertDelta: () => badVal,
          timeoutMs: 60,
          intervalMs: 20,
          logger: () => {},
        }),
      /ACT_AND_OBSERVE_NO_DELTA/,
    );
  }

  // 4) act() failure (missing element) MUST immediately rethrow AND still log FAILED [QA_STEP]
  const failLogs = [];
  await assert.rejects(
    () =>
      actAndObserve(fakePage, {
        label: '点击缺失按钮',
        before: () => 'init',
        act: () => { throw new Error('Locator not found'); },
        assertDelta: () => true,
        logger: (l) => failLogs.push(l),
      }),
    /Locator not found/,
  );
  assert.equal(failLogs.length, 1);
  assert.ok(failLogs[0].includes('FAILED: Locator not found'));

  // 5) Fatal page-closed error aborts immediately without waiting full 5000ms
  const closedStart = Date.now();
  await assert.rejects(
    () =>
      actAndObserve(fakePage, {
        label: '页面关闭即刻中止',
        before: () => 'init',
        act: () => {},
        after: () => { throw new Error('Target page, context or browser has been closed'); },
        assertDelta: () => true,
        timeoutMs: 5000,
        intervalMs: 50,
        logger: () => {},
      }),
    /ACT_AND_OBSERVE_NO_DELTA/,
  );
  assert.ok(Date.now() - closedStart < 1500, 'Should abort promptly on closed page');

  // 6) Invalid args rejected
  await assert.rejects(() => actAndObserve(fakePage, { label: '   ', before: () => 1, act: () => {}, assertDelta: () => true }), /ACT_AND_OBSERVE_INVALID_ARGS/);
  await assert.rejects(() => actAndObserve(fakePage, { label: 'ok', before: () => 1, act: () => {}, after: 'bad', assertDelta: () => true }), /ACT_AND_OBSERVE_INVALID_ARGS/);

  // 7) verify-spec.mjs compatibility: spec using actAndObserve + expect(...) passes with 0 errors & 0 warnings
  const sampleSpec = `
// Value: protects=pagination advances; fails_when=click page 2 does not update url; why_new=interaction coverage
import { test, expect } from '@playwright/test';
import { actAndObserve } from '../../../shared/act-and-observe.mjs';

test('[FP-01.T3] pagination advances url', async ({ page }) => {
  await page.goto('/products/');
  const res = await actAndObserve(page, {
    label: '点击第 2 页',
    before: () => page.url(),
    act: () => page.getByRole('link', { name: '2' }).click(),
    assertDelta: (b, a) => { expect(a).not.toBe(b); },
  });
  expect(res.ok).toBe(true);
});
`;
  const verifyRes = inspectSpecSource(sampleSpec, 'pagination.spec.ts');
  assert.equal(verifyRes.ok, true);
  assert.equal(verifyRes.warnings.length, 0);

  // 8) scaffoldSuite auto-syncs shared/act-and-observe.mjs & can be dynamically imported standalone
  const tmpRepo = await makeTempDir('lily-qa-scaf-');
  try {
    const res = await scaffoldSuite({ outDir: tmpRepo, app: 'main-site', profile: 'main-site' });
    const syncedPath = path.join(tmpRepo, 'shared', 'act-and-observe.mjs');
    assert.equal(fsSync.existsSync(syncedPath), true);
    assert.ok(res.syncedKit.files.includes('../act-and-observe.mjs'));
    const kitVer = JSON.parse(await fs.readFile(path.join(tmpRepo, 'shared', 'main-site', 'KIT_VERSION.json'), 'utf8'));
    assert.ok(kitVer.files.includes('../act-and-observe.mjs'));

    const imported = await import(pathToFileURL(syncedPath).href);
    assert.equal(typeof imported.actAndObserve, 'function');
  } finally {
    await fs.rm(tmpRepo, { recursive: true, force: true });
  }
});

test('AC-04: report renders annotations, act reproSteps (.step-act-act), PASS & gap coverage badges, #qa-ai-packet alignment, XSS protection, and backwards compatibility', async () => {
  const dir = await makeTempDir('lily-qa-rep-');
  try {
    const pwSuitesJson = {
      suites: [
        {
          title: 'seo',
          file: 'seo.spec.ts',
          specs: [
            {
              title: '[FP-01.T5] /es-mx/ homepage SEO',
              tests: [
                {
                  annotations: [
                    { type: 'qa-warning', description: '/es-mx/ 首页缺少可见 <h1> <img src=x onerror=alert(1)>' },
                    { type: 'other', description: 'ignored annotation' },
                  ],
                  results: [
                    {
                      status: 'passed',
                      duration: 320,
                      url: 'javascript:alert(1)',
                      annotations: [
                        { type: 'QA-WARNING', description: '/es-mx/ 首页缺少可见 <h1> <img src=x onerror=alert(1)>' },
                      ],
                    },
                  ],
                },
              ],
            },
            {
              title: '[FP-01.T6] /de-de/ homepage SEO + failed act step',
              tests: [
                {
                  results: [
                    {
                      status: 'failed',
                      duration: 280,
                      url: 'https://www.lily-bearing.com/de-de/',
                      stdout: ['[QA_STEP] {"action":"act","label":"点击筛选","url":"https://www.lily-bearing.com/de-de/","detail":"FAILED: before=10 -> after=10"}\n'],
                      error: { message: 'ACT_AND_OBSERVE_NO_DELTA [点击筛选]' },
                      annotations: [
                        { type: 'qa-warning', description: '/es-mx/ 首页缺少可见 <h1> <img src=x onerror=alert(1)>' },
                        { type: 'qa-advisory', description: '/de-de/ meta description 偏短' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };

    const flatExtracted = extractPlaywrightResults({
      tests: [{ title: 'flat test', status: 'passed', annotations: [{ type: 'qa-warning', description: 'flat warn' }] }],
    });
    assert.equal(extractQaWarnings(flatExtracted).length, 1);

    const covWithGap = {
      ok: false,
      sourceMode: 'results',
      summary: {
        totalLeaves: 5,
        activeLeaves: 4,
        naLeaves: 1,
        coveredLeaves: 3,
        coverageRate: 75,
        missingCount: 1,
        phantomDoneCount: 0,
        packedCount: 0,
        uncoveredRouteCount: 1,
        incompleteFeatureCount: 0,
        unexecutedCount: 0,
        duplicateNodeIdCount: 0,
      },
      missingTasks: [{ id: 'FP-01.T4', label: 'XSS <script>alert(1)</script>' }],
      phantomDone: [],
      packedTasks: [],
      uncoveredRoutes: ['/about'],
      incompleteFeatureTypes: [],
      unexecutedTasks: [],
      duplicateNodeIds: [],
    };

    const repWithWarn = await buildQaReport({
      input: pwSuitesJson,
      outDir: path.join(dir, 'with-warn'),
      app: 'www.lily-bearing.com',
      env: 'prod',
      coverageInput: covWithGap,
    });
    assert.equal(repWithWarn.summary.warningCount, 2);
    const html = await fs.readFile(repWithWarn.htmlPath, 'utf8');
    const triage = JSON.parse(await fs.readFile(repWithWarn.triagePath, 'utf8'));

    assert.ok(html.includes('id="sec-warnings"'), 'HTML must render warnings panel');
    assert.ok(html.includes('id="sec-coverage"'), 'HTML must render coverage panel');
    assert.ok(html.includes('覆盖缺口 2'), 'Header must display coverage gap badge');
    assert.ok(html.includes('step-act-act'), 'HTML must render act reproStep badge');
    assert.ok(html.includes('交互验证'), 'HTML must render 交互验证 label');
    assert.equal(html.includes('<img src=x onerror=alert(1)>'), false);
    assert.equal(html.includes('<script>alert(1)</script>'), false);
    assert.equal(html.includes('href="javascript:alert(1)"'), false);

    // Verify #qa-ai-packet matches triage-summary.json
    const aiMatch = /<script type="application\/json" id="qa-ai-packet">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(aiMatch);
    const aiPacket = JSON.parse(aiMatch[1]);
    assert.equal(aiPacket.warnings.length, triage.warnings.length);
    assert.equal(aiPacket.coverage.ok, false);
    assert.equal(aiPacket.coverage.summary.missingCount, 1);

    const primaryWarn = triage.warnings.find((w) => w.description.includes('/es-mx/'));
    assert.equal(primaryWarn.count, 2);
    assert.equal(primaryWarn.tests.length, 2);

    // PASS coverage badge rendering
    const repPassCov = await buildQaReport({
      input: { tests: [{ title: 'pass', status: 'passed', durationMs: 50 }] },
      outDir: path.join(dir, 'pass-cov'),
      coverageInput: {
        ok: true,
        sourceMode: 'results',
        summary: {
          totalLeaves: 5,
          activeLeaves: 4,
          naLeaves: 1,
          coveredLeaves: 4,
          coverageRate: 100,
          missingCount: 0,
          phantomDoneCount: 0,
          packedCount: 0,
          uncoveredRouteCount: 0,
          incompleteFeatureCount: 0,
          unexecutedCount: 0,
          duplicateNodeIdCount: 0,
        },
      },
    });
    const passCovHtml = await fs.readFile(repPassCov.htmlPath, 'utf8');
    assert.ok(passCovHtml.includes('覆盖对账 4/4 PASS'));

    // Backwards compatibility: no warnings & no coverage -> neither panel rendered
    const repPlain = await buildQaReport({
      input: { tests: [{ title: 'plain pass', status: 'passed', durationMs: 100 }] },
      outDir: path.join(dir, 'plain'),
    });
    const plainHtml = await fs.readFile(repPlain.htmlPath, 'utf8');
    assert.equal(plainHtml.includes('id="sec-warnings"'), false);
    assert.equal(plainHtml.includes('id="sec-coverage"'), false);
    assert.equal(repPlain.summary.warningCount, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('AC-06: isolated sandbox init -> sync -> doctor & installed runtime CLI end-to-end (zero LLM, zero lily-sdd mutation)', async () => {
  const tmpHome = await makeTempDir('lily-qa-home-');
  const tmpWork = await makeTempDir('lily-qa-e2e-');
  try {
    // Strip all LLM API key env vars to guarantee 0-LLM execution
    const cleanEnv = { ...process.env };
    for (const k of Object.keys(cleanEnv)) {
      if (/OPENAI|ANTHROPIC|GEMINI|GOOGLE_API/i.test(k)) delete cleanEnv[k];
    }

    const initRes = runCli(['init', '--home', tmpHome, '--tools', 'antigravity,claudecode,codex'], { env: cleanEnv });
    assert.equal(initRes.exitCode, 0, initRes.stdout + initRes.stderr);

    const syncRes = runCli(['sync', '--home', tmpHome, '--tools', 'antigravity,claudecode,codex'], { env: cleanEnv });
    assert.equal(syncRes.exitCode, 0, syncRes.stdout + syncRes.stderr);

    const docRes = runCli(['doctor', '--home', tmpHome], { env: cleanEnv });
    assert.equal(docRes.exitCode, 0, docRes.stdout + docRes.stderr);
    assert.equal(JSON.parse(docRes.stdout).ok, true);

    // Run full pipeline exclusively via the installed ~/.lily-qa/runtime/bin/lily-qa.mjs
    const installedCli = path.join(tmpHome, '.lily-qa', 'runtime', 'bin', 'lily-qa.mjs');
    const mmPath = path.join(tmpWork, 'qa-mindmap.json');
    const mmOut = path.join(tmpWork, 'mm-out');
    const suiteDir = path.join(tmpWork, 'suite');
    const covOut = path.join(tmpWork, 'coverage.json');
    const pwResPath = path.join(tmpWork, 'pw-results.json');
    const reportOut = path.join(tmpWork, 'report');

    await fs.writeFile(mmPath, JSON.stringify(makeFiveTypeMindmap(), null, 2), 'utf8');
    const mmRun = runCli(['mindmap', mmPath, '--out', mmOut, '--no-png'], { cliPath: installedCli, env: cleanEnv });
    assert.equal(mmRun.exitCode, 0, mmRun.stdout + mmRun.stderr);

    const scafRun = runCli(['scaffold-suite', '--out', suiteDir, '--app', 'main-site', '--profile', 'main-site'], {
      cliPath: installedCli,
      env: cleanEnv,
    });
    assert.equal(scafRun.exitCode, 0, scafRun.stdout + scafRun.stderr);
    assert.equal(fsSync.existsSync(path.join(suiteDir, 'shared', 'act-and-observe.mjs')), true);

    await fs.writeFile(
      pwResPath,
      JSON.stringify({
        suites: [
          {
            file: 'home.spec.ts',
            specs: ['FP-01.T1', 'FP-01.T2', 'FP-01.T3', 'FP-01.T4'].map((id) => ({
              title: `[${id}] passed`,
              tests: [{ results: [{ status: 'passed', duration: 100 }] }],
            })),
          },
        ],
      }),
      'utf8',
    );
    const covRun = runCli(['check-coverage', '--mindmap', mmPath, '--results', pwResPath, '--strict-types', '--out', covOut], {
      cliPath: installedCli,
      env: cleanEnv,
    });
    assert.equal(covRun.exitCode, 0, covRun.stdout + covRun.stderr);

    const repRun = runCli(['report', '--input', pwResPath, '--out', reportOut, '--coverage', covOut, '--no-png', '--no-mp4'], {
      cliPath: installedCli,
      env: cleanEnv,
    });
    assert.equal(repRun.exitCode, 0, repRun.stdout + repRun.stderr);
    const repHtml = await fs.readFile(path.join(reportOut, 'index.html'), 'utf8');
    assert.ok(repHtml.includes('覆盖对账 4/4 PASS'));
  } finally {
    await fs.rm(tmpHome, { recursive: true, force: true });
    await fs.rm(tmpWork, { recursive: true, force: true });
  }
});
