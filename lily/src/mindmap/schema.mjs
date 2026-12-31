import { isKnownIcon } from './icons.mjs';

export const VALID_LAYOUTS = Object.freeze(['auto', 'four-way', 'balanced', 'tree-right', 'top-down']);
export const VALID_PRIORITIES = Object.freeze(['P0', 'P1', 'P2']);
export const VALID_STATUSES = Object.freeze(['done', 'wip', 'risk', 'pass', 'fail', 'na']);
export const VALID_CASE_TYPES = Object.freeze([
  'positive',
  'boundary',
  'interaction',
  'security_tracking',
  'layout_seo',
]);
export const VALID_NODE_KINDS = Object.freeze(['feature', 'case']);

const MAX_NODES = 1200;
const MAX_DEPTH = 10;

function normalizeNodeRoutes(raw) {
  const list = [];
  if (Array.isArray(raw.routes)) {
    for (const item of raw.routes) {
      const s = String(item ?? '').trim();
      if (s && !list.includes(s)) list.push(s);
    }
  }
  if (typeof raw.route === 'string') {
    const s = raw.route.trim();
    if (s && !list.includes(s)) list.push(s);
  }
  return list;
}

function normalizeNode(raw, state, depth) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('MINDMAP_INVALID_NODE: node must be an object');
  }
  state.count += 1;
  if (state.count > MAX_NODES) {
    throw new Error(`MINDMAP_NODE_LIMIT: exceeds maximum ${MAX_NODES} nodes`);
  }
  if (depth > MAX_DEPTH) {
    throw new Error(`MINDMAP_DEPTH_LIMIT: exceeds maximum depth ${MAX_DEPTH}`);
  }
  const label = String(raw.label ?? raw.title ?? '').trim();
  if (!label) {
    throw new Error('MINDMAP_EMPTY_LABEL: every node must have a non-empty label');
  }
  const rawId = raw.id != null ? String(raw.id).trim() : '';
  const id = rawId || `n_${state.count}`;
  const priority = raw.priority ? String(raw.priority).toUpperCase() : null;
  if (priority && !VALID_PRIORITIES.includes(priority)) {
    throw new Error(`MINDMAP_INVALID_PRIORITY: "${priority}" (expected P0|P1|P2)`);
  }
  const status = raw.status ? String(raw.status).toLowerCase() : null;
  if (status && !VALID_STATUSES.includes(status)) {
    throw new Error(`MINDMAP_INVALID_STATUS: "${status}" (expected ${VALID_STATUSES.join('|')})`);
  }
  const naReason = raw.naReason != null ? String(raw.naReason).trim() : null;
  if (status === 'na' && !naReason) {
    throw new Error(`MINDMAP_NA_REASON_REQUIRED: node "${id}" with status "na" must provide a non-empty naReason`);
  }
  const caseType = raw.caseType ? String(raw.caseType).trim().toLowerCase() : null;
  if (caseType && !VALID_CASE_TYPES.includes(caseType)) {
    throw new Error(`MINDMAP_INVALID_CASE_TYPE: "${caseType}" (expected ${VALID_CASE_TYPES.join('|')})`);
  }
  const nodeKind = raw.nodeKind ? String(raw.nodeKind).trim().toLowerCase() : null;
  if (nodeKind && !VALID_NODE_KINDS.includes(nodeKind)) {
    throw new Error(`MINDMAP_INVALID_NODE_KIND: "${nodeKind}" (expected ${VALID_NODE_KINDS.join('|')})`);
  }
  const icon = raw.icon ? String(raw.icon).trim().toLowerCase() : null;
  if (icon && !isKnownIcon(icon)) {
    throw new Error(`MINDMAP_UNKNOWN_ICON: "${icon}"`);
  }
  const routes = normalizeNodeRoutes(raw);
  const rawChildren = Array.isArray(raw.children) ? raw.children : [];
  return {
    id,
    label,
    note: raw.note ? String(raw.note).trim() : null,
    icon,
    priority,
    status,
    ...(naReason ? { naReason } : {}),
    ...(caseType ? { caseType } : {}),
    ...(nodeKind ? { nodeKind } : {}),
    ...(routes.length > 0 ? { routes } : {}),
    collapsed: Boolean(raw.collapsed),
    children: rawChildren.map((ch) => normalizeNode(ch, state, depth + 1)),
  };
}

export function validateMindmapModel(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('MINDMAP_INVALID_INPUT: expected JSON object');
  }
  const layout = String(raw.layout || 'auto');
  if (!VALID_LAYOUTS.includes(layout)) {
    throw new Error(`MINDMAP_INVALID_LAYOUT: "${layout}" (expected ${VALID_LAYOUTS.join('|')})`);
  }
  if (!raw.root || typeof raw.root !== 'object') {
    throw new Error('MINDMAP_MISSING_ROOT: root node is required');
  }
  const state = { count: 0 };
  const root = normalizeNode(raw.root, state, 0);
  return {
    type: 'mindmap',
    title: String(raw.title || root.label).trim(),
    subtitle: raw.subtitle ? String(raw.subtitle).trim() : '',
    layout,
    root,
    nodeCount: state.count,
  };
}
