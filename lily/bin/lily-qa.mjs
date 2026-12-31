#!/usr/bin/env node
import process from 'node:process';
import { ConflictError, getStatus, installLilyQa, runDoctor, uninstallLilyQa } from '../src/installer.mjs';
import { resolveImpact } from '../src/impact.mjs';
import { scaffoldSuite } from '../src/scaffold.mjs';
import { renderMindmap } from '../src/mindmap/index.mjs';
import { buildQaReport } from '../src/report/index.mjs';
import { syncCuratedQaskills } from '../src/sync-refs.mjs';
import { verifySpecTarget } from '../src/verify-spec.mjs';
import { checkCoverage } from '../src/check-coverage.mjs';

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const body = tok.slice(2);
      const eq = body.indexOf('=');
      if (eq !== -1) {
        flags[body.slice(0, eq)] = body.slice(eq + 1);
      } else if (body.startsWith('no-')) {
        flags[body.slice(3)] = false;
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith('--')) {
          flags[body] = next;
          i += 1;
        } else {
          flags[body] = true;
        }
      }
    } else {
      positionals.push(tok);
    }
  }
  return { command: positionals[0] || 'help', positionals: positionals.slice(1), flags };
}

function printHelp() {
  console.log(`lily-qa CLI — 独立业务 QA 自动化工作流底座 (Node 22+ 零外部依赖)

Usage:
  lily-qa init [--tools antigravity,claudecode,codex] [--home <userHome>] [--qa-home <dir>] [--project <dir>] [--app <name>] [--profile <p>] [--suite-repo <path>] [--dry-run]
  lily-qa sync [--tools <csv|all>] [--home <userHome>] [--qa-home <dir>]
  lily-qa status [--home <userHome>] [--qa-home <dir>] [--project <dir>] [--json]
  lily-qa doctor [--home <userHome>] [--qa-home <dir>] [--project <dir>] [--json]
  lily-qa uninstall [--home <userHome>] [--qa-home <dir>] --yes
  lily-qa scaffold-suite --out <dir> [--app main-site] [--profile main-site|admin|auth-platform|ai-service] [--repos <csv>] [--no-sync-kit]
  lily-qa impact --suite-repo <dir> --app <name> [--repo <id>] [--files <csv> | --git-diff <base>] [--tier auto|tier0|simple|complex]
  lily-qa mindmap <input.json> --out <dir> [--layout auto|four-way|balanced|tree-right|top-down] [--no-png]
  lily-qa report --input <playwright.json> --out <dir> [--app <name>] [--env <env>] [--branch <b>] [--commit <sha>] [--dimensions <json>] [--mindmap <json>] [--coverage <json>] [--no-png] [--no-mp4] [--upload-media failed|all|none] [--media-url <url>] [--media-prefix <dir>] [--media-ttl <days>]
  lily-qa check-coverage --mindmap <qa-mindmap.json> [--specs <dirOrFile>] [--listed <pw-list.json>] [--results <playwright.json>] [--routes <file>] [--strict-types] [--out <coverage.json>]
  lily-qa verify-spec <fileOrDir>
  lily-qa sync-refs [--check | --apply]
`);
}

async function main() {
  const { command, positionals, flags } = parseArgs(process.argv.slice(2));
  if (command === 'help' || flags.help) {
    printHelp();
    return;
  }

  const resolveHomeFlags = () => {
    // --home sets sandboxed userHome root (preventing accidental writes to real $HOME)
    // unless --user-home is ALSO passed, in which case --home is treated as legacy qaHome alias.
    if (flags['user-home']) {
      return { userHome: flags['user-home'], qaHome: flags['qa-home'] || flags.home };
    }
    return { userHome: flags.home, qaHome: flags['qa-home'] };
  };

  let result;
  switch (command) {
    case 'init':
    case 'sync': {
      const h = resolveHomeFlags();
      result = await installLilyQa({
        command,
        tools: flags.tools,
        qaHome: h.qaHome,
        userHome: h.userHome,
        project: flags.project,
        app: flags.app,
        profile: flags.profile,
        suiteMode: flags['suite-mode'],
        suiteRepo: flags['suite-repo'],
        repoId: flags['repo-id'],
        dryRun: Boolean(flags['dry-run']),
      });
      break;
    }
    case 'status': {
      const h = resolveHomeFlags();
      result = await getStatus({
        qaHome: h.qaHome,
        userHome: h.userHome,
        project: flags.project,
      });
      break;
    }
    case 'doctor': {
      const h = resolveHomeFlags();
      result = await runDoctor({
        qaHome: h.qaHome,
        userHome: h.userHome,
        project: flags.project,
      });
      if (!result.ok) {
        console.log(JSON.stringify(result, null, 2));
        process.exitCode = 1;
        return;
      }
      break;
    }
    case 'uninstall': {
      if (!flags.yes) {
        throw new Error('CONFIRMATION_REQUIRED: pass --yes to uninstall lily-qa managed entries');
      }
      const h = resolveHomeFlags();
      result = await uninstallLilyQa({
        qaHome: h.qaHome,
        userHome: h.userHome,
      });
      break;
    }
    case 'scaffold-suite': {
      if (!flags.out) throw new Error('MISSING_ARG: --out <dir> is required');
      result = await scaffoldSuite({
        outDir: flags.out,
        app: flags.app || 'main-site',
        profile: flags.profile || 'main-site',
        repos: flags.repos ? String(flags.repos).split(',') : [],
        syncKit: flags['sync-kit'] !== false,
      });
      break;
    }
    case 'impact': {
      if (!flags['suite-repo'] || !flags.app) {
        throw new Error('MISSING_ARG: --suite-repo <dir> and --app <name> are required');
      }
      const files = flags.files
        ? String(flags.files)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      result = await resolveImpact({
        suiteRepoDir: flags['suite-repo'],
        app: flags.app,
        repoId: flags.repo,
        files,
        gitDiffBase: flags['git-diff'] || null,
        gitCwd: flags.cwd || process.cwd(),
        tier: flags.tier || 'auto',
      });
      break;
    }
    case 'mindmap': {
      const inputPath = positionals[0] || flags.input;
      if (!inputPath || !flags.out) {
        throw new Error('MISSING_ARG: <input.json> and --out <dir> are required');
      }
      result = await renderMindmap(inputPath, {
        outDir: flags.out,
        layout: flags.layout,
        png: flags.png !== false,
      });
      break;
    }
    case 'report': {
      const strFlag = (k) => (typeof flags[k] === 'string' && flags[k].trim() ? flags[k].trim() : undefined);
      const inputPath = strFlag('input');
      const outDir = strFlag('out');
      if (!inputPath || !outDir) {
        throw new Error('MISSING_ARG: --input <playwright.json> and --out <dir> are required');
      }
      const ttlStr = strFlag('media-ttl');
      const ttlVal = ttlStr !== undefined ? Number(ttlStr) : undefined;
      if (ttlVal !== undefined && (!Number.isFinite(ttlVal) || ttlVal <= 0)) {
        throw new Error(`INVALID_ARG: --media-ttl must be a positive number, got "${ttlStr}"`);
      }
      result = await buildQaReport({
        input: inputPath,
        outDir,
        app: strFlag('app') || 'main-site',
        env: strFlag('env') || 'prod',
        branch: strFlag('branch') || 'main',
        commit: strFlag('commit') || 'unknown',
        dimensionsInput: strFlag('dimensions') || null,
        mindmapInput: strFlag('mindmap') || null,
        coverageInput: strFlag('coverage') || null,
        mindmapPng: flags.png !== false,
        transcodeMp4: flags.mp4 === false ? false : undefined,
        uploadMedia: strFlag('upload-media'),
        mediaUploadUrl: strFlag('media-url'),
        mediaPrefix: strFlag('media-prefix'),
        mediaTtlDays: ttlVal,
        omitLocalUploadedVideos: Boolean(flags['omit-local-videos']),
      });
      break;
    }
    case 'check-coverage': {
      const strFlag = (k) => (typeof flags[k] === 'string' && flags[k].trim() ? flags[k].trim() : undefined);
      const mindmapPath = strFlag('mindmap') || positionals[0];
      result = await checkCoverage({
        mindmapPath,
        specsTarget: strFlag('specs') || null,
        listedPath: strFlag('listed') || null,
        resultsPath: strFlag('results') || null,
        routesPath: strFlag('routes') || null,
        strictTypes: Boolean(flags['strict-types']),
        outPath: strFlag('out') || null,
      });
      if (!result.ok) {
        console.log(JSON.stringify(result, null, 2));
        process.exitCode = 1;
        return;
      }
      break;
    }
    case 'verify-spec': {
      const target = positionals[0] || flags.target;
      if (!target) throw new Error('MISSING_ARG: <fileOrDir> is required');
      result = await verifySpecTarget(target);
      if (!result.ok) {
        console.log(JSON.stringify(result, null, 2));
        process.exitCode = 1;
        return;
      }
      break;
    }
    case 'sync-refs': {
      result = await syncCuratedQaskills({ apply: Boolean(flags.apply) });
      if (!result.ok) {
        console.log(JSON.stringify(result, null, 2));
        process.exitCode = 1;
        return;
      }
      break;
    }
    default:
      throw new Error(`UNKNOWN_COMMAND: "${command}". Run "lily-qa help" for usage.`);
  }

  console.log(JSON.stringify(result, null, 2));
}

main().catch((err) => {
  if (err instanceof ConflictError) {
    console.error(JSON.stringify({ ok: false, error: err.message, ...err.details }, null, 2));
    process.exitCode = 2;
    return;
  }
  console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }, null, 2));
  process.exitCode = 1;
});
