import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FORBIDDEN_MINDMAP_SKILL_NAME, MANAGED_SKILL_NAMES } from '../../src/constants.mjs';
import { syncCuratedQaskills } from '../../src/sync-refs.mjs';

const LILY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export async function runE7SkillsContract() {
  const checks = [];
  const skillMetrics = [];

  for (const name of MANAGED_SKILL_NAMES) {
    const t0 = Date.now();
    const file = path.join(LILY_ROOT, 'skills', name, 'SKILL.md');
    const text = await fs.readFile(file, 'utf8');
    const lines = text.split(/\r?\n/).length;
    const hasManual = /^disable-model-invocation:\s*true$/m.test(text);
    const hasBlindRule = text.includes('TEST_PLAN*.md');
    const hasForbiddenRef = text.includes(FORBIDDEN_MINDMAP_SKILL_NAME);
    const underBudget = lines <= 60;

    const ok = hasManual && hasBlindRule && !hasForbiddenRef && underBudget;
    skillMetrics.push({ name, lines, hasManual, hasBlindRule, hasForbiddenRef, ok });
    checks.push({
      id: `E7-${name}`,
      name: `Skill 契约核验：${name}（手动触发 + 盲测红线 + 低 Token ≤60 行 + 零外部脑图引用）`,
      passed: ok,
      durationMs: Date.now() - t0,
      detail: `lines=${lines}, manual=${hasManual}, blindRule=${hasBlindRule}, forbiddenRef=${hasForbiddenRef}`,
    });
  }

  // Reference library SHA-256 & zero-frontmatter integrity
  const tRef = Date.now();
  const refRes = await syncCuratedQaskills({ apply: false });
  checks.push({
    id: 'E7-REFS-SHA256',
    name: '内置参考库（QASkills.sh 6 份 + 5 份规范）SHA-256 与零 frontmatter 校验',
    passed: refRes.ok,
    durationMs: Date.now() - tRef,
    detail: `checked=${refRes.checked}, mismatches=${(refRes.mismatches || []).length}`,
  });

  const passed = checks.filter((c) => c.passed).length;
  const maxLines = Math.max(...skillMetrics.map((m) => m.lines));
  const avgLines = Math.round(skillMetrics.reduce((a, b) => a + b.lines, 0) / skillMetrics.length);

  return {
    id: 'E7',
    workflow: 'W7 · 全量 9 个 Skill 静态质量契约与参考库完整性',
    total: checks.length,
    passed,
    scorePct: Math.round((passed / checks.length) * 100),
    metrics: {
      skillsChecked: MANAGED_SKILL_NAMES.length,
      avgSkillLines: avgLines,
      maxSkillLines: maxLines,
      refsSha256Ok: refRes.ok,
    },
    checks,
  };
}
