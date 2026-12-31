#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { runE1InitIsolation } from './suites/e1-init-isolation.mjs';
import { runE2ImpactRouting } from './suites/e2-impact-routing.mjs';
import { runE3MindmapQuality } from './suites/e3-mindmap-quality.mjs';
import { runE4VerifySpec } from './suites/e4-verify-spec.mjs';
import { runE5StagingOpsBrowser } from './suites/e5-staging-ops-browser.mjs';
import { runE6TriageReport } from './suites/e6-triage-report.mjs';
import { runE7SkillsContract } from './suites/e7-skills-contract.mjs';
import { runE8AsyncWorkflows } from './suites/e8-async-workflows.mjs';
import { runE9TestcaseQuality } from './suites/e9-testcase-quality.mjs';
import { renderEvalDashboardHtml } from './report-html.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function parseFlags(argv) {
  const flags = {
    live: true,
    video: true,
    opsRepo: process.env.LILY_OPS_REPO || path.resolve(__dirname, '../../../lily-ops'),
    stagingUrl: 'https://staging-ops.lilybearing.com',
    outDir: path.join(__dirname, 'out'),
    behavioralJson: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-live') flags.live = false;
    else if (a === '--live') flags.live = true;
    else if (a === '--no-video') flags.video = false;
    else if (a === '--video') flags.video = true;
    else if (a === '--ops-repo' && argv[i + 1]) flags.opsRepo = argv[++i];
    else if (a === '--staging-url' && argv[i + 1]) flags.stagingUrl = argv[++i];
    else if (a === '--out' && argv[i + 1]) flags.outDir = path.resolve(argv[++i]);
    else if (a === '--behavioral' && argv[i + 1]) flags.behavioralJson = path.resolve(argv[++i]);
  }
  return flags;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const startedAt = new Date().toISOString();
  const t0 = Date.now();

  const videoOutDir = flags.video ? path.join(flags.outDir, 'videos') : null;
  if (videoOutDir) {
    await fs.rm(videoOutDir, { recursive: true, force: true });
    await fs.mkdir(videoOutDir, { recursive: true });
  }

  const suites = [
    await runE1InitIsolation(),
    await runE2ImpactRouting({ opsRepoDir: flags.opsRepo }),
    await runE3MindmapQuality(),
    await runE4VerifySpec({ opsRepoDir: flags.opsRepo }),
    await runE5StagingOpsBrowser({
      opsRepoDir: flags.opsRepo,
      stagingUrl: flags.stagingUrl,
      runLive: flags.live,
      videoOutDir,
    }),
    await runE6TriageReport(),
    await runE7SkillsContract(),
    await runE8AsyncWorkflows({ opsRepoDir: flags.opsRepo, videoOutDir }),
    await runE9TestcaseQuality({ opsRepoDir: flags.opsRepo }),
  ];

  const recordings = suites.flatMap((s) => s.metrics?.recordings || []);

  const totalChecks = suites.reduce((s, x) => s + x.total, 0);
  const totalPassed = suites.reduce((s, x) => s + x.passed, 0);
  const overallScorePct = totalChecks === 0 ? 0 : Math.round((totalPassed / totalChecks) * 100);

  const summary = {
    generatedAt: startedAt,
    durationMs: Date.now() - t0,
    target: {
      stagingUrl: flags.stagingUrl,
      opsRepo: flags.opsRepo,
      liveEnabled: flags.live,
      videoEnabled: flags.video,
    },
    overall: {
      suites: suites.length,
      totalChecks,
      totalPassed,
      totalFailed: totalChecks - totalPassed,
      scorePct: overallScorePct,
      recordingCount: recordings.length,
    },
    recordings,
    suites,
  };

  await fs.mkdir(flags.outDir, { recursive: true });
  const jsonPath = path.join(flags.outDir, 'eval-summary.json');
  await fs.writeFile(jsonPath, JSON.stringify(summary, null, 2));

  let behavioral = null;
  const behCandidate = flags.behavioralJson || path.join(flags.outDir, 'behavioral-benchmark.json');
  try {
    behavioral = JSON.parse(await fs.readFile(behCandidate, 'utf8'));
  } catch {
    behavioral = null;
  }
  const htmlPath = path.join(flags.outDir, 'eval-report.html');
  await fs.writeFile(htmlPath, renderEvalDashboardHtml(summary, behavioral), 'utf8');

  console.log(`\n=== LILY QA Per-Workflow Eval Benchmark (${flags.stagingUrl}) ===`);
  for (const s of suites) {
    const badge = s.passed === s.total ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${s.id} (${s.passed}/${s.total} = ${s.scorePct}%) — ${s.workflow}`);
    for (const c of s.checks) {
      if (!c.passed) {
        console.log(`   ✗ ${c.id}: ${c.name} -> ${c.detail}`);
      }
    }
  }
  console.log(`\nOVERALL: ${totalPassed}/${totalChecks} (${overallScorePct}%) in ${summary.durationMs}ms`);
  console.log(`Saved JSON:   ${jsonPath}`);
  console.log(`Saved HTML:   ${htmlPath}`);
  if (recordings.length > 0) {
    console.log(`Recorded ${recordings.length} WebM video(s) in ${videoOutDir}:`);
    for (const r of recordings) {
      console.log(`   🎬 ${r.filename} (${(r.bytes / 1024).toFixed(1)} KB) — ${r.label}`);
    }
  }
  console.log('');

  if (totalPassed < totalChecks) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
