import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_DENY_SPEC_GLOBS, UNIVERSAL_INVARIANTS } from './constants.mjs';

const DEFAULT_TIER0_WHITELIST = Object.freeze([
  'docs/**',
  '*.md',
  '**/*.md',
  '.gitignore',
  'LICENSE',
  'CHANGELOG.md',
  'scripts/export/**',
  'scripts/export*',
  'scripts/crawl/**',
  'scripts/crawl*',
  'tests/**/*.test.*',
  '**/*.unit.test.*',
]);

const COMPLEX_PATH_SIGNALS = [
  { pattern: /(?:^|[/_.-])(?:route|router|redirect|301|404|sitemap|robots|hreflang|canonical|seo)(?:$|[/_.-])/i, reason: 'URL/路由/SEO 变更' },
  { pattern: /(?:^|[/_.-])(?:lang|locale|i18n|zh-cn|es-mx|de-de|pt-br|nav|navigation)(?:$|[/_.-])/i, reason: '多语言或导航变更' },
  { pattern: /(?:^|[/_.-])(?:search|sr\.php|seekr|filter|facet|productlist|es|elastic|elasticsearch)(?:$|[/_.-])/i, reason: '搜索/筛选/索引变更' },
  { pattern: /(?:^|[/_.-])(?:shopify|cart|checkout|price|quote|hubspot|track|tracking|gtm|ga4|cookie|ab|bucketeer)(?:$|[/_.-])/i, reason: '交易/表单/埋点/AB 合规变更' },
  { pattern: /(?:^|[/_.-])(?:preview|auth|amp|oauth|sso|token|rbac|permission|session|middleware)(?:$|[/_.-])/i, reason: '预览态或认证权限隔离变更' },
  { pattern: /(?:^|[/_.-])(?:task|import|withdraw|draft|queue|job|poll|autosave|webhook|async|publish)(?:$|[/_.-])/i, reason: '异步任务/草稿状态机/队列变更' },
  { pattern: /(?:^|[/_.-])(?:rag|sse|chat|prompt|llm|mcp|intent|lead|product_lookup|migration|migrations|schema)(?:$|[/_.-])/i, reason: 'AI 管道或数据结构迁移变更' },
];

export function globToRegExp(glob) {
  let out = '^';
  const normalized = String(glob).replaceAll('\\', '/');
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  out += '$';
  return new RegExp(out, 'i');
}

export function matchesAnyGlob(filePath, globs = []) {
  const norm = String(filePath).replaceAll('\\', '/').replace(/^\.\//, '');
  return globs.some((g) => globToRegExp(g).test(norm));
}

export function filterDeniedSpecs(files, denySpecGlobs = DEFAULT_DENY_SPEC_GLOBS) {
  const allowed = [];
  let redactedSpecCount = 0;
  for (const raw of files) {
    const norm = String(raw ?? '').trim().replaceAll('\\', '/').replace(/^\.\//, '');
    if (!norm) continue;
    if (matchesAnyGlob(norm, denySpecGlobs)) {
      redactedSpecCount += 1;
    } else {
      allowed.push(norm);
    }
  }
  return { allowed, redactedSpecCount };
}

export function inferUniversalInvariants(files) {
  const matchedIds = [];
  const refs = new Set();
  for (const inv of UNIVERSAL_INVARIANTS) {
    const hit = files.some((f) => {
      const lower = f.toLowerCase();
      return inv.keywords.some((kw) => lower.includes(kw));
    });
    if (hit) {
      matchedIds.push(inv.id);
      for (const r of inv.references) refs.add(r);
    }
  }
  if (matchedIds.length === 0 && files.length > 0) {
    matchedIds.push('inv-input-null');
    refs.add('qaskills/playwright-e2e.md');
  }
  return { suggestedInvariants: matchedIds, recommendedReferences: [...refs] };
}

/**
 * Deterministic 3-tier classification:
 * - tier0: ONLY when ALL changed files explicitly match tier0 whitelist (docs / declared offline export/crawl).
 *   Business SQL migrations and unmapped source files NEVER downgrade to tier0.
 * - complex: >3 business source files, >=2 suites, unmapped business files, or any high-risk path signal.
 * - simple: single-module small change (<=3 business files, <=1 suite, no high-risk signal).
 */
export function classifyQaTier({
  files,
  matchedSuites,
  unmappedFiles,
  explicitTier0Hits = [],
  tier0AllowGlobs = DEFAULT_TIER0_WHITELIST,
  overrideTier = 'auto',
}) {
  if (overrideTier && overrideTier !== 'auto') {
    if (!['tier0', 'simple', 'complex'].includes(overrideTier)) {
      throw new Error(`INVALID_TIER: "${overrideTier}". Expected auto|tier0|simple|complex`);
    }
    return { recommendedTier: overrideTier, tierReasons: [`用户显式指定档位: ${overrideTier}`] };
  }

  if (files.length === 0) {
    return { recommendedTier: 'simple', tierReasons: ['无改动文件，默认轻量冒烟档'] };
  }

  const tier0Set = new Set(explicitTier0Hits);
  const businessSourceFiles = [];
  for (const f of files) {
    const isSqlMigration = /\.sql$/i.test(f) && !matchesAnyGlob(f, ['scripts/export/**', 'scripts/crawl/**']);
    const isTier0Allowed = !isSqlMigration && (tier0Set.has(f) || matchesAnyGlob(f, tier0AllowGlobs));
    if (!isTier0Allowed) {
      businessSourceFiles.push(f);
    }
  }

  if (businessSourceFiles.length === 0) {
    return {
      recommendedTier: 'tier0',
      tierReasons: ['全部变更均命中显式 tier0 白名单（纯文档/离线导出脚本），无需启动浏览器'],
    };
  }

  const reasons = [];
  if (businessSourceFiles.length > 3) {
    reasons.push(`业务源码改动文件数 ${businessSourceFiles.length} > 3`);
  }
  if (matchedSuites.length >= 2) {
    reasons.push(`命中多个测试套件 (${matchedSuites.join(', ')})`);
  }
  if (unmappedFiles.length > 0) {
    reasons.push(`发现 ${unmappedFiles.length} 个未映射业务文件（可能涉及新页面/新模块）`);
  }
  for (const f of businessSourceFiles) {
    for (const sig of COMPLEX_PATH_SIGNALS) {
      if (sig.pattern.test(f) && !reasons.includes(sig.reason)) {
        reasons.push(sig.reason);
      }
    }
  }

  if (reasons.length > 0) {
    return { recommendedTier: 'complex', tierReasons: reasons };
  }

  return {
    recommendedTier: 'simple',
    tierReasons: [`单模块小改（${businessSourceFiles.length} 个业务文件，无高风险信号），走低 Token 轻量档`],
  };
}

export function getGitDiffFiles(cwd, baseRef = 'HEAD') {
  const safeRef = String(baseRef || 'HEAD').trim();
  if (!safeRef || safeRef.startsWith('-') || /\s/.test(safeRef)) {
    throw new Error(`INVALID_GIT_REF: "${baseRef}" must not start with '-' or contain whitespace`);
  }
  const trackedOut = execFileSync('git', ['diff', '--name-only', safeRef, '--'], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let untrackedOut = '';
  try {
    untrackedOut = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    untrackedOut = '';
  }
  return Array.from(
    new Set(
      `${trackedOut}\n${untrackedOut}`
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  );
}

export async function resolveImpact({
  suiteRepoDir,
  app,
  repoId,
  files = [],
  gitDiffBase = null,
  gitCwd = process.cwd(),
  denySpecGlobs = DEFAULT_DENY_SPEC_GLOBS,
  tier = 'auto',
}) {
  const registryPath = path.join(path.resolve(suiteRepoDir), 'app-registry.json');
  const registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
  const appSpec = registry.apps?.[app];
  if (!appSpec) {
    throw new Error(`UNKNOWN_APP: "${app}" not found in ${registryPath}`);
  }
  const impactMapPath = path.join(path.resolve(suiteRepoDir), appSpec.impactMap);
  const impactMap = JSON.parse(await fs.readFile(impactMapPath, 'utf8'));

  const rawFiles = files.length > 0 ? files : gitDiffBase ? getGitDiffFiles(gitCwd, gitDiffBase) : [];
  const { allowed, redactedSpecCount } = filterDeniedSpecs(rawFiles, denySpecGlobs);

  const tier0AllowGlobs = Array.from(
    new Set([...DEFAULT_TIER0_WHITELIST, ...(impactMap.tier0AllowGlobs || [])]),
  );

  const matchedSuites = new Set();
  const tags = new Set();
  const unmappedFiles = [];
  const explicitTier0HitsSet = new Set();

  for (const file of allowed) {
    let hitAny = false;
    for (const rule of impactMap.rules || []) {
      if (rule.repo && repoId && rule.repo !== repoId) continue;
      if (matchesAnyGlob(file, rule.patterns || [])) {
        hitAny = true;
        if (rule.tier === 'tier0') {
          explicitTier0HitsSet.add(file);
        } else {
          for (const s of rule.suites || []) matchedSuites.add(s);
          for (const t of rule.tags || []) tags.add(t);
        }
      }
    }
    if (!hitAny) {
      const isSqlMigration = /\.sql$/i.test(file) && !matchesAnyGlob(file, ['scripts/export/**', 'scripts/crawl/**']);
      if (!isSqlMigration && matchesAnyGlob(file, tier0AllowGlobs)) {
        explicitTier0HitsSet.add(file);
      } else {
        unmappedFiles.push(file);
      }
    }
  }
  const explicitTier0Hits = [...explicitTier0HitsSet];

  let fallbackTriggered = false;
  if (unmappedFiles.length > 0 || (matchedSuites.size === 0 && explicitTier0Hits.length < allowed.length)) {
    fallbackTriggered = true;
    for (const fb of impactMap.defaultFallback || ['smoke']) {
      matchedSuites.add(fb);
    }
  }

  const matchedSuitesList = [...matchedSuites];
  const { recommendedTier, tierReasons } = classifyQaTier({
    files: allowed,
    matchedSuites: matchedSuitesList,
    unmappedFiles,
    explicitTier0Hits,
    tier0AllowGlobs,
    overrideTier: tier,
  });

  const { suggestedInvariants, recommendedReferences } = inferUniversalInvariants(allowed);

  return {
    app,
    profile: appSpec.profile,
    repoId: repoId || null,
    totalInputFiles: rawFiles.length,
    redactedSpecCount,
    matchedSuites: matchedSuitesList,
    tags: [...tags],
    unmappedFiles,
    fallbackTriggered,
    recommendedTier,
    tierReasons,
    suggestedInvariants,
    recommendedReferences:
      recommendedTier === 'simple'
        ? recommendedReferences.slice(0, 1)
        : recommendedTier === 'tier0'
          ? []
          : recommendedReferences.slice(0, 3),
  };
}
