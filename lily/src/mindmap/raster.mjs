import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function validatePngBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) {
    throw new Error('PNG_INVALID: output buffer too small');
  }
  if (!buf.subarray(0, 8).equals(PNG_MAGIC)) {
    throw new Error('PNG_INVALID: missing PNG magic header');
  }
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  if (width <= 0 || height <= 0) {
    throw new Error(`PNG_INVALID: non-positive dimensions ${width}x${height}`);
  }
  return { width, height, bytes: buf.length };
}

async function tryResvg(svg, scale = 2) {
  try {
    const mod = await import('@resvg/resvg-js');
    const Resvg = mod.Resvg || mod.default?.Resvg;
    if (!Resvg) return null;
    const r = new Resvg(svg, { fitTo: { mode: 'zoom', value: scale } });
    return Buffer.from(r.render().asPng());
  } catch {
    return null;
  }
}

async function trySharp(svg) {
  try {
    const mod = await import('sharp');
    const sharp = mod.default || mod;
    if (typeof sharp !== 'function') return null;
    return await sharp(Buffer.from(svg, 'utf8'), { density: 144 }).png().toBuffer();
  } catch {
    return null;
  }
}

async function tryRsvgConvert(svg, scale = 2) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-rsvg-'));
  const svgFile = path.join(tmpDir, 'in.svg');
  const pngFile = path.join(tmpDir, 'out.png');
  try {
    await fs.writeFile(svgFile, svg, 'utf8');
    await execFileAsync('rsvg-convert', ['-z', String(scale), '-o', pngFile, svgFile], { timeout: 15000 });
    return await fs.readFile(pngFile);
  } catch {
    return null;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

async function tryMacQlmanage(svg) {
  if (process.platform !== 'darwin') return null;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lily-qa-ql-'));
  const svgFile = path.join(tmpDir, 'in.svg');
  try {
    await fs.writeFile(svgFile, svg, 'utf8');
    await execFileAsync('qlmanage', ['-t', '-s', '1920', '-o', tmpDir, svgFile], { timeout: 15000 });
    const outPng = path.join(tmpDir, 'in.svg.png');
    return await fs.readFile(outPng);
  } catch {
    return null;
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Self-contained zero-browser PNG rasterizer chain (zero external skill dependency):
 * @resvg/resvg-js -> sharp -> rsvg-convert -> macOS qlmanage
 */
export async function rasterizeSvgToPng(svg, outPngPath, { scale = 2 } = {}) {
  const backends = [
    { name: 'resvg', fn: () => tryResvg(svg, scale) },
    { name: 'sharp', fn: () => trySharp(svg) },
    { name: 'rsvg-convert', fn: () => tryRsvgConvert(svg, scale) },
    { name: 'qlmanage', fn: () => tryMacQlmanage(svg) },
  ];

  for (const b of backends) {
    const buf = await b.fn();
    if (buf) {
      const meta = validatePngBuffer(buf);
      await fs.mkdir(path.dirname(outPngPath), { recursive: true });
      await fs.writeFile(outPngPath, buf);
      return { backend: b.name, path: outPngPath, ...meta };
    }
  }

  throw new Error(
    'PNG_RASTERIZER_UNAVAILABLE: no zero-browser SVG->PNG backend found (tried @resvg/resvg-js, sharp, rsvg-convert, qlmanage). Install librsvg (`brew install librsvg` / `apt-get install librsvg2-bin`) or run with `--no-png` and export PNG from mindmap.html.',
  );
}
