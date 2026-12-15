// Generates the Stirps app icon, Android adaptive icon foreground and splash
// mark as PNGs, with no dependencies (Node zlib + a tiny PNG encoder).
//
// The mark: one root node splitting into three equal nodes ("stirps" = the stock), in
// ink #171317, drawn from a signed-distance field so edges are anti-aliased.
//
//   node scripts/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'assets', 'images');
const INK = [0x17, 0x13, 0x17];
const WHITE = [0xff, 0xff, 0xff];

// Geometry in a unit square (0..1), y down: one root node splitting into three
// equal nodes below. "Stirps" is the family stock; the mark is also the product:
// one root, equal shares. (Earlier seed-and-roots drafts read as a stick figure.)
const R = 0.088;
const ROOT_NODE = { x: 0.5, y: 0.27 };
const CHILDREN = [
  { x: 0.24, y: 0.72 },
  { x: 0.5, y: 0.72 },
  { x: 0.76, y: 0.72 },
];
const NODES = [ROOT_NODE, ...CHILDREN].map((c) => ({ ...c, r: R }));
const STROKE = 0.05;
const SEGMENTS = CHILDREN.map((c) => [ROOT_NODE, c]);

function distToSegment(px, py, a, b) {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((px - a.x) * vx + (py - a.y) * vy) / (vx * vx + vy * vy)));
  return Math.hypot(px - (a.x + t * vx), py - (a.y + t * vy));
}

/** Signed distance (negative inside) from the mark, in unit-square units. */
function sdf(x, y) {
  let d = Infinity;
  for (const n of NODES) d = Math.min(d, Math.hypot(x - n.x, y - n.y) - n.r);
  for (const [a, b] of SEGMENTS) d = Math.min(d, distToSegment(x, y, a, b) - STROKE / 2);
  return d;
}

/**
 * Renders the mark into an RGBA buffer.
 * scale: how much of the canvas the unit square occupies (1 = full).
 */
function render(size, { scale, background }) {
  const buf = Buffer.alloc(size * size * 4);
  const offset = (1 - scale) / 2;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const ux = ((px + 0.5) / size - offset) / scale;
      const uy = ((py + 0.5) / size - offset) / scale;
      const dPx = sdf(ux, uy) * scale * size; // distance in pixels
      const cover = Math.max(0, Math.min(1, 0.5 - dPx));
      const i = (py * size + px) * 4;
      if (background) {
        for (let c = 0; c < 3; c++) buf[i + c] = Math.round(background[c] * (1 - cover) + INK[c] * cover);
        buf[i + 3] = 255;
      } else {
        buf[i] = INK[0];
        buf[i + 1] = INK[1];
        buf[i + 2] = INK[2];
        buf[i + 3] = Math.round(cover * 255);
      }
    }
  }
  return buf;
}

// ---------------------------------------------------------------- PNG encoder
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
const files = {
  // Launcher icon: white square, mark at 72% so it reads at small sizes.
  'icon.png': png(1024, render(1024, { scale: 0.72, background: WHITE })),
  // Adaptive icon foreground: transparent, mark inside Android's 66% safe zone.
  'adaptive-icon.png': png(1024, render(1024, { scale: 0.5, background: null })),
  // Splash mark (shown centred on white by expo-splash-screen).
  'splash-icon.png': png(512, render(512, { scale: 0.8, background: null })),
  // Notification / favicon size check.
  'favicon.png': png(48, render(48, { scale: 0.9, background: WHITE })),
};
for (const [name, data] of Object.entries(files)) {
  writeFileSync(resolve(OUT, name), data);
  console.log(`${name}: ${data.length} bytes`);
}
