import fs from 'node:fs/promises';
import path from 'node:path';
import { VALID_LAYOUTS, validateMindmapModel } from './schema.mjs';
import { computeMindmapLayout, findOverlappingNodePairs } from './layout.mjs';
import { renderMindmapSvg } from './svg.mjs';
import { rasterizeSvgToPng } from './raster.mjs';
import { buildMindmapHtml } from './html.mjs';

export { validateMindmapModel } from './schema.mjs';
export { computeMindmapLayout, findOverlappingNodePairs, resolveLayoutMode } from './layout.mjs';
export { renderMindmapSvg, inspectSvgSafety } from './svg.mjs';
export { rasterizeSvgToPng, validatePngBuffer } from './raster.mjs';
export { buildMindmapHtml } from './html.mjs';

/**
 * Atomic 3-piece mindmap publisher (zero external skill dependency, zero browser):
 * - mindmap.svg (always full-expanded, zero <script>, zero external URL)
 * - mindmap.png (always full-expanded, zero-browser rasterizer)
 * - mindmap.html (100% offline interactive viewer respecting initial collapsed state)
 */
export async function renderMindmap(input, { outDir, layout, png = true, scale = 2 } = {}) {
  const raw = typeof input === 'string' ? JSON.parse(await fs.readFile(input, 'utf8')) : input;
  const model = validateMindmapModel(raw);
  const chosenLayout = layout || model.layout || 'auto';
  if (!VALID_LAYOUTS.includes(chosenLayout)) {
    throw new Error(`MINDMAP_INVALID_LAYOUT: "${chosenLayout}" (expected ${VALID_LAYOUTS.join('|')})`);
  }

  // Static SVG/PNG ALWAYS expand all nodes regardless of node.collapsed
  const fullLayout = computeMindmapLayout(model, { layout: chosenLayout, respectCollapsed: false });
  const overlaps = findOverlappingNodePairs(fullLayout.nodes);
  if (overlaps.length > 0) {
    throw new Error(`MINDMAP_OVERLAP_DETECTED: ${JSON.stringify(overlaps.slice(0, 5))}`);
  }

  const svg = renderMindmapSvg(fullLayout, { interactive: false });
  const html = buildMindmapHtml(model, { initialLayout: chosenLayout });

  const absOut = path.resolve(outDir);
  await fs.mkdir(absOut, { recursive: true });
  const svgPath = path.join(absOut, 'mindmap.svg');
  const htmlPath = path.join(absOut, 'mindmap.html');
  const pngPath = path.join(absOut, 'mindmap.png');

  await fs.writeFile(svgPath, svg, 'utf8');
  await fs.writeFile(htmlPath, html, 'utf8');

  let pngResult = null;
  if (png) {
    pngResult = await rasterizeSvgToPng(svg, pngPath, { scale });
  }

  return {
    ok: true,
    layout: fullLayout.mode,
    nodeCount: model.nodeCount,
    width: fullLayout.width,
    height: fullLayout.height,
    svgPath,
    htmlPath,
    pngPath: pngResult ? pngResult.path : null,
    pngBackend: pngResult ? pngResult.backend : null,
    pngDimensions: pngResult ? { width: pngResult.width, height: pngResult.height } : null,
  };
}
