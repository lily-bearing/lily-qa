import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  APP_PROFILES,
  CONFLICTING_GSTACK_SKILLS,
  DEFAULT_DENY_SPEC_GLOBS,
  FORBIDDEN_HOST_EXTERNAL_SKILLS,
  FORBIDDEN_MINDMAP_SKILL_NAME,
  FORBIDDEN_SDD_SEGMENTS,
  LILY_QA_VERSION,
  MANAGED_SKILL_NAMES,
  MANAGED_SKILL_SET,
  SKILL_TOKEN_LIMITS,
} from './constants.mjs';
import { ALL_TOOL_IDS, parseToolList, resolveHostSkillsDir } from './adapters.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function getPackageLilyRoot() {
  // Works both from repo checkout (lily/src/installer.mjs) and installed runtime (~/.lily-qa/runtime/src/installer.mjs)
  return path.resolve(__dirname, '..');
}

export class ConflictError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'ConflictError';
    this.exitCode = 2;
    this.details = details;
  }
}

export function resolveUserHome(overrideUserHome) {
  return path.resolve(overrideUserHome || os.homedir());
}

export function resolveQaHome(overrideQaHome, userHome) {
  if (overrideQaHome) return path.resolve(overrideQaHome);
  if (userHome) return path.join(path.resolve(userHome), '.lily-qa');
  if (process.env.LILY_QA_HOME) return path.resolve(process.env.LILY_QA_HOME);
  return path.join(resolveUserHome(), '.lily-qa');
}

export function assertSafeSkillTarget(targetPath, skillName) {
  if (!MANAGED_SKILL_SET.has(skillName)) {
    throw new Error(`ISOLATION_VIOLATION: refusing unmanaged skill "${skillName}"`);
  }
  const normalized = path.resolve(targetPath).replaceAll('\\', '/');
  if (path.basename(normalized) !== skillName) {
    throw new Error(`ISOLATION_VIOLATION: target basename does not match skill "${skillName}": ${targetPath}`);
  }
  for (const seg of FORBIDDEN_SDD_SEGMENTS) {
    if (normalized.includes(`/${seg}/`) || normalized.endsWith(`/${seg}`)) {
      throw new Error(`ISOLATION_VIOLATION: target path touches forbidden SDD path: ${targetPath}`);
    }
  }
}

export function assertSafeQaHome(qaHome) {
  const normalized = path.resolve(qaHome).replaceAll('\\', '/');
  for (const seg of FORBIDDEN_SDD_SEGMENTS) {
    if (normalized.includes(`/${seg}/`) || normalized.endsWith(`/${seg}`)) {
      throw new Error(`ISOLATION_VIOLATION: LILY_QA_HOME cannot touch forbidden SDD path: ${qaHome}`);
    }
  }
}

/**
 * Resolve real physical path even when leaf or parent directories do not yet exist,
 * preventing symlinked host parent dirs (e.g. ~/.claude/skills -> ~/.agents/skills)
 * from colliding with themselves.
 */
export async function resolvePhysicalPath(targetPath) {
  const abs = path.resolve(targetPath);
  const trailing = [];
  let cursor = abs;
  while (true) {
    try {
      const real = await fs.realpath(cursor);
      return trailing.length ? path.join(real, ...trailing.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return abs;
      }
      trailing.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export async function resolvePhysicalTargetKey(parentDir, skillName) {
  const realParent = await resolvePhysicalPath(parentDir);
  return path.join(realParent, skillName);
}

async function copyDirClean(srcDir, destDir) {
  const realSrc = await resolvePhysicalPath(srcDir);
  const realDest = await resolvePhysicalPath(destDir);
  if (realSrc === realDest) return;
  await fs.rm(destDir, { recursive: true, force: true });
  await fs.mkdir(path.dirname(destDir), { recursive: true });
  await fs.cp(srcDir, destDir, { recursive: true, force: true });
}

async function readState(qaHome) {
  const statePath = path.join(qaHome, 'state.json');
  try {
    const raw = await fs.readFile(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      schemaVersion: 2,
      managedBy: 'lily-qa',
      version: parsed.version || LILY_QA_VERSION,
      homeDir: qaHome,
      tools: Array.isArray(parsed.tools) ? parsed.tools : [],
      targets: parsed.targets && typeof parsed.targets === 'object' ? parsed.targets : {},
    };
  } catch {
    return {
      schemaVersion: 2,
      managedBy: 'lily-qa',
      version: LILY_QA_VERSION,
      homeDir: qaHome,
      tools: [],
      targets: {},
    };
  }
}

async function writeState(qaHome, state) {
  await fs.mkdir(qaHome, { recursive: true });
  const statePath = path.join(qaHome, 'state.json');
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

async function inspectExistingTarget(physicalTargetPath, expectedSourcePath, prevRecord) {
  let stat;
  try {
    stat = await fs.lstat(physicalTargetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false, owned: true };
    }
    throw err;
  }

  if (stat.isSymbolicLink()) {
    const linkVal = await fs.readlink(physicalTargetPath);
    const resolvedLink = path.resolve(path.dirname(physicalTargetPath), linkVal);
    const expectedNorm = path.resolve(expectedSourcePath);
    const prevSourceNorm = prevRecord?.sourcePath ? path.resolve(prevRecord.sourcePath) : null;
    if (resolvedLink === expectedNorm || (prevSourceNorm && resolvedLink === prevSourceNorm)) {
      return { exists: true, owned: true, isSymlink: true, linkTarget: resolvedLink };
    }
    return { exists: true, owned: false, isSymlink: true, linkTarget: resolvedLink };
  }

  return { exists: true, owned: false, isSymlink: false };
}

export async function writeProjectConfig(projectDir, options = {}) {
  const absProject = path.resolve(projectDir);
  const configPath = path.join(absProject, '.lily-qa.json');
  const app = options.app || path.basename(absProject);
  const profile = options.profile || 'main-site';
  if (!APP_PROFILES[profile]) {
    throw new Error(`INVALID_PROFILE: "${profile}". Expected one of: ${Object.keys(APP_PROFILES).join(', ')}`);
  }
  const suiteMode = options.suiteMode || 'central';
  if (!['central', 'local'].includes(suiteMode)) {
    throw new Error(`INVALID_SUITE_MODE: "${suiteMode}". Expected "central" or "local"`);
  }

  let existing = {};
  try {
    existing = JSON.parse(await fs.readFile(configPath, 'utf8'));
  } catch {
    existing = {};
  }

  const next = {
    schemaVersion: 1,
    app: options.app || existing.app || app,
    profile: options.profile || existing.profile || profile,
    suiteMode: options.suiteMode || existing.suiteMode || suiteMode,
    suiteRepoPath: options.suiteRepo || existing.suiteRepoPath || (suiteMode === 'central' ? '../lily-qa-suites' : './qa'),
    repoId: options.repoId || existing.repoId || path.basename(absProject),
    environments:
      existing.environments ||
      (profile === 'main-site'
        ? {
            test: 'http://127.0.0.1:8080',
            staging: 'https://staging.lily-bearing.com',
            prod: 'https://www.lily-bearing.com',
          }
        : {
            test: 'http://127.0.0.1:8080',
            staging: `https://staging-${app}.lily-bearing.com`,
          }),
    readonlyEnvs: existing.readonlyEnvs || [...APP_PROFILES[profile].defaultReadonlyEnvs],
    denySpecGlobs: Array.from(new Set([...DEFAULT_DENY_SPEC_GLOBS, ...(existing.denySpecGlobs || [])])),
  };

  if (!options.dryRun) {
    await fs.mkdir(absProject, { recursive: true });
    await fs.writeFile(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  }
  return { configPath, config: next };
}

async function syncQaHomeAssets(sourceLilyRoot, qaHome) {
  const realSrcRoot = await resolvePhysicalPath(sourceLilyRoot);
  const realRuntimeRoot = await resolvePhysicalPath(path.join(qaHome, 'runtime'));
  const runningFromInstalledRuntime = realSrcRoot === realRuntimeRoot;

  const srcSkills = runningFromInstalledRuntime ? path.join(qaHome, 'skills') : path.join(sourceLilyRoot, 'skills');
  const srcRefs = runningFromInstalledRuntime ? path.join(qaHome, 'references') : path.join(sourceLilyRoot, 'references');
  const srcBin = path.join(sourceLilyRoot, 'bin');
  const srcSrc = path.join(sourceLilyRoot, 'src');
  const srcTemplates = path.join(sourceLilyRoot, 'templates');

  // Verify source skills match exact managed set before copying
  for (const name of MANAGED_SKILL_NAMES) {
    const skillFile = path.join(srcSkills, name, 'SKILL.md');
    if (!fsSync.existsSync(skillFile)) {
      throw new Error(`MISSING_SOURCE_SKILL: ${skillFile}`);
    }
  }

  await fs.mkdir(qaHome, { recursive: true });
  await copyDirClean(srcSkills, path.join(qaHome, 'skills'));
  await copyDirClean(srcRefs, path.join(qaHome, 'references'));

  if (!runningFromInstalledRuntime) {
    const runtimeRoot = path.join(qaHome, 'runtime');
    await fs.mkdir(runtimeRoot, { recursive: true });
    await copyDirClean(srcBin, path.join(runtimeRoot, 'bin'));
    await copyDirClean(srcSrc, path.join(runtimeRoot, 'src'));
    if (fsSync.existsSync(srcTemplates)) {
      await copyDirClean(srcTemplates, path.join(runtimeRoot, 'templates'));
    }
    await fs.chmod(path.join(runtimeRoot, 'bin', 'lily-qa.mjs'), 0o755);
  }
}

/**
 * Global-only Skill installation into ~/.lily-qa + IDE global skills dirs.
 * --project ONLY manages <project>/.lily-qa.json and never writes to project IDE dirs.
 */
export async function installLilyQa(options = {}) {
  const userHome = await resolvePhysicalPath(resolveUserHome(options.userHome));
  const qaHome = await resolvePhysicalPath(resolveQaHome(options.qaHome, userHome));
  assertSafeQaHome(qaHome);

  const sourceLilyRoot = await resolvePhysicalPath(options.sourceLilyRoot || getPackageLilyRoot());
  const runningFromInstalledRuntime = sourceLilyRoot === (await resolvePhysicalPath(path.join(qaHome, 'runtime')));
  const dryRun = Boolean(options.dryRun);
  const prevState = await readState(qaHome);

  // Project-only bind fast path: when invoked with --project and no --tools from an already installed runtime,
  // ONLY write <project>/.lily-qa.json without reinstalling or mutating host symlinks.
  if (options.project && options.tools == null && (runningFromInstalledRuntime || prevState.tools.length > 0) && options.command !== 'sync') {
    const projectResult = await writeProjectConfig(options.project, {
      app: options.app,
      profile: options.profile,
      suiteMode: options.suiteMode,
      suiteRepo: options.suiteRepo,
      repoId: options.repoId,
      dryRun,
    });
    return {
      ok: true,
      dryRun,
      projectOnly: true,
      qaHome,
      runtimeCli: path.join(qaHome, 'runtime', 'bin', 'lily-qa.mjs'),
      tools: prevState.tools,
      installedCount: Object.keys(prevState.targets).length,
      removedCount: 0,
      projectConfig: projectResult.configPath,
    };
  }

  // Inherit previously installed tools when --tools is omitted so `sync` never silently uninstalls other IDEs
  const resolvedToolsInput =
    options.tools != null
      ? options.tools
      : prevState.tools.length > 0
        ? prevState.tools
        : ['antigravity', 'claudecode', 'codex'];
  const tools = parseToolList(resolvedToolsInput);

  // Plan desired physical target map: physicalTargetPath -> { skillName, sourcePath, owners: Set<string>, parentDir }
  const desiredTargets = new Map();
  for (const toolId of tools) {
    const hostSkillsDir = resolveHostSkillsDir(userHome, toolId);
    for (const skillName of MANAGED_SKILL_NAMES) {
      const physicalTarget = await resolvePhysicalTargetKey(hostSkillsDir, skillName);
      assertSafeSkillTarget(physicalTarget, skillName);
      const sourcePath = path.join(qaHome, 'skills', skillName);
      const existingPlan = desiredTargets.get(physicalTarget);
      if (existingPlan) {
        existingPlan.owners.add(toolId);
      } else {
        desiredTargets.set(physicalTarget, {
          skillName,
          sourcePath,
          parentDir: path.dirname(physicalTarget),
          owners: new Set([toolId]),
        });
      }
    }
  }

  // Preflight conflict check before mutating anything
  const conflicts = [];
  for (const [physicalTarget, plan] of desiredTargets.entries()) {
    const prevRec = prevState.targets[physicalTarget];
    const check = await inspectExistingTarget(physicalTarget, plan.sourcePath, prevRec);
    if (check.exists && !check.owned) {
      conflicts.push({
        targetPath: physicalTarget,
        skillName: plan.skillName,
        reason: check.isSymlink ? `Foreign symlink -> ${check.linkTarget}` : 'Existing non-managed file or directory',
      });
    }
  }

  if (conflicts.length > 0) {
    throw new ConflictError(
      `CONFLICT: refusing to overwrite ${conflicts.length} non-managed path(s): ${conflicts.map((c) => c.targetPath).join(', ')}`,
      { conflicts },
    );
  }

  const removedTargets = [];
  const installedTargets = [];

  if (!dryRun) {
    await syncQaHomeAssets(sourceLilyRoot, qaHome);

    // 1. Remove previously managed targets whose owners dropped to zero
    for (const [oldTarget, prevRec] of Object.entries(prevState.targets)) {
      if (desiredTargets.has(oldTarget)) continue;
      if (!MANAGED_SKILL_SET.has(prevRec.skillName)) continue;
      assertSafeSkillTarget(oldTarget, prevRec.skillName);
      const check = await inspectExistingTarget(oldTarget, prevRec.sourcePath, prevRec);
      if (check.exists && check.owned && check.isSymlink) {
        await fs.unlink(oldTarget);
        removedTargets.push(oldTarget);
      }
    }

    // 2. Create/refresh symlinks for desired physical targets
    const nextTargetsState = {};
    for (const [physicalTarget, plan] of desiredTargets.entries()) {
      await fs.mkdir(plan.parentDir, { recursive: true });
      const check = await inspectExistingTarget(physicalTarget, plan.sourcePath, prevState.targets[physicalTarget]);
      if (check.exists && check.owned && check.isSymlink) {
        await fs.unlink(physicalTarget);
      }
      await fs.symlink(plan.sourcePath, physicalTarget, process.platform === 'win32' ? 'junction' : 'dir');
      installedTargets.push(physicalTarget);
      nextTargetsState[physicalTarget] = {
        skillName: plan.skillName,
        sourcePath: plan.sourcePath,
        mode: 'symlink',
        owners: [...plan.owners].sort(),
      };
    }

    await writeState(qaHome, {
      schemaVersion: 2,
      managedBy: 'lily-qa',
      version: LILY_QA_VERSION,
      homeDir: qaHome,
      tools: [...tools].sort(),
      targets: nextTargetsState,
    });
  }

  let projectResult = null;
  if (options.project) {
    projectResult = await writeProjectConfig(options.project, {
      app: options.app,
      profile: options.profile,
      suiteMode: options.suiteMode,
      suiteRepo: options.suiteRepo,
      repoId: options.repoId,
      dryRun,
    });
  }

  return {
    ok: true,
    dryRun,
    qaHome,
    runtimeCli: path.join(qaHome, 'runtime', 'bin', 'lily-qa.mjs'),
    tools,
    installedCount: dryRun ? desiredTargets.size : installedTargets.length,
    removedCount: removedTargets.length,
    projectConfig: projectResult?.configPath ?? null,
  };
}

export async function uninstallLilyQa(options = {}) {
  const userHome = resolveUserHome(options.userHome);
  const qaHome = resolveQaHome(options.qaHome, userHome);
  assertSafeQaHome(qaHome);

  const state = await readState(qaHome);
  const removed = [];
  const skipped = [];

  for (const [physicalTarget, rec] of Object.entries(state.targets)) {
    if (!MANAGED_SKILL_SET.has(rec.skillName)) {
      skipped.push({ targetPath: physicalTarget, reason: 'NOT_IN_MANAGED_SET' });
      continue;
    }
    assertSafeSkillTarget(physicalTarget, rec.skillName);
    const check = await inspectExistingTarget(physicalTarget, rec.sourcePath, rec);
    if (check.exists && check.owned && check.isSymlink) {
      await fs.unlink(physicalTarget);
      removed.push(physicalTarget);
    } else if (check.exists && !check.owned) {
      skipped.push({ targetPath: physicalTarget, reason: 'FOREIGN_TARGET_PRESERVED' });
    }
  }

  if (fsSync.existsSync(qaHome)) {
    // Only remove lily-qa managed install assets; preserve user global config.json and suites/
    for (const rel of ['skills', 'references', 'runtime', 'state.json']) {
      await fs.rm(path.join(qaHome, rel), { recursive: true, force: true });
    }
    const remaining = await fs.readdir(qaHome);
    if (remaining.length === 0) {
      await fs.rm(qaHome, { recursive: true, force: true });
    }
  }

  return {
    ok: true,
    qaHome,
    removedCount: removed.length,
    removed,
    skipped,
  };
}

export async function getStatus(options = {}) {
  const userHome = resolveUserHome(options.userHome);
  const qaHome = resolveQaHome(options.qaHome, userHome);
  const state = await readState(qaHome);
  const installed = fsSync.existsSync(path.join(qaHome, 'state.json'));

  let projectConfig = null;
  if (options.project) {
    const cfgPath = path.join(path.resolve(options.project), '.lily-qa.json');
    if (fsSync.existsSync(cfgPath)) {
      projectConfig = JSON.parse(await fs.readFile(cfgPath, 'utf8'));
    }
  }

  return {
    installed,
    version: state.version,
    qaHome,
    runtimeCliExists: fsSync.existsSync(path.join(qaHome, 'runtime', 'bin', 'lily-qa.mjs')),
    tools: state.tools,
    targetCount: Object.keys(state.targets).length,
    targets: state.targets,
    projectConfig,
  };
}

async function listFilesRecursive(dir) {
  const results = [];
  if (!fsSync.existsSync(dir)) return results;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      results.push(...(await listFilesRecursive(full)));
    } else {
      results.push(full);
    }
  }
  return results;
}

export async function runDoctor(options = {}) {
  const userHome = resolveUserHome(options.userHome);
  const qaHome = resolveQaHome(options.qaHome, userHome);
  const sourceLilyRoot = path.resolve(options.sourceLilyRoot || getPackageLilyRoot());
  const checkRoot = fsSync.existsSync(path.join(qaHome, 'skills')) ? qaHome : sourceLilyRoot;

  const errors = [];
  const warnings = [];
  const checks = [];

  // 1. Check all 9 managed skills: existence, manual trigger, token budget, blind-QA rule, zero external diagram skill ref
  for (const skillName of MANAGED_SKILL_NAMES) {
    const skillPath = path.join(checkRoot, 'skills', skillName, 'SKILL.md');
    if (!fsSync.existsSync(skillPath)) {
      errors.push(`MISSING_SKILL: ${skillPath}`);
      continue;
    }
    const content = await fs.readFile(skillPath, 'utf8');
    const lines = content.split(/\r?\n/).length;
    const bytes = Buffer.byteLength(content, 'utf8');
    if (!/disable-model-invocation:\s*true/.test(content)) {
      errors.push(`MISSING_MANUAL_GUARD: ${skillName} lacks disable-model-invocation: true`);
    }
    if (lines > SKILL_TOKEN_LIMITS.maxLines || bytes > SKILL_TOKEN_LIMITS.maxBytes) {
      errors.push(`TOKEN_BUDGET_EXCEEDED: ${skillName} (${lines} lines, ${bytes} bytes)`);
    }
    if (content.includes('gstack-skill-load')) {
      errors.push(`GSTACK_PREAMBLE_LEAK: ${skillName} contains gstack-skill-load`);
    }
    if (!content.includes('TEST_PLAN')) {
      errors.push(`MISSING_BLIND_QA_RULE: ${skillName} must declare TEST_PLAN*.md prohibition`);
    }
    if (content.includes(FORBIDDEN_MINDMAP_SKILL_NAME)) {
      errors.push(`FORBIDDEN_SKILL_REF: ${skillName} references external diagram skill`);
    }
  }
  checks.push({ name: 'skills-contract-and-token-budget', ok: errors.length === 0 });

  // 2. Check references/: no SKILL.md, no YAML frontmatter, zero external diagram skill ref
  const refsRoot = path.join(checkRoot, 'references');
  const refFiles = await listFilesRecursive(refsRoot);
  const refErrorsBefore = errors.length;
  for (const rf of refFiles) {
    const base = path.basename(rf);
    if (base.toLowerCase() === 'skill.md') {
      errors.push(`REF_IS_SKILL_MD: ${rf}`);
    }
    if (base.endsWith('.md')) {
      const text = await fs.readFile(rf, 'utf8');
      if (/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(text)) {
        errors.push(`REF_HAS_FRONTMATTER: ${rf}`);
      }
      if (text.includes(FORBIDDEN_MINDMAP_SKILL_NAME)) {
        errors.push(`REF_FORBIDDEN_SKILL_REF: ${rf}`);
      }
    }
  }
  checks.push({ name: 'references-isolation', ok: errors.length === refErrorsBefore });

  // 3. Scan global IDE skill directories for external QASkills leak & upstream ./setup conflicting skills (read-only)
  const hostErrorsBefore = errors.length;
  const scannedHostDirs = new Set();
  const state = await readState(qaHome);
  const toolsToScan = state.tools.length > 0 ? state.tools : ALL_TOOL_IDS;
  for (const toolId of toolsToScan) {
    const hostDir = resolveHostSkillsDir(userHome, toolId);
    const realHostDir = await resolvePhysicalPath(hostDir);
    if (scannedHostDirs.has(realHostDir) || !fsSync.existsSync(realHostDir)) continue;
    scannedHostDirs.add(realHostDir);
    const entries = await fs.readdir(realHostDir);
    for (const entry of entries) {
      if (FORBIDDEN_HOST_EXTERNAL_SKILLS.includes(entry)) {
        errors.push(`HOST_EXTERNAL_SKILL_LEAK: ${path.join(realHostDir, entry)}`);
      }
      if (CONFLICTING_GSTACK_SKILLS.includes(entry)) {
        warnings.push(
          `UPSTREAM_GSTACK_CONFLICT: detected "${entry}" in ${realHostDir} (do not run upstream ./setup; it overlaps with lily-sdd)`,
        );
      }
    }
  }
  checks.push({ name: 'host-skills-zero-leak', ok: errors.length === hostErrorsBefore });

  // 4. Verify runtime CLI if installed
  const runtimeCli = path.join(qaHome, 'runtime', 'bin', 'lily-qa.mjs');
  if (fsSync.existsSync(path.join(qaHome, 'state.json')) && !fsSync.existsSync(runtimeCli)) {
    errors.push(`MISSING_RUNTIME_CLI: ${runtimeCli}`);
  }
  checks.push({ name: 'runtime-self-contained', ok: !errors.some((e) => e.startsWith('MISSING_RUNTIME_CLI')) });

  // 5. Optional project .lily-qa.json blind-QA guard check
  if (options.project) {
    const cfgPath = path.join(path.resolve(options.project), '.lily-qa.json');
    if (fsSync.existsSync(cfgPath)) {
      const cfg = JSON.parse(await fs.readFile(cfgPath, 'utf8'));
      const denies = Array.isArray(cfg.denySpecGlobs) ? cfg.denySpecGlobs : [];
      if (!denies.some((g) => g.includes('TEST_PLAN'))) {
        errors.push(`PROJECT_MISSING_DENY_SPEC: ${cfgPath} lacks TEST_PLAN glob in denySpecGlobs`);
      }
      checks.push({ name: 'project-blind-qa-config', ok: denies.some((g) => g.includes('TEST_PLAN')) });
    }
  }

  return {
    ok: errors.length === 0,
    qaHome,
    checkedRoot: checkRoot,
    checks,
    errors,
    warnings,
  };
}

const FORBIDDEN_PACK_FILE_PATTERNS = [
  /^\.env(\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /^credentials\.json$/i,
];

async function copyDirWhitelistNoSymlinks(srcDir, destDir) {
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir, { withFileTypes: true });
  let count = 0;
  for (const e of entries) {
    if (e.name === '.DS_Store' || e.name === 'node_modules' || e.name === '.git' || e.name === '__pycache__') continue;
    const srcPath = path.join(srcDir, e.name);
    const destPath = path.join(destDir, e.name);
    const st = await fs.lstat(srcPath);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) {
      count += await copyDirWhitelistNoSymlinks(srcPath, destPath);
    } else if (st.isFile()) {
      for (const pat of FORBIDDEN_PACK_FILE_PATTERNS) {
        if (pat.test(e.name)) {
          throw new Error(`FORBIDDEN_SENSITIVE_FILE: refusing to pack "${srcPath}"`);
        }
      }
      await fs.copyFile(srcPath, destPath);
      if (process.platform !== 'win32' && (st.mode & 0o111)) {
        await fs.chmod(destPath, 0o755);
      }
      count += 1;
    }
  }
  return count;
}

function ensureSkillFrontmatterVersion(markdown, version) {
  const m = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---(?:\r?\n|$))/.exec(markdown);
  if (!m) return markdown;
  if (/^version\s*:/m.test(m[2])) return markdown;
  return `${m[1]}${m[2]}\nversion: "${version}"${m[3]}${markdown.slice(m[0].length)}`;
}

/**
 * Export all 9 lily-qa* skills as a zero-symlink, self-contained directory compatible with
 * lily-skills / lily-cli OSS Registry (publish-external-skill.yml).
 * Embeds runtime/{bin,src,templates} and references/ inside lily-qa/ so engineers installing
 * via `lily-cli skills install` need zero manual git clone of lily-qa.
 */
export async function packLilyCliSkills({ outDir, sourceLilyRoot, version = LILY_QA_VERSION } = {}) {
  if (!outDir) throw new Error('MISSING_ARG: --out <dir> is required');
  const absOut = path.resolve(outDir);
  const lilyRoot = path.resolve(sourceLilyRoot || getPackageLilyRoot());
  await fs.rm(absOut, { recursive: true, force: true });
  await fs.mkdir(absOut, { recursive: true });

  const exportedSkills = [];
  let totalFiles = 0;

  for (const skillName of MANAGED_SKILL_NAMES) {
    const srcSkillFile = path.join(lilyRoot, 'skills', skillName, 'SKILL.md');
    if (!fsSync.existsSync(srcSkillFile)) {
      throw new Error(`MISSING_SKILL: ${srcSkillFile}`);
    }
    const raw = await fs.readFile(srcSkillFile, 'utf8');
    const enriched = ensureSkillFrontmatterVersion(raw, version);
    const destSkillDir = path.join(absOut, skillName);
    await fs.mkdir(destSkillDir, { recursive: true });
    await fs.writeFile(path.join(destSkillDir, 'SKILL.md'), enriched, 'utf8');
    totalFiles += 1;
    exportedSkills.push(skillName);
  }

  // Embed self-contained runtime + references inside the root `lily-qa/` skill bundle
  const rootSkillDir = path.join(absOut, 'lily-qa');
  for (const sub of ['bin', 'src', 'templates']) {
    const srcSub = path.join(lilyRoot, sub);
    if (fsSync.existsSync(srcSub)) {
      totalFiles += await copyDirWhitelistNoSymlinks(srcSub, path.join(rootSkillDir, 'runtime', sub));
    }
  }
  const refsSrc = path.join(lilyRoot, 'references');
  if (fsSync.existsSync(refsSrc)) {
    totalFiles += await copyDirWhitelistNoSymlinks(refsSrc, path.join(rootSkillDir, 'references'));
  }

  return {
    ok: true,
    outDir: absOut,
    version,
    skills: exportedSkills,
    skillCount: exportedSkills.length,
    totalFiles,
    runtimeCli: path.join(rootSkillDir, 'runtime', 'bin', 'lily-qa.mjs'),
  };
}
