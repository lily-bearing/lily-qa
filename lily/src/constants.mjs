export const LILY_QA_VERSION = '1.0.0';

export const MANAGED_SKILL_NAMES = Object.freeze([
  'lily-qa',
  'lily-qa-auto',
  'lily-qa-init',
  'lily-qa-plan',
  'lily-qa-gen',
  'lily-qa-run',
  'lily-qa-triage',
  'lily-qa-patrol',
  'lily-qa-audit',
]);

export const MANAGED_SKILL_SET = new Set(MANAGED_SKILL_NAMES);

export const FORBIDDEN_SDD_SEGMENTS = Object.freeze([
  '.lily-sdd',
  '.lily-sdd.json',
  'lily-specs',
  'mai-specs',
]);

export const CONFLICTING_GSTACK_SKILLS = Object.freeze([
  'office-hours',
  'autoplan',
  'plan-ceo-review',
  'plan-eng-review',
  'plan-design-review',
  'review',
  'ship',
]);

export const FORBIDDEN_HOST_EXTERNAL_SKILLS = Object.freeze([
  'playwright-e2e',
  'playwright-api',
  'negative-test-generator',
  'boundary-value-generator',
  'state-machine-test-generator',
  'flaky-test-doctor',
  'test-case-generator-user-stories',
  'test-plan-generation',
  'playwright-cli',
]);

export const DEFAULT_DENY_SPEC_GLOBS = Object.freeze([
  '**/TEST_PLAN*.md',
  'lily-specs/*/test/**',
  'mai-specs/*/test/**',
]);

export const APP_PROFILES = Object.freeze({
  'main-site': {
    label: 'C 端只读主站',
    defaultReadonlyEnvs: ['prod'],
    description: '只读守卫、15 位 lily. trackId、Bucketeer AB 锁桶、GA4 204、SEO/CWV、40w SKU 维度池与坏图巡检',
  },
  admin: {
    label: '内部运营后台',
    defaultReadonlyEnvs: ['prod'],
    description: 'AMP 免扫码 storageState 三段式认证、401/403/409 分治、唯一测试前缀与 afterEach 数据清理',
  },
  'auth-platform': {
    label: '统一鉴权与访问控制平台',
    defaultReadonlyEnvs: ['prod'],
    description: 'OAuth2/OIDC/Session 生命周期契约、回调白名单、真实 IP 还原、RBAC 与强制下线并发边界',
  },
  'ai-service': {
    label: 'AI RAG 与智能客服服务',
    defaultReadonlyEnvs: ['prod'],
    description: 'SSE 流式协议与 TTFT、渠道强隔离、确定性工具查库探针、线索状态机、多模型热备熔断与 Eval 钩子',
  },
});

export const UNIVERSAL_INVARIANTS = Object.freeze([
  {
    id: 'inv-input-null',
    name: '输入边界与空值契约',
    keywords: ['controller', 'api', 'form', 'search', 'validator', 'param', 'dto', 'request', 'input'],
    references: ['qaskills/negative-test-generator.md', 'qaskills/boundary-value-generator.md'],
  },
  {
    id: 'inv-state-race',
    name: '状态生命周期、异步终态与竞态安全',
    keywords: ['cart', 'checkout', 'auth', 'callback', 'session', 'state', 'modal', 'calculator', 'lead', 'variant', 'task', 'draft', 'withdraw', 'poll', 'queue', 'job', 'autosave', 'publish'],
    references: ['qaskills/state-machine-test-generator.md', 'qaskills/negative-test-generator.md'],
  },
  {
    id: 'inv-sync-integrity',
    name: '跨系统写安全与引用完整性',
    keywords: ['sync', 'import', 'es', 'sitemap', 'oss', 'shopify', 'redirect', '404', '301', 'dimension', 'rich', 'detail', 'drawing', 'pdf'],
    references: ['qaskills/playwright-api.md', 'main-site-rules.md'],
  },
  {
    id: 'inv-isolation',
    name: '隔离不变量（语种/预览/权限/环境）',
    keywords: ['preview', 'lang', 'locale', 'i18n', 'hreflang', 'channel', 'rbac', 'permission', 'amp', 'env', 'route'],
    references: ['qaskills/negative-test-generator.md', 'app-profiles.md'],
  },
  {
    id: 'inv-query-math',
    name: '检索、筛选与分页数学守恒',
    keywords: ['search', 'sr', 'filter', 'facet', 'listing', 'pagination', 'productlist', 'brand', 'category'],
    references: ['qaskills/boundary-value-generator.md', 'qaskills/playwright-e2e.md'],
  },
  {
    id: 'inv-conversion-obs',
    name: '转化闭环与外部可观测性',
    keywords: ['quote', 'hubspot', 'track', 'gtm', 'ga4', 'ab', 'cookie', 'seo', 'preload', 'cwv', 'sse', 'ttft'],
    references: ['qaskills/playwright-e2e.md', 'main-site-rules.md'],
  },
  {
    id: 'inv-responsive-resilience',
    name: '多端视口与故障韧性',
    keywords: ['css', 'mobile', 'redesign', 'nav', 'header', 'footer', 'retry', 'timeout', 'fallback', 'circuit', 'blog'],
    references: ['qaskills/playwright-e2e.md', 'qaskills/flaky-test-doctor.md'],
  },
]);

export const SKILL_TOKEN_LIMITS = Object.freeze({
  maxLines: 120,
  maxBytes: 5120,
});

export const FORBIDDEN_MINDMAP_SKILL_NAME = ['agent', 'tech', 'diagram'].join('-');

export const DEFAULT_SUITE_REPO_URL = 'https://github.com/lily-bearing/lily-qa-suits.git';
export const DEFAULT_SUITE_BRANCH = 'main';
export const DEFAULT_SUITE_DIR_NAME = 'lily-qa-suits';
export const QA_BRANCH_PREFIX = 'qa/';
export const REQ_TAG_PREFIX = 'req/';
export const QA_BRANCH_META_DIR = '.qa-branches';
export const VALID_QA_ENVS = Object.freeze(['test', 'staging', 'prod']);
export const EXIT_MERGE_CONFLICT = 3;
