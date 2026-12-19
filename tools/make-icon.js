'use strict';
// Draws the program icon: a swirl in Debian red that runs out into a short
// tip, with the black block of a terminal cursor next to it, on a
// transparent background. Writes
//   build/icon.svg   the drawing
//   build/icon.png   512 px
//   build/icon.ico   16 to 256 px for Windows; the small sizes get a stronger
//                    line, fewer turns and a cursor on whole pixels, so they
//                    stay clear
//
//   node tools/make-icon.js
//
// Electron (Chromium) draws the pictures, with its own files in a temporary
// folder that is removed afterwards; the PNG and ICO files are written
// here, so they carry no metadata. Nothing is downloaded.

const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');

const RED = '#D70A53';
const CURSOR = '#111111';
const OUT = path.join(__dirname, '..', 'build');

// on a 256 grid. turns: windings of the swirl; w: line width; r0/r1: inner
// and outer radius; grow: how fast the radius grows (>1: small inner loop,
// wide outer one); side: the line is fuller on the left, like a brush;
// inner: width in the inner loop; endDeg: the swirl ends this far past the
// bottom; taper/endW: the last part thins to this share of the width;
// gap/cw/ch: cursor distance, width, height; pad: margin
const MASTER = {
  turns: 1.6, w: 13, r0: 13, r1: 76, grow: 1.35, side: 0.3, inner: 0.65,
  endDeg: 30, taper: 0.2, endW: 0.45, gap: 14, cw: 22, ch: 44, rx: 2, pad: 10,
};
const SMALL = {
  16: { turns: 1.08, w: 28, r0: 26, r1: 70, grow: 1.0, side: 0.12, inner: 0.85, endDeg: 20, taper: 0.15, endW: 0.6, gap: 14, cw: 30, ch: 60, rx: 0, pad: 4 },
  20: { turns: 1.2, w: 25, r0: 21, r1: 72, grow: 1.1, side: 0.15, inner: 0.8, endDeg: 22, taper: 0.16, endW: 0.55, gap: 14, cw: 28, ch: 56, rx: 0, pad: 5 },
  24: { turns: 1.32, w: 21, r0: 17, r1: 74, grow: 1.2, side: 0.2, inner: 0.75, endDeg: 25, taper: 0.18, endW: 0.5, gap: 14, cw: 26, ch: 52, rx: 0, pad: 6 },
  32: { turns: 1.45, w: 19, r0: 15, r1: 75, grow: 1.25, side: 0.24, inner: 0.7, endDeg: 28, taper: 0.19, endW: 0.48, gap: 14, cw: 24, ch: 48, rx: 0, pad: 7 },
  40: { turns: 1.5, w: 17, r0: 14, r1: 75, grow: 1.3, side: 0.26, inner: 0.68, endDeg: 30, taper: 0.2, endW: 0.46, gap: 14, cw: 23, ch: 46, rx: 1, pad: 8 },
  48: { turns: 1.55, w: 15, r0: 14, r1: 76, grow: 1.32, side: 0.28, inner: 0.66, endDeg: 30, taper: 0.2, endW: 0.45, gap: 14, cw: 22, ch: 44, rx: 1, pad: 9 },
};
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];

const f = (n) => (Math.round(n * 100) / 100).toString();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// the swirl's centre line and its width at each point
function swirl(p, steps) {
  const t1 = 1.5 * Math.PI + (p.endDeg * Math.PI) / 180 + 2 * Math.PI;
  const t0 = t1 - p.turns * 2 * Math.PI;
  const pts = [], ws = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const th = t0 + (t1 - t0) * u;
    const r = p.r0 + (p.r1 - p.r0) * Math.pow(u, p.grow);
    pts.push([r * Math.cos(th), -r * Math.sin(th)]);
    const body = p.inner + (1 - p.inner) * smooth(0, 0.6, u);
    const brush = 1 + p.side * Math.cos(th - Math.PI) * smooth(0.3, 0.6, u);
    const end = 1 - (1 - p.endW) * smooth(1 - p.taper, 1, u);
    ws.push(p.w * body * brush * end);
  }
  return { pts, ws };
}

// a line of varying width as one filled outline with round ends
function outline(points, widths) {
  const n = points.length;
  const L = [], R = [];
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)], b = points[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    const h = widths[i] / 2;
    L.push([points[i][0] - ty * h, points[i][1] + tx * h]);
    R.push([points[i][0] + ty * h, points[i][1] - tx * h]);
  }
  const h0 = widths[0] / 2, h1 = widths[n - 1] / 2;
  const pt = (q) => `${f(q[0])} ${f(q[1])}`;
  return `M${L.map(pt).join(' L')} A${f(h1)} ${f(h1)} 0 0 0 ${pt(R[n - 1])} L` +
    `${R.slice().reverse().map(pt).join(' L')} A${f(h0)} ${f(h0)} 0 0 0 ${pt(L[0])} Z`;
}

// the icon as SVG; for a pixel size the cursor sits on whole pixels
function svg(size) {
  const p = size && SMALL[size] ? SMALL[size] : MASTER;
  const { pts, ws } = swirl(p, size && size <= 48 ? 240 : 360);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  pts.forEach((q, i) => {
    const h = ws[i] / 2;
    minX = Math.min(minX, q[0] - h); maxX = Math.max(maxX, q[0] + h);
    minY = Math.min(minY, q[1] - h); maxY = Math.max(maxY, q[1] + h);
  });
  const curX = maxX + p.gap;
  const right = curX + p.cw;
  const k = Math.min((256 - 2 * p.pad) / (right - minX), (256 - 2 * p.pad) / (maxY - minY));
  const tx = 128 - (k * (minX + right)) / 2;
  const ty = 128 - (k * (minY + maxY)) / 2;
  // the cursor in viewBox units, snapped to the pixel grid of `size`
  let x = curX * k + tx, y = (maxY - p.ch) * k + ty, w = p.cw * k, h = p.ch * k;
  if (size) {
    const px = size / 256;
    const x0 = Math.round(x * px), x1 = Math.max(x0 + 1, Math.round((x + w) * px));
    const y1 = Math.round((y + h) * px), y0 = Math.min(y1 - 2, Math.round(y * px));
    [x, y, w, h] = [x0 / px, y0 / px, (x1 - x0) / px, (y1 - y0) / px];
  }
  const dim = size || 256;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 256 256">` +
    `<path transform="matrix(${f(k)} 0 0 ${f(k)} ${f(tx)} ${f(ty)})" fill="${RED}" d="${outline(pts, ws)}"/>` +
    `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(p.rx * k)}" fill="${CURSOR}"/></svg>\n`;
}

// ------------------------------------------------------------ files --
const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// rgba: n*n*4 bytes, straight alpha
function png(n, rgba) {
  const chunk = (type, data) => {
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4);
  ihdr[8] = 8; ihdr[9] = 6;   // 8 bits, RGBA
  const raw = Buffer.alloc((n * 4 + 1) * n);
  for (let y = 0; y < n; y++) rgba.copy(raw, y * (n * 4 + 1) + 1, y * n * 4, (y + 1) * n * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// an icon image as a 32-bit DIB (BGRA, bottom-up) with its AND mask
function dib(n, rgba) {
  const head = Buffer.alloc(40);
  head.writeUInt32LE(40, 0); head.writeInt32LE(n, 4); head.writeInt32LE(n * 2, 8);
  head.writeUInt16LE(1, 12); head.writeUInt16LE(32, 14); head.writeUInt32LE(n * n * 4, 20);
  const px = Buffer.alloc(n * n * 4);
  const row = Math.ceil(n / 32) * 4;
  const mask = Buffer.alloc(row * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const s = (y * n + x) * 4, d = ((n - 1 - y) * n + x) * 4;
      px[d] = rgba[s + 2]; px[d + 1] = rgba[s + 1]; px[d + 2] = rgba[s]; px[d + 3] = rgba[s + 3];
      if (rgba[s + 3] === 0) mask[(n - 1 - y) * row + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return Buffer.concat([head, px, mask]);
}

function ico(images) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = head.length + dir.length;
  images.forEach((img, i) => {
    const o = i * 16;
    dir[o] = img.n >= 256 ? 0 : img.n; dir[o + 1] = img.n >= 256 ? 0 : img.n;
    dir.writeUInt16LE(1, o + 4); dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(img.data.length, o + 8); dir.writeUInt32LE(offset, o + 12);
    offset += img.data.length;
  });
  return Buffer.concat([head, dir, ...images.map((img) => img.data)]);
}

// ----------------------------------------------------------- drawing --
async function draw(tmp) {
  const { app, BrowserWindow } = require('electron');
  app.setPath('userData', tmp);
  app.commandLine.appendSwitch('disable-http-cache');
  app.disableHardwareAcceleration();
  await app.whenReady();
  const win = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  await win.loadURL('data:text/html,<!doctype html><title>icon</title>');
  const pixels = async (svgText, n) => Buffer.from(await win.webContents.executeJavaScript(`(async () => {
    const img = new Image();
    img.src = 'data:image/svg+xml;base64,${Buffer.from(svgText).toString('base64')}';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = ${n};
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, ${n}, ${n});
    const d = g.getImageData(0, 0, ${n}, ${n}).data;
    let s = '';
    for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode.apply(null, d.subarray(i, i + 8192));
    return btoa(s);
  })()`), 'base64');

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'icon.svg'), svg(0));
  fs.writeFileSync(path.join(OUT, 'icon.png'), png(512, await pixels(svg(0).replace(/width="256" height="256"/, 'width="512" height="512"'), 512)));
  const images = [];
  for (const n of ICO_SIZES) {
    const rgba = await pixels(svg(n), n);
    images.push({ n, data: n >= 256 ? png(n, rgba) : dib(n, rgba) });
  }
  fs.writeFileSync(path.join(OUT, 'icon.ico'), ico(images));
  console.log(`build/icon.svg, build/icon.png (512 px), build/icon.ico (${ICO_SIZES.join(', ')} px)`);
  win.destroy();
  app.quit();
}

// run directly (Electron starts its app file without making it require.main)
if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  if (process.versions.electron) {
    draw(process.argv[2]).catch((err) => { console.error(err); process.exit(1); });
  } else {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rootcamp-icon-'));
    const r = require('child_process').spawnSync(require('electron'), [__filename, tmp], { stdio: 'inherit' });
    fs.rmSync(tmp, { recursive: true, force: true });
    process.exit(r.status === null ? 1 : r.status);
  }
}

module.exports = { svg, ICO_SIZES };
