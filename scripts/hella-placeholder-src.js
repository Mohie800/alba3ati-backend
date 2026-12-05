// Writes the built-in placeholder village as pack source (map.tmj + tiles.png),
// to exercise the pack pipeline before the real art exists.
// usage: node scripts/hella-placeholder-src.js <outDir>
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const H = require("../src/api/game/hella/shared");

const out = process.argv[2];
if (!out) {
  console.error("usage: node scripts/hella-placeholder-src.js <outDir>");
  process.exit(1);
}

// Same colours as the scene's built-in tiles: ground, plaza, wall, water.
const FILLS = [
  [0x6b, 0x5a, 0x43],
  [0x7d, 0x6a, 0x4f],
  [0x4a, 0x36, 0x26],
  [0x1d, 0x3a, 0x52],
];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const T = H.TILE;
  const w = T * FILLS.length;
  const px = Buffer.alloc(w * T * 4);
  for (let y = 0; y < T; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = FILLS[Math.floor(x / T)];
      const edge = Math.floor(x / T) === 2 && (x % T === 0 || y === 0 || x % T === T - 1 || y === T - 1);
      const dot = (x % T) % 13 === 0 && y % 7 === 0;
      const k = edge ? 0.65 : dot ? 0.88 : 1;
      const i = (y * w + x) * 4;
      px[i] = r * k;
      px[i + 1] = g * k;
      px[i + 2] = b * k;
      px[i + 3] = 255;
    }
  }
  await sharp(px, { raw: { width: w, height: T, channels: 4 } }).png().toFile(path.join(out, "tiles.png"));
  fs.writeFileSync(path.join(out, "map.tmj"), JSON.stringify(H.buildPlaceholderMap(), null, 1));
  console.log(`placeholder source written to ${out}`);
})();
