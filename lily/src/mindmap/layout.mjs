const BRANCH_PALETTE = [
  '#1d4ed8', // blue
  '#0f766e', // teal
  '#b45309', // amber
  '#7c3aed', // violet
  '#be123c', // rose
  '#0369a1', // sky
  '#15803d', // green
  '#c2410c', // orange
];

export function estimateTextWidth(text, fontSize = 13) {
  let units = 0;
  for (const ch of String(text || '')) {
    const code = ch.codePointAt(0);
    if (code > 0x2e7f) {
      units += 1.02; // CJK wide char
    } else if ('ilI1|.,:;\'"! '.includes(ch)) {
      units += 0.36;
    } else if ('mwMW@%#&'.includes(ch)) {
      units += 0.84;
    } else if (code >= 65 && code <= 90) {
      units += 0.68;
    } else {
      units += 0.56;
    }
  }
  return Math.ceil(units * fontSize);
}

export function wrapText(text, maxPx, fontSize = 13) {
  const str = String(text || '').trim();
  if (!str) return [''];
  if (estimateTextWidth(str, fontSize) <= maxPx) return [str];

  const lines = [];
  let current = '';
  for (const ch of str) {
    const candidate = current + ch;
    if (current && estimateTextWidth(candidate, fontSize) > maxPx) {
      lines.push(current.trim());
      current = ch === ' ' ? '' : ch;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) lines.push(current.trim());
  return lines.slice(0, 3);
}

function visibleChildren(node, respectCollapsed) {
  if (respectCollapsed && node.collapsed) return [];
  return node.children || [];
}

function countSubtree(node, respectCollapsed) {
  let n = 1;
  for (const ch of visibleChildren(node, respectCollapsed)) {
    n += countSubtree(ch, respectCollapsed);
  }
  return n;
}

export function resolveLayoutMode(model, requested = 'auto') {
  if (requested && requested !== 'auto') return requested;
  const branches = model.root.children || [];
  const total = countSubtree(model.root, false);
  if (branches.length >= 4 || (branches.length === 3 && total >= 18)) return 'four-way';
  if (branches.length >= 2 && total >= 9) return 'balanced';
  return 'tree-right';
}

function measureNodeBox(node, depth, respectCollapsed) {
  const fontSize = depth === 0 ? 16 : depth === 1 ? 14 : 12.5;
  const maxTextPx = depth === 0 ? 220 : depth === 1 ? 190 : 210;
  const lines = wrapText(node.label, maxTextPx, fontSize);
  const textW = Math.max(...lines.map((l) => estimateTextWidth(l, fontSize)));
  const iconW = node.icon ? 20 : 0;
  const badgeCount = (node.priority ? 1 : 0) + (node.status ? 1 : 0);
  const badgeW = badgeCount > 0 ? badgeCount * 42 + 6 : 0;
  const hiddenCount = respectCollapsed && node.collapsed ? countSubtree(node, false) - 1 : 0;
  const toggleW = (node.children?.length || 0) > 0 && respectCollapsed ? 26 : 0;
  const padX = depth === 0 ? 28 : 20;
  const padY = depth === 0 ? 16 : 12;
  const lineH = Math.ceil(fontSize * 1.42);
  const w = Math.max(depth === 0 ? 140 : 96, textW + iconW + badgeW + toggleW + padX);
  const h = Math.max(depth === 0 ? 48 : 34, lines.length * lineH + padY);
  return {
    node,
    depth,
    fontSize,
    lines,
    lineH,
    w,
    h,
    hiddenCount,
    x: 0,
    y: 0,
    color: '#0f2942',
    side: 'center',
    children: [],
  };
}

function buildMeasuredTree(node, depth, respectCollapsed, color, side) {
  const box = measureNodeBox(node, depth, respectCollapsed);
  box.color = color;
  box.side = side;
  const kids = visibleChildren(node, respectCollapsed);
  box.children = kids.map((ch) => buildMeasuredTree(ch, depth + 1, respectCollapsed, color, side));
  return box;
}

const H_GAP = 42;
const V_GAP = 14;
const WING_GAP_Y = 36;
const WING_GAP_X = 52;

function measureHorizontalSubtreeHeight(box) {
  if (box.children.length === 0) {
    box.subH = box.h;
    return box.subH;
  }
  let sum = 0;
  for (let i = 0; i < box.children.length; i++) {
    sum += measureHorizontalSubtreeHeight(box.children[i]);
    if (i > 0) sum += V_GAP;
  }
  box.subH = Math.max(box.h, sum);
  return box.subH;
}

function placeHorizontalSubtree(box, x, centerY, dir, nodesOut, edgesOut, parentBox) {
  box.x = dir >= 0 ? x : x - box.w;
  box.y = centerY - box.h / 2;
  nodesOut.push(box);
  if (parentBox) {
    edgesOut.push({
      from: parentBox,
      to: box,
      color: box.color,
      orientation: 'horizontal',
      dir,
    });
  }
  if (box.children.length === 0) return;
  let totalKidsH = 0;
  for (let i = 0; i < box.children.length; i++) {
    totalKidsH += box.children[i].subH;
    if (i > 0) totalKidsH += V_GAP;
  }
  let cursorY = centerY - totalKidsH / 2;
  const nextX = dir >= 0 ? box.x + box.w + H_GAP : box.x - H_GAP;
  for (const child of box.children) {
    const childCenterY = cursorY + child.subH / 2;
    placeHorizontalSubtree(child, nextX, childCenterY, dir, nodesOut, edgesOut, box);
    cursorY += child.subH + V_GAP;
  }
}

/**
 * Vertical wing helper (for top-down and four-way top/bottom wings):
 * L1 branch centered over its children; L2 columns arranged side-by-side, L3+ stacked tightly beneath each L2.
 */
function measureVerticalBranch(box) {
  if (box.children.length === 0) {
    box.subW = box.w;
    box.subH = box.h;
    return;
  }
  // Lay out immediate children side by side; deeper descendants stack vertically under each child
  let colsW = 0;
  let maxColH = 0;
  for (let i = 0; i < box.children.length; i++) {
    const child = box.children[i];
    measureVerticalStack(child);
    colsW += child.stackW;
    if (i > 0) colsW += 18;
    maxColH = Math.max(maxColH, child.stackH);
  }
  box.colsW = colsW;
  box.subW = Math.max(box.w, colsW);
  box.subH = box.h + 26 + maxColH;
}

function measureVerticalStack(box) {
  let maxW = box.w;
  let totalH = box.h;
  const flatDesc = [];
  function collect(b, indent) {
    for (const ch of b.children) {
      flatDesc.push({ box: ch, parent: b, indent });
      maxW = Math.max(maxW, ch.w + indent * 16);
      totalH += 10 + ch.h;
      collect(ch, indent + 1);
    }
  }
  collect(box, 1);
  box.stackW = maxW;
  box.stackH = totalH;
  box.flatDesc = flatDesc;
}

function placeVerticalBranch(box, centerX, anchorY, dirY, nodesOut, edgesOut, rootBox) {
  // dirY = +1 (downward from anchorY), dirY = -1 (upward from anchorY; anchorY is bottom edge)
  const topY = dirY > 0 ? anchorY : anchorY - box.subH;
  box.x = centerX - box.w / 2;
  box.y = dirY > 0 ? topY : topY + box.subH - box.h;
  nodesOut.push(box);
  edgesOut.push({
    from: rootBox,
    to: box,
    color: box.color,
    orientation: 'vertical',
    dir: dirY,
  });

  if (box.children.length === 0) return;

  let cursorX = centerX - box.colsW / 2;
  for (const child of box.children) {
    const colCenterX = cursorX + child.stackW / 2;
    if (dirY > 0) {
      let y = box.y + box.h + 26;
      child.x = colCenterX - child.w / 2;
      child.y = y;
      nodesOut.push(child);
      edgesOut.push({ from: box, to: child, color: box.color, orientation: 'vertical', dir: 1 });
      y += child.h + 10;
      for (const item of child.flatDesc) {
        item.box.x = cursorX + item.indent * 16;
        item.box.y = y;
        nodesOut.push(item.box);
        edgesOut.push({ from: item.parent, to: item.box, color: box.color, orientation: 'step', dir: 1 });
        y += item.box.h + 10;
      }
    } else {
      // Upward wing: place child block ABOVE branch box so everything sits inside [topY, box.y - 26]
      const blockBottom = box.y - 26;
      let y = blockBottom - child.stackH;
      child.x = colCenterX - child.w / 2;
      child.y = y;
      nodesOut.push(child);
      edgesOut.push({ from: box, to: child, color: box.color, orientation: 'vertical', dir: -1 });
      y += child.h + 10;
      for (const item of child.flatDesc) {
        item.box.x = cursorX + item.indent * 16;
        item.box.y = y;
        nodesOut.push(item.box);
        edgesOut.push({ from: item.parent, to: item.box, color: box.color, orientation: 'step', dir: 1 });
        y += item.box.h + 10;
      }
    }
    cursorX += child.stackW + 18;
  }
}

function finalizeCoordinates(nodes, edges, model, mode) {
  const headerH = model.subtitle ? 74 : 52;
  const margin = 36;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.w);
    maxY = Math.max(maxY, n.y + n.h);
  }
  const shiftX = margin - minX;
  const shiftY = margin + headerH - minY;
  for (const n of nodes) {
    n.x = Math.round(n.x + shiftX);
    n.y = Math.round(n.y + shiftY);
  }
  const width = Math.max(640, Math.ceil(maxX - minX + margin * 2));
  const height = Math.max(360, Math.ceil(maxY - minY + margin * 2 + headerH));
  return {
    mode,
    width,
    height,
    headerH,
    title: model.title,
    subtitle: model.subtitle,
    nodes,
    edges,
  };
}

export function computeMindmapLayout(model, { layout = 'auto', respectCollapsed = false } = {}) {
  const mode = resolveLayoutMode(model, layout || model.layout || 'auto');
  const rootBox = measureNodeBox(model.root, 0, respectCollapsed);
  rootBox.x = -rootBox.w / 2;
  rootBox.y = -rootBox.h / 2;

  const nodes = [rootBox];
  const edges = [];
  const rawBranches = visibleChildren(model.root, respectCollapsed);

  const branchBoxes = rawBranches.map((br, idx) => {
    const color = BRANCH_PALETTE[idx % BRANCH_PALETTE.length];
    return {
      index: idx,
      weight: countSubtree(br, respectCollapsed),
      color,
      raw: br,
    };
  });

  if (mode === 'tree-right') {
    const measured = branchBoxes.map((b) => buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'right'));
    measured.forEach(measureHorizontalSubtreeHeight);
    let totalH = measured.reduce((acc, m, i) => acc + m.subH + (i > 0 ? V_GAP : 0), 0);
    let curY = -totalH / 2;
    const startX = rootBox.x + rootBox.w + WING_GAP_X;
    for (const m of measured) {
      placeHorizontalSubtree(m, startX, curY + m.subH / 2, 1, nodes, edges, rootBox);
      curY += m.subH + V_GAP;
    }
    return finalizeCoordinates(nodes, edges, model, mode);
  }

  if (mode === 'balanced') {
    const right = [];
    const left = [];
    let rW = 0;
    let lW = 0;
    for (const b of branchBoxes) {
      if (rW <= lW) {
        right.push(buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'right'));
        rW += b.weight;
      } else {
        left.push(buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'left'));
        lW += b.weight;
      }
    }
    right.forEach(measureHorizontalSubtreeHeight);
    left.forEach(measureHorizontalSubtreeHeight);
    const placeWing = (list, dir) => {
      const totalH = list.reduce((acc, m, i) => acc + m.subH + (i > 0 ? V_GAP : 0), 0);
      let curY = -totalH / 2;
      const startX = dir > 0 ? rootBox.x + rootBox.w + WING_GAP_X : rootBox.x - WING_GAP_X;
      for (const m of list) {
        placeHorizontalSubtree(m, startX, curY + m.subH / 2, dir, nodes, edges, rootBox);
        curY += m.subH + V_GAP;
      }
    };
    placeWing(right, 1);
    placeWing(left, -1);
    return finalizeCoordinates(nodes, edges, model, mode);
  }

  if (mode === 'top-down') {
    const measured = branchBoxes.map((b) => buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'bottom'));
    measured.forEach(measureVerticalBranch);
    const totalW = measured.reduce((acc, m, i) => acc + m.subW + (i > 0 ? 28 : 0), 0);
    let curX = -totalW / 2;
    const anchorY = rootBox.y + rootBox.h + WING_GAP_Y;
    for (const m of measured) {
      placeVerticalBranch(m, curX + m.subW / 2, anchorY, 1, nodes, edges, rootBox);
      curX += m.subW + 28;
    }
    return finalizeCoordinates(nodes, edges, model, mode);
  }

  // four-way radiating layout with deterministic non-overlapping wing invariants:
  // Sort by subtree weight descending: heaviest 2 wings go right & left; lighter wings alternate top & bottom.
  const sorted = [...branchBoxes].sort((a, b) => b.weight - a.weight || a.index - b.index);
  const rightRaw = [];
  const leftRaw = [];
  const topRaw = [];
  const bottomRaw = [];

  for (let i = 0; i < sorted.length; i++) {
    if (i === 0) rightRaw.push(sorted[i]);
    else if (i === 1) leftRaw.push(sorted[i]);
    else if (i === 2) topRaw.push(sorted[i]);
    else if (i === 3) bottomRaw.push(sorted[i]);
    else {
      // Assign extra branches to whichever of the 4 wings has lowest weight
      const buckets = [
        { arr: rightRaw, w: rightRaw.reduce((s, x) => s + x.weight, 0) },
        { arr: leftRaw, w: leftRaw.reduce((s, x) => s + x.weight, 0) },
        { arr: topRaw, w: topRaw.reduce((s, x) => s + x.weight, 0) },
        { arr: bottomRaw, w: bottomRaw.reduce((s, x) => s + x.weight, 0) },
      ].sort((a, b) => a.w - b.w);
      buckets[0].arr.push(sorted[i]);
    }
  }

  const right = rightRaw.map((b) => buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'right'));
  const left = leftRaw.map((b) => buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'left'));
  const top = topRaw.map((b) => buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'top'));
  const bottom = bottomRaw.map((b) => buildMeasuredTree(b.raw, 1, respectCollapsed, b.color, 'bottom'));

  right.forEach(measureHorizontalSubtreeHeight);
  left.forEach(measureHorizontalSubtreeHeight);
  top.forEach(measureVerticalBranch);
  bottom.forEach(measureVerticalBranch);

  const rightH = right.reduce((acc, m, i) => acc + m.subH + (i > 0 ? V_GAP : 0), 0);
  const leftH = left.reduce((acc, m, i) => acc + m.subH + (i > 0 ? V_GAP : 0), 0);
  const sideHalfH = Math.max(rootBox.h / 2, rightH / 2, leftH / 2);

  // Place right & left wings centered around y = 0
  let curY = -rightH / 2;
  for (const m of right) {
    placeHorizontalSubtree(m, rootBox.x + rootBox.w + WING_GAP_X, curY + m.subH / 2, 1, nodes, edges, rootBox);
    curY += m.subH + V_GAP;
  }
  curY = -leftH / 2;
  for (const m of left) {
    placeHorizontalSubtree(m, rootBox.x - WING_GAP_X, curY + m.subH / 2, -1, nodes, edges, rootBox);
    curY += m.subH + V_GAP;
  }

  // Strictly offset top & bottom wings beyond sideHalfH + WING_GAP_Y so zero AABB overlap is guaranteed
  if (top.length > 0) {
    const topW = top.reduce((acc, m, i) => acc + m.subW + (i > 0 ? 28 : 0), 0);
    let curX = -topW / 2;
    const topAnchorBottomY = -(sideHalfH + WING_GAP_Y);
    for (const m of top) {
      placeVerticalBranch(m, curX + m.subW / 2, topAnchorBottomY, -1, nodes, edges, rootBox);
      curX += m.subW + 28;
    }
  }
  if (bottom.length > 0) {
    const botW = bottom.reduce((acc, m, i) => acc + m.subW + (i > 0 ? 28 : 0), 0);
    let curX = -botW / 2;
    const botAnchorTopY = sideHalfH + WING_GAP_Y;
    for (const m of bottom) {
      placeVerticalBranch(m, curX + m.subW / 2, botAnchorTopY, 1, nodes, edges, rootBox);
      curX += m.subW + 28;
    }
  }

  return finalizeCoordinates(nodes, edges, model, mode);
}

/**
 * Helper for automated AABB zero-overlap verification.
 */
export function findOverlappingNodePairs(nodes, padding = 0) {
  const overlaps = [];
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const hitX = a.x - padding < b.x + b.w && a.x + a.w + padding > b.x;
      const hitY = a.y - padding < b.y + b.h && a.y + a.h + padding > b.y;
      if (hitX && hitY) {
        overlaps.push([a.node.id, b.node.id]);
      }
    }
  }
  return overlaps;
}
