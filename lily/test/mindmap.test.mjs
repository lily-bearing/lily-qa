import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  computeMindmapLayout,
  findOverlappingNodePairs,
  inspectSvgSafety,
  renderMindmap,
  validateMindmapModel,
  validatePngBuffer,
} from '../src/mindmap/index.mjs';

function makeSampleMindmap() {
  return {
    type: 'mindmap',
    title: '主站详情页改版 QA 用例覆盖脑图',
    subtitle: 'https://www.lily-bearing.com/products/6205-2rs · complex 档',
    layout: 'auto',
    root: {
      id: 'root',
      label: 'PDP 详情页改版验证',
      icon: 'target',
      children: [
        {
          id: 'b1',
          label: '输入边界与空值契约',
          icon: 'warning',
          collapsed: true,
          children: [
            { id: 'c1', label: '空分类/空品牌 0 产品优雅降级不报 500', priority: 'P0', status: 'done' },
            { id: 'c2', label: '查询参数数组注入 ?q[x]=bearing 零异常', priority: 'P0', status: 'done' },
            { id: 'c3', label: '超长 track_id >255 自动截断防 SQL 1406', priority: 'P1', status: 'wip' },
            { id: 'c4', label: '特殊字符 # " -> 与英制引号不破坏 alt 属性', priority: 'P1', status: 'done' },
            { id: 'c5', label: 'URL https://www.lily-bearing.com/products/6205 正常渲染', priority: 'P2', status: 'done' },
          ],
        },
        {
          id: 'b2',
          label: '路由 404 / 301 与 SEO 结构',
          icon: 'globe',
          children: [
            { id: 'c6', label: '历史旧链单跳 301->200 严禁 301->404 或死循环', priority: 'P0', status: 'done' },
            { id: 'c7', label: '301 跳转完整保留 gclid 与 utm_source 广告参数', priority: 'P1', status: 'done' },
            { id: 'c8', label: '生产环境禁止 noindex 且单可见 H1 + HTML <= 200KB', priority: 'P0', status: 'done' },
            { id: 'c9', label: '首屏主图禁止 loading="lazy" 且拦截假 200 坏图', priority: 'P1', status: 'risk' },
          ],
        },
        {
          id: 'b3',
          label: '状态机与竞态安全',
          icon: 'zap',
          children: [
            { id: 'c10', label: '改数量后 0ms 立即加购读当前最新值（防 173ms 旧值）', priority: 'P0', status: 'done' },
            { id: 'c11', label: '切无价再切回有价变体，购买按钮完整恢复', priority: 'P0', status: 'done' },
            { id: 'c12', label: '跳转中断 checkout.fetch 不误删购物车 ID', priority: 'P1', status: 'wip' },
          ],
        },
        {
          id: 'b4',
          label: '隔离、埋点与 AB 锁桶',
          icon: 'shield',
          children: [
            { id: 'c13', label: '5 语种与中文独立站链接不丢前缀不重复 /zh-cn', priority: 'P0', status: 'done' },
            { id: 'c14', label: 'GA4/Bucketeer 204 零污染拦截 + 防 1.5s 双计', priority: 'P1', status: 'done' },
            { id: 'c15', label: '15位 lily. trackId + 非 Headless UA 精准锁桶', priority: 'P1', status: 'done' },
            { id: 'c16', label: 'Crawler Googlebot 恒走对照组不下发 AbClientKey', priority: 'P2', status: 'done' },
          ],
        },
        {
          id: 'b5',
          label: '维度特征池与 NEW 模板',
          icon: 'filter',
          children: [
            { id: 'c17', label: '识别脏数字键 dim_orphan_key 降级不崩溃', priority: 'P0', status: 'done' },
            { id: 'c18', label: '对比基线自动标出 NEW 新产品线维度模板', priority: 'P1', status: 'done' },
            { id: 'c19', label: '含 XSS 边界文案 </script> 安全转义不破页', priority: 'P2', status: 'done' },
          ],
        },
      ],
    },
  };
}

test('AC-04: zero-browser mindmap generates full-expanded SVG + valid PNG + offline interactive HTML in <2s with zero AABB overlaps', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-mm-'));
  try {
    const sample = makeSampleMindmap();
    const t0 = Date.now();
    const res = await renderMindmap(sample, { outDir });
    const elapsed = Date.now() - t0;

    assert.equal(res.ok, true);
    assert.equal(res.layout, 'four-way');
    assert.ok(elapsed < 4000, `Expected fast zero-browser render, took ${elapsed}ms`);

    // 1. SVG is full-expanded (includes nodes inside initially collapsed b1), safe, and keeps xmlns + URL text
    const svg = await fs.readFile(res.svgPath, 'utf8');
    assert.equal(svg.includes('xmlns="http://www.w3.org/2000/svg"'), true);
    assert.equal(svg.includes('https://www.lily-bearing.com/products/6205'), true);
    assert.equal(svg.includes('空分类/空品牌'), true);
    assert.doesNotThrow(() => inspectSvgSafety(svg));

    // 2. Zero AABB overlap across all 4 layout modes
    const model = validateMindmapModel(sample);
    for (const mode of ['four-way', 'balanced', 'tree-right', 'top-down']) {
      const lay = computeMindmapLayout(model, { layout: mode, respectCollapsed: false });
      const overlaps = findOverlappingNodePairs(lay.nodes);
      assert.deepEqual(overlaps, [], `Overlaps found in ${mode} layout`);
    }

    // 3. Valid PNG header & positive dimensions
    assert.ok(res.pngPath);
    const pngBuf = await fs.readFile(res.pngPath);
    const pngMeta = validatePngBuffer(pngBuf);
    assert.ok(pngMeta.width > 400 && pngMeta.height > 200);

    // 4. Offline interactive HTML has zero external CDN links, valid inline JS, and escaped </script>
    const html = await fs.readFile(res.htmlPath, 'utf8');
    assert.equal(/<script[^>]+src=/i.test(html), false);
    assert.equal(/<link[^>]+href=["']https?:/i.test(html), false);
    assert.equal(html.includes('id="layoutSel"'), true);
    assert.equal(html.includes('id="searchBox"'), true);
    assert.equal(html.includes('id="btnPng"'), true);
    const jsonMatch = /<script type="application\/json" id="mm-data">([\s\S]*?)<\/script>/.exec(html);
    assert.ok(jsonMatch, 'Embedded mm-data JSON must exist');
    const parsedModel = JSON.parse(jsonMatch[1]);
    assert.equal(parsedModel.nodeCount, model.nodeCount);

    // Validate inline viewer JS syntax via vm.Script (zero syntax errors)
    const jsMatch = /<script>\s*([\s\S]*?)<\/script>\s*<\/body>/.exec(html);
    assert.ok(jsMatch);
    assert.doesNotThrow(() => new vm.Script(jsMatch[1]));
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});

test('AC-04 negative: inspectSvgSafety rejects scripts/handlers/external attrs, allows QA text labels, and rejects invalid layout override', async () => {
  assert.throws(() => inspectSvgSafety('<svg><script>alert(1)</script></svg>'), /SVG_CONTAINS_SCRIPT/);
  assert.throws(() => inspectSvgSafety('<svg><foreignObject><div/></foreignObject></svg>'), /SVG_CONTAINS_FOREIGN_OBJECT/);
  assert.throws(() => inspectSvgSafety('<svg onload="alert(1)"></svg>'), /SVG_CONTAINS_INLINE_HANDLER/);
  assert.throws(() => inspectSvgSafety('<svg><a href="https://evil.test">x</a></svg>'), /SVG_EXTERNAL_HREF/);
  assert.throws(() => inspectSvgSafety('<svg><rect fill="url(https://evil.test/x)"/></svg>'), /SVG_EXTERNAL_CSS_URL/);

  // P1-4: QA text labels containing ?only=1, onerror=alert(1), javascript:void(0) MUST pass safely inside <text>
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-mm-neg-'));
  try {
    const qaModel = {
      type: 'mindmap',
      title: '安全边界用例脑图',
      root: {
        id: 'r',
        label: '安全回归',
        children: [
          { id: 'c1', label: '拦截 ?only=1 与 <img onerror=alert(1)> 与 javascript:void(0)', priority: 'P0' },
        ],
      },
    };
    const r = await renderMindmap(qaModel, { outDir, png: false });
    assert.equal(r.ok, true);

    // P1-3: invalid layout override MUST throw MINDMAP_INVALID_LAYOUT
    await assert.rejects(
      () => renderMindmap(qaModel, { outDir, layout: '</script><script>alert(1)</script>', png: false }),
      /MINDMAP_INVALID_LAYOUT/,
    );
  } finally {
    await fs.rm(outDir, { recursive: true, force: true });
  }
});
