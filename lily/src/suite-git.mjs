import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SUITE_BRANCH,
  DEFAULT_SUITE_DIR_NAME,
  DEFAULT_SUITE_REPO_URL,
  EXIT_MERGE_CONFLICT,
  FORBIDDEN_SDD_SEGMENTS,
  QA_BRANCH_META_DIR,
  QA_BRANCH_PREFIX,
  REQ_TAG_PREFIX,
  VALID_QA_ENVS,
} from './constants.mjs';
import { resolvePhysicalPath, resolveQaHome, resolveUserHome } from './installer.mjs';

const REQ_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const UNMERGED_XY = new Set(['UU', 'AA', 'DD', 'AU', 'UA', 'DU', 'UD']);

export class MergeConflictError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'MergeConflictError';
    this.exitCode = EXIT_MERGE_CONFLICT;
    this.details = details;
  }
}

function buildGitEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_EDITOR: 'true',
  };
}

function gitRun(cwd, args, { allowFail = false } = {}) {
  try {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildGitEnv(),
    });
    return { ok: true, stdout: out, stderr: '', status: 0 };
  } catch (err) {
    if (allowFail) {
      return {
        ok: false,
        stdout: String(err?.stdout || ''),
        stderr: String(err?.stderr || ''),
        status: typeof err?.status === 'number' ? err.status : 1,
        message: err?.message || String(err),
      };
    }
    const detail = String(err?.stderr || err?.stdout || err?.message || '').trim();
    throw new Error(`GIT_FAILED: git ${args.join(' ')} — ${detail}`);
  }
}

export function assertValidReqId(reqId) {
  const s = String(reqId || '').trim();
  if (!REQ_ID_RE.test(s) || s.includes('..') || s.endsWith('.lock') || s.endsWith('.')) {
    throw new Error(
      `INVALID_REQ_ID: "${reqId}". Must match /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/ without "..", trailing ".", or ".lock".`,
    );
  }
  return s;
}

export async function assertSafeSuiteRepoPath(targetPath) {
  const resolved = await resolvePhysicalPath(targetPath);
  const normalized = resolved.replaceAll('\\', '/');
  for (const seg of FORBIDDEN_SDD_SEGMENTS) {
    if (normalized.includes(`/${seg}/`) || normalized.endsWith(`/${seg}`)) {
      throw new Error(`ISOLATION_VIOLATION: suiteRepoPath cannot touch forbidden SDD path: ${targetPath}`);
    }
  }
  return resolved;
}

export function resolveConfigPath({ qaHome, userHome } = {}) {
  const resolvedQaHome = resolveQaHome(qaHome, userHome);
  return { qaHome: resolvedQaHome, configPath: path.join(resolvedQaHome, 'config.json') };
}

export function getDefaultSuiteRepoPath({ qaHome, userHome } = {}) {
  const { qaHome: resolvedQaHome } = resolveConfigPath({ qaHome, userHome });
  return path.join(resolvedQaHome, 'suites', DEFAULT_SUITE_DIR_NAME);
}

function isGitRepoDir(dirPath) {
  if (!dirPath || !fsSync.existsSync(dirPath)) return false;
  const r = gitRun(dirPath, ['rev-parse', '--is-inside-work-tree'], { allowFail: true });
  return r.ok && r.stdout.trim() === 'true';
}

export async function getGlobalConfig({ qaHome, userHome } = {}) {
  const { qaHome: resolvedQaHome, configPath } = resolveConfigPath({ qaHome, userHome });
  const defaultSuiteRepoPath = path.join(resolvedQaHome, 'suites', DEFAULT_SUITE_DIR_NAME);
  let config = null;
  if (fsSync.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(await fs.readFile(configPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        config = {
          schemaVersion: 1,
          suiteRepoPath: parsed.suiteRepoPath ? path.resolve(String(parsed.suiteRepoPath)) : null,
          suiteRepoUrl: parsed.suiteRepoUrl || DEFAULT_SUITE_REPO_URL,
          defaultBranch: parsed.defaultBranch || DEFAULT_SUITE_BRANCH,
          updatedAt: parsed.updatedAt || null,
        };
      }
    } catch {
      config = null;
    }
  }
  const suiteRepoPath = config?.suiteRepoPath || null;
  const repoExists = Boolean(suiteRepoPath && fsSync.existsSync(suiteRepoPath));
  const isGitRepo = repoExists ? isGitRepoDir(suiteRepoPath) : false;
  const configured = Boolean(suiteRepoPath && isGitRepo);

  return {
    ok: true,
    configured,
    needsUserPrompt: !configured,
    qaHome: resolvedQaHome,
    configPath,
    defaultSuiteRepoPath,
    defaultSuiteRepoUrl: DEFAULT_SUITE_REPO_URL,
    config,
    repoExists,
    isGitRepo,
  };
}

async function writeGlobalConfigAtomic(configPath, config) {
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(tmpPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  await fs.rename(tmpPath, configPath);
}

export async function setSuiteRepoConfig({
  suiteRepoPath,
  suiteRepoUrl = DEFAULT_SUITE_REPO_URL,
  defaultBranch = DEFAULT_SUITE_BRANCH,
  cloneIfMissing = false,
  qaHome,
  userHome,
} = {}) {
  const { qaHome: resolvedQaHome, configPath } = resolveConfigPath({ qaHome, userHome });
  const rawTarget = suiteRepoPath ? path.resolve(String(suiteRepoPath)) : path.join(resolvedQaHome, 'suites', DEFAULT_SUITE_DIR_NAME);
  await assertSafeSuiteRepoPath(rawTarget);

  let cloned = false;
  const exists = fsSync.existsSync(rawTarget);
  if (exists) {
    if (!isGitRepoDir(rawTarget)) {
      const items = await fs.readdir(rawTarget);
      if (items.length > 0) {
        throw new Error(`INVALID_SUITE_REPO_DIR: "${rawTarget}" exists, is non-empty, and is not a Git repository.`);
      }
      if (cloneIfMissing) {
        gitRun(path.dirname(rawTarget), ['clone', suiteRepoUrl, rawTarget]);
        cloned = true;
      }
    }
  } else if (cloneIfMissing) {
    await fs.mkdir(path.dirname(rawTarget), { recursive: true });
    gitRun(path.dirname(rawTarget), ['clone', suiteRepoUrl, rawTarget]);
    cloned = true;
  }

  let effectiveUrl = suiteRepoUrl;
  const isGitRepo = isGitRepoDir(rawTarget);
  if (isGitRepo && (!suiteRepoUrl || suiteRepoUrl === DEFAULT_SUITE_REPO_URL)) {
    const remoteRes = gitRun(rawTarget, ['remote', 'get-url', 'origin'], { allowFail: true });
    if (remoteRes.ok && remoteRes.stdout.trim()) {
      effectiveUrl = remoteRes.stdout.trim();
    }
  }

  const config = {
    schemaVersion: 1,
    suiteRepoPath: rawTarget,
    suiteRepoUrl: effectiveUrl || DEFAULT_SUITE_REPO_URL,
    defaultBranch: String(defaultBranch || DEFAULT_SUITE_BRANCH).trim() || DEFAULT_SUITE_BRANCH,
    updatedAt: new Date().toISOString(),
  };
  await writeGlobalConfigAtomic(configPath, config);

  return {
    ok: true,
    configPath,
    config,
    cloned,
    repoExists: fsSync.existsSync(rawTarget),
    isGitRepo,
  };
}

export async function resolveSuiteRepoPath({ explicitPath, qaHome, userHome } = {}) {
  const { configPath, defaultSuiteRepoPath, config } = await getGlobalConfig({ qaHome, userHome });
  let candidate = null;
  let source = null;

  if (explicitPath) {
    candidate = path.resolve(String(explicitPath));
    source = 'cli';
  } else if (process.env.LILY_QA_SUITE_REPO && !qaHome && !userHome) {
    candidate = path.resolve(process.env.LILY_QA_SUITE_REPO);
    source = 'env';
  } else if (config?.suiteRepoPath) {
    candidate = path.resolve(config.suiteRepoPath);
    source = 'global-config';
  }

  if (!candidate || !fsSync.existsSync(candidate) || !isGitRepoDir(candidate)) {
    throw new Error(
      `SUITE_REPO_NOT_CONFIGURED: 尚未配置全局用例库路径（当前配置 ${configPath}）。请向执行人确认 lily-qa-suits 本地目录（默认可用 ${defaultSuiteRepoPath}），并运行: lily-qa config set-suite-repo <path> --clone-if-missing`,
    );
  }

  return {
    repoDir: candidate,
    source,
    defaultBranch: config?.defaultBranch || DEFAULT_SUITE_BRANCH,
    suiteRepoUrl: config?.suiteRepoUrl || DEFAULT_SUITE_REPO_URL,
  };
}

function getCurrentBranch(repoDir) {
  const r = gitRun(repoDir, ['symbolic-ref', '-q', '--short', 'HEAD'], { allowFail: true });
  if (!r.ok) return { branch: null, detached: true };
  return { branch: r.stdout.trim(), detached: false };
}

function getInProgressGitOp(repoDir) {
  const ops = [
    ['MERGE_HEAD', 'merge'],
    ['REBASE_HEAD', 'rebase'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ];
  for (const [marker, name] of ops) {
    const pRes = gitRun(repoDir, ['rev-parse', '--git-path', marker], { allowFail: true });
    if (pRes.ok) {
      const fullPath = path.resolve(repoDir, pRes.stdout.trim());
      if (fsSync.existsSync(fullPath)) return name;
    }
  }
  return null;
}

function assertNoInProgressOp(repoDir) {
  const op = getInProgressGitOp(repoDir);
  if (op) {
    throw new Error(
      `GIT_OPERATION_IN_PROGRESS: 仓库 ${repoDir} 存在未完成的 git ${op} 操作。请先解决冲突并 commit，或执行 git ${op} --abort 恢复现场。`,
    );
  }
}

function getPorcelainLines(repoDir) {
  const raw = gitRun(repoDir, ['status', '--porcelain']).stdout;
  return raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean);
}

function hasRemoteOrigin(repoDir) {
  return gitRun(repoDir, ['remote', 'get-url', 'origin'], { allowFail: true }).ok;
}

function refExists(repoDir, fullRef) {
  return gitRun(repoDir, ['show-ref', '--verify', '--quiet', fullRef], { allowFail: true }).ok;
}

function revParse(repoDir, ref) {
  const r = gitRun(repoDir, ['rev-parse', ref], { allowFail: true });
  return r.ok ? r.stdout.trim() : null;
}

function fetchOrigin(repoDir, { noFetch = false } = {}) {
  if (noFetch || !hasRemoteOrigin(repoDir)) return false;
  gitRun(repoDir, ['fetch', 'origin', '--prune', '--tags']);
  return true;
}

function getAheadBehind(repoDir, leftRef, rightRef) {
  if (!refExists(repoDir, leftRef) || !refExists(repoDir, rightRef)) {
    return { ahead: 0, behind: 0 };
  }
  const r = gitRun(repoDir, ['rev-list', '--left-right', '--count', `${leftRef}...${rightRef}`], { allowFail: true });
  if (!r.ok) return { ahead: 0, behind: 0 };
  const [aheadStr, behindStr] = r.stdout.trim().split(/\s+/);
  return { ahead: Number(aheadStr || 0), behind: Number(behindStr || 0) };
}

function listQaBranches(repoDir) {
  const r = gitRun(repoDir, ['for-each-ref', '--format=%(refname:short)', `refs/heads/${QA_BRANCH_PREFIX}*`], {
    allowFail: true,
  });
  if (!r.ok) return [];
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseRepoSlugFromUrl(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  const m = /(?:github\.com[:/]|git@[^:]+:|https?:\/\/[^/]+\/)([^/\s]+\/[^/\s]+?)(?:\.git)?$/i.exec(s);
  return m ? m[1] : null;
}

function detectSourceContext(cwd) {
  if (!cwd || !isGitRepoDir(cwd)) return null;
  const br = getCurrentBranch(cwd);
  const head = revParse(cwd, 'HEAD');
  const originUrl = gitRun(cwd, ['remote', 'get-url', 'origin'], { allowFail: true }).stdout.trim();
  const baseRef = refExists(cwd, 'refs/remotes/origin/main')
    ? 'refs/remotes/origin/main'
    : refExists(cwd, 'refs/remotes/origin/master')
      ? 'refs/remotes/origin/master'
      : refExists(cwd, 'refs/heads/main')
        ? 'refs/heads/main'
        : refExists(cwd, 'refs/heads/master')
          ? 'refs/heads/master'
          : null;
  let baseCommit = null;
  if (baseRef && head) {
    const mb = gitRun(cwd, ['merge-base', head, baseRef], { allowFail: true });
    baseCommit = mb.ok && mb.stdout.trim() ? mb.stdout.trim() : revParse(cwd, baseRef);
  } else if (baseRef) {
    baseCommit = revParse(cwd, baseRef);
  }
  return {
    sourceRepo: parseRepoSlugFromUrl(originUrl) || path.basename(cwd),
    sourceRepoDir: path.resolve(cwd),
    sourceBranch: br.branch || null,
    sourceCommit: head || null,
    sourceBaseCommit: baseCommit || null,
  };
}

// ============================================================================
// Three-Way Semantic Conflict Resolution (P0-1 / P1-4)
// ============================================================================

export function canonicalize(val) {
  if (Array.isArray(val)) return val.map(canonicalize);
  if (val && typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      out[k] = canonicalize(val[k]);
    }
    return out;
  }
  return val;
}

export function canonicalJson(val) {
  return JSON.stringify(canonicalize(val));
}

export function mergeRouteLines3Way(baseText, oursText, theirsText) {
  const split = (t) => {
    const comments = [];
    const routes = new Set();
    for (const raw of String(t || '').split(/\r?\n/)) {
      const s = raw.trim();
      if (!s) continue;
      if (s.startsWith('#')) comments.push(s);
      else routes.add(s);
    }
    return { comments, routes };
  };
  const b = split(baseText);
  const o = split(oursText);
  const th = split(theirsText);

  let header;
  if (canonicalJson(o.comments) === canonicalJson(th.comments)) {
    header = o.comments;
  } else if (canonicalJson(o.comments) === canonicalJson(b.comments)) {
    header = th.comments;
  } else if (canonicalJson(th.comments) === canonicalJson(b.comments)) {
    header = o.comments;
  } else {
    header = [...new Set([...o.comments, ...th.comments])];
  }

  const delO = new Set([...b.routes].filter((x) => !o.routes.has(x)));
  const delT = new Set([...b.routes].filter((x) => !th.routes.has(x)));
  const merged = new Set();
  for (const x of [...o.routes, ...th.routes]) {
    if (!delO.has(x) && !delT.has(x)) merged.add(x);
  }
  const lines = [...header, ...[...merged].sort()];
  return lines.length ? `${lines.join('\n')}\n` : '';
}

export function mergeKeyedMap3Way(baseMap = {}, oursMap = {}, theirsMap = {}) {
  const keys = new Set([...Object.keys(baseMap), ...Object.keys(oursMap), ...Object.keys(theirsMap)]);
  const merged = {};
  const conflictKeys = [];
  for (const k of [...keys].sort()) {
    const hasB = Object.prototype.hasOwnProperty.call(baseMap, k);
    const hasO = Object.prototype.hasOwnProperty.call(oursMap, k);
    const hasT = Object.prototype.hasOwnProperty.call(theirsMap, k);
    const b = hasB ? canonicalJson(baseMap[k]) : undefined;
    const o = hasO ? canonicalJson(oursMap[k]) : undefined;
    const t = hasT ? canonicalJson(theirsMap[k]) : undefined;
    if (o === t) {
      if (hasO) merged[k] = oursMap[k];
    } else if (o === b) {
      if (hasT) merged[k] = theirsMap[k];
    } else if (t === b) {
      if (hasO) merged[k] = oursMap[k];
    } else {
      conflictKeys.push(k);
    }
  }
  return conflictKeys.length > 0 ? { ok: false, conflictKeys } : { ok: true, merged };
}

function mergeStringSet3Way(baseArr = [], oursArr = [], theirsArr = []) {
  const b = new Set(Array.isArray(baseArr) ? baseArr.map(String) : []);
  const o = new Set(Array.isArray(oursArr) ? oursArr.map(String) : []);
  const th = new Set(Array.isArray(theirsArr) ? theirsArr.map(String) : []);
  const delO = new Set([...b].filter((x) => !o.has(x)));
  const delT = new Set([...b].filter((x) => !th.has(x)));
  const out = [];
  const seen = new Set();
  for (const x of [...o, ...th]) {
    if (!delO.has(x) && !delT.has(x) && !seen.has(x)) {
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}

function mergeScalar3Way(baseVal, oursVal, theirsVal, keyName) {
  const b = canonicalJson(baseVal);
  const o = canonicalJson(oursVal);
  const t = canonicalJson(theirsVal);
  if (o === t) return { ok: true, value: oursVal };
  if (o === b) return { ok: true, value: theirsVal };
  if (t === b) return { ok: true, value: oursVal };
  return { ok: false, conflictKey: keyName };
}

function buildImpactRuleKey(rule) {
  const repo = String(rule?.repo || '').trim();
  const patterns = Array.isArray(rule?.patterns) ? [...rule.patterns].map(String).sort() : [];
  return `${repo}|${patterns.join(',')}`;
}

function indexImpactRules(rules) {
  const map = {};
  if (!Array.isArray(rules)) return { ok: true, map };
  for (const r of rules) {
    const k = buildImpactRuleKey(r);
    if (Object.prototype.hasOwnProperty.call(map, k)) {
      return { ok: false, reason: `DUPLICATE_RULE_KEY:${k}` };
    }
    map[k] = r;
  }
  return { ok: true, map };
}

const APP_REGISTRY_KNOWN_KEYS = new Set(['schemaVersion', 'managedBy', 'apps']);
const IMPACT_MAP_KNOWN_KEYS = new Set(['schemaVersion', 'app', 'defaultFallback', 'tier0AllowGlobs', 'rules']);

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function findUnknownTopKeys(objs, knownSet) {
  const unknown = new Set();
  for (const obj of objs) {
    if (!isPlainObject(obj)) continue;
    for (const k of Object.keys(obj)) {
      if (!knownSet.has(k)) unknown.add(k);
    }
  }
  return [...unknown].sort();
}

function mergeAppRegistry3Way(baseObj, oursObj, theirsObj) {
  if (!isPlainObject(oursObj) || !isPlainObject(theirsObj)) {
    return { ok: false, reason: 'INVALID_SCHEMA_ROOT', conflictKeys: [] };
  }
  const unknownKeys = findUnknownTopKeys([baseObj, oursObj, theirsObj], APP_REGISTRY_KNOWN_KEYS);
  if (unknownKeys.length > 0) {
    return { ok: false, reason: 'UNKNOWN_TOP_LEVEL_KEY', conflictKeys: unknownKeys };
  }
  const sv = mergeScalar3Way(baseObj?.schemaVersion, oursObj?.schemaVersion, theirsObj?.schemaVersion, 'schemaVersion');
  if (!sv.ok) return { ok: false, reason: 'SAME_KEY_CONFLICT', conflictKeys: [sv.conflictKey] };
  const mb = mergeScalar3Way(baseObj?.managedBy, oursObj?.managedBy, theirsObj?.managedBy, 'managedBy');
  if (!mb.ok) return { ok: false, reason: 'SAME_KEY_CONFLICT', conflictKeys: [mb.conflictKey] };

  const appsMerged = mergeKeyedMap3Way(baseObj?.apps || {}, oursObj?.apps || {}, theirsObj?.apps || {});
  if (!appsMerged.ok) {
    return { ok: false, reason: 'SAME_KEY_CONFLICT', conflictKeys: appsMerged.conflictKeys.map((k) => `apps.${k}`) };
  }
  return {
    ok: true,
    content: `${JSON.stringify(
      {
        schemaVersion: sv.value ?? 1,
        managedBy: mb.value ?? 'lily-qa',
        apps: appsMerged.merged,
      },
      null,
      2,
    )}\n`,
  };
}

function mergeImpactMap3Way(baseObj, oursObj, theirsObj) {
  if (!isPlainObject(oursObj) || !isPlainObject(theirsObj)) {
    return { ok: false, reason: 'INVALID_SCHEMA_ROOT', conflictKeys: [] };
  }
  const unknownKeys = findUnknownTopKeys([baseObj, oursObj, theirsObj], IMPACT_MAP_KNOWN_KEYS);
  if (unknownKeys.length > 0) {
    return { ok: false, reason: 'UNKNOWN_TOP_LEVEL_KEY', conflictKeys: unknownKeys };
  }
  const sv = mergeScalar3Way(baseObj?.schemaVersion, oursObj?.schemaVersion, theirsObj?.schemaVersion, 'schemaVersion');
  if (!sv.ok) return { ok: false, reason: 'SAME_KEY_CONFLICT', conflictKeys: [sv.conflictKey] };
  const app = mergeScalar3Way(baseObj?.app, oursObj?.app, theirsObj?.app, 'app');
  if (!app.ok) return { ok: false, reason: 'SAME_KEY_CONFLICT', conflictKeys: [app.conflictKey] };

  const bIdx = indexImpactRules(baseObj?.rules);
  const oIdx = indexImpactRules(oursObj?.rules);
  const tIdx = indexImpactRules(theirsObj?.rules);
  if (!bIdx.ok || !oIdx.ok || !tIdx.ok) {
    return { ok: false, reason: bIdx.reason || oIdx.reason || tIdx.reason, conflictKeys: [] };
  }
  const rulesMerged = mergeKeyedMap3Way(bIdx.map, oIdx.map, tIdx.map);
  if (!rulesMerged.ok) {
    return { ok: false, reason: 'SAME_KEY_CONFLICT', conflictKeys: rulesMerged.conflictKeys };
  }

  const mergedObj = {
    schemaVersion: sv.value ?? 1,
    app: app.value,
    defaultFallback: mergeStringSet3Way(baseObj?.defaultFallback, oursObj?.defaultFallback, theirsObj?.defaultFallback),
    tier0AllowGlobs: mergeStringSet3Way(baseObj?.tier0AllowGlobs, oursObj?.tier0AllowGlobs, theirsObj?.tier0AllowGlobs),
    rules: Object.keys(rulesMerged.merged)
      .sort()
      .map((k) => rulesMerged.merged[k]),
  };
  return { ok: true, content: `${JSON.stringify(mergedObj, null, 2)}\n` };
}

function listUnmergedEntries(repoDir) {
  const raw = gitRun(repoDir, ['status', '--porcelain', '-z']).stdout;
  const recs = raw.split('\0');
  const entries = [];
  for (let i = 0; i < recs.length; i++) {
    const rec = recs[i];
    if (!rec || rec.length < 4 || rec[2] !== ' ') continue;
    const xy = rec.slice(0, 2);
    const file = rec.slice(3);
    // Porcelain -z emits an extra orig_path record immediately following R/C entries
    if (xy[0] === 'R' || xy[0] === 'C') {
      i += 1;
      continue;
    }
    if (UNMERGED_XY.has(xy)) {
      entries.push({ xy, file });
    }
  }
  return entries;
}

function readGitStage(repoDir, stageNum, file) {
  const r = gitRun(repoDir, ['show', `:${stageNum}:${file}`], { allowFail: true });
  return r.ok ? r.stdout : null;
}

function extractConflictHunks(filePath, maxHunks = 3, maxLinesPerHunk = 40) {
  if (!fsSync.existsSync(filePath)) return [];
  const text = fsSync.readFileSync(filePath, 'utf8');
  const lines = text.split(/\r?\n/);
  const hunks = [];
  let inHunk = false;
  let cur = [];
  let startLine = 1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('<<<<<<<')) {
      inHunk = true;
      startLine = i + 1;
      cur = [line];
    } else if (inHunk) {
      if (cur.length < maxLinesPerHunk) cur.push(line);
      if (line.startsWith('>>>>>>>')) {
        hunks.push({ startLine, endLine: i + 1, excerpt: cur.join('\n') });
        inHunk = false;
        cur = [];
        if (hunks.length >= maxHunks) break;
      }
    }
  }
  return hunks;
}

function classifyWhitelistFile(relPath) {
  const norm = relPath.replaceAll('\\', '/');
  if (norm === 'app-registry.json') return 'app-registry';
  const base = path.basename(norm);
  if (base === 'routes.txt') return 'routes-txt';
  if (base === 'qa-impact-map.json') return 'impact-map';
  return null;
}

function evaluateConflictEntries(repoDir, entries, { metaRelPath = null } = {}) {
  const plans = [];
  const unresolved = [];

  for (const { xy, file } of entries) {
    // P0-2: Self-metadata file (.qa-branches/<reqId>.json) deleted on main in earlier promote & rewritten on re-release
    if (metaRelPath && file.replaceAll('\\', '/') === metaRelPath.replaceAll('\\', '/')) {
      plans.push({ file, kind: 'branch-meta', action: 'delete' });
      continue;
    }
    const kind = classifyWhitelistFile(file);
    if (!kind) {
      unresolved.push({
        file,
        xy,
        kind: 'code_or_unmanaged',
        reason: 'NON_WHITELIST_FILE',
        hunks: extractConflictHunks(path.join(repoDir, file)),
      });
      continue;
    }
    if (xy !== 'UU' && xy !== 'AA') {
      unresolved.push({
        file,
        xy,
        kind,
        reason: `UNSUPPORTED_CONFLICT_TYPE_${xy}`,
        hunks: extractConflictHunks(path.join(repoDir, file)),
      });
      continue;
    }

    const baseText = xy === 'AA' ? '' : readGitStage(repoDir, 1, file);
    const oursText = readGitStage(repoDir, 2, file);
    const theirsText = readGitStage(repoDir, 3, file);
    if (oursText === null || theirsText === null || (xy === 'UU' && baseText === null)) {
      unresolved.push({
        file,
        xy,
        kind,
        reason: 'MISSING_GIT_STAGE',
        hunks: extractConflictHunks(path.join(repoDir, file)),
      });
      continue;
    }

    if (kind === 'routes-txt') {
      const mergedContent = mergeRouteLines3Way(baseText, oursText, theirsText);
      plans.push({ file, kind, content: mergedContent });
      continue;
    }

    let baseObj = {};
    let oursObj;
    let theirsObj;
    try {
      if (xy === 'UU' && baseText.trim()) baseObj = JSON.parse(baseText);
      oursObj = JSON.parse(oursText);
      theirsObj = JSON.parse(theirsText);
    } catch (err) {
      unresolved.push({
        file,
        xy,
        kind,
        reason: `INVALID_JSON: ${err?.message || String(err)}`,
        hunks: extractConflictHunks(path.join(repoDir, file)),
      });
      continue;
    }

    const res =
      kind === 'app-registry'
        ? mergeAppRegistry3Way(baseObj, oursObj, theirsObj)
        : mergeImpactMap3Way(baseObj, oursObj, theirsObj);

    if (!res.ok) {
      unresolved.push({
        file,
        xy,
        kind,
        reason: res.reason || 'SAME_KEY_CONFLICT',
        conflictKeys: res.conflictKeys || [],
        hunks: extractConflictHunks(path.join(repoDir, file)),
      });
    } else {
      plans.push({ file, kind, content: res.content });
    }
  }

  return { plans, unresolved };
}

function resolveNextTagName(repoDir, reqId, headSha) {
  const baseTag = `${REQ_TAG_PREFIX}${reqId}`;
  for (let i = 1; i <= 99; i++) {
    const candidate = i === 1 ? baseTag : `${baseTag}-r${i}`;
    const fullRef = `refs/tags/${candidate}`;
    if (!refExists(repoDir, fullRef)) {
      return { tag: candidate, tagCreated: true };
    }
    const existingTarget = revParse(repoDir, `${candidate}^{commit}`);
    if (existingTarget === headSha) {
      return { tag: candidate, tagCreated: false };
    }
  }
  throw new Error(`TAG_LIMIT_EXCEEDED: too many tags for ${baseTag}`);
}

export function isAtomicUnsupportedStderr(stderr) {
  return /does not support (?:--)?atomic|atomic.*not supported|unknown option.*atomic/i.test(String(stderr || ''));
}

function pushMainAndTag(repoDir, defaultBranch, tagName) {
  const atomicRes = gitRun(
    repoDir,
    ['push', '--atomic', 'origin', `refs/heads/${defaultBranch}`, `refs/tags/${tagName}`],
    { allowFail: true },
  );
  if (atomicRes.ok) return { ok: true, atomic: true, mainPushed: true };

  // P0-4: Only fall back when the server/git genuinely lacks --atomic support (never on '(atomic push failed)')
  if (isAtomicUnsupportedStderr(atomicRes.stderr)) {
    const mainRes = gitRun(repoDir, ['push', 'origin', `refs/heads/${defaultBranch}`], { allowFail: true });
    if (!mainRes.ok) return { ok: false, mainPushed: false, stderr: mainRes.stderr };
    const tagRes = gitRun(repoDir, ['push', 'origin', `refs/tags/${tagName}`], { allowFail: true });
    if (!tagRes.ok) return { ok: false, mainPushed: true, stderr: tagRes.stderr };
    return { ok: true, atomic: false, mainPushed: true };
  }
  return { ok: false, mainPushed: false, stderr: atomicRes.stderr || atomicRes.stdout };
}

// ============================================================================
// Suite Lifecycle Commands
// ============================================================================

export async function suiteStatus({ suiteRepo, qaHome, userHome } = {}) {
  const { repoDir, defaultBranch, source } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  const { branch, detached } = getCurrentBranch(repoDir);
  const inProgressOp = getInProgressGitOp(repoDir);
  const dirtyFiles = getPorcelainLines(repoDir);
  const hasOrigin = hasRemoteOrigin(repoDir);
  const ab =
    branch && hasOrigin
      ? getAheadBehind(repoDir, `refs/heads/${branch}`, `refs/remotes/origin/${defaultBranch}`)
      : { ahead: 0, behind: 0 };

  return {
    ok: true,
    repoDir,
    configSource: source,
    branch,
    detached,
    defaultBranch,
    inProgressOp,
    clean: dirtyFiles.length === 0,
    dirtyFiles,
    hasOrigin,
    ahead: ab.ahead,
    behind: ab.behind,
    qaBranches: listQaBranches(repoDir),
    commit: revParse(repoDir, 'HEAD'),
  };
}

async function writeOrRefreshBranchMeta(
  repoDir,
  validReq,
  targetBranch,
  { sourceRepo, sourceBranch, sourceCommit, sourceBaseCommit, sourceCwd },
) {
  const detected = sourceCwd ? detectSourceContext(sourceCwd) : null;
  const effectiveSourceRepo = sourceRepo || detected?.sourceRepo || null;
  const effectiveSourceBranch = sourceBranch || detected?.sourceBranch || null;
  const effectiveSourceCommit = sourceCommit || detected?.sourceCommit || null;
  const effectiveSourceBase = sourceBaseCommit || detected?.sourceBaseCommit || null;
  if (!effectiveSourceRepo && !effectiveSourceBranch) {
    return { metaPath: null, metaData: null };
  }

  const metaDir = path.join(repoDir, QA_BRANCH_META_DIR);
  await fs.mkdir(metaDir, { recursive: true });
  const metaPath = path.join(metaDir, `${validReq}.json`);
  let existing = null;
  if (fsSync.existsSync(metaPath)) {
    try {
      existing = JSON.parse(await fs.readFile(metaPath, 'utf8'));
    } catch {
      existing = null;
    }
  }
  const nowIso = new Date().toISOString();
  const metaData = {
    schemaVersion: 1,
    reqId: validReq,
    qaBranch: targetBranch,
    sourceRepo: effectiveSourceRepo || existing?.sourceRepo || null,
    sourceBranch: effectiveSourceBranch || existing?.sourceBranch || null,
    sourceCommit: effectiveSourceCommit || existing?.sourceCommit || null,
    // Preserve original immutable baseCommit & createdAt when refreshing on same branch
    sourceBaseCommit: existing?.sourceBaseCommit || effectiveSourceBase || null,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await fs.writeFile(metaPath, `${JSON.stringify(metaData, null, 2)}\n`, 'utf8');
  return { metaPath, metaData };
}

export async function suiteStart({
  reqId,
  suiteRepo,
  noFetch = false,
  sourceRepo = null,
  sourceBranch = null,
  sourceCommit = null,
  sourceBaseCommit = null,
  sourceCwd = null,
  qaHome,
  userHome,
} = {}) {
  const validReq = assertValidReqId(reqId);
  const { repoDir, defaultBranch } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  assertNoInProgressOp(repoDir);

  const targetBranch = `${QA_BRANCH_PREFIX}${validReq}`;
  const { branch: currentBranch, detached } = getCurrentBranch(repoDir);
  const dirtyFiles = getPorcelainLines(repoDir);

  // P0-3: If already on qa/<reqId>, allow in-place resume even with dirty worktree & refresh sourceCommit
  if (!detached && currentBranch === targetBranch) {
    fetchOrigin(repoDir, { noFetch });
    const { metaPath, metaData } = await writeOrRefreshBranchMeta(repoDir, validReq, targetBranch, {
      sourceRepo,
      sourceBranch,
      sourceCommit,
      sourceBaseCommit,
      sourceCwd,
    });
    return {
      ok: true,
      action: 'resumed',
      reqId: validReq,
      branch: targetBranch,
      baseRef: `refs/heads/${targetBranch}`,
      clean: getPorcelainLines(repoDir).length === 0,
      metaFile: metaPath ? path.relative(repoDir, metaPath).replaceAll('\\', '/') : null,
      meta: metaData,
      commit: revParse(repoDir, 'HEAD'),
    };
  }

  if (dirtyFiles.length > 0) {
    throw new Error(
      `DIRTY_WORKTREE: 当前分支 ${currentBranch || 'DETACHED'} 存在未提交改动，禁止切换到 ${targetBranch}。请先提交或清理工作区。`,
    );
  }

  const fetched = fetchOrigin(repoDir, { noFetch });
  const localRef = `refs/heads/${targetBranch}`;
  const remoteRef = `refs/remotes/origin/${targetBranch}`;
  const originBase = `refs/remotes/origin/${defaultBranch}`;
  const localBase = `refs/heads/${defaultBranch}`;

  let action;
  let baseRef;
  if (refExists(repoDir, localRef)) {
    gitRun(repoDir, ['checkout', targetBranch]);
    if (fetched && refExists(repoDir, remoteRef)) {
      gitRun(repoDir, ['merge', '--ff-only', remoteRef], { allowFail: true });
    }
    action = 'resumed';
    baseRef = localRef;
  } else if (refExists(repoDir, remoteRef)) {
    gitRun(repoDir, ['checkout', '-b', targetBranch, '--track', remoteRef]);
    action = 'resumed';
    baseRef = remoteRef;
  } else {
    baseRef = refExists(repoDir, originBase) ? originBase : localBase;
    if (!refExists(repoDir, baseRef)) {
      throw new Error(`MISSING_BASE_BRANCH: cannot find ${originBase} or ${localBase}`);
    }
    gitRun(repoDir, ['checkout', '-b', targetBranch, baseRef]);
    action = 'created';
  }

  const { metaPath, metaData } = await writeOrRefreshBranchMeta(repoDir, validReq, targetBranch, {
    sourceRepo,
    sourceBranch,
    sourceCommit,
    sourceBaseCommit,
    sourceCwd,
  });

  return {
    ok: true,
    action,
    reqId: validReq,
    branch: targetBranch,
    baseRef,
    clean: getPorcelainLines(repoDir).length === 0,
    metaFile: metaPath ? path.relative(repoDir, metaPath).replaceAll('\\', '/') : null,
    meta: metaData,
    commit: revParse(repoDir, 'HEAD'),
  };
}

export async function suiteSave({
  reqId = null,
  message = null,
  noPush = false,
  suiteRepo,
  qaHome,
  userHome,
} = {}) {
  const { repoDir, defaultBranch } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  assertNoInProgressOp(repoDir);

  const { branch: currentBranch, detached } = getCurrentBranch(repoDir);
  if (detached || !currentBranch) {
    throw new Error('DETACHED_HEAD: 当前处于游离 HEAD，请先切到 qa/<reqId> 分支再保存。');
  }
  if (currentBranch === defaultBranch || !currentBranch.startsWith(QA_BRANCH_PREFIX)) {
    throw new Error(
      `SAVE_REQUIRES_QA_BRANCH: suite save 只能在 ${QA_BRANCH_PREFIX}* 需求分支执行（当前分支为 ${currentBranch}），严禁直接向 ${defaultBranch} 提交未上线改动。`,
    );
  }
  const derivedReq = reqId ? assertValidReqId(reqId) : currentBranch.slice(QA_BRANCH_PREFIX.length);
  const dirtyFiles = getPorcelainLines(repoDir);
  let committed = false;
  if (dirtyFiles.length > 0) {
    gitRun(repoDir, ['add', '-A']);
    if (getPorcelainLines(repoDir).length > 0) {
      gitRun(repoDir, ['commit', '-m', message || `feat(qa): save ${derivedReq} test updates`]);
      committed = true;
    }
  }

  let pushed = false;
  if (!noPush && hasRemoteOrigin(repoDir)) {
    gitRun(repoDir, ['push', '-u', 'origin', `refs/heads/${currentBranch}`]);
    pushed = true;
  }

  return {
    ok: true,
    reqId: derivedReq,
    branch: currentBranch,
    committed,
    pushed,
    commit: revParse(repoDir, 'HEAD'),
  };
}

export async function suitePromote({
  reqId = null,
  branch = null,
  sourceRef = null,
  autoCommit = false,
  noPush = false,
  noFetch = false,
  deleteBranch = false,
  keepConflict = false,
  suiteRepo,
  qaHome,
  userHome,
} = {}) {
  const { repoDir, defaultBranch } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  assertNoInProgressOp(repoDir);

  const { branch: currentBranch, detached } = getCurrentBranch(repoDir);
  const returnBranch = !detached && currentBranch ? currentBranch : defaultBranch;

  let sourceBranch = null;
  let effectiveReqId = null;
  let mergeSourceRef = null;

  if (sourceRef) {
    mergeSourceRef = sourceRef;
    const stripped = sourceRef
      .replace(/^refs\/remotes\/origin\//, '')
      .replace(/^refs\/heads\//, '');
    sourceBranch = stripped;
    effectiveReqId = reqId
      ? assertValidReqId(reqId)
      : stripped.startsWith(QA_BRANCH_PREFIX)
        ? assertValidReqId(stripped.slice(QA_BRANCH_PREFIX.length))
        : assertValidReqId(stripped.replace(/[^a-zA-Z0-9._-]/g, '-'));
  } else if (branch) {
    sourceBranch = String(branch).trim();
    effectiveReqId = reqId
      ? assertValidReqId(reqId)
      : sourceBranch.startsWith(QA_BRANCH_PREFIX)
        ? assertValidReqId(sourceBranch.slice(QA_BRANCH_PREFIX.length))
        : assertValidReqId(sourceBranch.replace(/[^a-zA-Z0-9._-]/g, '-'));
    mergeSourceRef = `refs/heads/${sourceBranch}`;
  } else if (reqId) {
    effectiveReqId = assertValidReqId(reqId);
    sourceBranch = `${QA_BRANCH_PREFIX}${effectiveReqId}`;
    mergeSourceRef = refExists(repoDir, `refs/heads/${sourceBranch}`)
      ? `refs/heads/${sourceBranch}`
      : `refs/remotes/origin/${sourceBranch}`;
  } else {
    if (detached || !currentBranch) {
      throw new Error('DETACHED_HEAD: 当前处于游离 HEAD，请显式传入 --req <reqId> 或 --branch <name>。');
    }
    sourceBranch = currentBranch;
    if (sourceBranch === defaultBranch) {
      throw new Error(`CANNOT_PROMOTE_DEFAULT_BRANCH: 当前已在 ${defaultBranch} 分支，无需 promote。`);
    }
    effectiveReqId = sourceBranch.startsWith(QA_BRANCH_PREFIX)
      ? assertValidReqId(sourceBranch.slice(QA_BRANCH_PREFIX.length))
      : assertValidReqId(sourceBranch.replace(/[^a-zA-Z0-9._-]/g, '-'));
    mergeSourceRef = `refs/heads/${sourceBranch}`;
  }

  if (sourceBranch === defaultBranch) {
    throw new Error(`CANNOT_PROMOTE_DEFAULT_BRANCH: 禁止把 ${defaultBranch} 合并到自身。`);
  }

  const hasOrigin = hasRemoteOrigin(repoDir);
  if (!hasOrigin && !noPush) {
    throw new Error('NO_ORIGIN_REMOTE: 仓库未配置 origin 远端，如需纯本地合流请传 --no-push。');
  }

  // Handle dirty working tree before switching to main
  const dirtyFiles = getPorcelainLines(repoDir);
  if (dirtyFiles.length > 0) {
    if (autoCommit && !detached && currentBranch === sourceBranch) {
      gitRun(repoDir, ['add', '-A']);
      if (getPorcelainLines(repoDir).length > 0) {
        gitRun(repoDir, ['commit', '-m', `feat(qa): ${effectiveReqId} test suite updates`]);
      }
    } else {
      throw new Error(
        `DIRTY_WORKTREE: 当前工作区有未提交改动（${dirtyFiles.length} 项），请先提交或加 --auto-commit。`,
      );
    }
  }

  fetchOrigin(repoDir, { noFetch });

  if (!refExists(repoDir, mergeSourceRef)) {
    throw new Error(`MISSING_SOURCE_REF: 找不到待合入的分支或远端引用 ${mergeSourceRef}`);
  }

  // Switch to defaultBranch and fast-forward to origin/<defaultBranch>
  if (currentBranch !== defaultBranch) {
    gitRun(repoDir, ['checkout', defaultBranch]);
  }
  const originMainRef = `refs/remotes/origin/${defaultBranch}`;
  if (hasOrigin && refExists(repoDir, originMainRef)) {
    const ffRes = gitRun(repoDir, ['merge', '--ff-only', originMainRef], { allowFail: true });
    if (!ffRes.ok) {
      if (returnBranch !== defaultBranch && refExists(repoDir, `refs/heads/${returnBranch}`)) {
        gitRun(repoDir, ['checkout', returnBranch], { allowFail: true });
      }
      throw new Error(
        `MAIN_DIVERGED: 本地 ${defaultBranch} 与 ${originMainRef} 分叉，已停止合并（绝不强推）。请先同步本地 ${defaultBranch}。`,
      );
    }
  }

  const prevMainSha = revParse(repoDir, 'HEAD');
  const metaRelPath = `${QA_BRANCH_META_DIR}/${effectiveReqId}.json`;

  // C-02: merge --no-ff --no-commit so .qa-branches/<reqId>.json cleanup happens atomically inside the same merge commit
  const mergeMsg = `merge(qa): promote ${effectiveReqId} into ${defaultBranch}`;
  const mergeRes = gitRun(repoDir, ['merge', '--no-ff', '--no-commit', mergeSourceRef], { allowFail: true });
  const autoResolvedFiles = [];

  if (!mergeRes.ok) {
    const entries = listUnmergedEntries(repoDir);
    if (entries.length === 0) {
      gitRun(repoDir, ['merge', '--abort'], { allowFail: true });
      if (returnBranch !== defaultBranch && refExists(repoDir, `refs/heads/${returnBranch}`)) {
        gitRun(repoDir, ['checkout', returnBranch], { allowFail: true });
      }
      throw new Error(`GIT_MERGE_FAILED: ${mergeRes.stderr || mergeRes.stdout}`);
    }

    const { plans, unresolved } = evaluateConflictEntries(repoDir, entries, { metaRelPath });
    if (unresolved.length > 0) {
      if (!keepConflict) {
        gitRun(repoDir, ['merge', '--abort'], { allowFail: true });
        if (returnBranch !== defaultBranch && refExists(repoDir, `refs/heads/${returnBranch}`)) {
          gitRun(repoDir, ['checkout', returnBranch], { allowFail: true });
        }
      }
      throw new MergeConflictError(
        `MERGE_CONFLICT: 合入 ${sourceBranch} → ${defaultBranch} 存在 ${unresolved.length} 个不可自动合并的冲突文件。`,
        {
          status: 'MERGE_CONFLICT',
          aborted: !keepConflict,
          sourceBranch,
          targetBranch: defaultBranch,
          autoResolvableFiles: plans.map((p) => p.file),
          conflictedFiles: unresolved,
          nextActions: [
            keepConflict
              ? '当前冲突现场已保留，请人工或 AI 解决冲突文件后运行 verify-spec / check-coverage，再 git add + git commit。'
              : `已自动执行 git merge --abort 保护 ${defaultBranch} 干净；可带 --keep-conflict 重试并在合并后跑 verify-spec + check-coverage。`,
          ],
        },
      );
    }

    // Two-phase write: all conflicted files passed 3-way check cleanly
    try {
      for (const p of plans) {
        if (p.action === 'delete') {
          gitRun(repoDir, ['rm', '-f', '--ignore-unmatch', p.file]);
          continue;
        }
        const abs = path.join(repoDir, p.file);
        await fs.mkdir(path.dirname(abs), { recursive: true });
        await fs.writeFile(abs, p.content, 'utf8');
        gitRun(repoDir, ['add', p.file]);
        autoResolvedFiles.push(p.file);
      }
      const leftover = listUnmergedEntries(repoDir);
      if (leftover.length > 0) {
        throw new Error(`UNRESOLVED_REMAINING: ${leftover.map((x) => x.file).join(', ')}`);
      }
    } catch (err) {
      gitRun(repoDir, ['merge', '--abort'], { allowFail: true });
      if (returnBranch !== defaultBranch && refExists(repoDir, `refs/heads/${returnBranch}`)) {
        gitRun(repoDir, ['checkout', returnBranch], { allowFail: true });
      }
      throw err;
    }
  }

  // P1-1: Wrap finalization (rm meta, commit, tag) in atomic rollback guard so main never stays half-merged
  let newMainSha = null;
  let tag = null;
  let tagCreated = false;
  try {
    if (fsSync.existsSync(path.join(repoDir, metaRelPath))) {
      gitRun(repoDir, ['rm', '-f', '--ignore-unmatch', metaRelPath], { allowFail: true });
    }
    const mergeInProgress = getInProgressGitOp(repoDir) === 'merge';
    const stagedDiff = !gitRun(repoDir, ['diff', '--cached', '--quiet'], { allowFail: true }).ok;
    if (mergeInProgress || stagedDiff) {
      gitRun(repoDir, ['commit', '-m', mergeMsg]);
    }
    newMainSha = revParse(repoDir, 'HEAD');
    const tagInfo = resolveNextTagName(repoDir, effectiveReqId, newMainSha);
    tag = tagInfo.tag;
    tagCreated = tagInfo.tagCreated;
    if (tagCreated) {
      gitRun(repoDir, ['tag', '-a', tag, '-m', `Promote QA suite for ${effectiveReqId}`]);
    }
  } catch (err) {
    if (getInProgressGitOp(repoDir) === 'merge') {
      gitRun(repoDir, ['merge', '--abort'], { allowFail: true });
    } else if (prevMainSha) {
      gitRun(repoDir, ['reset', '--hard', prevMainSha], { allowFail: true });
    }
    if (tag && tagCreated) {
      gitRun(repoDir, ['tag', '-d', tag], { allowFail: true });
    }
    if (returnBranch !== defaultBranch && refExists(repoDir, `refs/heads/${returnBranch}`)) {
      gitRun(repoDir, ['checkout', returnBranch], { allowFail: true });
    }
    throw err;
  }

  let pushed = false;
  if (!noPush && hasOrigin) {
    const pushRes = pushMainAndTag(repoDir, defaultBranch, tag);
    if (!pushRes.ok) {
      if (pushRes.mainPushed) {
        throw new Error(
          `TAG_PUSH_FAILED: ${defaultBranch} 已推送至远端，但 Tag ${tag} 推送失败（未回滚本地 ${defaultBranch}）。详情: ${pushRes.stderr.trim()}`,
        );
      }
      // P0-2: Atomic local rollback so developer never gets stuck in MAIN_DIVERGED
      gitRun(repoDir, ['reset', '--hard', prevMainSha], { allowFail: true });
      if (tagCreated) {
        gitRun(repoDir, ['tag', '-d', tag], { allowFail: true });
      }
      if (returnBranch !== defaultBranch && refExists(repoDir, `refs/heads/${returnBranch}`)) {
        gitRun(repoDir, ['checkout', returnBranch], { allowFail: true });
      }
      throw new Error(
        `PUSH_REJECTED_REMOTE_AHEAD: 远端 ${defaultBranch} 有并发新提交，已自动回滚本地 ${defaultBranch} 与临时 Tag ${tag}（可安全重试 promote）。详情: ${pushRes.stderr.trim()}`,
      );
    }
    pushed = true;
  }

  let deletedBranch = false;
  if (deleteBranch && refExists(repoDir, `refs/heads/${sourceBranch}`)) {
    const delRes = gitRun(repoDir, ['branch', '-d', sourceBranch], { allowFail: true });
    deletedBranch = delRes.ok;
  }

  return {
    ok: true,
    promoted: true,
    reqId: effectiveReqId,
    sourceBranch,
    targetBranch: defaultBranch,
    branch: defaultBranch,
    tag,
    tagCreated,
    autoResolvedFiles,
    pushed,
    deletedBranch,
    commit: newMainSha,
  };
}

export async function suitePrepareProd({
  reqId = null,
  autoMerge = false,
  autoCommit = false,
  noPush = false,
  noFetch = false,
  keepConflict = false,
  suiteRepo,
  qaHome,
  userHome,
} = {}) {
  const { repoDir, defaultBranch } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  assertNoInProgressOp(repoDir);

  const { branch: currentBranch, detached } = getCurrentBranch(repoDir);
  if (detached || !currentBranch) {
    throw new Error('DETACHED_HEAD: 生产回归禁止在游离 HEAD 执行，请先切换到 main 分支。');
  }

  // Case 1: Already on main branch (and no explicit reqId to promote)
  if (currentBranch === defaultBranch && !reqId) {
    const dirtyFiles = getPorcelainLines(repoDir);
    if (dirtyFiles.length > 0) {
      throw new Error(
        `DIRTY_MAIN_WORKTREE: ${defaultBranch} 分支存在未提交本地修改（${dirtyFiles.length} 项），禁止直接执行生产回归。`,
      );
    }
    const hasOrigin = hasRemoteOrigin(repoDir);
    if (hasOrigin && !noFetch) {
      fetchOrigin(repoDir, { noFetch: false });
      const originMainRef = `refs/remotes/origin/${defaultBranch}`;
      if (refExists(repoDir, originMainRef)) {
        const ffRes = gitRun(repoDir, ['merge', '--ff-only', originMainRef], { allowFail: true });
        if (!ffRes.ok) {
          throw new Error(
            `MAIN_DIVERGED: 本地 ${defaultBranch} 与 ${originMainRef} 分叉，禁止以分叉状态运行生产回归。`,
          );
        }
      }
    }
    const ab = hasOrigin
      ? getAheadBehind(repoDir, `refs/heads/${defaultBranch}`, `refs/remotes/origin/${defaultBranch}`)
      : { ahead: 0, behind: 0 };
    return {
      ok: true,
      readyForProd: true,
      promoted: false,
      branch: defaultBranch,
      ahead: ab.ahead,
      aheadWarning: ab.ahead > 0 ? `本地 ${defaultBranch} 领先 origin/${defaultBranch} ${ab.ahead} 个未推送提交` : null,
      commit: revParse(repoDir, 'HEAD'),
    };
  }

  // Case 2: On a requirement branch (or explicit reqId requested)
  if (!autoMerge) {
    throw new Error(
      `PROD_REQUIRES_MAIN_BRANCH: 当前处于分支 ${currentBranch}，生产回归必须运行 ${defaultBranch} 分支用例。若需求已上线请加 --auto-merge 自动合入 ${defaultBranch}，否则请先切回 ${defaultBranch}。`,
    );
  }

  const promoted = await suitePromote({
    reqId,
    autoCommit,
    noPush,
    noFetch,
    keepConflict,
    suiteRepo: repoDir,
    qaHome,
    userHome,
  });

  return {
    ok: true,
    readyForProd: true,
    promoted: true,
    branch: defaultBranch,
    sourceBranch: promoted.sourceBranch,
    tag: promoted.tag,
    autoResolvedFiles: promoted.autoResolvedFiles,
    pushed: promoted.pushed,
    commit: promoted.commit,
  };
}

// ============================================================================
// Reconciler (AC-09 + C-01 / C-02): Auto-merge released qa/* branches into main
// ============================================================================

export function filterMergedPrsForBranch(prs, meta) {
  if (!Array.isArray(prs) || prs.length === 0) return [];
  const floorMs = Date.parse(meta?.createdAt || meta?.updatedAt || '') || 0;
  return prs.filter((pr) => {
    const base = String(pr?.baseRefName || '').trim();
    if (base !== 'main' && base !== 'master') return false;
    if (floorMs > 0) {
      const mergedMs = Date.parse(pr?.mergedAt || '');
      if (!Number.isFinite(mergedMs) || mergedMs < floorMs - 60_000) return false;
    }
    return true;
  });
}

function defaultCheckSourceMerged(meta, { sourceRepoRoot = null, repoDir = null } = {}) {
  if (!meta || !meta.sourceBranch) {
    return { merged: false, reason: 'NO_SOURCE_METADATA' };
  }
  const srcBranch = String(meta.sourceBranch).trim();
  // C-01 / P0-3 Fail-Closed: never treat main/master itself as a merged feature branch
  if (srcBranch === 'main' || srcBranch === 'master') {
    return { merged: false, reason: 'SOURCE_IS_DEFAULT_BRANCH' };
  }

  // 1. Check local sibling business repo if available
  const repoShortName = meta.sourceRepo ? String(meta.sourceRepo).split('/').pop() : null;
  const searchDirs = [];
  if (meta.sourceRepoDir && isGitRepoDir(meta.sourceRepoDir)) searchDirs.push(meta.sourceRepoDir);
  if (sourceRepoRoot && repoShortName) {
    const p = path.join(path.resolve(sourceRepoRoot), repoShortName);
    if (isGitRepoDir(p)) searchDirs.push(p);
  }
  if (repoDir && repoShortName) {
    const sibling = path.join(path.dirname(path.resolve(repoDir)), repoShortName);
    if (isGitRepoDir(sibling)) searchDirs.push(sibling);
  }

  for (const bizDir of searchDirs) {
    if (hasRemoteOrigin(bizDir)) {
      gitRun(bizDir, ['fetch', 'origin', '--prune'], { allowFail: true });
    }
    const mainRef = refExists(bizDir, 'refs/remotes/origin/main')
      ? 'refs/remotes/origin/main'
      : refExists(bizDir, 'refs/remotes/origin/master')
        ? 'refs/remotes/origin/master'
        : refExists(bizDir, 'refs/heads/main')
          ? 'refs/heads/main'
          : refExists(bizDir, 'refs/heads/master')
            ? 'refs/heads/master'
            : null;
    if (!mainRef) continue;
    const mainHeadSha = revParse(bizDir, mainRef);

    // P0-3 Fail-Closed: require a non-empty sourceBaseCommit so 0-commit branches can never falsely pass
    if (!meta.sourceBaseCommit) {
      continue;
    }

    // C-01 / P0-3: ONLY allow is-ancestor when sourceCommit exists AND differs from sourceBaseCommit
    if (meta.sourceCommit && meta.sourceCommit !== meta.sourceBaseCommit) {
      const anc = gitRun(bizDir, ['merge-base', '--is-ancestor', meta.sourceCommit, mainRef], { allowFail: true });
      if (anc.ok) {
        return { merged: true, method: 'local-is-ancestor', mainRef };
      }
    }
    // Live tip check: reject if tipSha === mainHeadSha (which happens on a 0-commit rebase onto main)
    const tipRef = refExists(bizDir, `refs/remotes/origin/${srcBranch}`)
      ? `refs/remotes/origin/${srcBranch}`
      : refExists(bizDir, `refs/heads/${srcBranch}`)
        ? `refs/heads/${srcBranch}`
        : null;
    if (tipRef) {
      const tipSha = revParse(bizDir, tipRef);
      if (tipSha && tipSha !== meta.sourceBaseCommit && tipSha !== mainHeadSha) {
        const anc = gitRun(bizDir, ['merge-base', '--is-ancestor', tipSha, mainRef], { allowFail: true });
        if (anc.ok) {
          return { merged: true, method: 'local-branch-tip-ancestor', mainRef };
        }
      }
    }
  }

  // 2. GitHub PR check (handles Squash & Rebase Merge cleanly, filtering baseRefName & mergedAt, C-01 / P0-3)
  if (meta.sourceRepo && String(meta.sourceRepo).includes('/')) {
    const ghRes = spawnSync(
      'gh',
      [
        'pr',
        'list',
        '--repo',
        meta.sourceRepo,
        '--head',
        srcBranch,
        '--state',
        'merged',
        '--json',
        'number,mergedAt,baseRefName',
      ],
      { encoding: 'utf8', env: buildGitEnv() },
    );
    if (ghRes.status === 0 && ghRes.stdout) {
      try {
        const prs = filterMergedPrsForBranch(JSON.parse(ghRes.stdout), meta);
        if (prs.length > 0) {
          return { merged: true, method: 'gh-pr-merged', prNumber: prs[0].number };
        }
      } catch {
        // fail-closed
      }
    }
  }

  // C-01 Fail-Closed: deleted remote branch or uncertain probe NEVER counts as merged
  return { merged: false, reason: 'NOT_MERGED_OR_UNCERTAIN' };
}

export async function suiteReconcile({
  suiteRepo,
  sourceRepoRoot = null,
  dryRun = false,
  noPush = false,
  noFetch = false,
  checkSourceMerged = null,
  qaHome,
  userHome,
} = {}) {
  const { repoDir, defaultBranch } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  assertNoInProgressOp(repoDir);

  const dirtyFiles = getPorcelainLines(repoDir);
  if (dirtyFiles.length > 0) {
    throw new Error(`DIRTY_WORKTREE: reconcile 前工作区必须干净（当前有 ${dirtyFiles.length} 项未提交改动）。`);
  }

  const { branch: origBranch, detached } = getCurrentBranch(repoDir);
  const hasOrigin = hasRemoteOrigin(repoDir);
  fetchOrigin(repoDir, { noFetch });

  const baseTargetRef =
    hasOrigin && refExists(repoDir, `refs/remotes/origin/${defaultBranch}`)
      ? `refs/remotes/origin/${defaultBranch}`
      : `refs/heads/${defaultBranch}`;

  // Collect unmerged remote origin/qa/* and local qa/* branches (remote takes precedence if present)
  const candidates = new Map();
  if (hasOrigin) {
    const r = gitRun(
      repoDir,
      ['for-each-ref', '--no-merged', baseTargetRef, '--format=%(refname)', `refs/remotes/origin/${QA_BRANCH_PREFIX}*`],
      { allowFail: true },
    );
    for (const fullRef of r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
      const short = fullRef.replace(/^refs\/remotes\/origin\//, '');
      candidates.set(short, fullRef);
    }
  }
  const loc = gitRun(
    repoDir,
    ['for-each-ref', '--no-merged', baseTargetRef, '--format=%(refname)', `refs/heads/${QA_BRANCH_PREFIX}*`],
    { allowFail: true },
  );
  for (const fullRef of loc.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    const short = fullRef.replace(/^refs\/heads\//, '');
    if (!candidates.has(short)) {
      candidates.set(short, fullRef);
    }
  }

  const promoted = [];
  const pending = [];
  const conflicts = [];
  const untracked = [];
  const errors = [];

  const checker =
    typeof checkSourceMerged === 'function'
      ? checkSourceMerged
      : (meta) => defaultCheckSourceMerged(meta, { sourceRepoRoot, repoDir });

  for (const [branchName, fullRef] of [...candidates.entries()].sort()) {
    const reqId = branchName.slice(QA_BRANCH_PREFIX.length);
    const metaRaw = gitRun(repoDir, ['show', `${fullRef}:${QA_BRANCH_META_DIR}/${reqId}.json`], { allowFail: true });
    if (!metaRaw.ok) {
      untracked.push({ branch: branchName, ref: fullRef, reason: 'MISSING_BRANCH_META' });
      continue;
    }
    let meta;
    try {
      meta = JSON.parse(metaRaw.stdout);
    } catch {
      untracked.push({ branch: branchName, ref: fullRef, reason: 'INVALID_BRANCH_META_JSON' });
      continue;
    }

    const probe = await checker(meta);
    if (!probe || !probe.merged) {
      pending.push({
        reqId,
        branch: branchName,
        sourceRepo: meta.sourceRepo || null,
        sourceBranch: meta.sourceBranch || null,
        reason: probe?.reason || 'NOT_MERGED',
      });
      continue;
    }

    if (dryRun) {
      promoted.push({
        reqId,
        branch: branchName,
        ref: fullRef,
        dryRun: true,
        probeMethod: probe.method || 'custom',
      });
      continue;
    }

    try {
      const res = await suitePromote({
        reqId,
        sourceRef: fullRef,
        noPush,
        noFetch: true,
        keepConflict: false,
        suiteRepo: repoDir,
        qaHome,
        userHome,
      });
      promoted.push({
        reqId,
        branch: branchName,
        tag: res.tag,
        commit: res.commit,
        autoResolvedFiles: res.autoResolvedFiles,
        pushed: res.pushed,
        probeMethod: probe.method || 'custom',
      });
    } catch (err) {
      if (err instanceof MergeConflictError) {
        conflicts.push({
          reqId,
          branch: branchName,
          conflictedFiles: err.details?.conflictedFiles || [],
          message: err.message,
        });
      } else {
        errors.push({ reqId, branch: branchName, error: err?.message || String(err) });
      }
    }
  }

  // Restore original branch if needed (unless we were already on main or detached)
  if (!detached && origBranch && getCurrentBranch(repoDir).branch !== origBranch && refExists(repoDir, `refs/heads/${origBranch}`)) {
    gitRun(repoDir, ['checkout', origBranch], { allowFail: true });
  }

  return {
    ok: conflicts.length === 0 && errors.length === 0,
    repoDir,
    dryRun,
    scannedCount: candidates.size,
    promoted,
    pending,
    conflicts,
    untracked,
    errors,
  };
}

// ============================================================================
// Unified Local Runner (AC-06 / P1-3 / P1-4 / P2-2)
// ============================================================================

const MODE_ARGS = Object.freeze({
  smoke: ['--grep', '@smoke'],
  core: ['--grep-invert', '@form|@full'],
  form: ['--grep', '@form'],
  full: ['--grep', '@full'],
  all: [],
});

export async function buildLocalRunPlan({
  app,
  env = 'test',
  mode = 'core',
  project = null,
  grep = null,
  grepInvert = null,
  spec = null,
  baseUrl = null,
  suiteRepo,
  qaHome,
  userHome,
} = {}) {
  if (!app) throw new Error('MISSING_ARG: --app <name> is required');
  const normEnv = String(env || 'test').trim().toLowerCase();
  if (!VALID_QA_ENVS.includes(normEnv)) {
    throw new Error(`INVALID_ENV: "${env}". Expected one of: ${VALID_QA_ENVS.join(', ')}`);
  }
  const normMode = String(mode || 'core').trim().toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(MODE_ARGS, normMode)) {
    throw new Error(`INVALID_MODE: "${mode}". Expected one of: ${Object.keys(MODE_ARGS).join(', ')}`);
  }

  const { repoDir, defaultBranch } = await resolveSuiteRepoPath({ explicitPath: suiteRepo, qaHome, userHome });
  const registryPath = path.join(repoDir, 'app-registry.json');
  if (!fsSync.existsSync(registryPath)) {
    throw new Error(`MISSING_APP_REGISTRY: ${registryPath}`);
  }
  const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
  const appSpec = registry?.apps?.[app];
  if (!appSpec) {
    throw new Error(`UNKNOWN_APP: "${app}" not found in ${registryPath}`);
  }

  const resolvedBaseUrl = baseUrl || appSpec?.environments?.[normEnv] || null;
  if (!resolvedBaseUrl) {
    throw new Error(
      `MISSING_ENV_URL: app "${app}" has no URL configured for env "${normEnv}" in app-registry.json. Pass --base-url <url> or add environments.${normEnv}.`,
    );
  }

  const isProd = normEnv === 'prod';
  const resultsFile = isProd ? 'artifacts/playwright-results.json' : `artifacts/playwright-results-${normEnv}.json`;
  const outputDir = isProd ? 'test-results' : `test-results-${normEnv}`;
  const reportDir = isProd ? 'artifacts/report' : `artifacts/report-${normEnv}`;

  const localPwCli = path.join(repoDir, 'node_modules', '@playwright', 'test', 'cli.js');
  const useNodeDirect = fsSync.existsSync(localPwCli);
  const testArgs = ['test', `--project=${project || app}`];
  if (spec) testArgs.push(String(spec));
  if (grep) {
    testArgs.push('--grep', String(grep));
    if (grepInvert) testArgs.push('--grep-invert', String(grepInvert));
  } else {
    testArgs.push(...MODE_ARGS[normMode]);
    if (grepInvert) testArgs.push('--grep-invert', String(grepInvert));
  }

  const command = useNodeDirect ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const pwArgs = useNodeDirect ? [localPwCli, ...testArgs] : ['playwright', ...testArgs];

  return {
    ok: true,
    repoDir,
    defaultBranch,
    app,
    env: normEnv,
    mode: normMode,
    baseUrl: resolvedBaseUrl,
    resultsFile,
    outputDir,
    reportDir,
    command,
    args: pwArgs,
    useNodeDirect,
    envVars: {
      LILY_QA_ENV: normEnv,
      QA_ENV: normEnv,
      QA_BASE_URL: resolvedBaseUrl,
      LILY_QA_BASE_URL: resolvedBaseUrl,
      LILY_QA_RESULTS_FILE: resultsFile,
      LILY_QA_OUTPUT_DIR: outputDir,
    },
  };
}

export async function suiteRun({
  app,
  env = 'test',
  mode = 'core',
  project = null,
  grep = null,
  grepInvert = null,
  spec = null,
  baseUrl = null,
  reqId = null,
  autoMerge = false,
  autoCommit = false,
  noPush = false,
  noFetch = false,
  keepConflict = false,
  dryRun = false,
  suiteRepo,
  sourceCwd = null,
  qaHome,
  userHome,
} = {}) {
  const plan = await buildLocalRunPlan({
    app,
    env,
    mode,
    project,
    grep,
    grepInvert,
    spec,
    baseUrl,
    suiteRepo,
    qaHome,
    userHome,
  });

  let gitPrep = null;
  if (plan.env === 'prod') {
    gitPrep = await suitePrepareProd({
      reqId,
      autoMerge,
      autoCommit,
      noPush,
      noFetch,
      keepConflict,
      suiteRepo: plan.repoDir,
      qaHome,
      userHome,
    });
  } else if (reqId) {
    gitPrep = await suiteStart({
      reqId,
      noFetch,
      sourceCwd,
      suiteRepo: plan.repoDir,
      qaHome,
      userHome,
    });
  }

  if (dryRun) {
    return {
      ...plan,
      dryRun: true,
      gitPrep,
    };
  }

  const run = spawnSync(plan.command, plan.args, {
    cwd: plan.repoDir,
    stdio: 'inherit',
    shell: !plan.useNodeDirect && process.platform === 'win32',
    env: { ...process.env, ...plan.envVars },
  });
  return {
    ok: run.status === 0,
    exitCode: typeof run.status === 'number' ? run.status : 1,
    executed: true,
    plan,
    gitPrep,
  };
}
