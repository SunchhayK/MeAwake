// Generates the PWA icons in public/icons from a 16x16 pixel duck, no dependencies.
// Usage: node scripts/generate-icons.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const PALETTE = {
  ".": [0xdc, 0xe8, 0xd8], // mist sage background
  s: [0xa8, 0xc3, 0xa4], // pastel sage ground
  k: [0x4a, 0x3f, 0x35], // espresso ink outline
  y: [0xf7, 0xe3, 0x96], // butter yellow body
  g: [0xf4, 0xc9, 0x5d], // yolk gold shading
  o: [0xf2, 0x99, 0x4a], // tangerine beak
  c: [0xff, 0xf9, 0xe6], // cream highlight
  b: [0xe6, 0x7e, 0x5a], // terracotta blush
};

const DUCK = [
  "................",
  "................",
  ".....kkkk.......",
  "....kyyyyk......",
  "...kyckyyyk.....",
  "...kyyyybyk.....",
  "...kyyyyykoo....",
  "....kyyyykok....",
  "..kkkyyyyykk....",
  ".kyyyyyyyyyyk...",
  ".kyyggyyyyyyk...",
  ".kyyyggyyyyyk...",
  "..kyyyyyyyykk...",
  "...kkkkkkkk.....",
  "ssss.oo..oo.ssss",
  "ssssssssssssssss",
];

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (const byte of buf) {
    c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function png(size, padding) {
  const grid = DUCK.length;
  const scale = Math.floor((size - padding * 2) / grid);
  const offset = Math.floor((size - grid * scale) / 2);
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x += 1) {
      const gx = Math.floor((x - offset) / scale);
      const gy = Math.floor((y - offset) / scale);
      const inside = gx >= 0 && gy >= 0 && gx < grid && gy < grid;
      const key = inside ? (DUCK[gy]?.[gx] ?? ".") : gy >= grid - 2 && gy < grid ? "s" : ".";
      const [r, g, b] = PALETTE[key] ?? PALETTE["."];
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = r;
      raw[i + 1] = g;
      raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("public/icons", { recursive: true });
writeFileSync("public/icons/icon-192.png", png(192, 16));
writeFileSync("public/icons/icon-512.png", png(512, 32));
// Maskable icons need the art inside the central 80% safe zone.
writeFileSync("public/icons/icon-maskable-512.png", png(512, 72));
writeFileSync("public/icons/apple-touch-icon.png", png(180, 14));
console.log("Wrote public/icons/*.png");
