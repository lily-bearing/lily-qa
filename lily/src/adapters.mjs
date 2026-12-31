import path from 'node:path';

export const ADAPTERS = Object.freeze({
  antigravity: {
    id: 'antigravity',
    label: 'Google Antigravity App / CLI',
    aliases: ['agy', 'google-antigravity'],
    globalSkillsDir: '.gemini/config/skills',
  },
  claudecode: {
    id: 'claudecode',
    label: 'Claude Code',
    aliases: ['claude', 'claude-code'],
    globalSkillsDir: '.claude/skills',
  },
  codex: {
    id: 'codex',
    label: 'Codex',
    aliases: [],
    globalSkillsDir: '.agents/skills',
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    aliases: [],
    globalSkillsDir: '.cursor/skills',
  },
  copilot: {
    id: 'copilot',
    label: 'GitHub Copilot',
    aliases: ['github-copilot'],
    globalSkillsDir: '.copilot/skills',
  },
  mcode: {
    id: 'mcode',
    label: 'MiniMax Code',
    aliases: ['minimax', 'minimax-code'],
    globalSkillsDir: '.minimax/skills',
  },
  qoder: {
    id: 'qoder',
    label: 'Qoder CLI',
    aliases: [],
    globalSkillsDir: '.qoder/skills',
  },
  qodercn: {
    id: 'qodercn',
    label: 'Qoder CLI CN',
    aliases: ['qoder-cn'],
    globalSkillsDir: '.qoder-cn/skills',
  },
  dsh: {
    id: 'dsh',
    label: 'DeepSeek Harness',
    aliases: ['deepseek-harness'],
    globalSkillsDir: '.agents/skills',
  },
});

const ALIAS_MAP = new Map();
for (const [id, spec] of Object.entries(ADAPTERS)) {
  ALIAS_MAP.set(id, id);
  for (const alias of spec.aliases) {
    ALIAS_MAP.set(alias, id);
  }
}

export const ALL_TOOL_IDS = Object.freeze(Object.keys(ADAPTERS));

export function canonicalToolId(raw) {
  const key = String(raw ?? '').trim().toLowerCase();
  return ALIAS_MAP.get(key) ?? null;
}

export function parseToolList(raw) {
  if (!raw || raw === 'all') return [...ALL_TOOL_IDS];
  const parts = Array.isArray(raw) ? raw : String(raw).split(',');
  const out = [];
  const seen = new Set();
  for (const item of parts) {
    const trimmed = String(item ?? '').trim();
    if (!trimmed) continue;
    const id = canonicalToolId(trimmed);
    if (!id) {
      throw new Error(`UNKNOWN_TOOL: unsupported IDE host "${trimmed}". Supported: ${ALL_TOOL_IDS.join(', ')}`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function resolveHostSkillsDir(userHome, toolId) {
  const adapter = ADAPTERS[toolId];
  if (!adapter) throw new Error(`UNKNOWN_TOOL: ${toolId}`);
  return path.join(userHome, adapter.globalSkillsDir);
}
