import { ICON_PATHS } from './icons.mjs';
import { CJK_FONT_STACK, escapeXml } from './svg.mjs';

function safeJsonForHtml(obj) {
  return JSON.stringify(obj).replaceAll('<', '\\u003c').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
}

/**
 * Generates a 100% self-contained offline interactive Mindmap HTML viewer.
 * Mirrors layout.mjs / svg.mjs pure math so static SVG/PNG and interactive HTML stay aligned.
 */
export function buildMindmapHtml(model, { initialLayout = 'auto' } = {}) {
  const modelJson = safeJsonForHtml(model);
  const iconsJson = safeJsonForHtml(ICON_PATHS);
  const titleSafe = escapeXml(model.title);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${titleSafe} — LILY QA 思维导图</title>
  <style>
    :root { --navy:#0f2942; --bg:#f4f7fb; --surface:#ffffff; --border:#d8e1ec; --primary:#1d4ed8; --text:#0f172a; --muted:#475569; }
    * { box-sizing:border-box; }
    html, body { margin:0; padding:0; height:100%; background:var(--bg); color:var(--text); font-family:${CJK_FONT_STACK}; overflow:hidden; }
    .bar { height:52px; background:var(--navy); color:#fff; display:flex; align-items:center; gap:10px; padding:0 16px; border-bottom:1px solid #1e3a5f; flex-wrap:nowrap; }
    .brand { font-weight:700; font-size:14px; white-space:nowrap; margin-right:6px; }
    .bar select, .bar input, .bar button { height:30px; border-radius:6px; border:1px solid rgba(255,255,255,0.22); background:rgba(255,255,255,0.1); color:#fff; padding:0 10px; font-size:12px; }
    .bar select option { color:#0f172a; background:#fff; }
    .bar input { width:190px; }
    .bar input::placeholder { color:rgba(255,255,255,0.65); }
    .bar button { cursor:pointer; white-space:nowrap; }
    .bar button:hover { background:rgba(255,255,255,0.2); }
    .bar button.primary { background:var(--primary); border-color:var(--primary); font-weight:600; }
    .spacer { flex:1; }
    .status { font-size:12px; color:#cbd5e1; white-space:nowrap; }
    .viewport { position:relative; width:100%; height:calc(100% - 52px); overflow:hidden; cursor:grab; }
    .viewport:active { cursor:grabbing; }
    #stage { transform-origin:0 0; position:absolute; top:0; left:0; }
    .mm-node { cursor:pointer; }
    .mm-node.match rect:first-of-type { stroke:#dc2626 !important; stroke-width:3 !important; }
    .hint { position:fixed; bottom:10px; right:14px; background:rgba(15,41,66,0.86); color:#e2e8f0; font-size:11px; padding:6px 10px; border-radius:6px; pointer-events:none; }
  </style>
</head>
<body>
  <div class="bar">
    <span class="brand">LILY QA 用例思维导图</span>
    <select id="layoutSel" title="切换布局">
      <option value="auto">自动布局</option>
      <option value="four-way">四周发散 (four-way)</option>
      <option value="balanced">双翼均衡 (balanced)</option>
      <option value="tree-right">向右大纲 (tree-right)</option>
      <option value="top-down">向下树 (top-down)</option>
    </select>
    <input id="searchBox" type="search" placeholder="搜索用例/节点 (快捷键 /)" />
    <button id="btnExpand">全部展开 (E)</button>
    <button id="btnL1">仅 L1 (1)</button>
    <button id="btnL2">至 L2 (2)</button>
    <button id="btnFit">适应画布 (F)</button>
    <button id="btnPng" class="primary">导出全展开 PNG</button>
    <span class="spacer"></span>
    <span id="statusText" class="status"></span>
  </div>
  <div id="viewport" class="viewport"><div id="stage"></div></div>
  <div class="hint">拖拽平移 · 滚轮缩放 · 点击节点折叠/展开 · 快捷键: E / 1 / 2 / 3 / F / /</div>

  <script type="application/json" id="mm-data">${modelJson}</script>
  <script>
    (function () {
      const MODEL = JSON.parse(document.getElementById('mm-data').textContent);
      const ICONS = ${iconsJson};
      const PALETTE = ['#1d4ed8', '#0f766e', '#b45309', '#7c3aed', '#be123c', '#0369a1', '#15803d', '#c2410c'];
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

      const collapsed = new Set();
      function initCollapsed(n) {
        if (n.collapsed && n.children && n.children.length) collapsed.add(n.id);
        (n.children || []).forEach(initCollapsed);
      }
      initCollapsed(MODEL.root);

      let currentLayout = ${safeJsonForHtml(initialLayout || model.layout || 'auto')};
      let searchQuery = '';
      let scale = 1;
      let panX = 20;
      let panY = 20;
      let lastLayout = null;

      function esc(s) {
        return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      }
      function estWidth(text, fs) {
        let u = 0;
        for (const ch of String(text || '')) {
          const c = ch.codePointAt(0);
          if (c > 0x2e7f) u += 1.02;
          else if ('ilI1|.,:;\\'"! '.includes(ch)) u += 0.36;
          else if ('mwMW@%#&'.includes(ch)) u += 0.84;
          else if (c >= 65 && c <= 90) u += 0.68;
          else u += 0.56;
        }
        return Math.ceil(u * fs);
      }
      function wrapText(text, maxPx, fs) {
        const str = String(text || '').trim();
        if (!str) return [''];
        if (estWidth(str, fs) <= maxPx) return [str];
        const lines = [];
        let cur = '';
        for (const ch of str) {
          const cand = cur + ch;
          if (cur && estWidth(cand, fs) > maxPx) {
            lines.push(cur.trim());
            cur = ch === ' ' ? '' : ch;
          } else cur = cand;
        }
        if (cur.trim()) lines.push(cur.trim());
        return lines.slice(0, 3);
      }
      function visKids(n, respect) {
        if (respect && collapsed.has(n.id)) return [];
        return n.children || [];
      }
      function countTree(n, respect) {
        let c = 1;
        for (const k of visKids(n, respect)) c += countTree(k, respect);
        return c;
      }
      function resolveMode(req) {
        if (req && req !== 'auto') return req;
        const br = MODEL.root.children || [];
        const total = countTree(MODEL.root, false);
        if (br.length >= 4 || (br.length === 3 && total >= 18)) return 'four-way';
        if (br.length >= 2 && total >= 9) return 'balanced';
        return 'tree-right';
      }
      function measureBox(n, depth, respect) {
        const fs = depth === 0 ? 16 : depth === 1 ? 14 : 12.5;
        const maxPx = depth === 0 ? 220 : depth === 1 ? 190 : 210;
        const lines = wrapText(n.label, maxPx, fs);
        const textW = Math.max.apply(null, lines.map(function (l) { return estWidth(l, fs); }));
        const iconW = n.icon ? 20 : 0;
        const bc = (n.priority ? 1 : 0) + (n.status ? 1 : 0);
        const badgeW = bc > 0 ? bc * 42 + 6 : 0;
        const hasKids = (n.children || []).length > 0;
        const hidden = respect && collapsed.has(n.id) ? countTree(n, false) - 1 : 0;
        const toggleW = respect && hasKids ? 28 : 0;
        const lineH = Math.ceil(fs * 1.42);
        return {
          node: n, depth: depth, fontSize: fs, lines: lines, lineH: lineH, hidden: hidden, hasKids: hasKids,
          w: Math.max(depth === 0 ? 140 : 96, textW + iconW + badgeW + toggleW + (depth === 0 ? 28 : 20)),
          h: Math.max(depth === 0 ? 48 : 34, lines.length * lineH + (depth === 0 ? 16 : 12)),
          x: 0, y: 0, color: '#0f2942', children: [],
        };
      }
      function buildTree(n, depth, respect, color) {
        const b = measureBox(n, depth, respect);
        b.color = color;
        b.children = visKids(n, respect).map(function (k) { return buildTree(k, depth + 1, respect, color); });
        return b;
      }
      const H_GAP = 42, V_GAP = 14, WING_Y = 36, WING_X = 52;
      function mH(b) {
        if (!b.children.length) { b.subH = b.h; return b.subH; }
        let s = 0;
        b.children.forEach(function (c, i) { s += mH(c) + (i > 0 ? V_GAP : 0); });
        b.subH = Math.max(b.h, s);
        return b.subH;
      }
      function placeH(b, x, cy, dir, nodes, edges, parent) {
        b.x = dir >= 0 ? x : x - b.w;
        b.y = cy - b.h / 2;
        nodes.push(b);
        if (parent) edges.push({ from: parent, to: b, color: b.color, ori: 'h', dir: dir });
        if (!b.children.length) return;
        const tot = b.children.reduce(function (a, c, i) { return a + c.subH + (i > 0 ? V_GAP : 0); }, 0);
        let cur = cy - tot / 2;
        const nx = dir >= 0 ? b.x + b.w + H_GAP : b.x - H_GAP;
        b.children.forEach(function (c) {
          placeH(c, nx, cur + c.subH / 2, dir, nodes, edges, b);
          cur += c.subH + V_GAP;
        });
      }
      function mVStack(b) {
        let mw = b.w, th = b.h;
        const flat = [];
        function rec(x, ind) {
          x.children.forEach(function (c) {
            flat.push({ box: c, parent: x, indent: ind });
            mw = Math.max(mw, c.w + ind * 16);
            th += 10 + c.h;
            rec(c, ind + 1);
          });
        }
        rec(b, 1);
        b.stackW = mw; b.stackH = th; b.flat = flat;
      }
      function mVBranch(b) {
        if (!b.children.length) { b.subW = b.w; b.subH = b.h; return; }
        let cw = 0, mh = 0;
        b.children.forEach(function (c, i) {
          mVStack(c);
          cw += c.stackW + (i > 0 ? 18 : 0);
          mh = Math.max(mh, c.stackH);
        });
        b.colsW = cw; b.subW = Math.max(b.w, cw); b.subH = b.h + 26 + mh;
      }
      function placeVBranch(b, cx, ay, dirY, nodes, edges, root) {
        const topY = dirY > 0 ? ay : ay - b.subH;
        b.x = cx - b.w / 2;
        b.y = dirY > 0 ? topY : topY + b.subH - b.h;
        nodes.push(b);
        edges.push({ from: root, to: b, color: b.color, ori: 'v', dir: dirY });
        if (!b.children.length) return;
        let x = cx - b.colsW / 2;
        b.children.forEach(function (c) {
          const ccx = x + c.stackW / 2;
          let y = dirY > 0 ? b.y + b.h + 26 : b.y - 26 - c.stackH;
          c.x = ccx - c.w / 2; c.y = y;
          nodes.push(c);
          edges.push({ from: b, to: c, color: b.color, ori: 'v', dir: dirY });
          y += c.h + 10;
          c.flat.forEach(function (it) {
            it.box.x = x + it.indent * 16; it.box.y = y;
            nodes.push(it.box);
            edges.push({ from: it.parent, to: it.box, color: b.color, ori: 's', dir: 1 });
            y += it.box.h + 10;
          });
          x += c.stackW + 18;
        });
      }
      function compute(reqLayout, respect) {
        const mode = resolveMode(reqLayout);
        const root = measureBox(MODEL.root, 0, respect);
        root.x = -root.w / 2; root.y = -root.h / 2;
        const nodes = [root], edges = [];
        const brs = visKids(MODEL.root, respect).map(function (br, i) {
          return { idx: i, w: countTree(br, respect), color: PALETTE[i % PALETTE.length], raw: br };
        });
        if (mode === 'tree-right') {
          const ms = brs.map(function (b) { return buildTree(b.raw, 1, respect, b.color); });
          ms.forEach(mH);
          const tot = ms.reduce(function (a, m, i) { return a + m.subH + (i > 0 ? V_GAP : 0); }, 0);
          let cy = -tot / 2;
          ms.forEach(function (m) { placeH(m, root.x + root.w + WING_X, cy + m.subH / 2, 1, nodes, edges, root); cy += m.subH + V_GAP; });
        } else if (mode === 'balanced') {
          const R = [], L = []; let rw = 0, lw = 0;
          brs.forEach(function (b) {
            if (rw <= lw) { R.push(buildTree(b.raw, 1, respect, b.color)); rw += b.w; }
            else { L.push(buildTree(b.raw, 1, respect, b.color)); lw += b.w; }
          });
          R.forEach(mH); L.forEach(mH);
          [ [R, 1], [L, -1] ].forEach(function (pair) {
            const list = pair[0], dir = pair[1];
            const tot = list.reduce(function (a, m, i) { return a + m.subH + (i > 0 ? V_GAP : 0); }, 0);
            let cy = -tot / 2;
            const sx = dir > 0 ? root.x + root.w + WING_X : root.x - WING_X;
            list.forEach(function (m) { placeH(m, sx, cy + m.subH / 2, dir, nodes, edges, root); cy += m.subH + V_GAP; });
          });
        } else if (mode === 'top-down') {
          const ms = brs.map(function (b) { return buildTree(b.raw, 1, respect, b.color); });
          ms.forEach(mVBranch);
          const tw = ms.reduce(function (a, m, i) { return a + m.subW + (i > 0 ? 28 : 0); }, 0);
          let cx = -tw / 2;
          ms.forEach(function (m) { placeVBranch(m, cx + m.subW / 2, root.y + root.h + WING_Y, 1, nodes, edges, root); cx += m.subW + 28; });
        } else {
          const sorted = brs.slice().sort(function (a, b) { return b.w - a.w || a.idx - b.idx; });
          const R = [], L = [], T = [], B = [];
          sorted.forEach(function (b, i) {
            if (i === 0) R.push(b); else if (i === 1) L.push(b); else if (i === 2) T.push(b); else if (i === 3) B.push(b);
            else {
              const bks = [R, L, T, B].map(function (arr) { return { arr: arr, w: arr.reduce(function (s, x) { return s + x.w; }, 0) }; });
              bks.sort(function (a, c) { return a.w - c.w; });
              bks[0].arr.push(b);
            }
          });
          const Rm = R.map(function (b) { return buildTree(b.raw, 1, respect, b.color); });
          const Lm = L.map(function (b) { return buildTree(b.raw, 1, respect, b.color); });
          const Tm = T.map(function (b) { return buildTree(b.raw, 1, respect, b.color); });
          const Bm = B.map(function (b) { return buildTree(b.raw, 1, respect, b.color); });
          Rm.forEach(mH); Lm.forEach(mH); Tm.forEach(mVBranch); Bm.forEach(mVBranch);
          const rH = Rm.reduce(function (a, m, i) { return a + m.subH + (i > 0 ? V_GAP : 0); }, 0);
          const lH = Lm.reduce(function (a, m, i) { return a + m.subH + (i > 0 ? V_GAP : 0); }, 0);
          const half = Math.max(root.h / 2, rH / 2, lH / 2);
          let cy = -rH / 2;
          Rm.forEach(function (m) { placeH(m, root.x + root.w + WING_X, cy + m.subH / 2, 1, nodes, edges, root); cy += m.subH + V_GAP; });
          cy = -lH / 2;
          Lm.forEach(function (m) { placeH(m, root.x - WING_X, cy + m.subH / 2, -1, nodes, edges, root); cy += m.subH + V_GAP; });
          if (Tm.length) {
            const tw = Tm.reduce(function (a, m, i) { return a + m.subW + (i > 0 ? 28 : 0); }, 0);
            let cx = -tw / 2;
            Tm.forEach(function (m) { placeVBranch(m, cx + m.subW / 2, -(half + WING_Y), -1, nodes, edges, root); cx += m.subW + 28; });
          }
          if (Bm.length) {
            const bw = Bm.reduce(function (a, m, i) { return a + m.subW + (i > 0 ? 28 : 0); }, 0);
            let cx = -bw / 2;
            Bm.forEach(function (m) { placeVBranch(m, cx + m.subW / 2, half + WING_Y, 1, nodes, edges, root); cx += m.subW + 28; });
          }
        }
        const headerH = 68, m = 36;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        nodes.forEach(function (n) {
          minX = Math.min(minX, n.x); minY = Math.min(minY, n.y);
          maxX = Math.max(maxX, n.x + n.w); maxY = Math.max(maxY, n.y + n.h);
        });
        const sx = m - minX, sy = m + headerH - minY;
        nodes.forEach(function (n) { n.x = Math.round(n.x + sx); n.y = Math.round(n.y + sy); });
        return { mode: mode, width: Math.max(640, Math.ceil(maxX - minX + m * 2)), height: Math.max(360, Math.ceil(maxY - minY + m * 2 + headerH)), nodes: nodes, edges: edges };
      }

      function toSvg(lay, interactive) {
        const q = searchQuery.trim().toLowerCase();
        const edgeXml = lay.edges.map(function (e) {
          const f = e.from, t = e.to; let d = '';
          if (e.ori === 'h') {
            const x1 = e.dir >= 0 ? f.x + f.w : f.x, y1 = f.y + f.h / 2;
            const x2 = e.dir >= 0 ? t.x : t.x + t.w, y2 = t.y + t.h / 2, mx = (x1 + x2) / 2;
            d = 'M ' + x1 + ' ' + y1 + ' C ' + mx + ' ' + y1 + ', ' + mx + ' ' + y2 + ', ' + x2 + ' ' + y2;
          } else if (e.ori === 'v') {
            const x1 = f.x + f.w / 2, y1 = e.dir > 0 ? f.y + f.h : f.y;
            const x2 = t.x + t.w / 2, y2 = e.dir > 0 ? t.y : t.y + t.h, my = (y1 + y2) / 2;
            d = 'M ' + x1 + ' ' + y1 + ' C ' + x1 + ' ' + my + ', ' + x2 + ' ' + my + ', ' + x2 + ' ' + y2;
          } else {
            const x1 = f.x + 10, y1 = f.y + f.h, x2 = t.x, y2 = t.y + t.h / 2;
            d = 'M ' + x1 + ' ' + y1 + ' L ' + x1 + ' ' + y2 + ' L ' + x2 + ' ' + y2;
          }
          return '<path d="' + d + '" fill="none" stroke="' + esc(e.color) + '" stroke-width="2" stroke-opacity="0.88" />';
        }).join('');
        const nodeXml = lay.nodes.map(function (b) {
          const n = b.node, isRoot = b.depth === 0, isBr = b.depth === 1;
          const isMatch = interactive && q && n.label.toLowerCase().includes(q);
          const rx = isRoot ? 14 : isBr ? 10 : 8;
          const fill = isRoot ? '#0f2942' : isBr ? '#ffffff' : '#f8fafc';
          const textFill = isRoot ? '#ffffff' : '#0f172a';
          const out = ['<g class="mm-node' + (isMatch ? ' match' : '') + '" data-id="' + esc(n.id) + '">'];
          out.push('<rect x="' + b.x + '" y="' + b.y + '" width="' + b.w + '" height="' + b.h + '" rx="' + rx + '" fill="' + fill + '" stroke="' + esc(isRoot ? '#0f2942' : b.color) + '" stroke-width="' + (isRoot || isBr ? 2 : 1.4) + '" />');
          if (b.depth >= 2) out.push('<rect x="' + b.x + '" y="' + (b.y + 4) + '" width="4" height="' + (b.h - 8) + '" rx="2" fill="' + esc(b.color) + '" />');
          let cx = b.x + (isRoot ? 14 : 10);
          if (n.icon && ICONS[n.icon]) {
            out.push('<g transform="translate(' + cx + ',' + (b.y + (b.h - 15) / 2) + ') scale(0.625)"><path d="' + ICONS[n.icon] + '" fill="none" stroke="' + esc(isRoot ? '#93c5fd' : b.color) + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></g>');
            cx += 20;
          }
          const sy = b.y + (b.h - b.lines.length * b.lineH) / 2 + b.fontSize * 0.88;
          b.lines.forEach(function (l, i) {
            out.push('<text x="' + cx + '" y="' + Math.round(sy + i * b.lineH) + '" font-size="' + b.fontSize + '" font-weight="' + (isRoot ? 700 : isBr ? 600 : 500) + '" fill="' + textFill + '">' + esc(l) + '</text>');
          });
          let rc = b.x + b.w - 8;
          if (interactive && b.hasKids) {
            const lbl = b.hidden > 0 ? '+' + b.hidden : '−';
            const tw = 22, tx = rc - tw, ty = b.y + (b.h - 18) / 2;
            out.push('<rect x="' + tx + '" y="' + ty + '" width="' + tw + '" height="18" rx="9" fill="#e2e8f0" /><text x="' + (tx + tw / 2) + '" y="' + (ty + 12.5) + '" text-anchor="middle" font-size="10" font-weight="700" fill="#334155">' + lbl + '</text>');
            rc = tx - 4;
          }
          if (n.status && STATUS_STYLE[n.status]) {
            const st = STATUS_STYLE[n.status], sw = 38, sx = rc - sw, sy2 = b.y + (b.h - 18) / 2;
            out.push('<rect x="' + sx + '" y="' + sy2 + '" width="' + sw + '" height="18" rx="9" fill="' + st.bg + '" /><text x="' + (sx + sw / 2) + '" y="' + (sy2 + 12.5) + '" text-anchor="middle" font-size="9.5" font-weight="700" fill="' + st.fg + '">' + st.label + '</text>');
            rc = sx - 4;
          }
          if (n.priority && PRIORITY_STYLE[n.priority]) {
            const pr = PRIORITY_STYLE[n.priority], pw = 30, px = rc - pw, py2 = b.y + (b.h - 18) / 2;
            out.push('<rect x="' + px + '" y="' + py2 + '" width="' + pw + '" height="18" rx="9" fill="' + pr.bg + '" stroke="' + pr.border + '" stroke-width="1" /><text x="' + (px + pw / 2) + '" y="' + (py2 + 12.5) + '" text-anchor="middle" font-size="9.5" font-weight="700" fill="' + pr.fg + '">' + esc(n.priority) + '</text>');
          }
          out.push('</g>');
          return out.join('');
        }).join('');
        return '<svg xmlns="http://www.w3.org/2000/svg" width="' + lay.width + '" height="' + lay.height + '" viewBox="0 0 ' + lay.width + ' ' + lay.height + '">' +
          '<style>text{font-family:${CJK_FONT_STACK};}</style>' +
          '<rect x="0" y="0" width="' + lay.width + '" height="' + lay.height + '" fill="#f4f7fb" />' +
          '<text x="' + (lay.width / 2) + '" y="32" text-anchor="middle" font-size="18" font-weight="700" fill="#0f2942">' + esc(MODEL.title) + '</text>' +
          '<text x="' + (lay.width / 2) + '" y="52" text-anchor="middle" font-size="12" fill="#475569">' + esc(MODEL.subtitle || '') + ' · 布局: ' + esc(lay.mode) + ' · 可见节点: ' + lay.nodes.length + '</text>' +
          edgeXml + nodeXml + '</svg>';
      }

      const stage = document.getElementById('stage');
      const vp = document.getElementById('viewport');
      const statusText = document.getElementById('statusText');
      function applyTransform() {
        stage.style.transform = 'translate(' + panX + 'px,' + panY + 'px) scale(' + scale + ')';
      }
      function fitCanvas() {
        if (!lastLayout) return;
        const r = vp.getBoundingClientRect();
        scale = Math.min(1.2, Math.max(0.25, Math.min((r.width - 24) / lastLayout.width, (r.height - 24) / lastLayout.height)));
        panX = Math.round((r.width - lastLayout.width * scale) / 2);
        panY = Math.round((r.height - lastLayout.height * scale) / 2);
        applyTransform();
      }
      function render(shouldFit) {
        lastLayout = compute(currentLayout, true);
        stage.innerHTML = toSvg(lastLayout, true);
        const q = searchQuery.trim().toLowerCase();
        const matches = q ? lastLayout.nodes.filter(function (b) { return b.node.label.toLowerCase().includes(q); }).length : 0;
        statusText.textContent = q
          ? (matches > 0 ? '命中 ' + matches + ' 个节点' : '未找到匹配节点')
          : ('总节点 ' + MODEL.nodeCount + ' · 当前可见 ' + lastLayout.nodes.length);
        stage.querySelectorAll('.mm-node').forEach(function (el) {
          el.addEventListener('click', function (ev) {
            ev.stopPropagation();
            const id = el.getAttribute('data-id');
            if (!id || id === MODEL.root.id) return;
            if (collapsed.has(id)) collapsed.delete(id);
            else collapsed.add(id);
            render(false);
          });
        });
        if (shouldFit) fitCanvas();
      }
      function expandMatchingAncestors(q) {
        if (!q) return;
        function walk(n, ancestors) {
          const hit = n.label.toLowerCase().includes(q);
          if (hit) ancestors.forEach(function (aid) { collapsed.delete(aid); });
          (n.children || []).forEach(function (c) { walk(c, ancestors.concat(n.id)); });
        }
        walk(MODEL.root, []);
      }
      function collapseToDepth(maxDepth) {
        collapsed.clear();
        function walk(n, d) {
          if (d >= maxDepth && (n.children || []).length) collapsed.add(n.id);
          (n.children || []).forEach(function (c) { walk(c, d + 1); });
        }
        walk(MODEL.root, 0);
        render(true);
      }

      document.getElementById('layoutSel').value = currentLayout;
      document.getElementById('layoutSel').addEventListener('change', function (e) { currentLayout = e.target.value; render(true); });
      document.getElementById('searchBox').addEventListener('input', function (e) {
        searchQuery = e.target.value;
        expandMatchingAncestors(searchQuery.trim().toLowerCase());
        render(false);
      });
      document.getElementById('btnExpand').addEventListener('click', function () { collapsed.clear(); render(true); });
      document.getElementById('btnL1').addEventListener('click', function () { collapseToDepth(1); });
      document.getElementById('btnL2').addEventListener('click', function () { collapseToDepth(2); });
      document.getElementById('btnFit').addEventListener('click', fitCanvas);
      document.getElementById('btnPng').addEventListener('click', function () {
        const fullLay = compute(currentLayout, false);
        const svgStr = toSvg(fullLay, false);
        const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = function () {
          const canvas = document.createElement('canvas');
          canvas.width = fullLay.width * 2;
          canvas.height = fullLay.height * 2;
          const ctx = canvas.getContext('2d');
          ctx.scale(2, 2);
          ctx.drawImage(img, 0, 0);
          URL.revokeObjectURL(url);
          const a = document.createElement('a');
          a.download = 'mindmap.png';
          a.href = canvas.toDataURL('image/png');
          a.click();
        };
        img.onerror = function () { URL.revokeObjectURL(url); };
        img.src = url;
      });

      let dragging = false, sx = 0, sy = 0;
      vp.addEventListener('mousedown', function (e) { dragging = true; sx = e.clientX - panX; sy = e.clientY - panY; });
      window.addEventListener('mousemove', function (e) { if (!dragging) return; panX = e.clientX - sx; panY = e.clientY - sy; applyTransform(); });
      window.addEventListener('mouseup', function () { dragging = false; });
      vp.addEventListener('wheel', function (e) {
        e.preventDefault();
        scale = Math.min(2.5, Math.max(0.2, scale * (e.deltaY < 0 ? 1.1 : 0.9)));
        applyTransform();
      }, { passive: false });
      window.addEventListener('keydown', function (e) {
        if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
        if (e.key === '/') { e.preventDefault(); document.getElementById('searchBox').focus(); }
        else if (e.key === 'e' || e.key === 'E') { collapsed.clear(); render(true); }
        else if (e.key === '1') collapseToDepth(1);
        else if (e.key === '2') collapseToDepth(2);
        else if (e.key === '3') collapseToDepth(3);
        else if (e.key === 'f' || e.key === 'F') fitCanvas();
      });

      render(true);
    })();
  </script>
</body>
</html>
`;
}
