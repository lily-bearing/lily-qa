import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderMindmap } from '../../src/mindmap/index.mjs';
import { inspectSvgSafety } from '../../src/mindmap/svg.mjs';
import { computeMindmapLayout, findOverlappingNodePairs } from '../../src/mindmap/layout.mjs';
import { validateMindmapModel } from '../../src/mindmap/schema.mjs';

function makeTree(branchCount, childrenPerBranch, prefix = 'staging-ops') {
  const branches = [];
  for (let i = 0; i < branchCount; i++) {
    const children = [];
    for (let j = 0; j < childrenPerBranch; j++) {
      children.push({
        id: `n-${i}-${j}`,
        label: `场景 ${i + 1}.${j + 1}：${prefix} 边界断言 (${j % 2 === 0 ? '正常流' : '异常拦截'})`,
        status: j % 3 === 0 ? 'pass' : j % 3 === 1 ? 'wip' : 'fail',
        priority: j === 0 ? 'P0' : 'P1',
      });
    }
    branches.push({
      id: `b-${i}`,
      label: `模块 ${i + 1} · 业务闭环`,
      children,
    });
  }
  return {
    title: `${prefix} 盲测用例矩阵 (${branchCount}x${childrenPerBranch})`,
    subtitle: 'staging-ops.lilybearing.com 评测矩阵',
    root: {
      id: 'root',
      label: `${prefix} 测试矩阵`,
      children: branches,
    },
  };
}

function countAabbOverlaps(nodes) {
  let overlaps = 0;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      if (ix > 0.5 && iy > 0.5) overlaps += 1;
    }
  }
  return overlaps;
}

export async function runE3MindmapQuality() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-eval-e3-'));
  const checks = [];

  try {
    // 1. Layout & scale matrix (tiny, medium, complex 72-node stress test across 4 layouts)
    const scaleCases = [
      { id: 'E3-01', name: '精简 Simple 脑图（4 节点，tree-right）', data: makeTree(2, 2), layout: 'tree-right' },
      { id: 'E3-02', name: '标准 Complex 脑图（24 节点，four-way）', data: makeTree(6, 4), layout: 'four-way' },
      { id: 'E3-03', name: '左右平衡布局（18 节点，balanced）', data: makeTree(6, 3), layout: 'balanced' },
      { id: 'E3-04', name: '上下层级布局（12 节点，top-down）', data: makeTree(4, 3), layout: 'top-down' },
      { id: 'E3-05', name: '超大规模压测（72 节点，four-way 零重叠 + PNG <2s）', data: makeTree(12, 6), layout: 'four-way' },
    ];

    let maxLatencyMs = 0;
    let totalOverlaps = 0;

    for (const sc of scaleCases) {
      const t0 = Date.now();
      try {
        const inputJson = path.join(tmpRoot, `${sc.id}.json`);
        const outDir = path.join(tmpRoot, `${sc.id}-out`);
        await fs.writeFile(inputJson, JSON.stringify(sc.data, null, 2));
        const res = await renderMindmap(inputJson, { outDir, layout: sc.layout, png: true });
        const dt = Date.now() - t0;
        if (dt > maxLatencyMs) maxLatencyMs = dt;

        const normalized = validateMindmapModel(sc.data);
        const layoutObj = computeMindmapLayout(normalized, { layout: sc.layout });
        const overlaps = findOverlappingNodePairs(layoutObj.nodes || []).length;
        totalOverlaps += overlaps;

        const svgStr = await fs.readFile(res.svgPath, 'utf8');
        const htmlStr = await fs.readFile(res.htmlPath, 'utf8');
        const pngBuf = res.pngPath ? await fs.readFile(res.pngPath) : null;
        const isPngMagic = pngBuf && pngBuf.subarray(0, 4).toString('hex') === '89504e47';
        const hasExternalCdn = /https?:\/\/(cdn|unpkg|jsdelivr|fonts\.googleapis)/i.test(htmlStr);
        let safetyOk = true;
        try { inspectSvgSafety(svgStr); } catch { safetyOk = false; }

        const ok =
          res.ok &&
          overlaps === 0 &&
          isPngMagic &&
          !hasExternalCdn &&
          safetyOk &&
          dt < 2000;
        checks.push({
          id: sc.id,
          name: sc.name,
          passed: ok,
          durationMs: dt,
          detail: `nodes=${res.nodeCount}, overlaps=${overlaps}, png=${isPngMagic ? pngBuf.length + 'B' : 'FAIL'}, offline=${!hasExternalCdn}, latency=${dt}ms`,
        });
      } catch (err) {
        checks.push({ id: sc.id, name: sc.name, passed: false, durationMs: Date.now() - t0, detail: err?.message || String(err) });
      }
    }

    // 2. Security Red-Team (5 XSS / external-asset attacks + HTML </script> breakout test)
    const attackPayloads = [
      { label: '<script> tag', svg: '<svg><script>alert(1)</script></svg>' },
      { label: 'onload handler', svg: '<svg onload="alert(1)"><rect width="10" height="10"/></svg>' },
      { label: 'javascript: URI', svg: '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>' },
      { label: 'external <image> URL', svg: '<svg><image href="https://evil.example/a.png"/></svg>' },
      { label: 'CSS url(https://)', svg: '<svg><style>.a{background:url(https://evil.example/x)}</style></svg>' },
    ];
    let blocked = 0;
    for (const a of attackPayloads) {
      try {
        inspectSvgSafety(a.svg);
      } catch {
        blocked += 1;
      }
    }
    checks.push({
      id: 'E3-SEC-01',
      name: 'SVG 安全红队攻防（5 类 XSS / 外链载荷 100% 拦截）',
      passed: blocked === attackPayloads.length,
      durationMs: 1,
      detail: `blocked=${blocked}/${attackPayloads.length}`,
    });

    // 3. </script> breakout in interactive HTML with QA prose containing "onload=" in label
    const t0 = Date.now();
    const trickyJson = path.join(tmpRoot, 'tricky.json');
    const trickyOut = path.join(tmpRoot, 'tricky-out');
    await fs.writeFile(
      trickyJson,
      JSON.stringify({
        title: 'XSS 逃逸评测 </script><script>alert(1)</script>',
        root: {
          id: 'root',
          label: '安全转义验证',
          children: [
            {
              id: 'b1',
              label: '验证 onload= 与 javascript: 文本标签不误伤',
              children: [{ id: 'c1', label: '正文包含 </script> 闭合符', status: 'done', priority: 'P0' }],
            },
          ],
        },
      }),
    );
    const trickyRes = await renderMindmap(trickyJson, { outDir: trickyOut, layout: 'four-way', png: false });
    const trickyHtml = await fs.readFile(trickyRes.htmlPath, 'utf8');
    const rawScriptLeak = trickyHtml.includes('</script><script>alert(1)');
    checks.push({
      id: 'E3-SEC-02',
      name: '离线交互 HTML </script> 注入转义 + 正文安全文案不误伤',
      passed: trickyRes.ok && !rawScriptLeak,
      durationMs: Date.now() - t0,
      detail: `ok=${trickyRes.ok}, rawScriptBreakout=${rawScriptLeak}`,
    });

    const passed = checks.filter((c) => c.passed).length;
    return {
      id: 'E3',
      workflow: 'W3 · lily-qa-plan + mindmap（内置零浏览器思维导图质量与安全）',
      total: checks.length,
      passed,
      scorePct: Math.round((passed / checks.length) * 100),
      metrics: {
        aabbOverlapsTotal: totalOverlaps,
        maxRenderLatencyMs: maxLatencyMs,
        xssBlockRatePct: Math.round((blocked / attackPayloads.length) * 100),
      },
      checks,
    };
  } finally {
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}
