import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { scaffoldSuite } from '../src/scaffold.mjs';
import { resolveImpact } from '../src/impact.mjs';

test('AC-05: scaffold-suite supports all 4 App Profiles and syncs self-contained shared/main-site kit', async () => {
  const tmpSuites = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-suites-'));
  try {
    const mainRes = await scaffoldSuite({
      outDir: tmpSuites,
      app: 'main-site',
      profile: 'main-site',
      repos: ['lily-php-service', 'lily-site'],
    });
    assert.equal(mainRes.ok, true);
    assert.equal(fsSync.existsSync(path.join(tmpSuites, 'shared', 'main-site', 'playwright-fixtures.mjs')), true);
    assert.equal(fsSync.existsSync(path.join(tmpSuites, 'shared', 'main-site', 'KIT_VERSION.json')), true);

    // Self-contained kit must be directly importable from the external suite repo
    const copiedFixtureMod = await import(
      pathToFileURL(path.join(tmpSuites, 'shared', 'main-site', 'playwright-fixtures.mjs')).href
    );
    assert.equal(typeof copiedFixtureMod.attachMainSiteGuards, 'function');

    // Incrementally add admin, auth-platform, ai-service into the SAME unified suite repo
    await scaffoldSuite({ outDir: tmpSuites, app: 'ops-admin', profile: 'admin', repos: ['lily-ops'] });
    await scaffoldSuite({ outDir: tmpSuites, app: 'lily-auth-amp', profile: 'auth-platform', repos: ['lily-auth-amp'] });
    await scaffoldSuite({ outDir: tmpSuites, app: 'lily-ai-service', profile: 'ai-service', repos: ['lily-ai-service'] });

    const registry = JSON.parse(await fs.readFile(path.join(tmpSuites, 'app-registry.json'), 'utf8'));
    assert.deepEqual(Object.keys(registry.apps).sort(), ['lily-ai-service', 'lily-auth-amp', 'main-site', 'ops-admin']);
    const pwConfig = await fs.readFile(path.join(tmpSuites, 'playwright.config.ts'), 'utf8');
    assert.equal(pwConfig.includes("name: 'ops-admin-unauth'"), true);
    assert.equal(pwConfig.includes("name: 'ops-admin-setup'"), true);
    assert.equal(pwConfig.includes("name: 'main-site'"), true);
  } finally {
    await fs.rm(tmpSuites, { recursive: true, force: true });
  }
});

test('AC-05: impact router enforces denySpecGlobs, multi-repo mapping, unmapped fallback, and strict tier0/simple/complex tiers', async () => {
  const tmpSuites = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-impact-'));
  try {
    await scaffoldSuite({ outDir: tmpSuites, app: 'main-site', profile: 'main-site' });

    // 1. Blind-QA hard filter: TEST_PLAN.md must be redacted and NEVER appear in unmappedFiles
    const blindRes = await resolveImpact({
      suiteRepoDir: tmpSuites,
      app: 'main-site',
      repoId: 'lily-site',
      files: ['lily-specs/001-blog/test/TEST_PLAN.md', 'src/styles/blog-card.css'],
    });
    assert.equal(blindRes.redactedSpecCount, 1);
    assert.deepEqual(blindRes.unmappedFiles, []);
    assert.deepEqual(blindRes.matchedSuites, ['blog']);
    assert.equal(blindRes.recommendedTier, 'simple');
    assert.ok(blindRes.recommendedReferences.length <= 1);

    // 2. Explicit tier0 whitelist: pure docs -> tier0
    const docRes = await resolveImpact({
      suiteRepoDir: tmpSuites,
      app: 'main-site',
      repoId: 'lily-php-service',
      files: ['docs/readme.md', 'scripts/export/export-urls.py'],
    });
    assert.equal(docRes.recommendedTier, 'tier0');
    assert.deepEqual(docRes.recommendedReferences, []);

    // 3. Business SQL migration MUST NEVER downgrade to tier0
    const sqlRes = await resolveImpact({
      suiteRepoDir: tmpSuites,
      app: 'main-site',
      repoId: 'lily-php-service',
      files: ['sql/migrations/20261228_add_pkg_qty.sql'],
    });
    assert.notEqual(sqlRes.recommendedTier, 'tier0');
    assert.equal(sqlRes.recommendedTier, 'complex');
    assert.equal(sqlRes.fallbackTriggered, true);

    // 4. PHP Detail.php + unmapped new page -> complex with pdp/seo-cwv/tracking + smoke fallback + universal invariants
    const complexRes = await resolveImpact({
      suiteRepoDir: tmpSuites,
      app: 'main-site',
      repoId: 'lily-php-service',
      files: ['app/index/controller/Detail.php', 'app/index/controller/NewLandingPage.php'],
    });
    assert.equal(complexRes.recommendedTier, 'complex');
    assert.ok(complexRes.matchedSuites.includes('pdp'));
    assert.ok(complexRes.matchedSuites.includes('smoke'));
    assert.deepEqual(complexRes.unmappedFiles, ['app/index/controller/NewLandingPage.php']);
    assert.equal(complexRes.fallbackTriggered, true);
    assert.ok(complexRes.suggestedInvariants.includes('inv-sync-integrity'));
  } finally {
    await fs.rm(tmpSuites, { recursive: true, force: true });
  }
});
