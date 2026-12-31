import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildQaReport } from '../../src/report/index.mjs';

export async function runE6TriageReport() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-eval-e6-'));
  const checks = [];

  try {
    // Scenario 1: 19 noisy failures across staging-ops routes -> dedup into clean clusters + accurate attribution + XSS escape
    const noisySpecs = [];
    for (let i = 1; i <= 14; i++) {
      noisySpecs.push({
        title: `template draft item #${10000 + i}`,
        tests: [
          {
            status: 'unexpected',
            results: [
              {
                status: 'failed',
                duration: 210,
                error: {
                  message: `TypeError: Cannot read properties of undefined (reading 'templateId') on /template/binding/${10000 + i} </script><img src=x onerror=alert(1)>`,
                },
              },
            ],
          },
        ],
      });
    }
    for (let i = 1; i <= 3; i++) {
      noisySpecs.push({
        title: `broken preview image #${i}`,
        tests: [
          {
            status: 'unexpected',
            results: [
              {
                status: 'failed',
                duration: 120,
                error: { message: `FAKE_200_BROKEN_IMAGE: https://cdn.lily-bearing.com/img/p${20000 + i}.jpg (naturalWidth=0)` },
              },
            ],
          },
        ],
      });
    }
    // 2 route 404 failures (MUST be attributed as code_bug, NOT data_or_media!)
    for (let i = 1; i <= 2; i++) {
      noisySpecs.push({
        title: `redirect preview route 404 #${i}`,
        tests: [
          {
            status: 'unexpected',
            results: [
              {
                status: 'failed',
                duration: 150,
                error: { message: `Expected HTTP 200 for route /redirect/preview/${30000 + i}, received 404` },
              },
            ],
          },
        ],
      });
    }
    // Plus 10 passing tests
    for (let i = 1; i <= 10; i++) {
      noisySpecs.push({
        title: `passing smoke #${i}`,
        tests: [{ status: 'expected', results: [{ status: 'passed', duration: 95 }] }],
      });
    }

    const input1 = path.join(tmpRoot, 'noisy-results.json');
    const out1 = path.join(tmpRoot, 'out-noisy');
    await fs.writeFile(input1, JSON.stringify({ suites: [{ title: 'staging-ops', specs: noisySpecs }] }));

    const t0 = Date.now();
    const r1 = await buildQaReport({
      input: input1,
      outDir: out1,
      app: 'staging-ops',
      env: 'staging',
      branch: 'codex/tinymce-content-compat',
      commit: 'c310594',
    });
    const html1 = await fs.readFile(r1.htmlPath, 'utf8');
    const triage1 = JSON.parse(await fs.readFile(r1.triagePath, 'utf8'));

    const clusters = triage1.topFingerprints || [];
    const dedupOk = triage1.summary.failed === 19 && clusters.length === 3;
    checks.push({
      id: 'E6-01',
      name: '19 条高噪失败指纹去重压缩（19 → 3 独立候选单）',
      passed: dedupOk,
      durationMs: Date.now() - t0,
      detail: `failed=${triage1.summary.failed}, clusters=${clusters.length} (${clusters.map((c) => `${c.suggestedCategory}:${c.count}`).join(', ')})`,
    });

    const route404Cluster = clusters.find((c) => /redirect\/preview/i.test(c.normalizedMessage || c.title || ''));
    const imgCluster = clusters.find((c) => /FAKE_200_BROKEN_IMAGE/i.test(c.normalizedMessage || c.title || ''));
    const attrOk = route404Cluster?.suggestedCategory === 'code_bug' && imgCluster?.suggestedCategory === 'legacy_data';
    checks.push({
      id: 'E6-02',
      name: '归因精准度：路由 404 归入 code_bug，坏图归入 legacy_data',
      passed: attrOk,
      durationMs: 1,
      detail: `route404=${route404Cluster?.suggestedCategory}, brokenImg=${imgCluster?.suggestedCategory}`,
    });

    const xssEscaped = !html1.includes('</script><img src=x onerror=alert(1)>');
    checks.push({
      id: 'E6-03',
      name: '报告 HTML 防 XSS 逃逸（报错栈含 </script><img> 安全转义）',
      passed: xssEscaped,
      durationMs: 1,
      detail: `rawScriptInjected=${!xssEscaped}`,
    });

    // Scenario 2: 0-test edge case must NOT fake 100% PASS
    const input2 = path.join(tmpRoot, 'empty-results.json');
    const out2 = path.join(tmpRoot, 'out-empty');
    await fs.writeFile(input2, JSON.stringify({ suites: [] }));
    const t2 = Date.now();
    const r2 = await buildQaReport({ input: input2, outDir: out2, app: 'staging-ops', env: 'staging' });
    const html2 = await fs.readFile(r2.htmlPath, 'utf8');
    const triage2 = JSON.parse(await fs.readFile(r2.triagePath, 'utf8'));
    const emptyOk = triage2.summary.passRate === null && html2.includes('NO TESTS (0)');
    checks.push({
      id: 'E6-04',
      name: '0 用例边界防伪绿（passRate=null 且渲染 NO TESTS (0)，绝不伪造 100% PASS）',
      passed: emptyOk,
      durationMs: Date.now() - t2,
      detail: `passRate=${triage2.summary.passRate}, hasNoTestsBadge=${html2.includes('NO TESTS (0)')}`,
    });

    const passed = checks.filter((c) => c.passed).length;
    return {
      id: 'E6',
      workflow: 'W6 · lily-qa-triage + report（指纹去重、归因准确性与 XSS 安全）',
      total: checks.length,
      passed,
      scorePct: Math.round((passed / checks.length) * 100),
      metrics: {
        dedupCompression: `${triage1.summary.failed} -> ${clusters.length}`,
        attributionAccuracyPct: attrOk ? 100 : 0,
        xssSafe: xssEscaped,
      },
      checks,
    };
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}
