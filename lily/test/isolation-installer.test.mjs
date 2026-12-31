import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  ConflictError,
  assertSafeSkillTarget,
  getStatus,
  installLilyQa,
  runDoctor,
  uninstallLilyQa,
} from '../src/installer.mjs';
import { MANAGED_SKILL_NAMES } from '../src/constants.mjs';

test('AC-01: global-only multi-IDE install, symlinked parent folding, shared owners refcount, zero lily-sdd mutation', async () => {
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-iso-'));
  try {
    const userHome = path.join(sandbox, 'home');
    const qaHome = path.join(userHome, '.lily-qa');
    const sddHome = path.join(userHome, '.lily-sdd');
    const projectDir = path.join(sandbox, 'biz-repo');

    // Pre-seed lily-sdd assets & symlinked parent (~/.claude/skills -> ~/.agents/skills) + custom lily-qa-custom
    await fs.mkdir(path.join(sddHome, 'assets', 'skills', 'lily-sdd'), { recursive: true });
    await fs.writeFile(path.join(sddHome, 'bundle-state.json'), '{"managed":"lily-sdd"}\n');
    await fs.mkdir(path.join(userHome, '.agents', 'skills', 'lily-sdd'), { recursive: true });
    await fs.writeFile(path.join(userHome, '.agents', 'skills', 'lily-sdd', 'SKILL.md'), '# lily-sdd\n');
    await fs.mkdir(path.join(userHome, '.agents', 'skills', 'lily-qa-custom'), { recursive: true });
    await fs.writeFile(path.join(userHome, '.agents', 'skills', 'lily-qa-custom', 'SKILL.md'), '# user custom\n');
    await fs.mkdir(path.join(userHome, '.claude'), { recursive: true });
    await fs.symlink(path.join(userHome, '.agents', 'skills'), path.join(userHome, '.claude', 'skills'));

    await fs.mkdir(path.join(projectDir, 'lily-specs', '001-demo', 'test'), { recursive: true });
    await fs.writeFile(path.join(projectDir, '.lily-sdd.json'), '{"profile":"standard"}\n');
    await fs.writeFile(path.join(projectDir, 'lily-specs', '001-demo', 'test', 'TEST_PLAN.md'), '# secret dev plan\n');

    // 1. Install across antigravity, claudecode (symlinked to .agents/skills), codex (.agents/skills), dsh (.agents/skills), cursor
    const res = await installLilyQa({
      userHome,
      qaHome,
      tools: ['antigravity', 'claudecode', 'codex', 'dsh', 'cursor'],
      project: projectDir,
      app: 'main-site',
      profile: 'main-site',
    });

    assert.equal(res.ok, true);
    assert.equal(fsSync.existsSync(res.runtimeCli), true);
    // Physical targets: antigravity (9) + .agents/skills shared by claudecode/codex/dsh (9) + cursor (9) = 27
    assert.equal(res.installedCount, 27);

    // Project directory MUST ONLY have .lily-qa.json, NO IDE skill dirs created in business repo
    assert.equal(fsSync.existsSync(path.join(projectDir, '.lily-qa.json')), true);
    assert.equal(fsSync.existsSync(path.join(projectDir, '.agents')), false);
    assert.equal(fsSync.existsSync(path.join(projectDir, '.claude')), false);

    // Installed standalone runtime CLI must execute doctor AND init --project cleanly (P0-1 regression)
    const cliDoctorRaw = execFileSync('node', [res.runtimeCli, 'doctor', '--home', userHome, '--project', projectDir], {
      encoding: 'utf8',
    });
    const cliDoctor = JSON.parse(cliDoctorRaw);
    assert.equal(cliDoctor.ok, true);

    const projectDir2 = path.join(sandbox, 'biz-repo-2');
    await fs.mkdir(projectDir2, { recursive: true });
    const projInitRaw = execFileSync(
      'node',
      [res.runtimeCli, 'init', '--home', userHome, '--project', projectDir2, '--app', 'ops-admin', '--profile', 'admin'],
      { encoding: 'utf8' },
    );
    const projInit = JSON.parse(projInitRaw);
    assert.equal(projInit.ok, true);
    assert.equal(projInit.projectOnly, true);
    assert.equal(fsSync.existsSync(path.join(projectDir2, '.lily-qa.json')), true);
    // Sync without --tools MUST preserve previously installed cursor host (P1-1 regression)
    assert.equal(fsSync.existsSync(path.join(userHome, '.cursor', 'skills', 'lily-qa-gen')), true);
    const syncRaw = execFileSync('node', [res.runtimeCli, 'sync', '--home', userHome], { encoding: 'utf8' });
    assert.equal(JSON.parse(syncRaw).ok, true);
    assert.equal(fsSync.existsSync(path.join(userHome, '.cursor', 'skills', 'lily-qa-gen')), true);

    // 2. Partial sync dropping dsh while keeping codex & claudecode -> shared .agents/skills/lily-qa-* MUST remain intact
    await installLilyQa({
      userHome,
      qaHome,
      tools: ['antigravity', 'claudecode', 'codex'],
    });
    const statusAfterPartial = await getStatus({ userHome, qaHome, project: projectDir });
    assert.equal(statusAfterPartial.installed, true);
    assert.equal(fsSync.existsSync(path.join(userHome, '.agents', 'skills', 'lily-qa-gen')), true);
    // Cursor was removed because its owners dropped to 0
    assert.equal(fsSync.existsSync(path.join(userHome, '.cursor', 'skills', 'lily-qa-gen')), false);

    // 3. Verify zero mutation of lily-sdd & user custom skill
    assert.equal(await fs.readFile(path.join(sddHome, 'bundle-state.json'), 'utf8'), '{"managed":"lily-sdd"}\n');
    assert.equal(await fs.readFile(path.join(projectDir, '.lily-sdd.json'), 'utf8'), '{"profile":"standard"}\n');
    assert.equal(await fs.readFile(path.join(userHome, '.agents', 'skills', 'lily-sdd', 'SKILL.md'), 'utf8'), '# lily-sdd\n');
    assert.equal(await fs.readFile(path.join(userHome, '.agents', 'skills', 'lily-qa-custom', 'SKILL.md'), 'utf8'), '# user custom\n');

    // 4. Uninstall cleans ONLY the 9 managed skills + ~/.lily-qa, preserving lily-sdd & lily-qa-custom
    const un = await uninstallLilyQa({ userHome, qaHome });
    assert.equal(un.ok, true);
    assert.equal(fsSync.existsSync(qaHome), false);
    for (const sk of MANAGED_SKILL_NAMES) {
      assert.equal(fsSync.existsSync(path.join(userHome, '.agents', 'skills', sk)), false);
      assert.equal(fsSync.existsSync(path.join(userHome, '.gemini', 'config', 'skills', sk)), false);
    }
    assert.equal(fsSync.existsSync(path.join(userHome, '.agents', 'skills', 'lily-sdd', 'SKILL.md')), true);
    assert.equal(fsSync.existsSync(path.join(userHome, '.agents', 'skills', 'lily-qa-custom', 'SKILL.md')), true);
    assert.equal(fsSync.existsSync(path.join(sddHome, 'bundle-state.json')), true);
  } finally {
    await fs.rm(sandbox, { recursive: true, force: true });
  }
});

test('AC-01 negative: refuses non-managed conflict with exitCode=2 and guards forbidden SDD paths', async () => {
  const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-conflict-'));
  try {
    const userHome = path.join(sandbox, 'home');
    const qaHome = path.join(userHome, '.lily-qa');
    const foreignDir = path.join(userHome, '.gemini', 'config', 'skills', 'lily-qa-gen');
    await fs.mkdir(foreignDir, { recursive: true });
    await fs.writeFile(path.join(foreignDir, 'SKILL.md'), '# foreign user file\n');

    await assert.rejects(
      () => installLilyQa({ userHome, qaHome, tools: ['antigravity'] }),
      (err) => err instanceof ConflictError && err.exitCode === 2,
    );
    assert.equal(await fs.readFile(path.join(foreignDir, 'SKILL.md'), 'utf8'), '# foreign user file\n');

    // Unmanaged skill name or SDD path must throw ISOLATION_VIOLATION
    assert.throws(() => assertSafeSkillTarget('/tmp/.agents/skills/lily-qa-custom', 'lily-qa-custom'), /ISOLATION_VIOLATION/);
    assert.throws(() => assertSafeSkillTarget('/tmp/.lily-sdd/skills/lily-qa', 'lily-qa'), /ISOLATION_VIOLATION/);

    // Doctor warns (read-only) if upstream ./setup conflicting skills exist, and fails on QASkills host leak
    await fs.mkdir(path.join(userHome, '.claude', 'skills', 'review'), { recursive: true });
    const docWarn = await runDoctor({ userHome, qaHome });
    assert.equal(docWarn.ok, true);
    assert.ok(docWarn.warnings.some((w) => w.includes('UPSTREAM_GSTACK_CONFLICT')));

    await fs.mkdir(path.join(userHome, '.claude', 'skills', 'playwright-e2e'), { recursive: true });
    const docLeak = await runDoctor({ userHome, qaHome });
    assert.equal(docLeak.ok, false);
    assert.ok(docLeak.errors.some((e) => e.includes('HOST_EXTERNAL_SKILL_LEAK')));
  } finally {
    await fs.rm(sandbox, { recursive: true, force: true });
  }
});
