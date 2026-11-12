// Generates public/icons/icon-192.png and icon-512.png (same drawing as icon.svg), no dependencies.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const A = hex('#10b981'), B = hex('#047857'), CHECK = hex('#059669');

function inRoundRect(u, v, r = 112) {
  const cx = Math.min(Math.max(u, r), 512 - r), cy = Math.min(Math.max(v, r), 512 - r);
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}
function inTri(px, py, [ax, ay], [bx, by], [cx, cy]) {
  const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const s = ((ax - px) * (by - ay) - (bx - ax) * (ay - py)) / -d;
  const t = ((bx - px) * (cy - by) - (cx - bx) * (by - py)) / -d;
  const w = 1 - s - t;
  return s >= 0 && t >= 0 && w >= 0 || s <= 0 && t <= 0 && w <= 0;
}
function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function sample(u, v) {
  if (!inRoundRect(u, v)) return null;
  const onCheck = distSeg(u, v, 196, 236, 238, 278) < 15 || distSeg(u, v, 238, 278, 320, 196) < 15;
  const inBubble = ((u - 256) / 152) ** 2 + ((v - 248) / 136) ** 2 <= 1 || inTri(u, v, [150, 330], [134, 400], [215, 360]);
  if (inBubble && onCheck) return CHECK;
  if (inBubble) return [255, 255, 255];
  const t = (u + v) / 1024;
  return A.map((a, i) => Math.round(a + (B[i] - a) * t));
}

for (const size of [192, 512]) {
  const ss = 3;
  const buf = png(size, (x, y) => {
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < ss; i++) for (let j = 0; j < ss; j++) {
      const c = sample(((x + (i + 0.5) / ss) / size) * 512, ((y + (j + 0.5) / ss) / size) * 512);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
    }
    const n = ss * ss, k = a / 255 || 1;
    return [Math.round(r / k), Math.round(g / k), Math.round(b / k), Math.round(a / n)];
  });
  writeFileSync(new URL(`../public/icons/icon-${size}.png`, import.meta.url), buf);
  console.log(`icon-${size}.png`, buf.length, 'bytes');
}
