import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_PROFILES, LILY_QA_VERSION } from './constants.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function buildDefaultImpactMap(app, profile, repos) {
  if (profile === 'main-site') {
    return {
      schemaVersion: 1,
      app,
      defaultFallback: ['smoke'],
      tier0AllowGlobs: ['docs/**', '*.md', 'scripts/export/**', 'scripts/crawl/**'],
      rules: [
        {
          repo: 'lily-php-service',
          patterns: ['app/index/controller/Detail.php', 'app/index/view/detail/**', 'public/static/js/mobile-pdp.js'],
          suites: ['pdp', 'seo-cwv', 'tracking'],
          tags: ['@pdp'],
        },
        {
          repo: 'lily-php-service',
          patterns: ['app/index/controller/Product.php', 'app/index/controller/Brand.php', 'app/service/Common/ProductListLib.php'],
          suites: ['category', 'seo-cwv'],
          tags: ['@category'],
        },
        {
          repo: 'lily-php-service',
          patterns: ['app/index/controller/Sr.php', 'app/index/controller/Search.php'],
          suites: ['search', 'tracking'],
          tags: ['@search'],
        },
        {
          repo: 'lily-php-service',
          patterns: ['app/index/view/common/gtm/**', 'app/index/controller/AbEvaluator.php'],
          suites: ['tracking', 'ab'],
          tags: ['@tracking', '@ab'],
        },
        {
          repo: 'lily-php-service',
          patterns: ['app/index/view/common/layout_*.html', 'app/index/view/redesign/**', 'public/static/css/**'],
          suites: ['smoke', 'seo-cwv'],
          tags: ['@layout'],
        },
        {
          repo: 'lily-site',
          patterns: ['src/routes/**', 'src/components/**', 'src/api/**'],
          suites: ['blog', 'seo-cwv'],
          tags: ['@blog'],
        },
        {
          repo: 'lily-site',
          patterns: ['src/styles/**'],
          suites: ['blog'],
          tags: ['@blog-style'],
        },
      ],
    };
  }

  if (profile === 'admin') {
    return {
      schemaVersion: 1,
      app,
      defaultFallback: ['smoke'],
      tier0AllowGlobs: ['docs/**', '*.md'],
      rules: [
        { repo: repos[0] || app, patterns: ['src/auth/**', 'src/router/**', 'src/api/auth*'], suites: ['auth', 'smoke'], tags: ['@auth'] },
        { repo: repos[0] || app, patterns: ['src/pages/**', 'src/views/**', 'src/components/**'], suites: ['flows'], tags: ['@flows'] },
      ],
    };
  }

  if (profile === 'auth-platform') {
    return {
      schemaVersion: 1,
      app,
      defaultFallback: ['smoke'],
      tier0AllowGlobs: ['docs/**', '*.md'],
      rules: [
        { repo: repos[0] || app, patterns: ['backend/**/oauth/**', 'backend/**/openid/**', 'backend/**/session/**'], suites: ['oauth-contract', 'smoke'], tags: ['@oauth'] },
        { repo: repos[0] || app, patterns: ['backend/**/rbac/**', 'backend/**/mcp/**'], suites: ['rbac-contract'], tags: ['@rbac'] },
        { repo: repos[0] || app, patterns: ['web/**'], suites: ['login-ui'], tags: ['@ui'] },
      ],
    };
  }

  // ai-service
  return {
    schemaVersion: 1,
    app,
    defaultFallback: ['smoke'],
    tier0AllowGlobs: ['docs/**', '*.md'],
    rules: [
      { repo: repos[0] || app, patterns: ['bootstrap/**/rag/**', 'infra-ai/**'], suites: ['sse-ha', 'smoke'], tags: ['@sse', '@ha'] },
      { repo: repos[0] || app, patterns: ['mcp-server/**'], suites: ['product-lookup'], tags: ['@lookup'] },
      { repo: repos[0] || app, patterns: ['frontend/**'], suites: ['chat-ui'], tags: ['@ui'] },
    ],
  };
}

function buildSmokeSpec(app, profile) {
  if (profile === 'main-site') {
    return `// Value: protects=main-site homepage 200 with readonly guard & internal trackId; fails_when=homepage 500 or prod write leaks; why_new=baseline smoke sentinel
import { test, expect } from '@playwright/test';
import { attachMainSiteGuards, createAbProfile } from '../../../shared/main-site/playwright-fixtures.mjs';

const ab = createAbProfile({ bucket: 'patrol' });
test.use({ userAgent: ab.userAgent });

test.describe('${app} smoke sentinel (@smoke)', () => {
  test('homepage responds 200 without runtime errors or tracking pollution', async ({ page }) => {
    const env = process.env.QA_ENV || 'prod';
    const baseUrl = process.env.QA_BASE_URL || 'https://www.lily-bearing.com/';
    const guard = await attachMainSiteGuards(page, { env, abProfile: ab, baseUrl });

    const res = await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    expect(res?.status()).toBe(200);
    expect(guard.cookieInjected).toBe(true);
    expect(guard.blockedWrites).toEqual([]);
    expect(guard.pageErrors).toEqual([]);
  });
});
`;
  }

  return `// Value: protects=${app} entry endpoint health; fails_when=entry returns 5xx; why_new=baseline smoke sentinel
import { test, expect } from '@playwright/test';

test.describe('${app} (${profile}) smoke sentinel (@smoke)', () => {
  test('entry endpoint responds healthy', async ({ request }) => {
    const baseUrl = process.env.QA_BASE_URL || 'http://127.0.0.1:8080';
    const res = await request.get(baseUrl);
    expect(res.status()).toBeLessThan(500);
  });
});
`;
}

function buildAuthSetupSpec(app, profile) {
  return `// Value: protects=${app} (${profile}) headless AMP auth bootstrap via Cloudflare Email OTP or JWT; fails_when=AMP email OTP login or PKCE callback fails; why_new=CI/K8s zero-QR storageState setup
import fs from 'node:fs';
import path from 'node:path';
import { test as setup, expect } from '@playwright/test';

const AUTH_FILE = path.resolve('artifacts/.auth/${app}.json');
const TOKEN_KEY = process.env.QA_AUTH_TOKEN_KEY || 'lily_amp_access_token';
const ENTRY_PATH = process.env.QA_AUTH_ENTRY_PATH || '/';
const LOGIN_URL_RE = new RegExp(process.env.QA_AUTH_LOGIN_PATTERN || '\\\\/login', 'i');

setup('bootstrap AMP auth storageState for ${app}', async ({ page, request }) => {
  const baseUrl = (process.env.QA_BASE_URL || 'https://${app}').replace(/\\/$/, '');
  const entryUrl = \`\${baseUrl}\${ENTRY_PATH.startsWith('/') ? ENTRY_PATH : '/' + ENTRY_PATH}\`;
  const directToken = process.env.E2E_AMP_ACCESS_TOKEN?.trim();
  const loginEmail = process.env.QA_LOGIN_EMAIL?.trim();
  const otpApiUrl = process.env.QA_OTP_API_URL?.trim();
  const otpSecret = process.env.QA_OTP_SECRET?.trim();

  // Fast path: direct JWT injection (manual local run)
  if (directToken) {
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.evaluate(({ k, v }) => localStorage.setItem(k, v), { k: TOKEN_KEY, v: directToken });
    await page.goto(entryUrl, { waitUntil: 'domcontentloaded' });
    await expect(page).not.toHaveURL(LOGIN_URL_RE, { timeout: 15_000 });
    fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
    await page.context().storageState({ path: AUTH_FILE });
    return;
  }

  // Headless CI / K8s path: AMP Email OTP + Cloudflare Email Worker
  if (!loginEmail || !otpApiUrl || !otpSecret) {
    setup.skip(true, 'Set QA_LOGIN_EMAIL + QA_OTP_API_URL + QA_OTP_SECRET (or E2E_AMP_ACCESS_TOKEN) to bootstrap AMP auth');
  }

  await page.goto(entryUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(LOGIN_URL_RE, { timeout: 15_000 });

  await page.getByRole('button', { name: /邮箱验证码/ }).click();
  await page.getByLabel('电子邮箱').fill(loginEmail!);

  const since = Date.now() - 2000;
  await page.getByRole('button', { name: /获取验证码/ }).click();

  let otpCode = '';
  await expect
    .poll(
      async () => {
        const res = await request.get(\`\${otpApiUrl}?email=\${encodeURIComponent(loginEmail!)}&since=\${since}\`, {
          headers: { Authorization: \`Bearer \${otpSecret}\` },
        });
        if (!res.ok()) return '';
        const body = await res.json();
        otpCode = body.found ? String(body.code || '') : '';
        return otpCode;
      },
      { timeout: 75_000, intervals: [1500, 2000, 2500] },
    )
    .toMatch(/^[A-Z0-9]{6}$/);

  await page.getByPlaceholder('6 位验证码').fill(otpCode);
  await page.locator('.amp-login-email-form').getByRole('button', { name: /登\\s*录/ }).click();

  // Wait for PKCE callback back to target app origin & token persistence (or authenticated session)
  await expect(page).toHaveURL(new RegExp(\`^\${baseUrl.replace(/[.*+?^\${}()|[\\]\\\\]/g, '\\\\$&')}\`), { timeout: 25_000 });
  if (TOKEN_KEY !== 'none') {
    await expect
      .poll(async () => (await page.evaluate((k) => localStorage.getItem(k) || '', TOKEN_KEY)).length, { timeout: 15_000 })
      .toBeGreaterThan(20);
  }

  fs.mkdirSync(path.dirname(AUTH_FILE), { recursive: true });
  await page.context().storageState({ path: AUTH_FILE });
});
`;
}

function buildPlaywrightConfig(registry) {
  const projectLines = [];
  for (const [appName, spec] of Object.entries(registry.apps)) {
    if (spec.profile === 'admin' || spec.profile === 'auth-platform') {
      projectLines.push(
        `    { name: '${appName}-unauth', testDir: './${spec.suiteDir}', testMatch: /.*\\.unauth\\.spec\\.ts/ },`,
        `    { name: '${appName}-setup', testDir: './${spec.suiteDir}', testMatch: /auth\\.setup\\.ts/, use: { video: 'off', trace: 'off' } },`,
        `    { name: '${appName}', testDir: './${spec.suiteDir}', testIgnore: [/.*\\.unauth\\.spec\\.ts/, /auth\\.setup\\.ts/], dependencies: ['${appName}-setup'], use: { storageState: 'artifacts/.auth/${appName}.json' } },`,
        `    { name: '${appName}-floating', testDir: './${spec.suiteDir}', testMatch: /.*\\.responsive\\.spec\\.ts/, dependencies: ['${appName}-setup'], use: { storageState: 'artifacts/.auth/${appName}.json', viewport: { width: 1200, height: 760 }, video: videoMode === 'off' ? 'off' : { mode: videoMode, size: { width: 1200, height: 760 } } } },`,
      );
    } else if (spec.profile === 'main-site') {
      projectLines.push(
        `    { name: '${appName}', testDir: './${spec.suiteDir}', testIgnore: [/.*\\.mobile\\.spec\\.ts/] },`,
        `    { name: '${appName}-mobile', testDir: './${spec.suiteDir}', testMatch: /.*\\.(?:mobile|responsive)\\.spec\\.ts/, use: { ...devices['iPhone 14'], viewport: { width: 390, height: 844 }, video: videoMode === 'off' ? 'off' : { mode: videoMode, size: { width: 390, height: 844 } } } },`,
      );
    } else {
      projectLines.push(`    { name: '${appName}', testDir: './${spec.suiteDir}' },`);
    }
  }

  return `import { defineConfig, devices } from '@playwright/test';

type VideoMode = 'off' | 'on' | 'retain-on-failure' | 'on-first-retry';
const videoMode = (process.env.LILY_QA_VIDEO as VideoMode) || 'retain-on-failure';
const qaEnv = (process.env.LILY_QA_ENV || process.env.QA_ENV || 'prod').toLowerCase();
const defaultOutputDir = qaEnv && qaEnv !== 'prod' ? \`test-results-\${qaEnv}\` : 'test-results';
const defaultResultsFile = qaEnv && qaEnv !== 'prod' ? \`artifacts/playwright-results-\${qaEnv}.json\` : 'artifacts/playwright-results.json';

// Auto-maintained by lily-qa scaffold-suite (zero-LLM deterministic runner config)
export default defineConfig({
  outputDir: process.env.LILY_QA_OUTPUT_DIR || defaultOutputDir,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  reporter: [
    ['list'],
    ['json', { outputFile: process.env.LILY_QA_RESULTS_FILE || defaultResultsFile }],
  ],
  use: {
    viewport: { width: 1440, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: videoMode === 'off' ? 'off' : { mode: videoMode, size: { width: 1440, height: 900 } },
  },
  projects: [
${projectLines.join('\n')}
  ],
});
`;
}

export async function syncMainSiteKit(outDir, lilyRoot = path.resolve(__dirname, '..')) {
  const srcDir = path.join(lilyRoot, 'src', 'main-site');
  const sharedDir = path.join(path.resolve(outDir), 'shared');
  const destDir = path.join(sharedDir, 'main-site');
  await fs.mkdir(destDir, { recursive: true });
  const entries = await fs.readdir(srcDir);
  const copied = [];
  for (const name of entries) {
    if (!name.endsWith('.mjs')) continue;
    await fs.copyFile(path.join(srcDir, name), path.join(destDir, name));
    copied.push(name);
  }
  // Also sync responsive-audit.mjs, qa-visual-hud.mjs, and act-and-observe.mjs into shared/ so scaffolded repos can import them directly
  for (const extraName of ['responsive-audit.mjs', 'qa-visual-hud.mjs', 'act-and-observe.mjs']) {
    const extraSrc = path.join(lilyRoot, 'src', extraName);
    if (fsSync.existsSync(extraSrc)) {
      await fs.copyFile(extraSrc, path.join(sharedDir, extraName));
      copied.push(`../${extraName}`);
    }
  }
  await fs.writeFile(
    path.join(destDir, 'KIT_VERSION.json'),
    `${JSON.stringify({ kit: 'lily-qa-main-site', version: LILY_QA_VERSION, files: copied.sort() }, null, 2)}\n`,
    'utf8',
  );
  return { destDir, files: copied.sort() };
}

export async function scaffoldSuite({
  outDir,
  app = 'main-site',
  profile = 'main-site',
  repos = [],
  envUrls = {},
  syncKit = true,
  lilyRoot = path.resolve(__dirname, '..'),
}) {
  if (!APP_PROFILES[profile]) {
    throw new Error(`INVALID_PROFILE: "${profile}". Expected one of: ${Object.keys(APP_PROFILES).join(', ')}`);
  }
  const appStr = String(app || '');
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(appStr) || appStr.includes('..')) {
    throw new Error(`INVALID_APP_NAME: "${app}". Must match /^[a-z0-9][a-z0-9._-]*$/i without ".."`);
  }

  const absOut = path.resolve(outDir);
  await fs.mkdir(absOut, { recursive: true });

  const registryPath = path.join(absOut, 'app-registry.json');
  let registry = { schemaVersion: 1, managedBy: 'lily-qa', apps: {} };
  if (fsSync.existsSync(registryPath)) {
    registry = JSON.parse(await fs.readFile(registryPath, 'utf8'));
    registry.apps = registry.apps || {};
  }

  const repoList = Array.isArray(repos)
    ? repos.filter(Boolean)
    : String(repos || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

  const suiteDirRel = `suites/${app}`;
  const impactMapRel = `${suiteDirRel}/qa-impact-map.json`;

  const defaultEnvs =
    profile === 'main-site'
      ? {
          test: 'http://127.0.0.1:8080',
          staging: 'https://staging.lily-bearing.com',
          prod: 'https://www.lily-bearing.com',
        }
      : {
          test: 'http://127.0.0.1:8080',
          staging: appStr.includes('.') ? `https://staging-${appStr}` : `https://staging-${appStr}.lily-bearing.com`,
          ...(appStr.includes('.') ? { prod: `https://${appStr}` } : {}),
        };
  const mergedEnvs = { ...defaultEnvs };
  for (const k of ['test', 'staging', 'prod']) {
    if (envUrls && typeof envUrls[k] === 'string' && envUrls[k].trim()) {
      mergedEnvs[k] = envUrls[k].trim().replace(/\/$/, '');
    }
  }

  registry.apps[app] = {
    profile,
    suiteDir: suiteDirRel,
    impactMap: impactMapRel,
    repos: repoList.length > 0 ? repoList : profile === 'main-site' ? ['lily-php-service', 'lily-site'] : [app],
    readonlyEnvs: [...APP_PROFILES[profile].defaultReadonlyEnvs],
    environments: mergedEnvs,
  };

  await fs.writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`, 'utf8');

  const suiteAbs = path.join(absOut, suiteDirRel);
  const smokeDir = path.join(suiteAbs, 'smoke');
  await fs.mkdir(smokeDir, { recursive: true });

  const impactPath = path.join(absOut, impactMapRel);
  if (!fsSync.existsSync(impactPath)) {
    const impactData = buildDefaultImpactMap(app, profile, registry.apps[app].repos);
    await fs.writeFile(impactPath, `${JSON.stringify(impactData, null, 2)}\n`, 'utf8');
  }

  const smokePath = path.join(smokeDir, 'alive.spec.ts');
  if (!fsSync.existsSync(smokePath)) {
    await fs.writeFile(smokePath, buildSmokeSpec(app, profile), 'utf8');
  }

  if (profile === 'admin' || profile === 'auth-platform') {
    const authSetupPath = path.join(suiteAbs, 'auth.setup.ts');
    if (!fsSync.existsSync(authSetupPath)) {
      await fs.writeFile(authSetupPath, buildAuthSetupSpec(app, profile), 'utf8');
    }
  }

  // Copy sample fixtures for main-site if not present
  if (profile === 'main-site') {
    const sampleSrc = path.join(lilyRoot, 'templates', 'main-site-sample.json');
    const fixturesDir = path.join(suiteAbs, 'fixtures');
    const sampleDest = path.join(fixturesDir, 'main-site-sample.json');
    if (fsSync.existsSync(sampleSrc) && !fsSync.existsSync(sampleDest)) {
      await fs.mkdir(fixturesDir, { recursive: true });
      await fs.copyFile(sampleSrc, sampleDest);
    }
  }

  // Write package.json if absent so suite repo is standalone ESM
  const pkgPath = path.join(absOut, 'package.json');
  if (!fsSync.existsSync(pkgPath)) {
    await fs.writeFile(
      pkgPath,
      `${JSON.stringify(
        {
          name: 'lily-qa-suites',
          version: '1.0.0',
          private: true,
          type: 'module',
          scripts: {
            'test:smoke': 'playwright test --grep @smoke',
            'test:main-site': 'playwright test --project=main-site',
          },
          devDependencies: {
            '@playwright/test': '^1.56.1',
          },
        },
        null,
        2,
      )}\n`,
      'utf8',
    );
  }

  const pwConfigPath = path.join(absOut, 'playwright.config.ts');
  await fs.writeFile(pwConfigPath, buildPlaywrightConfig(registry), 'utf8');

  let syncedKit = null;
  if (syncKit && fsSync.existsSync(path.join(lilyRoot, 'src', 'main-site'))) {
    syncedKit = await syncMainSiteKit(absOut, lilyRoot);
  }

  return {
    ok: true,
    outDir: absOut,
    app,
    profile,
    registryPath,
    impactPath,
    smokePath,
    playwrightConfigPath: pwConfigPath,
    syncedKit,
  };
}
