import { getIconPath } from './icons.mjs';

export const CJK_FONT_STACK =
  '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

const PRIORITY_STYLE = {
  P0: { bg: '#fee2e2', fg: '#b91c1c', border: '#fca5a5' },
  P1: { bg: '#fef3c7', fg: '#b45309', border: '#fcd34d' },
  P2: { bg: '#dbeafe', fg: '#1d4ed8', border: '#93c5fd' },
};

const STATUS_STYLE = {
  done: { bg: '#dcfce7', fg: '#15803d', label: 'DONE' },
  pass: { bg: '#dcfce7', fg: '#15803d', label: 'PASS' },
  wip: { bg: '#e0e7ff', fg: '#4338ca', label: 'WIP' },
  risk: { bg: '#ffedd5', fg: '#c2410c', label: 'RISK' },
  fail: { bg: '#fee2e2', fg: '#b91c1c', label: 'FAIL' },
  na: { bg: '#f1f5f9', fg: '#64748b', label: 'N/A' },
};

export function escapeXml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function inspectSvgSafety(svg) {
  const s = String(svg ?? '');
  const violations = [];
  if (/<script[\s/>]/i.test(s)) violations.push('SVG_CONTAINS_SCRIPT');
  if (/<foreignObject[\s/>]/i.test(s)) violations.push('SVG_CONTAINS_FOREIGN_OBJECT');
  if (/<image[\s/>]/i.test(s)) violations.push('SVG_CONTAINS_IMAGE');
  if (/<iframe[\s/>]/i.test(s)) violations.push('SVG_CONTAINS_IFRAME');

  // Strip ONLY inner character text of <text>...</text> (preserving opening <text ...> attributes)
  // so legitimate QA labels like "?only=1", "onerror=alert(1)", or "javascript:void(0)" do not false-positive.
  const withoutTextBodies = s.replace(/(<text\b[^>]*>)[\s\S]*?(<\/text>)/gi, '$1$2');

  if (/\bon[a-z]+\s*=/i.test(withoutTextBodies)) violations.push('SVG_CONTAINS_INLINE_HANDLER');
  if (/javascript:/i.test(withoutTextBodies)) violations.push('SVG_CONTAINS_JS_URI');
  if (/@import\b/i.test(withoutTextBodies)) violations.push('SVG_CONTAINS_CSS_IMPORT');
  if (/(?:xlink:)?href\s*=\s*["']\s*(?:https?:|\/\/)/i.test(withoutTextBodies)) violations.push('SVG_EXTERNAL_HREF');
  if (/\bsrc\s*=\s*["']\s*(?:https?:|\/\/)/i.test(withoutTextBodies)) violations.push('SVG_EXTERNAL_SRC');
  if (/url\(\s*["']?\s*(?:https?:|\/\/)/i.test(withoutTextBodies)) violations.push('SVG_EXTERNAL_CSS_URL');
  if (violations.length > 0) {
    throw new Error(`SVG_SAFETY_GATE_FAILED: ${violations.join(', ')}`);
  }
  return { ok: true };
}

function renderEdge(edge) {
  const { from, to, color, orientation, dir } = edge;
  let d = '';
  if (orientation === 'horizontal') {
    const x1 = dir >= 0 ? from.x + from.w : from.x;
    const y1 = from.y + from.h / 2;
    const x2 = dir >= 0 ? to.x : to.x + to.w;
    const y2 = to.y + to.h / 2;
    const mx = (x1 + x2) / 2;
    d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
  } else if (orientation === 'vertical') {
    const x1 = from.x + from.w / 2;
    const y1 = dir > 0 ? from.y + from.h : from.y;
    const x2 = to.x + to.w / 2;
    const y2 = dir > 0 ? to.y : to.y + to.h;
    const my = (y1 + y2) / 2;
    d = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
  } else {
    const x1 = from.x + 10;
    const y1 = from.y + from.h;
    const x2 = to.x;
    const y2 = to.y + to.h / 2;
    d = `M ${x1} ${y1} L ${x1} ${y2} L ${x2} ${y2}`;
  }
  return `<path d="${d}" fill="none" stroke="${escapeXml(color)}" stroke-width="2" stroke-opacity="0.88" stroke-linecap="round" />`;
}

function renderNode(box, { interactive = false } = {}) {
  const { node, depth, x, y, w, h, lines, lineH, fontSize, color } = box;
  const isRoot = depth === 0;
  const isBranch = depth === 1;
  const rx = isRoot ? 14 : isBranch ? 10 : 8;
  const fill = isRoot ? '#0f2942' : isBranch ? '#ffffff' : '#f8fafc';
  const stroke = isRoot ? '#0f2942' : color;
  const strokeW = isRoot ? 2 : isBranch ? 2 : 1.4;
  const textFill = isRoot ? '#ffffff' : '#0f172a';

  const parts = [];
  const dataAttrs = interactive
    ? ` data-node-id="${escapeXml(node.id)}" data-label="${escapeXml(node.label.toLowerCase())}"`
    : '';
  parts.push(`<g class="mm-node"${dataAttrs}>`);
  parts.push(
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${escapeXml(stroke)}" stroke-width="${strokeW}" />`,
  );

  // Subtle left accent stripe for leaf cards
  if (depth >= 2) {
    parts.push(`<rect x="${x}" y="${y + 4}" width="4" height="${h - 8}" rx="2" fill="${escapeXml(color)}" />`);
  }

  let contentX = x + (isRoot ? 14 : 10);
  const iconPath = node.icon ? getIconPath(node.icon) : null;
  if (iconPath) {
    const iy = y + (h - 15) / 2;
    const iconStroke = isRoot ? '#93c5fd' : color;
    parts.push(
      `<g transform="translate(${contentX}, ${iy}) scale(0.625)"><path d="${iconPath}" fill="none" stroke="${escapeXml(iconStroke)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></g>`,
    );
    contentX += 20;
  }

  const textBlockH = lines.length * lineH;
  const startTextY = y + (h - textBlockH) / 2 + fontSize * 0.88;
  const weight = isRoot ? 700 : isBranch ? 600 : 500;
  lines.forEach((line, idx) => {
    parts.push(
      `<text x="${contentX}" y="${Math.round(startTextY + idx * lineH)}" font-size="${fontSize}" font-weight="${weight}" fill="${textFill}">${escapeXml(line)}</text>`,
    );
  });

  // Right-aligned badges (priority & status)
  let rightCursor = x + w - 8;
  if (node.status && STATUS_STYLE[node.status]) {
    const st = STATUS_STYLE[node.status];
    const bw = 38;
    const bx = rightCursor - bw;
    const by = y + (h - 18) / 2;
    parts.push(
      `<rect x="${bx}" y="${by}" width="${bw}" height="18" rx="9" fill="${st.bg}" />`,
      `<text x="${bx + bw / 2}" y="${by + 12.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${st.fg}">${st.label}</text>`,
    );
    rightCursor = bx - 4;
  }
  if (node.priority && PRIORITY_STYLE[node.priority]) {
    const pr = PRIORITY_STYLE[node.priority];
    const bw = 30;
    const bx = rightCursor - bw;
    const by = y + (h - 18) / 2;
    parts.push(
      `<rect x="${bx}" y="${by}" width="${bw}" height="18" rx="9" fill="${pr.bg}" stroke="${pr.border}" stroke-width="1" />`,
      `<text x="${bx + bw / 2}" y="${by + 12.5}" text-anchor="middle" font-size="9.5" font-weight="700" fill="${pr.fg}">${escapeXml(node.priority)}</text>`,
    );
  }

  parts.push('</g>');
  return parts.join('');
}

export function renderMindmapSvg(layoutResult, { interactive = false } = {}) {
  const { width, height, title, subtitle, mode, nodes, edges } = layoutResult;
  const edgeSvg = edges.map(renderEdge).join('\n  ');
  const nodeSvg = nodes.map((n) => renderNode(n, { interactive })).join('\n  ');

  const subtitleEl = subtitle
    ? `<text x="${width / 2}" y="54" text-anchor="middle" font-size="12" fill="#475569">${escapeXml(subtitle)} · 布局: ${escapeXml(mode)} · 节点: ${nodes.length}</text>`
    : `<text x="${width / 2}" y="52" text-anchor="middle" font-size="12" fill="#475569">布局: ${escapeXml(mode)} · 节点: ${nodes.length}</text>`;

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <style>
    text { font-family: ${CJK_FONT_STACK}; }
  </style>
  <rect x="0" y="0" width="${width}" height="${height}" fill="#f4f7fb" />
  <text x="${width / 2}" y="32" text-anchor="middle" font-size="18" font-weight="700" fill="#0f2942">${escapeXml(title)}</text>
  ${subtitleEl}
  <g class="mm-edges">
  ${edgeSvg}
  </g>
  <g class="mm-nodes">
  ${nodeSvg}
  </g>
</svg>
`;

  inspectSvgSafety(svg);
  return svg;
}
