const zlib = require("zlib");

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePNG(w, h, rgba) {
  const stride = w * 4 + 1;
  const raw = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * w * 4, (y + 1) * w * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0))
  ]);
}

function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
function mix(a, b, t) { return a + (b - a) * t; }
function hex(h) {
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

function render(size, maskable) {
  const buf = Buffer.alloc(size * size * 4);
  const px = 2 / size;
  const s = maskable ? 0.52 : 0.64;
  const top = hex("#2b3160");
  const bot = hex("#0f1220");
  const outer = hex("#ff8fb3");
  const deep = hex("#e0245e");
  const inner = hex("#b3124a");
  const center = hex("#ffe3ee");

  const petals = [];
  for (let k = 0; k < 6; k++) {
    const a = (k * 60 + 15) * Math.PI / 180;
    petals.push([Math.cos(a) * 0.52 * s, Math.sin(a) * 0.52 * s]);
  }
  const pr = 0.42 * s;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1;
      const v = (y + 0.5) / size * 2 - 1;

      const t = (v + 1) / 2;
      let r = mix(top[0], bot[0], t);
      let g = mix(top[1], bot[1], t);
      let b = mix(top[2], bot[2], t);

      let a = 1;
      if (!maskable) {
        const rad = 0.22;
        const qx = Math.abs(u) - (1 - rad);
        const qy = Math.abs(v) - (1 - rad);
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
        a = clamp(0.5 - d / px, 0, 1);
      }

      let cov = 0;
      for (let i = 0; i < petals.length; i++) {
        const d = Math.hypot(u - petals[i][0], v - petals[i][1]) - pr;
        const c = clamp(0.5 - d / px, 0, 1);
        if (c > cov) cov = c;
      }
      const dc = Math.hypot(u, v) / s;
      const tt = clamp(dc / 0.95, 0, 1);
      r = mix(r, mix(deep[0], outer[0], tt), cov);
      g = mix(g, mix(deep[1], outer[1], tt), cov);
      b = mix(b, mix(deep[2], outer[2], tt), cov);

      const ci = clamp(0.5 - (Math.hypot(u, v) - 0.40 * s) / px, 0, 1);
      r = mix(r, inner[0], ci);
      g = mix(g, inner[1], ci);
      b = mix(b, inner[2], ci);

      const cc = clamp(0.5 - (Math.hypot(u, v) - 0.17 * s) / px, 0, 1);
      r = mix(r, center[0], cc);
      g = mix(g, center[1], cc);
      b = mix(b, center[2], cc);

      const o = (y * size + x) * 4;
      buf[o] = Math.round(r);
      buf[o + 1] = Math.round(g);
      buf[o + 2] = Math.round(b);
      buf[o + 3] = Math.round(a * 255);
    }
  }
  return encodePNG(size, size, buf);
}

const cache = new Map();

module.exports = function handler(req, res) {
  let size = parseInt((req.query && req.query.size) || "192", 10);
  if (!size || size < 32) size = 32;
  if (size > 512) size = 512;
  const maskable = !!(req.query && req.query.maskable);
  const key = size + (maskable ? "m" : "");
  if (!cache.has(key)) cache.set(key, render(size, maskable));
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=86400");
  res.status(200).send(cache.get(key));
};
