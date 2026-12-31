import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';

const HARD_WAIT_RE = /\b(?:waitForTimeout|sleep)\s*\(/g;
// Hard-forbidden: any .only(), describe.skip(), unconditional test.skip('title', fn), or bare test.skip()
const FORBIDDEN_ONLY_RE = /\b(?:test|describe)\.only\s*\(/g;
const FORBIDDEN_DESCRIBE_SKIP_RE = /\b(?:test\.)?describe\.skip\s*\(/g;
const FORBIDDEN_UNCONDITIONAL_TEST_SKIP_RE = /\btest\.skip\s*\(\s*(?:['"`]|\))/g;
// Conditional runtime guard inside a test body (including `if (cond) test.skip(true, reason)`) -> warning, not hard error
const CONDITIONAL_TEST_SKIP_RE = /\btest\.skip\s*\(\s*(?!['"`]|\))/g;

const BRITTLE_SELECTOR_RE = /['"`][^'"`\n]*(?:nth-child\(\d+\)|xpath=|(?<![-=])>\s*[^>'`"\n=-]+\s*(?<![-=])>\s*[^>'`"\n=-]+\s*(?<![-=])>)[^'"`\n]*['"`]/g;
const SEMANTIC_LOCATOR_RE = /\b(?:getByRole|getByLabel|getByTestId|getByText|getByPlaceholder)\s*\(/g;
const LLM_SDK_RE = /['"](?:@anthropic-ai\/sdk|openai|@google\/generative-ai)['"]/g;
const TEST_BLOCK_RE = /(?<![.\w$])test(?:\.(?:only|skip|fixme|fail|slow))?\s*\(\s*(['"`])([\s\S]*?)\1/g;

// Weak / tautology fake-green assertions
const TAUTOLOGY_PATTERNS = [
  /\bexpect\s*\(\s*true\s*\)\s*\.\s*to(?:Be|Equal)\s*\(\s*true\s*\)/g,
  /\bexpect\s*\(\s*false\s*\)\s*\.\s*to(?:Be|Equal)\s*\(\s*false\s*\)/g,
  /\bexpect\s*\(\s*true\s*\)\s*\.\s*toBeTruthy\s*\(\s*\)/g,
  /\bexpect\s*\(\s*false\s*\)\s*\.\s*toBeFalsy\s*\(\s*\)/g,
  /\bexpect\s*\(\s*(\d+)\s*\)\s*\.\s*to(?:Be|Equal)\s*\(\s*\1\s*\)/g,
  /\bexpect\s*\([^)]*\)\s*\.\s*toBeGreaterThanOrEqual\s*\(\s*0\s*\)/g,
  /\bexpect\s*\([^)]*\.status\s*\(\s*\)\s*\)\s*\.\s*toBeDefined\s*\(\s*\)/g,
];

// Async workflow signals & proper convergence signals
const ASYNC_FLOW_SIGNAL_RE = /\b(?:publishTask|importJob|task\/publish|task\/draft|task\/status|withdraw|polling|async\s+job|queue|autosave|translationJob|hubspotSync)\b|异步|发布进度|批量导入|任务状态|撤回|草稿轮询/i;
const ASYNC_CONVERGENCE_RE = /\bexpect\s*\.\s*poll\s*\(|\btoPass\s*\(|\bwaitForResponse\s*\(|\bwaitForFunction\s*\(|\b(?:SUCCESS|COMPLETED|FINISHED|FAILED|WITHDRAWN|PARTIAL_FAILED|已发布|已撤回|导入完成|终态)\b/i;

// Single-pass lexical comment stripper: preserves string & template literals (so '**/api/*' or '//button' are never corrupted)
function stripComments(code) {
  return String(code || '').replace(
    /('(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g,
    (match, strLit) => (strLit !== undefined ? strLit : ''),
  );
}

function findTautologies(code) {
  const hits = [];
  for (const re of TAUTOLOGY_PATTERNS) {
    const matches = code.match(re);
    if (matches) hits.push(...matches);
  }
  return hits;
}

/**
 * Deterministic 0-Token verification gate for Playwright .spec.ts / .spec.js files.
 * Catches fake-green tests (no assertions per test block, tautologies like >=0 or true===true),
 * flaky hard waits, leftover .only()/unconditional .skip(), brittle selectors,
 * async fire-and-forget risks, and forbidden runtime LLM imports.
 */
export function inspectSpecSource(source, filePath = '<memory>') {
  const errors = [];
  const warnings = [];
  const raw = String(source || '');
  const code = stripComments(raw);

  const hardWaits = code.match(HARD_WAIT_RE);
  if (hardWaits) {
    errors.push({
      code: 'FORBIDDEN_HARD_WAIT',
      file: filePath,
      message: `Found ${hardWaits.length} hard wait call(s) (waitForTimeout/sleep); use web-first assertions or expect.poll() instead`,
    });
  }

  const onlyHits = code.match(FORBIDDEN_ONLY_RE) || [];
  const descSkipHits = code.match(FORBIDDEN_DESCRIBE_SKIP_RE) || [];
  const uncondTestSkipHits = code.match(FORBIDDEN_UNCONDITIONAL_TEST_SKIP_RE) || [];
  const hardSkipTotal = onlyHits.length + descSkipHits.length + uncondTestSkipHits.length;
  if (hardSkipTotal > 0) {
    errors.push({
      code: 'FORBIDDEN_ONLY_OR_SKIP',
      file: filePath,
      message: `Found ${hardSkipTotal} leftover .only() or unconditional .skip() call(s)`,
    });
  }

  const condSkipHits = code.match(CONDITIONAL_TEST_SKIP_RE) || [];
  if (condSkipHits.length > 0) {
    warnings.push({
      code: 'CONDITIONAL_SKIP_GUARD',
      file: filePath,
      message: `Found ${condSkipHits.length} runtime conditional test.skip(cond, reason) guard(s); consider deterministic test-data seeding to avoid silent skips`,
    });
  }

  const llmImports = code.match(LLM_SDK_RE);
  if (llmImports) {
    errors.push({
      code: 'FORBIDDEN_RUNTIME_LLM',
      file: filePath,
      message: `Found runtime LLM SDK import (${llmImports.join(', ')}); execution specs must be zero-LLM`,
    });
  }

  const tautologies = findTautologies(code);
  if (tautologies.length > 0) {
    errors.push({
      code: 'WEAK_OR_TAUTOLOGY_ASSERTION',
      file: filePath,
      message: `Found ${tautologies.length} tautological/fake-green assertion(s): ${tautologies.slice(0, 3).join('; ')}`,
    });
  }

  const testMatches = [...code.matchAll(TEST_BLOCK_RE)];
  const expectRe = /\bexpect\s*(?:\.\s*(?:poll|soft))?\s*\(/g;
  const expectCount = (code.match(expectRe) || []).length;
  if (testMatches.length === 0) {
    errors.push({
      code: 'NO_TEST_CASES',
      file: filePath,
      message: 'No test(...) block found in spec file',
    });
  } else {
    let assertionFreeBlocks = 0;
    for (let i = 0; i < testMatches.length; i++) {
      const start = testMatches[i].index;
      const end = i + 1 < testMatches.length ? testMatches[i + 1].index : code.length;
      const slice = code.slice(start, end);
      if (!/\bexpect\s*(?:\.\s*(?:poll|soft))?\s*\(/.test(slice)) {
        assertionFreeBlocks += 1;
      }
    }
    if (assertionFreeBlocks > 0) {
      errors.push({
        code: 'POSSIBLE_ASSERTION_FREE_TEST',
        file: filePath,
        message: `Found ${assertionFreeBlocks} test block(s) with zero expect() calls (risk of fake-green test)`,
      });
    }
  }

  const brittle = code.match(BRITTLE_SELECTOR_RE);
  if (brittle) {
    warnings.push({
      code: 'BRITTLE_SELECTOR',
      file: filePath,
      message: `Found ${brittle.length} potentially brittle CSS/XPath selector(s); prefer getByRole/getByLabel/getByTestId`,
    });
  }

  if (!/Value:\s*protects=/i.test(raw)) {
    warnings.push({
      code: 'MISSING_VALUE_CARD',
      file: filePath,
      message: 'Consider adding a `// Value: protects=...; fails_when=...; why_new=...` header comment',
    });
  }

  const isAsyncFlow = ASYNC_FLOW_SIGNAL_RE.test(raw);
  const hasAsyncConvergence = ASYNC_CONVERGENCE_RE.test(code);
  if (isAsyncFlow && !hasAsyncConvergence) {
    warnings.push({
      code: 'ASYNC_WITHOUT_TERMINAL_POLL',
      file: filePath,
      message: 'Spec appears to test an async workflow without expect.poll()/toPass()/terminal-state verification (risk of fire-and-forget fake-green)',
    });
  }

  return {
    ok: errors.length === 0,
    file: filePath,
    testCount: testMatches.length,
    expectCount,
    isAsyncFlow,
    hasAsyncConvergence,
    errors,
    warnings,
  };
}

/**
 * 6-Dimension Test-Case Quality Evaluator (0-100 score, deterministic 0-Token).
 * Evaluates test cases themselves across:
 * 1. assertionStrength (25)
 * 2. stabilityAntiFlake (20)
 * 3. asyncFinalStateRigour (20)
 * 4. valueTraceability (15)
 * 5. isolationAndGuard (10)
 * 6. structureAndDensity (10)
 */
export function evaluateTestCaseQuality(source, filePath = '<memory>') {
  const inspection = inspectSpecSource(source, filePath);
  const raw = String(source || '');
  const code = stripComments(raw);
  const errCodes = new Set(inspection.errors.map((e) => e.code));
  const warnCodes = new Set(inspection.warnings.map((w) => w.code));

  // 1. Assertion strength (25)
  let assertionStrength = 25;
  if (errCodes.has('NO_TEST_CASES')) assertionStrength = 0;
  else {
    if (errCodes.has('POSSIBLE_ASSERTION_FREE_TEST')) assertionStrength -= 18;
    if (errCodes.has('WEAK_OR_TAUTOLOGY_ASSERTION')) assertionStrength -= 18;
  }
  assertionStrength = Math.max(0, assertionStrength);

  // 2. Stability & anti-flake (20)
  let stabilityAntiFlake = 20;
  if (errCodes.has('FORBIDDEN_HARD_WAIT')) stabilityAntiFlake -= 12;
  if (errCodes.has('FORBIDDEN_ONLY_OR_SKIP')) stabilityAntiFlake -= 8;
  if (warnCodes.has('BRITTLE_SELECTOR')) stabilityAntiFlake -= 5;
  if (warnCodes.has('CONDITIONAL_SKIP_GUARD')) stabilityAntiFlake -= 3;
  const semanticHits = (code.match(SEMANTIC_LOCATOR_RE) || []).length;
  if (semanticHits === 0 && inspection.testCount > 0 && /\bpage\.locator\s*\(/.test(code)) {
    stabilityAntiFlake -= 3;
  }
  stabilityAntiFlake = Math.max(0, stabilityAntiFlake);

  // 3. Async final-state rigour (20)
  let asyncFinalStateRigour = 20;
  if (inspection.isAsyncFlow) {
    if (warnCodes.has('ASYNC_WITHOUT_TERMINAL_POLL')) asyncFinalStateRigour -= 14;
    if (errCodes.has('FORBIDDEN_HARD_WAIT')) asyncFinalStateRigour -= 6;
  } else if (errCodes.has('FORBIDDEN_HARD_WAIT')) {
    asyncFinalStateRigour -= 10;
  }
  asyncFinalStateRigour = Math.max(0, asyncFinalStateRigour);

  // 4. Value traceability (15)
  let valueTraceability = 15;
  if (warnCodes.has('MISSING_VALUE_CARD')) valueTraceability -= 10;
  else {
    if (!/fails_when=/i.test(raw)) valueTraceability -= 3;
    if (!/why_new=/i.test(raw)) valueTraceability -= 2;
  }
  valueTraceability = Math.max(0, valueTraceability);

  // 5. Isolation & zero-LLM guard (10)
  let isolationAndGuard = 10;
  if (errCodes.has('FORBIDDEN_RUNTIME_LLM')) isolationAndGuard = 0;

  // 6. Structure & assertion density (10)
  let structureAndDensity = 10;
  if (inspection.testCount === 0) structureAndDensity = 0;
  else {
    const density = inspection.expectCount / inspection.testCount;
    if (density < 1.0) structureAndDensity = 3;
    else if (density < 1.5) structureAndDensity = 7;
  }

  const totalScore =
    assertionStrength +
    stabilityAntiFlake +
    asyncFinalStateRigour +
    valueTraceability +
    isolationAndGuard +
    structureAndDensity;

  const grade = totalScore >= 90 ? 'A' : totalScore >= 75 ? 'B' : totalScore >= 60 ? 'C' : 'D';
  return {
    file: filePath,
    gatePassed: inspection.ok,
    totalScore,
    grade,
    dimensions: {
      assertionStrength,
      stabilityAntiFlake,
      asyncFinalStateRigour,
      valueTraceability,
      isolationAndGuard,
      structureAndDensity,
    },
    inspection,
  };
}

async function collectSpecFiles(targetPath) {
  const abs = path.resolve(targetPath);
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

export async function verifySpecTarget(targetPath) {
  if (!fsSync.existsSync(targetPath)) {
    throw new Error(`VERIFY_TARGET_NOT_FOUND: ${targetPath}`);
  }
  const files = await collectSpecFiles(targetPath);
  const results = [];
  let totalErrors = 0;
  let totalWarnings = 0;

  for (const f of files) {
    const src = await fs.readFile(f, 'utf8');
    const res = inspectSpecSource(src, f);
    results.push(res);
    totalErrors += res.errors.length;
    totalWarnings += res.warnings.length;
  }

  return {
    ok: totalErrors === 0 && files.length > 0,
    checkedFiles: files.length,
    totalErrors,
    totalWarnings,
    results,
  };
}
