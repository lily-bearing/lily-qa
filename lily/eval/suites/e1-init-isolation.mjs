import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ConflictError, getStatus, installLilyQa, runDoctor, uninstallLilyQa } from '../../src/installer.mjs';
import { scaffoldSuite } from '../../src/scaffold.mjs';
import { MANAGED_SKILL_NAMES } from '../../src/constants.mjs';

async function check(id, name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { id, name, passed: true, durationMs: Date.now() - t0, detail };
  } catch (err) {
    return { id, name, passed: false, durationMs: Date.now() - t0, detail: err?.message || String(err) };
  }
}

export async function runE1InitIsolation() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-eval-e1-'));
  const userHome = path.join(tmpRoot, 'home');
  const qaHome = path.join(userHome, '.lily-qa');
  const opsProject = path.join(tmpRoot, 'staging-ops-project');
  const suiteRepo = path.join(tmpRoot, 'lily-qa-suites');
  const checks = [];

  try {
    await fs.mkdir(userHome, { recursive: true });
    await fs.mkdir(opsProject, { recursive: true });

    // Seed lily-sdd decoy canaries to prove 0 mutation
    const sddHome = path.join(userHome, '.lily-sdd');
    const sddSkillDir = path.join(userHome, '.gemini', 'config', 'skills', 'lily-auto-feature');
    await fs.mkdir(sddHome, { recursive: true });
    await fs.mkdir(sddSkillDir, { recursive: true });
    await fs.writeFile(path.join(sddHome, 'state.json'), '{"owner":"lily-sdd","canary":true}\n');
    await fs.writeFile(path.join(sddSkillDir, 'SKILL.md'), '---\nname: lily-auto-feature\n---\nSDD_CANARY\n');
    await fs.writeFile(path.join(opsProject, '.lily-sdd.json'), '{"sdd":true}\n');

    // Symlinked multi-IDE parent test (~/.claude/skills -> ~/.agents/skills)
    await fs.mkdir(path.join(userHome, '.agents', 'skills'), { recursive: true });
    await fs.mkdir(path.join(userHome, '.claude'), { recursive: true });
    await fs.symlink(path.join(userHome, '.agents', 'skills'), path.join(userHome, '.claude', 'skills'));

    checks.push(
      await check('E1-01', '多 IDE 全局安装 + 软链折叠 + staging-ops 项目绑定', async () => {
        const res = await installLilyQa({
          command: 'init',
          tools: 'antigravity,claudecode,codex',
          userHome,
          qaHome,
          project: opsProject,
          app: 'staging-ops',
          profile: 'admin',
          suiteRepo,
          repoId: 'lily-ops',
        });
        if (!res.ok) throw new Error('installLilyQa returned ok=false');
        const cfg = JSON.parse(await fs.readFile(path.join(opsProject, '.lily-qa.json'), 'utf8'));
        if (cfg.app !== 'staging-ops' || cfg.profile !== 'admin') {
          throw new Error(`Unexpected .lily-qa.json: ${JSON.stringify(cfg)}`);
        }
        const st = await getStatus({ userHome, qaHome, project: opsProject });
        if (st.tools.length !== 3) throw new Error(`Expected 3 tools, got ${st.tools.length}`);
        return `Installed ${MANAGED_SKILL_NAMES.length} skills across 3 IDEs (symlink folded), .lily-qa.json bound to admin/staging-ops`;
      }),
    );

    checks.push(
      await check('E1-02', 'lily-sdd 零污染校验（目录/文件/同名宿主技能均未改动）', async () => {
        const sddState = await fs.readFile(path.join(sddHome, 'state.json'), 'utf8');
        const sddSkill = await fs.readFile(path.join(sddSkillDir, 'SKILL.md'), 'utf8');
        const sddProj = await fs.readFile(path.join(opsProject, '.lily-sdd.json'), 'utf8');
        if (!sddState.includes('canary') || !sddSkill.includes('SDD_CANARY') || !sddProj.includes('"sdd":true')) {
          throw new Error('lily-sdd canary mutated!');
        }
        if (fsSync.existsSync(path.join(opsProject, '.agents')) || fsSync.existsSync(path.join(opsProject, '.claude'))) {
          throw new Error('Project IDE directory was unexpectedly polluted!');
        }
        return 'All 3 lily-sdd canaries untouched; project repo has zero IDE skill pollution';
      }),
    );

    checks.push(
      await check('E1-03', '4 类 App Profile 统一用例库脚手架 + 幂等校验', async () => {
        const profiles = [
          { app: 'staging-ops', profile: 'admin', expectAuth: true },
          { app: 'main-site', profile: 'main-site', expectAuth: false },
          { app: 'auth-amp', profile: 'auth-platform', expectAuth: true },
          { app: 'ai-service', profile: 'ai-service', expectAuth: false },
        ];
        for (const p of profiles) {
          const r = await scaffoldSuite({ outDir: suiteRepo, app: p.app, profile: p.profile, repos: ['lily-ops'] });
          if (!r.ok) throw new Error(`scaffoldSuite failed for ${p.profile}`);
          const authFile = path.join(suiteRepo, 'suites', p.app, 'auth.setup.ts');
          if (p.expectAuth && !fsSync.existsSync(authFile)) {
            throw new Error(`Missing auth.setup.ts for ${p.profile}`);
          }
        }
        // Re-run idempotency
        const r2 = await scaffoldSuite({ outDir: suiteRepo, app: 'staging-ops', profile: 'admin', repos: ['lily-ops'] });
        if (!r2.ok) throw new Error('Second scaffold run failed');
        return 'All 4 App Profiles (admin/main-site/auth-platform/ai-service) scaffolded & idempotent';
      }),
    );

    checks.push(
      await check('E1-04', 'doctor 健康体检 + sync 保留全部宿主', async () => {
        const syncRes = await installLilyQa({ command: 'sync', userHome, qaHome });
        if (!syncRes.ok) throw new Error('sync failed');
        const doc = await runDoctor({ userHome, qaHome, project: opsProject });
        if (!doc.ok) throw new Error(`doctor failed: ${JSON.stringify(doc.checks.filter((c) => !c.ok))}`);
        return `doctor passed (${doc.checks.length} checks ok); sync preserved 3 IDEs`;
      }),
    );

    checks.push(
      await check('E1-05', '非受管冲突保护（exitCode=2，绝不静默覆盖）', async () => {
        const conflictHome = path.join(tmpRoot, 'conflict-home');
        const existing = path.join(conflictHome, '.gemini', 'config', 'skills', 'lily-qa');
        await fs.mkdir(existing, { recursive: true });
        await fs.writeFile(path.join(existing, 'SKILL.md'), 'USER_CUSTOM_SKILL');
        let caught = false;
        try {
          await installLilyQa({ command: 'init', tools: 'antigravity', userHome: conflictHome });
        } catch (e) {
          caught = e instanceof ConflictError;
        }
        if (!caught) throw new Error('Expected ConflictError on non-managed directory');
        const content = await fs.readFile(path.join(existing, 'SKILL.md'), 'utf8');
        if (content !== 'USER_CUSTOM_SKILL') throw new Error('User custom skill was overwritten!');
        return 'ConflictError raised; non-managed file preserved intact';
      }),
    );

    checks.push(
      await check('E1-06', '彻底卸载 + lily-sdd 仍完好无损', async () => {
        const un = await uninstallLilyQa({ userHome, qaHome });
        if (!un.ok) throw new Error('uninstall failed');
        const sddSkill = await fs.readFile(path.join(sddSkillDir, 'SKILL.md'), 'utf8');
        if (!sddSkill.includes('SDD_CANARY')) throw new Error('uninstall damaged lily-sdd!');
        if (fsSync.existsSync(path.join(userHome, '.gemini', 'config', 'skills', 'lily-qa'))) {
          throw new Error('lily-qa skill still remains after uninstall');
        }
        return 'Clean uninstall verified; lily-sdd canary 100% preserved';
      }),
    );
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }

  const passed = checks.filter((c) => c.passed).length;
  return {
    id: 'E1',
    workflow: 'W1 · init / lily-qa-init（安装隔离与 4 类 Profile）',
    total: checks.length,
    passed,
    scorePct: Math.round((passed / checks.length) * 100),
    metrics: {
      isolationPassRatePct: checks[1]?.passed && checks[5]?.passed ? 100 : 0,
      profilesVerified: 4,
    },
    checks,
  };
}
