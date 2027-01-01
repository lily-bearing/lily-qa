import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MergeConflictError,
  assertValidReqId,
  buildLocalRunPlan,
  canonicalJson,
  filterMergedPrsForBranch,
  getGlobalConfig,
  isAtomicUnsupportedStderr,
  mergeKeyedMap3Way,
  mergeRouteLines3Way,
  setSuiteRepoConfig,
  suitePrepareProd,
  suitePromote,
  suiteReconcile,
  suiteRun,
  suiteSave,
  suiteStart,
  suiteStatus,
} from '../src/suite-git.mjs';
import { installLilyQa, packLilyCliSkills, uninstallLilyQa } from '../src/installer.mjs';
import { scaffoldSuite } from '../src/scaffold.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLI_PATH = path.resolve(__dirname, '../bin/lily-qa.mjs');

function git(cwd, args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true' },
  }).trim();
}

function runCli(args, { cwd = process.cwd(), env = {} } = {}) {
  const cleanEnv = { ...process.env };
  delete cleanEnv.LILY_QA_HOME;
  delete cleanEnv.LILY_QA_SUITE_REPO;
  const r = spawnSync(process.execPath, [CLI_PATH, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...cleanEnv, ...env },
  });
  return r;
}

async function initBareAndTwoClones(rootDir) {
  const bareDir = path.join(rootDir, 'origin.git');
  const seedDir = path.join(rootDir, 'seed');
  const devA = path.join(rootDir, 'dev-a');
  const devB = path.join(rootDir, 'dev-b');
  await fs.mkdir(bareDir, { recursive: true });
  await fs.mkdir(seedDir, { recursive: true });

  git(bareDir, ['init', '--bare', '--initial-branch=main']);
  git(seedDir, ['init', '--initial-branch=main']);
  git(seedDir, ['config', 'user.name', 'Seed Bot']);
  git(seedDir, ['config', 'user.email', 'seed@lily.invalid']);

  await fs.writeFile(
    path.join(seedDir, '.gitignore'),
    'artifacts/\ntest-results/\ntest-results-*/\nnode_modules/\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(seedDir, 'app-registry.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        managedBy: 'lily-qa',
        apps: {
          'www.lily-bearing.com': {
            profile: 'main-site',
            suiteDir: 'suites/www.lily-bearing.com',
            impactMap: 'suites/www.lily-bearing.com/qa-impact-map.json',
            repos: ['lily-php-service', 'lily-site'],
            readonlyEnvs: ['prod'],
            environments: {
              test: 'http://127.0.0.1:8080',
              staging: 'https://staging.lily-bearing.com',
              prod: 'https://www.lily-bearing.com',
            },
          },
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  const suiteDir = path.join(seedDir, 'suites', 'www.lily-bearing.com');
  await fs.mkdir(path.join(suiteDir, 'patrol'), { recursive: true });
  await fs.writeFile(
    path.join(suiteDir, 'routes.txt'),
    '# www.lily-bearing.com routes\n/\n/products/6205/\n/sr/?q=6205\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(suiteDir, 'qa-impact-map.json'),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        app: 'www.lily-bearing.com',
        defaultFallback: ['smoke'],
        tier0AllowGlobs: ['docs/**', '*.md'],
        rules: [
          { repo: 'lily-php-service', patterns: ['app/Detail.php'], suites: ['patrol/fp05.spec.ts'], tags: ['FP-05'] },
          { repo: 'lily-php-service', patterns: ['app/Sr.php'], suites: ['patrol/fp06.spec.ts'], tags: ['FP-06'] },
        ],
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(suiteDir, 'patrol', 'fp05.spec.ts'),
    'export const PDP_TITLE = "bearing-pdp-v1";\nexport const CHECK = true;\n',
    'utf8',
  );

  git(seedDir, ['add', '-A']);
  git(seedDir, ['commit', '-m', 'chore: initial suite']);
  git(seedDir, ['remote', 'add', 'origin', bareDir]);
  git(seedDir, ['push', '-u', 'origin', 'main']);

  git(rootDir, ['clone', bareDir, devA]);
  git(devA, ['config', 'user.name', 'Dev A']);
  git(devA, ['config', 'user.email', 'deva@lily.invalid']);

  git(rootDir, ['clone', bareDir, devB]);
  git(devB, ['config', 'user.name', 'Dev B']);
  git(devB, ['config', 'user.email', 'devb@lily.invalid']);

  return { bareDir, devA, devB };
}

test('AC-01 & P1-1/P1-2: global config persistence, --clone-if-missing default path, sync/uninstall survival, impact fallback, and sandbox isolation', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ac01-'));
  try {
    const fakeHome = path.join(tmp, 'home');
    const qaHome = path.join(fakeHome, '.lily-qa');
    const { bareDir } = await initBareAndTwoClones(tmp);

    // 1) Unconfigured state prompts user
    const before = await getGlobalConfig({ qaHome });
    assert.equal(before.configured, false);
    assert.equal(before.needsUserPrompt, true);
    assert.equal(before.defaultSuiteRepoPath, path.join(qaHome, 'suites', 'lily-qa-suits'));

    // 2) CLI BOOLEAN_FLAGS: --clone-if-missing before positional path must NOT swallow path
    const customTarget = path.join(tmp, 'cloned-custom');
    const cliClone = runCli(
      ['config', 'set-suite-repo', '--clone-if-missing', customTarget, '--url', bareDir, '--home', fakeHome],
      { env: { LILY_QA_HOME: path.join(tmp, 'host-should-not-leak') } },
    );
    assert.equal(cliClone.status, 0, cliClone.stderr);
    const clonedOut = JSON.parse(cliClone.stdout);
    assert.equal(clonedOut.cloned, true);
    assert.equal(clonedOut.isGitRepo, true);
    assert.equal(clonedOut.config.suiteRepoPath, customTarget);
    // P1-1: verify host LILY_QA_HOME did NOT leak when --home was explicitly passed
    assert.equal(fsSync.existsSync(path.join(tmp, 'host-should-not-leak', 'config.json')), false);

    // 3) Default path clone when path omitted
    const qaHome2 = path.join(tmp, 'qa-home-default');
    const defRes = await setSuiteRepoConfig({ suiteRepoUrl: bareDir, cloneIfMissing: true, qaHome: qaHome2 });
    assert.equal(defRes.cloned, true);
    assert.equal(defRes.config.suiteRepoPath, path.join(qaHome2, 'suites', 'lily-qa-suits'));

    // 4) sync & uninstall --yes MUST preserve config.json (FR-01 / P1-1)
    await installLilyQa({ command: 'init', tools: 'codex', userHome: fakeHome, qaHome });
    await installLilyQa({ command: 'sync', tools: 'codex', userHome: fakeHome, qaHome });
    assert.equal((await getGlobalConfig({ qaHome })).configured, true);
    await uninstallLilyQa({ userHome: fakeHome, qaHome });
    assert.equal(fsSync.existsSync(path.join(qaHome, 'config.json')), true);
    assert.equal((await getGlobalConfig({ qaHome })).config.suiteRepoPath, customTarget);

    // 5) impact without --suite-repo falls back to global config.json
    const impRes = runCli([
      'impact',
      '--app',
      'www.lily-bearing.com',
      '--repo',
      'lily-php-service',
      '--files',
      'app/Detail.php',
      '--home',
      fakeHome,
    ]);
    assert.equal(impRes.status, 0, impRes.stderr);
    const impJson = JSON.parse(impRes.stdout);
    assert.equal(impJson.matchedSuites.includes('patrol/fp05.spec.ts'), true);

    // 6) SDD forbidden path & non-empty non-git dir rejected
    await assert.rejects(
      () => setSuiteRepoConfig({ suiteRepoPath: path.join(tmp, 'lily-specs', 'bad'), qaHome }),
      /ISOLATION_VIOLATION/,
    );
    const nonGit = path.join(tmp, 'non-git-dir');
    await fs.mkdir(nonGit, { recursive: true });
    await fs.writeFile(path.join(nonGit, 'random.txt'), 'hello', 'utf8');
    await assert.rejects(() => setSuiteRepoConfig({ suiteRepoPath: nonGit, qaHome }), /INVALID_SUITE_REPO_DIR/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('AC-02 & P0-3: suite start auto-fetch, same-branch dirty resume, dirty switch block, invalid reqId, detached HEAD, and MERGE_HEAD guards', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ac02-'));
  try {
    const { devA } = await initBareAndTwoClones(tmp);

    // Invalid reqIds rejected
    for (const bad of ['', 'bad id', '../escape', 'a..b', 'foo;rm -rf /', '-flag', 'bad.lock', 'trail.']) {
      assert.throws(() => assertValidReqId(bad), /INVALID_REQ_ID/);
    }

    // Create qa/REQ-101
    const s1 = await suiteStart({ reqId: 'REQ-101', suiteRepo: devA });
    assert.equal(s1.action, 'created');
    assert.equal(s1.branch, 'qa/REQ-101');

    // Dirty on qa/REQ-101 -> resuming same branch succeeds (P0-3)
    await fs.writeFile(path.join(devA, 'wip.txt'), 'wip\n', 'utf8');
    const s2 = await suiteStart({ reqId: 'REQ-101', suiteRepo: devA });
    assert.equal(s2.action, 'resumed');
    assert.equal(s2.clean, false);

    // Dirty on qa/REQ-101 -> switching to qa/REQ-102 blocked with DIRTY_WORKTREE
    await assert.rejects(() => suiteStart({ reqId: 'REQ-102', suiteRepo: devA }), /DIRTY_WORKTREE/);
    await fs.unlink(path.join(devA, 'wip.txt'));

    // Detached HEAD blocked in promote & prepare-prod
    const headSha = git(devA, ['rev-parse', 'HEAD']);
    git(devA, ['checkout', '--detach', headSha]);
    const st = await suiteStatus({ suiteRepo: devA });
    assert.equal(st.detached, true);
    await assert.rejects(() => suitePromote({ suiteRepo: devA }), /DETACHED_HEAD/);
    await assert.rejects(() => suitePrepareProd({ suiteRepo: devA }), /DETACHED_HEAD/);
    git(devA, ['checkout', 'main']);

    // Cannot promote main into main
    await assert.rejects(() => suitePromote({ suiteRepo: devA }), /CANNOT_PROMOTE_DEFAULT_BRANCH/);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('AC-03, AC-04 & P0-2: promote + annotated Tag + re-release -r2 + concurrent push rejection rollback + prepare-prod 5-state guard', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ac03-'));
  try {
    const { bareDir, devA, devB } = await initBareAndTwoClones(tmp);

    // Dev A starts REQ-101, adds file, fails prepare-prod without --auto-merge
    await suiteStart({ reqId: 'REQ-101', suiteRepo: devA });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/req101.spec.ts'), 'export const A = 1;\n');
    await assert.rejects(() => suitePrepareProd({ suiteRepo: devA }), /PROD_REQUIRES_MAIN_BRANCH/);

    // prepare-prod --auto-merge --auto-commit promotes to main, creates annotated tag req/REQ-101, pushes
    const prep1 = await suitePrepareProd({ reqId: 'REQ-101', autoMerge: true, autoCommit: true, suiteRepo: devA });
    assert.equal(prep1.readyForProd, true);
    assert.equal(prep1.promoted, true);
    assert.equal(prep1.branch, 'main');
    assert.equal(prep1.tag, 'req/REQ-101');
    assert.equal(prep1.pushed, true);
    assert.equal(git(bareDir, ['tag', '-l', 'req/REQ-101']), 'req/REQ-101');

    // Re-release same REQ-101 -> increments tag to req/REQ-101-r2 without overwriting historical tag
    await suiteStart({ reqId: 'REQ-101', suiteRepo: devA });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/req101.spec.ts'), 'export const A = 2;\n');
    const prom2 = await suitePromote({ reqId: 'REQ-101', autoCommit: true, suiteRepo: devA });
    assert.equal(prom2.tag, 'req/REQ-101-r2');
    assert.equal(git(bareDir, ['tag', '-l', 'req/REQ-101*']).split('\n').length, 2);

    // Dirty main blocked by prepare-prod
    await fs.writeFile(path.join(devA, 'dirty-main.txt'), 'nope\n');
    await assert.rejects(() => suitePrepareProd({ suiteRepo: devA }), /DIRTY_MAIN_WORKTREE/);
    await fs.unlink(path.join(devA, 'dirty-main.txt'));

    // P0-2: Simulate concurrent push rejection on Dev B (noFetch=true so Dev B's origin/main is stale)
    await suiteStart({ reqId: 'REQ-202', suiteRepo: devB, noFetch: true });
    await fs.writeFile(path.join(devB, 'suites/www.lily-bearing.com/patrol/req202.spec.ts'), 'export const B = 1;\n');
    const prevMainB = git(devB, ['rev-parse', 'main']);
    await assert.rejects(
      () => suitePromote({ reqId: 'REQ-202', autoCommit: true, noFetch: true, suiteRepo: devB }),
      /PUSH_REJECTED_REMOTE_AHEAD/,
    );
    // Verify atomic rollback: Dev B's local main is back to prevMainB, tag req/REQ-202 was deleted, back on qa/REQ-202
    assert.equal(git(devB, ['rev-parse', 'main']), prevMainB);
    assert.equal(git(devB, ['tag', '-l', 'req/REQ-202']), '');
    assert.equal(git(devB, ['symbolic-ref', '--short', 'HEAD']), 'qa/REQ-202');

    // Now retrying promote WITH fetch succeeds cleanly without MAIN_DIVERGED deadlock!
    const retryB = await suitePromote({ reqId: 'REQ-202', suiteRepo: devB });
    assert.equal(retryB.ok, true);
    assert.equal(retryB.tag, 'req/REQ-202');
    assert.equal(retryB.pushed, true);

    // Clean main on Dev A pulls Dev B's commit via prepare-prod
    const prepClean = await suitePrepareProd({ suiteRepo: devA });
    assert.equal(prepClean.readyForProd, true);
    assert.equal(prepClean.promoted, false);
    assert.equal(prepClean.commit, retryB.commit);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('AC-05 & P0-1/P1-4: 3-way conflict resolution (auto-union whitelist vs same-key/code escalation & atomic main protection)', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ac05-'));
  try {
    // Pure unit checks for canonicalJson & comment-preserving routes merge
    assert.equal(canonicalJson({ b: 1, a: 2 }), canonicalJson({ a: 2, b: 1 }));
    const mergedRoutes = mergeRouteLines3Way(
      '# Header\n/a/\n/removed/\n',
      '# Header\n/a/\n/added-ours/\n',
      '# Header\n/a/\n/removed/\n/added-theirs/\n',
    );
    assert.equal(mergedRoutes, '# Header\n/a/\n/added-ours/\n/added-theirs/\n');

    const sameKeyRes = mergeKeyedMap3Way({ k: 1 }, { k: 2 }, { k: 3 });
    assert.equal(sameKeyRes.ok, false);
    assert.deepEqual(sameKeyRes.conflictKeys, ['k']);

    const { devA, devB } = await initBareAndTwoClones(tmp);

    // 1) Concurrent disjoint updates across ALL 3 whitelist files (routes.txt, qa-impact-map.json, app-registry.json)
    await suiteStart({ reqId: 'REQ-U1', suiteRepo: devA });
    await fs.writeFile(
      path.join(devA, 'suites/www.lily-bearing.com/routes.txt'),
      '# www.lily-bearing.com routes\n/\n/products/6205/\n/sr/?q=6205\n/brand/skf/\n',
    );
    const mapA = JSON.parse(await fs.readFile(path.join(devA, 'suites/www.lily-bearing.com/qa-impact-map.json'), 'utf8'));
    mapA.rules.push({ repo: 'lily-php-service', patterns: ['app/Brand.php'], suites: ['patrol/fp04.spec.ts'], tags: ['FP-04'] });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/qa-impact-map.json'), `${JSON.stringify(mapA, null, 2)}\n`);
    const regA = JSON.parse(await fs.readFile(path.join(devA, 'app-registry.json'), 'utf8'));
    regA.apps['ops.lilybearing.com'] = { profile: 'admin', suiteDir: 'suites/ops', repos: ['lily-ops'] };
    await fs.writeFile(path.join(devA, 'app-registry.json'), `${JSON.stringify(regA, null, 2)}\n`);

    await suiteStart({ reqId: 'REQ-U2', suiteRepo: devB });
    await fs.writeFile(
      path.join(devB, 'suites/www.lily-bearing.com/routes.txt'),
      '# www.lily-bearing.com routes\n/\n/products/6205/\n/sr/?q=6205\n/blog/guide/\n',
    );
    const mapB = JSON.parse(await fs.readFile(path.join(devB, 'suites/www.lily-bearing.com/qa-impact-map.json'), 'utf8'));
    mapB.rules.push({ repo: 'lily-site', patterns: ['src/routes/blog/**'], suites: ['patrol/fp09.spec.ts'], tags: ['FP-09'] });
    await fs.writeFile(path.join(devB, 'suites/www.lily-bearing.com/qa-impact-map.json'), `${JSON.stringify(mapB, null, 2)}\n`);
    const regB = JSON.parse(await fs.readFile(path.join(devB, 'app-registry.json'), 'utf8'));
    regB.apps['lily-ai-service'] = { profile: 'ai-service', suiteDir: 'suites/ai', repos: ['lily-ai-service'] };
    await fs.writeFile(path.join(devB, 'app-registry.json'), `${JSON.stringify(regB, null, 2)}\n`);

    await suitePromote({ reqId: 'REQ-U1', autoCommit: true, suiteRepo: devA });
    const promU2 = await suitePromote({ reqId: 'REQ-U2', autoCommit: true, suiteRepo: devB });
    assert.equal(promU2.ok, true);
    assert.equal(promU2.autoResolvedFiles.includes('app-registry.json'), true);
    assert.equal(promU2.autoResolvedFiles.includes('suites/www.lily-bearing.com/routes.txt'), true);
    assert.equal(promU2.autoResolvedFiles.includes('suites/www.lily-bearing.com/qa-impact-map.json'), true);

    const finalRoutes = await fs.readFile(path.join(devB, 'suites/www.lily-bearing.com/routes.txt'), 'utf8');
    assert.equal(finalRoutes.includes('/brand/skf/'), true);
    assert.equal(finalRoutes.includes('/blog/guide/'), true);
    assert.equal(finalRoutes.startsWith('# www.lily-bearing.com routes\n'), true);
    const finalReg = JSON.parse(await fs.readFile(path.join(devB, 'app-registry.json'), 'utf8'));
    assert.ok(finalReg.apps['ops.lilybearing.com']);
    assert.ok(finalReg.apps['lily-ai-service']);
    const finalMap = JSON.parse(await fs.readFile(path.join(devB, 'suites/www.lily-bearing.com/qa-impact-map.json'), 'utf8'));
    assert.equal(finalMap.rules.length, 4);

    // 2) Same-key conflict in qa-impact-map.json MUST escalate to MergeConflictError (exitCode=3) and abort main
    await suiteStart({ reqId: 'REQ-SK1', suiteRepo: devA });
    const skMapA = JSON.parse(await fs.readFile(path.join(devA, 'suites/www.lily-bearing.com/qa-impact-map.json'), 'utf8'));
    skMapA.rules.find((r) => r.patterns[0] === 'app/Detail.php').tags = ['FP-05', 'EXTRA-A'];
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/qa-impact-map.json'), `${JSON.stringify(skMapA, null, 2)}\n`);

    await suiteStart({ reqId: 'REQ-SK2', suiteRepo: devB });
    const skMapB = JSON.parse(await fs.readFile(path.join(devB, 'suites/www.lily-bearing.com/qa-impact-map.json'), 'utf8'));
    skMapB.rules.find((r) => r.patterns[0] === 'app/Detail.php').tags = ['FP-05', 'EXTRA-B'];
    await fs.writeFile(path.join(devB, 'suites/www.lily-bearing.com/qa-impact-map.json'), `${JSON.stringify(skMapB, null, 2)}\n`);

    await suitePromote({ reqId: 'REQ-SK1', autoCommit: true, suiteRepo: devA });
    let caughtSk = null;
    try {
      await suitePromote({ reqId: 'REQ-SK2', autoCommit: true, suiteRepo: devB });
    } catch (e) {
      caughtSk = e;
    }
    assert.ok(caughtSk instanceof MergeConflictError);
    assert.equal(caughtSk.exitCode, 3);
    assert.equal(caughtSk.details.aborted, true);
    assert.equal(caughtSk.details.conflictedFiles[0].reason, 'SAME_KEY_CONFLICT');
    // main must remain 100% clean and no MERGE_HEAD left
    assert.equal((await suiteStatus({ suiteRepo: devB })).inProgressOp, null);
    assert.equal((await suiteStatus({ suiteRepo: devB })).clean, true);

    // 3) .spec.ts code conflict -> CLI returns exitCode 3, --keep-conflict leaves conflict markers for resolution
    await suiteStart({ reqId: 'REQ-C1', suiteRepo: devA });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/fp05.spec.ts'), 'export const PDP_TITLE = "from-C1";\nexport const CHECK = true;\n');
    await suiteStart({ reqId: 'REQ-C2', suiteRepo: devB });
    await fs.writeFile(path.join(devB, 'suites/www.lily-bearing.com/patrol/fp05.spec.ts'), 'export const PDP_TITLE = "from-C2";\nexport const CHECK = true;\n');
    await suitePromote({ reqId: 'REQ-C1', autoCommit: true, suiteRepo: devA });

    const cliConflict = runCli(['suite', 'promote', '--req', 'REQ-C2', '--auto-commit', '--suite-repo', devB]);
    assert.equal(cliConflict.status, 3);
    const conflictPayload = JSON.parse(cliConflict.stderr);
    assert.equal(conflictPayload.status, 'MERGE_CONFLICT');
    assert.equal(conflictPayload.aborted, true);
    assert.ok(conflictPayload.conflictedFiles[0].hunks.length >= 1);

    // With --keep-conflict, MERGE_HEAD stays active and subsequent suite start is blocked by GIT_OPERATION_IN_PROGRESS
    const cliKeep = runCli(['suite', 'promote', '--req', 'REQ-C2', '--keep-conflict', '--suite-repo', devB]);
    assert.equal(cliKeep.status, 3);
    assert.equal((await suiteStatus({ suiteRepo: devB })).inProgressOp, 'merge');
    await assert.rejects(() => suiteStart({ reqId: 'REQ-NEW', suiteRepo: devB }), /GIT_OPERATION_IN_PROGRESS/);
    git(devB, ['merge', '--abort']);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('AC-06 & AC-08: unified suite run --dry-run env isolation, scaffoldSuite envUrls, and pack-lily-cli zero-symlink self-contained bundle', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ac06-08-'));
  try {
    const { devA } = await initBareAndTwoClones(tmp);
    const qaHome = path.join(tmp, 'qa-home');
    await setSuiteRepoConfig({ suiteRepoPath: devA, qaHome });

    // AC-06: test env isolates paths and defaults to test; prod triggers prepare-prod guard
    const planTest = await buildLocalRunPlan({ app: 'www.lily-bearing.com', env: 'test', mode: 'smoke', qaHome });
    assert.equal(planTest.baseUrl, 'http://127.0.0.1:8080');
    assert.equal(planTest.resultsFile, 'artifacts/playwright-results-test.json');
    assert.equal(planTest.outputDir, 'test-results-test');
    assert.equal(planTest.envVars.LILY_QA_ENV, 'test');
    assert.equal(planTest.envVars.QA_ENV, 'test');

    const dryRunStaging = await suiteRun({
      app: 'www.lily-bearing.com',
      env: 'staging',
      mode: 'core',
      reqId: 'REQ-500',
      dryRun: true,
      qaHome,
    });
    assert.equal(dryRunStaging.dryRun, true);
    assert.equal(dryRunStaging.gitPrep.branch, 'qa/REQ-500');
    assert.equal(dryRunStaging.resultsFile, 'artifacts/playwright-results-staging.json');

    // Running prod while on qa/REQ-500 without --auto-merge MUST block
    await assert.rejects(
      () => suiteRun({ app: 'www.lily-bearing.com', env: 'prod', dryRun: true, qaHome }),
      /PROD_REQUIRES_MAIN_BRANCH/,
    );

    // scaffoldSuite custom envUrls + playwright.config.ts env isolation
    const scDir = path.join(tmp, 'scaffold-out');
    await scaffoldSuite({
      outDir: scDir,
      app: 'new.lily-bearing.com',
      profile: 'admin',
      repos: ['lily-ops', 'lily-searcher-service'],
      envUrls: { test: 'https://test-new.lily.local', staging: 'https://stg-new.lily.local', prod: 'https://new.lily-bearing.com' },
    });
    const scReg = JSON.parse(await fs.readFile(path.join(scDir, 'app-registry.json'), 'utf8'));
    assert.equal(scReg.apps['new.lily-bearing.com'].environments.test, 'https://test-new.lily.local');
    const scPw = await fs.readFile(path.join(scDir, 'playwright.config.ts'), 'utf8');
    assert.equal(scPw.includes('LILY_QA_ENV'), true);

    // AC-08 & C-03: pack-lily-cli exports 9 skills, ZERO symlinks, standalone runtime executes independently
    const packOut = path.join(tmp, 'lily-cli-pack');
    const packRes = await packLilyCliSkills({ outDir: packOut });
    assert.equal(packRes.ok, true);
    assert.equal(packRes.skillCount, 9);

    async function assertNoSymlinks(dir) {
      const entries = await fs.readdir(dir);
      for (const e of entries) {
        const p = path.join(dir, e);
        const st = await fs.lstat(p);
        assert.equal(st.isSymbolicLink(), false, `Symlink forbidden in lily-cli pack: ${p}`);
        if (st.isDirectory()) await assertNoSymlinks(p);
      }
    }
    await assertNoSymlinks(packOut);

    // Detached runtime inside lily-qa skill runs `config get` cleanly
    const standalone = spawnSync(process.execPath, [packRes.runtimeCli, 'config', 'get', '--qa-home', qaHome], {
      encoding: 'utf8',
    });
    assert.equal(standalone.status, 0, standalone.stderr);
    assert.equal(JSON.parse(standalone.stdout).configured, true);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('AC-09 & C-01/C-02: suite save + suite reconcile (Fail-Closed on 0-commit/deleted branch, remote-only origin/qa/* merge & atomic .qa-branches cleanup)', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ac09-'));
  try {
    const { bareDir, devA, devB } = await initBareAndTwoClones(tmp);

    // Create a simulated business repo (bare + local clone)
    const bizBare = path.join(tmp, 'biz-origin.git');
    const bizDir = path.join(tmp, 'lily-searcher-service');
    await fs.mkdir(bizBare, { recursive: true });
    git(bizBare, ['init', '--bare', '--initial-branch=main']);
    git(tmp, ['clone', bizBare, bizDir]);
    git(bizDir, ['config', 'user.name', 'Biz Dev']);
    git(bizDir, ['config', 'user.email', 'biz@lily.invalid']);
    await fs.writeFile(path.join(bizDir, 'README.md'), '# biz\n');
    git(bizDir, ['add', '-A']);
    git(bizDir, ['commit', '-m', 'init biz']);
    git(bizDir, ['push', '-u', 'origin', 'main']);

    // C-01 Negative 1: brand-new business branch with 0 commits (sourceCommit === sourceBaseCommit) MUST NOT auto-merge
    git(bizDir, ['checkout', '-b', 'feat/zero-commit']);
    await suiteStart({ reqId: 'REQ-ZERO', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/zero.spec.ts'), 'export const Z = 1;\n');
    const saveZero = await suiteSave({ suiteRepo: devA });
    assert.equal(saveZero.pushed, true);
    assert.equal(saveZero.branch, 'qa/REQ-ZERO');

    const recZero = await suiteReconcile({ suiteRepo: devB, sourceRepoRoot: tmp });
    assert.equal(recZero.promoted.length, 0);
    assert.equal(recZero.pending.some((p) => p.reqId === 'REQ-ZERO'), true);

    // C-01 Negative 2: unmerged branch with real commit, then deleted without merging -> MUST NOT auto-merge
    git(bizDir, ['checkout', '-b', 'feat/abandoned', 'main']);
    await fs.writeFile(path.join(bizDir, 'abandoned.txt'), 'wip\n');
    git(bizDir, ['add', '-A']);
    git(bizDir, ['commit', '-m', 'abandoned work']);
    git(bizDir, ['push', '-u', 'origin', 'feat/abandoned']);
    git(devA, ['checkout', 'main']);
    await suiteStart({ reqId: 'REQ-ABANDON', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/abandon.spec.ts'), 'export const AB = 1;\n');
    await suiteSave({ suiteRepo: devA });
    // Delete remote abandoned branch without merging into main
    git(bizDir, ['checkout', 'main']);
    git(bizDir, ['push', 'origin', '--delete', 'feat/abandoned']);
    git(bizDir, ['branch', '-D', 'feat/abandoned']);

    const recAbandon = await suiteReconcile({ suiteRepo: devB, sourceRepoRoot: tmp });
    assert.equal(recAbandon.promoted.length, 0);
    assert.equal(recAbandon.pending.some((p) => p.reqId === 'REQ-ABANDON'), true);

    // Positive + C-02: real business feature commits & merges into business main; Dev B has NO local qa/REQ-301 branch!
    git(bizDir, ['checkout', '-b', 'feat/req-301', 'main']);
    await fs.writeFile(path.join(bizDir, 'feature301.txt'), 'shipped\n');
    git(bizDir, ['add', '-A']);
    git(bizDir, ['commit', '-m', 'feat: 301']);
    git(bizDir, ['push', '-u', 'origin', 'feat/req-301']);

    git(devA, ['checkout', 'main']);
    await suiteStart({ reqId: 'REQ-301', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/req301.spec.ts'), 'export const R301 = true;\n');
    await suiteSave({ suiteRepo: devA });

    // Before business merge -> pending
    const recBefore = await suiteReconcile({ suiteRepo: devB, sourceRepoRoot: tmp });
    assert.equal(recBefore.promoted.length, 0);
    assert.equal(recBefore.pending.some((p) => p.reqId === 'REQ-301'), true);

    // Now business code merges into main & pushes
    git(bizDir, ['checkout', 'main']);
    git(bizDir, ['merge', '--no-ff', 'feat/req-301', '-m', 'merge 301']);
    git(bizDir, ['push', 'origin', 'main']);

    // Dev B (which has ZERO local qa/REQ-301 branch) reconciles from origin/qa/REQ-301!
    assert.equal(git(devB, ['branch', '--list', 'qa/REQ-301']), '');
    const recAfter = await suiteReconcile({ suiteRepo: devB, sourceRepoRoot: tmp });
    assert.equal(recAfter.ok, true);
    assert.equal(recAfter.promoted.length, 1);
    assert.equal(recAfter.promoted[0].reqId, 'REQ-301');
    assert.equal(recAfter.promoted[0].tag, 'req/REQ-301');
    assert.equal(recAfter.promoted[0].pushed, true);

    // C-02: verify .qa-branches/REQ-301.json was atomically removed on main and spec exists on bare origin/main
    git(devB, ['checkout', 'main']);
    assert.equal(fsSync.existsSync(path.join(devB, 'suites/www.lily-bearing.com/patrol/req301.spec.ts')), true);
    assert.equal(fsSync.existsSync(path.join(devB, '.qa-branches/REQ-301.json')), false);
    assert.equal(git(bareDir, ['tag', '-l', 'req/REQ-301']), 'req/REQ-301');
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test('Code-Review Regressions (P0-2/3/4, P1-1/3/4): -r2 meta DU self-conflict, Fail-Closed bypasses, atomic stderr, MAIN_DIVERGED, AA/UD, mixed reconcile, and sensitive pack block', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-cr-reg-'));
  try {
    // 1) P0-4: atomic push fallback regex must NOT trigger on standard '(atomic push failed)'
    assert.equal(isAtomicUnsupportedStderr('! [rejected] main -> main (atomic push failed)'), false);
    assert.equal(isAtomicUnsupportedStderr('fatal: the receiving end does not support --atomic push'), true);
    assert.equal(isAtomicUnsupportedStderr('error: unknown option `atomic\''), true);

    // 2) P0-3: PR filter rejects non-main base and historical PRs merged before branch creation
    const metaCreated = { createdAt: '2026-12-31T10:00:00.000Z' };
    assert.equal(
      filterMergedPrsForBranch(
        [
          { number: 1, baseRefName: 'staging', mergedAt: '2026-12-31T10:05:00.000Z' },
          { number: 2, baseRefName: 'main', mergedAt: '2026-10-01T10:00:00.000Z' },
        ],
        metaCreated,
      ).length,
      0,
    );
    assert.equal(
      filterMergedPrsForBranch(
        [{ number: 3, baseRefName: 'main', mergedAt: '2026-12-31T10:02:00.000Z' }],
        metaCreated,
      ).length,
      1,
    );

    const { bareDir, devA, devB } = await initBareAndTwoClones(tmp);

    // Create business repo for P0-2 & P0-3 tests
    const bizBare = path.join(tmp, 'biz2-origin.git');
    const bizDir = path.join(tmp, 'lily-ops');
    await fs.mkdir(bizBare, { recursive: true });
    git(bizBare, ['init', '--bare', '--initial-branch=main']);
    git(tmp, ['clone', bizBare, bizDir]);
    git(bizDir, ['config', 'user.name', 'Biz']);
    git(bizDir, ['config', 'user.email', 'biz@lily.invalid']);
    await fs.writeFile(path.join(bizDir, 'index.ts'), 'export const v = 1;\n');
    git(bizDir, ['add', '-A']);
    git(bizDir, ['commit', '-m', 'B0']);
    git(bizDir, ['push', '-u', 'origin', 'main']);
    const b0Sha = git(bizDir, ['rev-parse', 'HEAD']);
    // Advance origin/main to B1
    await fs.writeFile(path.join(bizDir, 'index.ts'), 'export const v = 2;\n');
    git(bizDir, ['add', '-A']);
    git(bizDir, ['commit', '-m', 'B1']);
    git(bizDir, ['push', 'origin', 'main']);

    // 3) P0-3a: Branching 0-commit feature from stale commit B0 (< origin/main B1) MUST NOT falsely merge
    git(bizDir, ['checkout', '-b', 'feat/stale-zero', b0Sha]);
    await suiteStart({ reqId: 'REQ-STALE', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/stale.spec.ts'), 'export const S = 1;\n');
    await suiteSave({ suiteRepo: devA });
    const recStale = await suiteReconcile({ suiteRepo: devB, sourceRepoRoot: tmp });
    assert.equal(recStale.promoted.some((p) => p.reqId === 'REQ-STALE'), false);

    // 4) P0-3b: 0-commit branch rebased directly onto origin/main MUST NOT falsely merge
    git(bizDir, ['checkout', '-b', 'feat/rebased-zero', 'origin/main']);
    git(devA, ['checkout', 'main']);
    await suiteStart({ reqId: 'REQ-REBASE', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/rebase.spec.ts'), 'export const R = 1;\n');
    await suiteSave({ suiteRepo: devA });
    const recRebase = await suiteReconcile({ suiteRepo: devB, sourceRepoRoot: tmp });
    assert.equal(recRebase.promoted.some((p) => p.reqId === 'REQ-REBASE'), false);

    // 5) P0-2: Same requirement re-release (-r2) WITH sourceCwd must NOT self-conflict on .qa-branches/<reqId>.json
    git(bizDir, ['checkout', '-b', 'feat/r2-meta', 'origin/main']);
    await fs.writeFile(path.join(bizDir, 'r2.ts'), 'export const r2 = 1;\n');
    git(bizDir, ['add', '-A']);
    git(bizDir, ['commit', '-m', 'r2 commit 1']);
    git(devA, ['checkout', 'main']);
    await suiteStart({ reqId: 'REQ-R2', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/r2.spec.ts'), 'export const V = 1;\n');
    const r2First = await suitePromote({ reqId: 'REQ-R2', autoCommit: true, suiteRepo: devA });
    assert.equal(r2First.tag, 'req/REQ-R2');
    // Second release of REQ-R2 with sourceCwd rewrites .qa-branches/REQ-R2.json
    await suiteStart({ reqId: 'REQ-R2', suiteRepo: devA, sourceCwd: bizDir });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/r2.spec.ts'), 'export const V = 2;\n');
    const r2Second = await suitePromote({ reqId: 'REQ-R2', autoCommit: true, suiteRepo: devA });
    assert.equal(r2Second.tag, 'req/REQ-R2-r2');
    assert.equal(fsSync.existsSync(path.join(devA, '.qa-branches/REQ-R2.json')), false);

    // 6) P1-4: AA (both added whitelist routes.txt) auto-unions, while UD (delete vs modify) escalates to MERGE_CONFLICT
    await suiteStart({ reqId: 'REQ-AA1', suiteRepo: devA });
    await fs.mkdir(path.join(devA, 'suites/new-app'), { recursive: true });
    await fs.writeFile(path.join(devA, 'suites/new-app/routes.txt'), '/a/\n');
    await suiteStart({ reqId: 'REQ-AA2', suiteRepo: devB });
    await fs.mkdir(path.join(devB, 'suites/new-app'), { recursive: true });
    await fs.writeFile(path.join(devB, 'suites/new-app/routes.txt'), '/b/\n');
    await suitePromote({ reqId: 'REQ-AA1', autoCommit: true, suiteRepo: devA });
    const aaProm = await suitePromote({ reqId: 'REQ-AA2', autoCommit: true, suiteRepo: devB });
    assert.equal(aaProm.ok, true);
    const aaContent = await fs.readFile(path.join(devB, 'suites/new-app/routes.txt'), 'utf8');
    assert.equal(aaContent.includes('/a/') && aaContent.includes('/b/'), true);

    // UD conflict on whitelist routes.txt: devA deletes it, devB modifies it -> MUST escalate MERGE_CONFLICT
    await suiteStart({ reqId: 'REQ-UD1', suiteRepo: devA });
    await fs.unlink(path.join(devA, 'suites/new-app/routes.txt'));
    await suiteStart({ reqId: 'REQ-UD2', suiteRepo: devB });
    await fs.writeFile(path.join(devB, 'suites/new-app/routes.txt'), '/a/\n/b/\n/c/\n');
    await suitePromote({ reqId: 'REQ-UD1', autoCommit: true, suiteRepo: devA });
    let udErr = null;
    try {
      await suitePromote({ reqId: 'REQ-UD2', autoCommit: true, suiteRepo: devB });
    } catch (e) {
      udErr = e;
    }
    assert.ok(udErr instanceof MergeConflictError);
    assert.equal(udErr.exitCode, 3);
    assert.equal((await suiteStatus({ suiteRepo: devB })).inProgressOp, null);

    // 7) AC-09 ④: Mixed reconcile (1 conflicting released branch + 1 clean released branch) -> clean merges, conflict reported
    await suiteStart({ reqId: 'REQ-BASE-C', suiteRepo: devA });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/fp05.spec.ts'), 'export const PDP_TITLE = "main-v2";\n');
    await suitePromote({ reqId: 'REQ-BASE-C', autoCommit: true, suiteRepo: devA });

    // Branch off BEFORE REQ-BASE-C (from devB before fetch) for a conflicting qa branch
    git(devB, ['checkout', '-b', 'qa/REQ-MIX-BAD', 'main']);
    await fs.mkdir(path.join(devB, '.qa-branches'), { recursive: true });
    await fs.writeFile(
      path.join(devB, '.qa-branches/REQ-MIX-BAD.json'),
      JSON.stringify({ reqId: 'REQ-MIX-BAD', sourceBranch: 'feat/mix-bad', sourceBaseCommit: 'aaa', sourceCommit: 'bbb' }),
    );
    await fs.writeFile(path.join(devB, 'suites/www.lily-bearing.com/patrol/fp05.spec.ts'), 'export const PDP_TITLE = "bad-conflict";\n');
    await suiteSave({ suiteRepo: devB });

    // Clean released branch
    git(devA, ['checkout', 'main']);
    await suiteStart({ reqId: 'REQ-MIX-OK', suiteRepo: devA, sourceRepo: 'lily-ops', sourceBranch: 'feat/mix-ok', sourceBaseCommit: 'aaa', sourceCommit: 'ccc' });
    await fs.writeFile(path.join(devA, 'suites/www.lily-bearing.com/patrol/mix-ok.spec.ts'), 'export const OK = true;\n');
    await suiteSave({ suiteRepo: devA });

    git(devA, ['checkout', 'main']);
    const mixRes = await suiteReconcile({
      suiteRepo: devA,
      checkSourceMerged: (m) => ({ merged: m.reqId === 'REQ-MIX-BAD' || m.reqId === 'REQ-MIX-OK', method: 'mock' }),
    });
    assert.equal(mixRes.ok, false);
    assert.equal(mixRes.promoted.some((p) => p.reqId === 'REQ-MIX-OK'), true);
    assert.equal(mixRes.conflicts.some((c) => c.reqId === 'REQ-MIX-BAD'), true);
    assert.equal((await suiteStatus({ suiteRepo: devA })).inProgressOp, null);
    assert.equal(fsSync.existsSync(path.join(devA, 'suites/www.lily-bearing.com/patrol/mix-ok.spec.ts')), true);

    // 8) AC-03 ③: MAIN_DIVERGED blocks promote & prepare-prod cleanly
    git(devB, ['checkout', 'main']);
    await fs.writeFile(path.join(devB, 'local-diverge.txt'), 'div\n');
    git(devB, ['add', 'local-diverge.txt']);
    git(devB, ['commit', '-m', 'local diverged main']);
    await assert.rejects(() => suitePrepareProd({ suiteRepo: devB }), /MAIN_DIVERGED/);
    await suiteStart({ reqId: 'REQ-DIV', suiteRepo: devB, noFetch: true });
    await fs.writeFile(path.join(devB, 'div-spec.ts'), 'export const D = 1;\n');
    await assert.rejects(() => suitePromote({ reqId: 'REQ-DIV', autoCommit: true, suiteRepo: devB }), /MAIN_DIVERGED/);
    assert.equal(git(bareDir, ['tag', '-l', 'req/REQ-DIV']), '');

    // 9) P1-3: packLilyCliSkills rejects sensitive files (.env / *.pem)
    const badSrc = path.join(tmp, 'bad-lily-root');
    await fs.mkdir(path.join(badSrc, 'skills', 'lily-qa'), { recursive: true });
    await fs.mkdir(path.join(badSrc, 'bin'), { recursive: true });
    for (const sk of [
      'lily-qa',
      'lily-qa-auto',
      'lily-qa-init',
      'lily-qa-plan',
      'lily-qa-gen',
      'lily-qa-run',
      'lily-qa-triage',
      'lily-qa-patrol',
      'lily-qa-audit',
    ]) {
      await fs.mkdir(path.join(badSrc, 'skills', sk), { recursive: true });
      await fs.writeFile(path.join(badSrc, 'skills', sk, 'SKILL.md'), `---\nname: ${sk}\ndescription: test\n---\n`);
    }
    await fs.writeFile(path.join(badSrc, 'bin', '.env'), 'SECRET=1\n');
    await assert.rejects(
      () => packLilyCliSkills({ outDir: path.join(tmp, 'bad-pack'), sourceLilyRoot: badSrc }),
      /FORBIDDEN_SENSITIVE_FILE/,
    );
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
