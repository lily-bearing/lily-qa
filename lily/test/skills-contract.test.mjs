import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MANAGED_SKILL_NAMES, SKILL_TOKEN_LIMITS } from '../src/constants.mjs';
import { stripFrontmatter, verifyReferencesManifest } from '../src/sync-refs.mjs';
import { inspectSpecSource } from '../src/verify-spec.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LILY_ROOT = path.resolve(__dirname, '..');

async function walkFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walkFiles(full)));
    else out.push(full);
  }
  return out;
}

test('AC-02: all 9 lily-qa-* skills satisfy low-token budget, manual guard, blind-QA rule, and zero agent-tech-diagram ref', async () => {
  for (const name of MANAGED_SKILL_NAMES) {
    const p = path.join(LILY_ROOT, 'skills', name, 'SKILL.md');
    const text = await fs.readFile(p, 'utf8');
    const lines = text.split(/\r?\n/).length;
    const bytes = Buffer.byteLength(text, 'utf8');

    assert.match(text, /disable-model-invocation:\s*true/, `${name} must disable model invocation`);
    assert.ok(lines <= SKILL_TOKEN_LIMITS.maxLines, `${name} exceeds line limit (${lines})`);
    assert.ok(bytes <= SKILL_TOKEN_LIMITS.maxBytes, `${name} exceeds byte limit (${bytes})`);
    assert.equal(text.includes('gstack-skill-load'), false, `${name} must not inject gstack preamble`);
    assert.equal(text.includes('TEST_PLAN'), true, `${name} must declare TEST_PLAN*.md blind-QA prohibition`);
    assert.equal(text.includes('agent-tech-diagram'), false, `${name} must not reference agent-tech-diagram`);
  }

  const triageText = await fs.readFile(path.join(LILY_ROOT, 'skills', 'lily-qa-triage', 'SKILL.md'), 'utf8');
  assert.match(triageText, /禁修绿|禁止修改\/弱化断言/);
  assert.match(triageText, /Shift-Left|左移/);
});

test('AC-03: references/ have zero SKILL.md, zero frontmatter, valid UPSTREAM.json sha256, and zero agent-tech-diagram in lily/', async () => {
  const manifestCheck = await verifyReferencesManifest(LILY_ROOT);
  assert.equal(manifestCheck.ok, true, `Manifest issues: ${manifestCheck.issues.join('; ')}`);

  const refFiles = await walkFiles(path.join(LILY_ROOT, 'references'));
  for (const f of refFiles) {
    assert.notEqual(path.basename(f).toLowerCase(), 'skill.md', `Reference file must not be named SKILL.md: ${f}`);
    if (f.endsWith('.md')) {
      const content = await fs.readFile(f, 'utf8');
      assert.equal(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/.test(content), false, `Frontmatter found in ${f}`);
    }
  }

  // Zero reference to external mindmap skill anywhere in lily/src, lily/skills, lily/references, lily/bin
  for (const sub of ['src', 'skills', 'references', 'bin']) {
    const files = await walkFiles(path.join(LILY_ROOT, sub));
    for (const f of files) {
      const content = await fs.readFile(f, 'utf8');
      assert.equal(content.includes('agent-tech-diagram'), false, `Forbidden reference found in ${f}`);
    }
  }
});

test('stripFrontmatter removes only line-0 frontmatter and preserves body --- horizontal rules', () => {
  const input = '---\nname: foo\ndescription: bar\n---\n\n# Title\n\nSection 1\n\n---\n\nSection 2\n';
  const stripped = stripFrontmatter(input);
  assert.equal(stripped.startsWith('# Title'), true);
  assert.equal(stripped.includes('\n---\n'), true);
});

test('verify-spec gate catches fake-green, hard waits, .only, and runtime LLM imports', () => {
  const badSpec = `
import OpenAI from 'openai';
test.only('bad test', async ({ page }) => {
  await page.waitForTimeout(3000);
  await page.locator('div > div > span:nth-child(2)').click();
});
`;
  const badRes = inspectSpecSource(badSpec, 'bad.spec.ts');
  assert.equal(badRes.ok, false);
  const codes = badRes.errors.map((e) => e.code);
  assert.ok(codes.includes('FORBIDDEN_HARD_WAIT'));
  assert.ok(codes.includes('FORBIDDEN_ONLY_OR_SKIP'));
  assert.ok(codes.includes('FORBIDDEN_RUNTIME_LLM'));
  assert.ok(codes.includes('POSSIBLE_ASSERTION_FREE_TEST'));
  assert.ok(badRes.warnings.some((w) => w.code === 'BRITTLE_SELECTOR'));

  const goodSpec = `
// Value: protects=pdp renders 200; fails_when=template throws 500; why_new=covers variant switch
// Note: never call waitForTimeout(1000) here; compare a > 0 && b > 1 && c > 2 && d > 3
test('pdp loads cleanly', async ({ page }) => {
  await page.goto('/products/6205-2rs');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});
`;
  const goodRes = inspectSpecSource(goodSpec, 'good.spec.ts');
  assert.equal(goodRes.ok, true);
  assert.equal(goodRes.warnings.length, 0);

  // P2-2: sibling fake-green test (0 expect) must still be caught even if first test has 3 expects
  const mixedSpec = `
// Value: protects=mixed; fails_when=bad; why_new=test
test('real test', async () => { expect(1).toBe(1); expect(2).toBe(2); expect(3).toBe(3); });
test('fake green sibling', async ({ page }) => { await page.goto('/'); });
`;
  const mixedRes = inspectSpecSource(mixedSpec, 'mixed.spec.ts');
  assert.equal(mixedRes.ok, false);
  assert.ok(mixedRes.errors.some((e) => e.code === 'POSSIBLE_ASSERTION_FREE_TEST'));
});
