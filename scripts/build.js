const path = require('path');
const fs = require('fs');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'src', 'renderer', 'vendor');

fs.mkdirSync(out, { recursive: true });
esbuild.buildSync({
  entryPoints: [path.join(root, 'src', 'vendor-entry.js')],
  bundle: true, minify: true, format: 'iife', target: 'chrome130',
  outfile: path.join(out, 'vendor.js'),
});

const katexDist = path.join(root, 'node_modules', 'katex', 'dist');
fs.copyFileSync(path.join(katexDist, 'katex.min.css'), path.join(out, 'katex.min.css'));
fs.cpSync(path.join(katexDist, 'fonts'), path.join(out, 'fonts'), { recursive: true });
const figtree = path.join(root, 'node_modules', '@fontsource-variable', 'figtree');
fs.cpSync(path.join(figtree, 'files'), path.join(out, 'figtree'), { recursive: true });
fs.copyFileSync(path.join(figtree, 'LICENSE'), path.join(out, 'figtree', 'LICENSE'));
console.log('vendor bundle written to', path.relative(root, out));

function crc32(buf) {
  let c = ~0;
  for (const b of buf) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const i = y * (size * 4 + 1) + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', require('zlib').deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function appIcon(x, y, S = 512) {
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const r = S * 0.225;
  const m = S * 0.06;
  const dx = Math.max(m + r - x, 0, x - (S - m - r));
  const dy = Math.max(m + r - y, 0, y - (S - m - r));
  const inside = clamp(r - Math.hypot(dx, dy) + 0.5);
  if (inside <= 0) return [0, 0, 0, 0];
  const c = S / 2;
  const d = Math.hypot(x - c, y - c);
  const half = S * 0.036;
  // The ring is open at the top, with rounded ends, like the logo in the app.
  const rad = Math.PI / 180;
  const [from, to] = [-114 * rad, -50 * rad];
  const angle = Math.atan2(y - c, x - c);
  const end = (a) => Math.hypot(x - c - S * 0.24 * Math.cos(a), y - c - S * 0.24 * Math.sin(a));
  const off = angle > from && angle < to ? Math.min(end(from), end(to)) : Math.abs(d - S * 0.24);
  const w = Math.max(clamp(half - off + 0.5), clamp(S * 0.075 - d + 0.5));
  const [R, G, B] = [67, 48, 189].map((v) => v + (255 - v) * w);
  return [Math.round(R), Math.round(G), Math.round(B), Math.round(inside * 255)];
}

const buildDir = path.join(root, 'build');
fs.mkdirSync(buildDir, { recursive: true });
fs.writeFileSync(path.join(buildDir, 'icon.png'), png(512, (x, y) => appIcon(x, y)));
console.log('app icon written to build/icon.png');
