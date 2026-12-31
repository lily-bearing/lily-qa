import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { VALID_CASE_TYPES, validateMindmapModel } from './mindmap/schema.mjs';

export const UNIVERSAL_CASE_TYPES = VALID_CASE_TYPES;

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Token-boundary ID matcher that prevents dotted/prefixed false positives:
 * e.g., FP-01 does NOT match FP-01.T1, FP-01.T1 does NOT match FP-01.T10 or FP-01.T1.1,
 * while still matching "[FP-01.T1] title", "FP-01.T1:", or sentence-final "FP-01.T1.".
 */
export function buildIdMatcher(id) {
  return new RegExp(`(?<![A-Za-z0-9_.-])${escapeRegex(id)}(?!(?:[A-Za-z0-9_-]|\\.[A-Za-z0-9_-]))`);
}

export function normalizeRoutePath(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  let pathname = s;
  if (/^https?:\/\//i.test(s)) {
    try {
      pathname = new URL(s).pathname;
    } catch {
      pathname = s;
    }
  }
  pathname = pathname.split(/[?#]/)[0].replace(/\/{2,}/g, '/');
  if (!pathname) return '';
  if (!pathname.startsWith('/')) pathname = `/${pathname}`;
  if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
  return pathname.toLowerCase();
}

function stripCommentsPreserveStrings(src) {
  return String(src || '').replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (m, str) => (str !== undefined ? str : ''),
  );
}

/**
 * Minimal deterministic static test() title parser (zero rule stacking):
 * - Extracts ONLY executable literal test() titles ('...', "...", or non-interpolated `...`)
 * - Excludes test.skip / test.fixme so skipped/stubbed tests never receive static coverage credit
 * - Counts dynamic template titles (`...${...}...`) and delegates full expansion to `--listed` / `--results`
 */
export function extractStaticTestsFromSource(source, filePath = '<memory>') {
  const code = stripCommentsPreserveStrings(source);
  const re = /(?<![.\w$])test(?:\.(only|skip|fixme|fail|slow))?\s*\(\s*(['"`])((?:\\.|(?!\2)[\s\S])*?)\2/g;
  const tests = [];
  let dynamicCount = 0;

  for (const m of code.matchAll(re)) {
    const modifier = m[1] || '';
    const quote = m[2];
    const title = m[3];
    if (modifier === 'skip' || modifier === 'fixme') {
      continue;
    }
    if (quote === '`' && title.includes('${')) {
      dynamicCount += 1;
      continue;
    }
    tests.push({
      title,
      file: filePath,
      status: 'not_run',
    });
  }
  return { tests, dynamicCount };
}

async function collectSpecFiles(targetPath) {
  const abs = path.resolve(targetPath);
  if (!fsSync.existsSync(abs)) {
    throw new Error(`SPECS_TARGET_NOT_FOUND: ${targetPath}`);
  }
  const st = await fs.stat(abs);
  if (st.isFile()) return [abs];
  const found = [];
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (/\.spec\.(?:ts|tsx|js|mjs)$/.test(e.name)) found.push(full);
    }
  }
  await walk(abs);
  return found.sort();
}

function normalizeResultStatus(rawStatus) {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'passed' || s === 'expected' || s === 'flaky') return 'passed';
  if (s === 'skipped' || s === 'pending') return 'skipped';
  if (s === 'failed' || s === 'timedout' || s === 'interrupted' || s === 'unexpected') return 'failed';
  return 'unexecuted';
}

/**
 * Extract test instances from Playwright JSON (`--list --reporter=json` or run results).
 * IMPORTANT: In `--results` mode (`enforceExecution=true`), a test entry with empty `results: []`
 * is explicitly marked `unexecuted` (never falling back to `spec.ok`) so a `--list` manifest
 * passed by mistake to `--results` cannot fake-pass execution checks.
 */
export function extractPlaywrightTestEntries(pwJson, { enforceExecution = false } = {}) {
  const out = [];
  function walkSuite(suite, fileHint = '') {
    const curFile = suite.file || fileHint;
    for (const spec of suite.specs || []) {
      const specTitle = String(spec.title || '').trim();
      const specFile = spec.file || curFile || '';
      const specTests = Array.isArray(spec.tests) && spec.tests.length > 0 ? spec.tests : [{ results: [] }];
      for (const t of specTests) {
        let status = 'not_run';
        if (enforceExecution) {
          const results = Array.isArray(t.results) ? t.results : [];
          if (results.length === 0) {
            status = t.status ? normalizeResultStatus(t.status) : 'unexecuted';
            if (status === 'passed') status = 'unexecuted';
          } else {
            const last = results[results.length - 1] || {};
            status = normalizeResultStatus(last.status || t.status);
          }
        }
        out.push({
          title: specTitle,
          file: specFile,
          projectName: t.projectName || '',
          status,
        });
      }
    }
    for (const child of suite.suites || []) {
      walkSuite(child, curFile);
    }
  }

  if (Array.isArray(pwJson?.suites)) {
    for (const s of pwJson.suites) walkSuite(s, '');
  } else if (Array.isArray(pwJson?.tests)) {
    for (const t of pwJson.tests) {
      out.push({
        title: String(t.title || '').trim(),
        file: t.file || '',
        projectName: t.projectName || '',
        status: enforceExecution ? normalizeResultStatus(t.status) : 'not_run',
      });
    }
  }
  return out;
}

/**
 * Checks uniqueness across ALL normalized node IDs in the tree (catches both explicit duplicate IDs
 * and collisions between an explicit ID like "n_2" and an auto-generated `n_<count>` ID).
 */
function collectDuplicateNodeIds(normalizedRoot) {
  const seen = new Map();
  const duplicates = [];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    const id = String(node.id || '').trim();
    if (id) {
      const count = (seen.get(id) || 0) + 1;
      seen.set(id, count);
      if (count === 2) duplicates.push(id);
    }
    for (const ch of Array.isArray(node.children) ? node.children : []) walk(ch);
  }
  walk(normalizedRoot);
  return duplicates;
}

/**
 * Collects all leaves and all feature nodes using an ancestor stack so that:
 * - Nested features and L1 domain groups (under `--strict-types`) + L2 explicit `feature` nodes
 *   BOTH receive all leaves in their entire subtree (never leaving outer features with `leaves: []`).
 * - Each leaf records its nearest feature as `featureId`/`featureLabel`.
 */
function collectTreeStructure(root, strictTypes) {
  const leaves = [];
  const featureNodes = [];

  function walk(node, depth, ancestorFeatures) {
    const isExplicitFeature = node.nodeKind === 'feature';
    const isStrictFeature = strictTypes && depth === 1 && (node.children || []).length > 0;
    let nextAncestors = ancestorFeatures;

    if (isExplicitFeature || isStrictFeature) {
      const featObj = { id: node.id, label: node.label, explicit: isExplicitFeature, leaves: [] };
      featureNodes.push(featObj);
      nextAncestors = [...ancestorFeatures, featObj];
    }

    const kids = node.children || [];
    if (kids.length === 0 && depth > 0) {
      const nearest = nextAncestors[nextAncestors.length - 1] || null;
      const leafRec = {
        id: node.id,
        label: node.label,
        featureId: nearest?.id || null,
        featureLabel: nearest?.label || null,
        caseType: node.caseType || null,
        status: node.status || null,
        naReason: node.naReason || null,
        routes: Array.isArray(node.routes) ? node.routes : [],
      };
      leaves.push(leafRec);
      for (const anc of nextAncestors) anc.leaves.push(leafRec);
      return;
    }

    for (const ch of kids) {
      walk(ch, depth + 1, nextAncestors);
    }
  }

  walk(root, 0, []);
  return { leaves, featureNodes };
}

export async function loadRouteInventory(routesPath) {
  const abs = path.resolve(routesPath);
  if (!fsSync.existsSync(abs)) {
    throw new Error(`ROUTES_FILE_NOT_FOUND: ${routesPath}`);
  }
  const raw = await fs.readFile(abs, 'utf8');
  const ext = path.extname(abs).toLowerCase();
  const routes = [];
  const push = (val) => {
    const norm = normalizeRoutePath(val);
    if (norm && !routes.includes(norm)) routes.push(norm);
  };

  if (ext === '.json') {
    const parsed = JSON.parse(raw);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.routes) ? parsed.routes : null;
    if (!arr) {
      throw new Error(`INVALID_ROUTES_JSON: expected string[] or { routes: [...] } in ${routesPath}`);
    }
    for (const entry of arr) {
      if (typeof entry === 'string') push(entry);
      else if (entry && typeof entry === 'object') push(entry.path ?? entry.route ?? entry.url ?? '');
    }
  } else {
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      push(trimmed);
    }
  }
  return routes;
}

function mergeExecutionStatus(statuses) {
  if (!statuses || statuses.length === 0) return 'unexecuted';
  if (statuses.includes('failed')) return 'failed';
  if (statuses.includes('passed')) return 'passed';
  if (statuses.includes('skipped')) return 'skipped';
  return 'unexecuted';
}

export async function checkCoverage({
  mindmapPath,
  specsTarget = null,
  listedPath = null,
  resultsPath = null,
  routesPath = null,
  strictTypes = false,
  outPath = null,
} = {}) {
  if (!mindmapPath) {
    throw new Error('MISSING_ARG: --mindmap <qa-mindmap.json> is required');
  }
  if (!specsTarget && !listedPath && !resultsPath) {
    throw new Error('MISSING_ARG: at least one of --specs, --listed, or --results is required');
  }

  const rawMindmap =
    typeof mindmapPath === 'string'
      ? JSON.parse(await fs.readFile(path.resolve(mindmapPath), 'utf8'))
      : mindmapPath;

  const model = validateMindmapModel(rawMindmap);
  const duplicateNodeIds = collectDuplicateNodeIds(model.root);
  const { leaves, featureNodes } = collectTreeStructure(model.root, Boolean(strictTypes));

  const activeLeaves = leaves.filter((l) => l.status !== 'na');
  const naLeaves = leaves.filter((l) => l.status === 'na');
  const emptyMindmap = leaves.length === 0;

  let staticTests = [];
  let dynamicTestTitlesDetected = 0;
  if (specsTarget) {
    const specFiles = await collectSpecFiles(specsTarget);
    for (const f of specFiles) {
      const src = await fs.readFile(f, 'utf8');
      const parsed = extractStaticTestsFromSource(src, f);
      staticTests.push(...parsed.tests);
      dynamicTestTitlesDetected += parsed.dynamicCount;
    }
  }

  let listedTests = null;
  if (listedPath) {
    const rawListed =
      typeof listedPath === 'string'
        ? JSON.parse(await fs.readFile(path.resolve(listedPath), 'utf8'))
        : listedPath;
    listedTests = extractPlaywrightTestEntries(rawListed, { enforceExecution: false });
  }

  let resultTests = null;
  if (resultsPath) {
    const rawResults =
      typeof resultsPath === 'string'
        ? JSON.parse(await fs.readFile(path.resolve(resultsPath), 'utf8'))
        : resultsPath;
    resultTests = extractPlaywrightTestEntries(rawResults, { enforceExecution: true });
  }

  // Primary source precedence: results > listed > specs
  const sourceMode = resultTests ? 'results' : listedTests ? 'listed' : 'specs';
  const primaryTests = resultTests || listedTests || staticTests;

  const matchers = activeLeaves.map((leaf) => ({ leaf, re: buildIdMatcher(leaf.id) }));
  const leafMatches = new Map(activeLeaves.map((l) => [l.id, []]));
  const staticMatchedLeafIds = new Set();
  const packedMap = new Map();

  for (const t of primaryTests) {
    const hitIds = [];
    for (const { leaf, re } of matchers) {
      if (re.test(t.title)) {
        hitIds.push(leaf.id);
        leafMatches.get(leaf.id).push(t);
      }
    }
    const uniqueIds = [...new Set(hitIds)];
    if (uniqueIds.length >= 2) {
      const key = `${t.title}|${[...uniqueIds].sort().join(',')}`;
      if (!packedMap.has(key)) {
        packedMap.set(key, {
          title: t.title,
          file: t.file,
          taskIds: uniqueIds,
          source: sourceMode,
        });
      }
    }
  }

  // If --specs was also supplied alongside --results/--listed:
  // 1) track which leaf IDs exist in static source (to distinguish "written but unexecuted" from "never written")
  // 2) merge static anti-packing deduplicated by title+taskIds (ignoring relative vs absolute file path diff)
  if (specsTarget && sourceMode !== 'specs') {
    for (const st of staticTests) {
      const hitIds = [];
      for (const { leaf, re } of matchers) {
        if (re.test(st.title)) {
          hitIds.push(leaf.id);
          staticMatchedLeafIds.add(leaf.id);
        }
      }
      const uniqueIds = [...new Set(hitIds)];
      if (uniqueIds.length >= 2) {
        const key = `${st.title}|${[...uniqueIds].sort().join(',')}`;
        if (!packedMap.has(key)) {
          packedMap.set(key, {
            title: st.title,
            file: st.file,
            taskIds: uniqueIds,
            source: 'specs',
          });
        }
      }
    }
  }

  const packedTasks = [...packedMap.values()];
  const packedLeafIds = new Set(packedTasks.flatMap((p) => p.taskIds));

  const missingTasks = [];
  const phantomDone = [];
  const unexecutedTasks = [];
  const items = [];
  const coveredRouteSet = new Set();

  for (const leaf of leaves) {
    if (leaf.status === 'na') {
      for (const r of leaf.routes) {
        const norm = normalizeRoutePath(r);
        if (norm) coveredRouteSet.add(norm);
      }
      items.push({
        id: leaf.id,
        featureId: leaf.featureId,
        featureLabel: leaf.featureLabel,
        label: leaf.label,
        caseType: leaf.caseType,
        status: 'na',
        naReason: leaf.naReason,
        routes: leaf.routes,
        matchedTests: [],
        executionStatus: 'na',
        verdict: 'na',
      });
      continue;
    }

    const matched = leafMatches.get(leaf.id) || [];
    const matchedTitles = [...new Set(matched.map((m) => m.title))];
    const isPacked = packedLeafIds.has(leaf.id);
    const existsInStaticSpecs = staticMatchedLeafIds.has(leaf.id);
    const executionStatus =
      sourceMode === 'results' ? mergeExecutionStatus(matched.map((m) => m.status)) : 'not_run';

    let verdict = 'covered';
    if (matched.length === 0) {
      if (sourceMode === 'results' && existsInStaticSpecs) {
        // Test exists in source but was skipped/filtered out of run results -> unexecuted (not missing!)
        verdict = 'unexecuted';
      } else {
        verdict = 'missing';
        missingTasks.push({
          id: leaf.id,
          featureId: leaf.featureId,
          label: leaf.label,
          caseType: leaf.caseType,
          status: leaf.status,
        });
        if (leaf.status === 'done') {
          phantomDone.push({
            id: leaf.id,
            featureId: leaf.featureId,
            label: leaf.label,
          });
        }
      }
    } else if (isPacked) {
      verdict = 'packed';
    }

    if (sourceMode === 'results') {
      const hasExecuted = matched.some((m) => m.status === 'passed' || m.status === 'failed');
      if (!hasExecuted) {
        if (verdict === 'covered') verdict = 'unexecuted';
        unexecutedTasks.push({
          id: leaf.id,
          featureId: leaf.featureId,
          label: leaf.label,
          executionStatus,
          matchedTests: matchedTitles,
        });
      }
    }

    if (verdict === 'covered') {
      if (leaf.routes.length > 1) {
        // Multi-route batch leaf: prevent `.slice(0, 5)` laziness by requiring each declared route
        // to appear in at least one expanded matched test title (normalized path check).
        const normalizedTitles = matchedTitles.map((t) => t.toLowerCase());
        for (const r of leaf.routes) {
          const norm = normalizeRoutePath(r);
          if (!norm) continue;
          const matchedRoute = normalizedTitles.some(
            (title) =>
              title.includes(norm) ||
              (norm === '/' && /(?:\s\/(?:\s|$|\])|homepage|首页)/i.test(title)),
          );
          if (matchedRoute) coveredRouteSet.add(norm);
        }
      } else {
        for (const r of leaf.routes) {
          const norm = normalizeRoutePath(r);
          if (norm) coveredRouteSet.add(norm);
        }
      }
    }

    items.push({
      id: leaf.id,
      featureId: leaf.featureId,
      featureLabel: leaf.featureLabel,
      label: leaf.label,
      caseType: leaf.caseType,
      status: leaf.status,
      routes: leaf.routes,
      matchedTests: matchedTitles,
      executionStatus,
      verdict,
    });
  }

  const uncoveredRoutes = [];
  let totalInventoryRoutes = 0;
  if (routesPath) {
    const expectedRoutes = await loadRouteInventory(routesPath);
    totalInventoryRoutes = expectedRoutes.length;
    for (const r of expectedRoutes) {
      if (!coveredRouteSet.has(r)) uncoveredRoutes.push(r);
    }
  }

  const incompleteFeatureTypes = [];
  for (const feat of featureNodes) {
    const present = new Set(feat.leaves.map((l) => l.caseType).filter(Boolean));
    const missingTypes = UNIVERSAL_CASE_TYPES.filter((t) => !present.has(t));
    if (missingTypes.length > 0) {
      incompleteFeatureTypes.push({
        featureId: feat.id,
        featureLabel: feat.label,
        missingTypes,
      });
    }
  }

  const coveredLeaves = items.filter((i) => i.verdict === 'covered').length;
  const coverageRate = emptyMindmap
    ? null
    : activeLeaves.length > 0
      ? Number(((coveredLeaves / activeLeaves.length) * 100).toFixed(1))
      : 100;

  const ok =
    !emptyMindmap &&
    duplicateNodeIds.length === 0 &&
    missingTasks.length === 0 &&
    phantomDone.length === 0 &&
    packedTasks.length === 0 &&
    uncoveredRoutes.length === 0 &&
    incompleteFeatureTypes.length === 0 &&
    unexecutedTasks.length === 0;

  const report = {
    ok,
    checkedAt: new Date().toISOString(),
    mindmapTitle: model.title,
    sourceMode,
    emptyMindmap,
    dynamicTestTitlesDetected,
    summary: {
      totalLeaves: leaves.length,
      activeLeaves: activeLeaves.length,
      naLeaves: naLeaves.length,
      coveredLeaves,
      coverageRate,
      totalInventoryRoutes,
      missingCount: missingTasks.length,
      phantomDoneCount: phantomDone.length,
      packedCount: packedTasks.length,
      uncoveredRouteCount: uncoveredRoutes.length,
      incompleteFeatureCount: incompleteFeatureTypes.length,
      unexecutedCount: unexecutedTasks.length,
      duplicateNodeIdCount: duplicateNodeIds.length,
    },
    duplicateNodeIds,
    missingTasks,
    phantomDone,
    packedTasks,
    uncoveredRoutes,
    incompleteFeatureTypes,
    unexecutedTasks,
    items,
  };

  if (outPath) {
    const absOut = path.resolve(outPath);
    await fs.mkdir(path.dirname(absOut), { recursive: true });
    await fs.writeFile(absOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  return report;
}
