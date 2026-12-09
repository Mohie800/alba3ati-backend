// Lays out the الحلة village from the processed art and writes it as content-pack source.
// usage: node scripts/hella-village-src.js <hella-art dir> <outDir> [--preview <file.jpg>]
// Run scripts/hella-art-process.js first; then: node scripts/build-hella-pack.js <outDir>
//
// Map contract on top of levelFromTiled (shared.js): tile layers "ground" and "walls" are
// hidden editing aids; object layer "art" holds tile objects from the image-collection
// tileset "art" (properties: flat = drawn under walkers, foot = px from the bottom to the
// ground line, used for depth); object layer "collision" holds the footprints. The ground is
// drawn by a shader from images/ground-<type> textures blended by images/ground-splat-a/-b
// (map properties groundTile = tiles per texture repeat, splat = splat texels per tile).
// Sprites live in images/.
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const H = require("../src/api/game/hella/shared");

const T = H.TILE;
const ART = 128; // art px per tile
const K = T / ART; // world px per art px
const SPLAT = 8; // ground blend texels per tile
const W = 96;
const HT = 72;
const MINIMAP_K = 0.5; // minimap px per world px: 1536×1152, sharp enough for pinch zoom
const [artDir, outDir] = process.argv.slice(2);
const previewAt = process.argv.indexOf("--preview");
const previewFile = previewAt > 0 ? process.argv[previewAt + 1] : null;
if (!artDir || !outDir) {
  console.error(
    "usage: node scripts/hella-village-src.js <hella-art dir> <outDir> [--preview <file.jpg>]",
  );
  process.exit(1);
}
const pieces = JSON.parse(
  fs.readFileSync(path.join(artDir, "pieces", "pieces.json"), "utf8"),
);
// ---- layout (tile units; foot = y of the line where the piece meets the ground; then the station it serves) ----

const PROPS = [
  // الديوان: the ring centred on the drum
  ["diwan", 45.5, 36.5 + 242 / 2 / T],
  // السوق: two rows of stalls round a market square
  ["stall-spices", 52.5, 9],
  ["stall-pots", 57, 9],
  ["stall-pots", 62, 9, "souq"],
  ["stall-spices", 67, 9],
  ["stall-pots", 71.5, 9],
  ["stall-pots", 52.5, 15],
  ["stall-spices", 57.5, 15],
  ["stall-pots", 67, 15],
  ["stall-spices", 71.5, 15],
  ["baskets", 64, 12.5],
  ["donkey-cart", 76, 11.5],
  // الطاحونة
  ["mill", 14.5, 12, "mill"],
  ["firewood", 19, 13.5],
  ["baskets", 10, 13],
  // الزريبة
  ["zariba", 12, 36, "zariba"],
  ["well", 18, 32.5],
  // الدونكي
  ["dunki", 75, 37.5, "dunki"],
  // المشرع: boats on the river, the landing on the bank
  ["felucca", 89, 22],
  ["felucca", 89.5, 29.5],
  ["baskets", 81, 23.5],
  ["jetty", 87.5, 25.5],
  // المقابر
  ["graves", 7, 56.5],
  ["graves", 14.5, 56.5],
  ["graves", 7.5, 64.5],
  ["graves", 15, 65],
  ["graves", 11.5, 70],
  ["tree-neem", 20.5, 55.5],
  ["tree-neem", 3, 61],
  // الفرن
  ["oven", 30, 55.5],
  ["firewood", 34, 56.5],
  ["zir", 26.5, 56.5],
  // الخلوة and its yard
  ["khalwa", 43, 60, "khalwa"],
  ["angareeb", 41.5, 64],
  ["angareeb", 46, 64.5],
  // الجروف: the saqia feeds three rows of fields through three gates
  ["saqia", 83.5, 52.5],
  ["fodder", 70, 53],
  ["field", 73, 57],
  ["field", 80, 57],
  ["canal-gate", 77.5, 59.2],
  ["field", 74.5, 62.5],
  ["field", 81, 62.5],
  ["canal-gate", 73.5, 64.4],
  ["field", 74, 68],
  ["field", 80.5, 68],
  ["canal-gate", 77, 69.8],
  // houses: blocks round the plaza, narrow alleys between them
  ["house-large", 28.5, 8.5],
  ["house-small", 36.5, 8],
  ["house-small", 28, 15],
  ["house-large", 36, 16.5],
  ["house-small", 25, 27],
  ["house-small", 32.5, 28],
  ["house-large", 29, 33],
  ["house-large", 26.5, 43.5],
  ["house-small", 28, 49],
  ["house-large", 62.5, 28.5],
  ["house-small", 56, 32.5],
  ["house-small", 59.5, 43],
  ["house-small", 67, 43],
  ["house-large", 56.5, 57],
  ["house-small", 62.5, 62.5],
  ["house-small", 55, 66],
  ["house-small", 3.5, 4.5],
  ["house-large", 4.5, 21],
  ["house-small", 3, 47.5],
  ["house-small", 84, 4.5],
  ["house-large", 22.5, 69],
  ["house-large", 14.5, 27.5],
  ["house-small", 46.5, 9],
  ["house-small", 44.5, 16],
  ["house-small", 72, 27],
  ["house-large", 11.5, 46.5],
  ["house-small", 10, 52.5],
  ["house-small", 17.5, 52],
  ["house-small", 64.5, 58],
  ["house-large", 63, 69],
  ["house-small", 31.5, 66],
  // walls that close off alleys
  ["wall-h", 21, 22],
  ["wall-h-alt", 39, 50.5],
  ["wall-v", 50.5, 66],
  ["wall-h", 72, 31],
  // trees, palms along the river, beds, lived-in details
  ["palm", 81.5, 6],
  ["palm", 82.5, 13.5],
  ["palm", 80.5, 19],
  ["palm", 82, 34],
  ["palm", 80, 41.5],
  ["palm", 82, 46.5],
  ["palm", 77.5, 4.5],
  ["palm", 74.5, 18],
  ["palm", 20.5, 28.5],
  ["palm", 39, 28.5],
  ["palm", 51, 28.5],
  ["palm", 39, 45],
  ["palm", 52, 46],
  ["palm", 36, 69],
  ["palm", 2.5, 30],
  ["palm", 22.5, 39],
  ["tree-neem", 45, 3],
  ["tree-neem", 20.5, 6],
  ["tree-neem", 6, 43],
  ["tree-neem", 66, 34.5],
  ["tree-neem", 48, 52.5],
  ["tree-neem", 67.5, 22.5],
  ["tree-neem", 91.5, 2.5],
  ["angareeb", 14.5, 22],
  ["angareeb", 40, 21],
  ["angareeb", 66, 48],
  ["angareeb", 19, 46.5],
  ["zir", 33, 19],
  ["zir", 59.5, 33],
  ["rakuba", 47.5, 22.5],
  ["donkey-cart", 24, 23],
  ["bush", 11.5, 7],
  ["bush", 42, 11.5],
  ["bush", 49.5, 70.5],
  ["bush", 2.5, 52.5],
  ["rocks", 7.5, 28.5],
  ["rocks", 63, 52.5],
  ["rocks", 57, 3],
  ["rocks", 78, 24],
];

const STATION_LABELS = {
  dunki: "الدونكي",
  mill: "الطاحونة",
  souq: "السوق",
  zariba: "الزريبة",
  khalwa: "الخلوة",
  graves: "المقابر",
  mashra3: "المشرع",
};
// The use point is the tile just in front of the station's prop, so Use only lights up at the prop itself.
const STATIONS = [
  ...PROPS.filter((p) => p[3]).map(([, cx, foot, id]) => ({ id, tx: Math.floor(cx), ty: Math.floor(foot) })),
  // The graveyard lantern is a lamp the scene draws; the landing's use point is on the jetty deck.
  { id: "graves", tx: 11, ty: 60 },
  { id: "mashra3", tx: 88, ty: 24 },
].map((s) => ({ ...s, label: STATION_LABELS[s.id] }));
const DRUM = { tx: 45, ty: 36 };
const LAMPS = [
  { tx: 45, ty: 28, r: 5 },
  { tx: 45, ty: 46, r: 5 },
  { tx: 35, ty: 36, r: 4 },
  { tx: 56, ty: 36, r: 4 },
  { tx: 54, ty: 20, r: 4 },
  { tx: 62, ty: 12, r: 5 },
  { tx: 70, ty: 35, r: 4 },
  { tx: 44, ty: 54, r: 4 },
  { tx: 60, ty: 49, r: 4 },
  { tx: 80, ty: 27, r: 4 },
  { tx: 25, ty: 19, r: 4 },
  { tx: 13, ty: 60, r: 3 },
];
const ZONES = [
  { name: "الديوان", tx: 45, ty: 36, r: 7 },
  { name: "السوق", tx: 62, ty: 12, r: 10 },
  { name: "الطاحونة", tx: 14, ty: 11, r: 6 },
  { name: "الزريبة", tx: 12, ty: 35, r: 6 },
  { name: "الدونكي", tx: 75, ty: 37, r: 5 },
  { name: "المشرع", tx: 84, ty: 26, r: 5 },
  { name: "المقابر", tx: 11, ty: 62, r: 9 },
  { name: "الفرن", tx: 30, ty: 56, r: 5 },
  { name: "الخلوة", tx: 44, ty: 61, r: 6 },
  { name: "الجروف", tx: 75, ty: 60, r: 10 },
  { name: "شط النيل", tx: 85, ty: 9, r: 6 },
  { name: "شط النيل", tx: 84, ty: 44, r: 6 },
];
// Long chores (H.LONG_CHORES): [chore, label, tx, ty], each chore's steps in order. checkLevel checks them like stations.
const STEPS = [
  ["water", "املا من البحر", 83, 32],
  ["water", "كُب في زير الخلوة", 45, 60],
  ["lamps", "فانوس السوق 1", 52, 7],
  ["lamps", "فانوس السوق 2", 62, 5],
  ["lamps", "فانوس السوق 3", 71, 7],
  ["lamps", "فانوس السوق 4", 72, 17],
  ["canal", "شغّل الساقية", 83, 53],
  ["canal", "الجدول الأول", 77, 58],
  ["canal", "الجدول التاني", 73, 63],
  ["canal", "الجدول التالت", 77, 69],
  ["bread", "خت العجين في الفرن", 30, 56],
  ["grind", "اطحن العيش", 14, 12],
  ["fodder", "شيل العلف", 70, 53],
  ["fodder", "ودّي العلف للزريبة", 16, 38],
];

// ---- ground and walls ----

const SAND = 0;
const PLAZA = 1;
const RIVER = 2;
const BANK = 3;
const GRAVES = 4;
const PATH = 5; // footpaths: painted from PATHS, never a ground tile type
const GROUND_NAMES = ["sand", "plaza", "river", "bank", "graves", "path"];
// Blend order over sand, and where each layer's weight goes: [splat image, channel].
const LAYERS = [
  [PATH, "b", 1],
  [BANK, "a", 0],
  [RIVER, "a", 1],
  [PLAZA, "a", 2],
  [GRAVES, "b", 0],
];

// Worn footpaths in tile coordinates, smoothed into curves; drawn under the plaza, bank and graves.
const PATHS = [
  // plaza → السوق
  [[45, 30], [45, 22.5], [50.5, 20.5], [56.5, 19]],
  // plaza → الزريبة
  [[38.5, 36.5], [30, 36.5], [22, 37], [16.5, 38.5]],
  // plaza → الخلوة
  [[45, 43], [45, 49.5], [45, 55.5], [46, 59.5]],
  // plaza → الدونكي → the bank
  [[52, 36.5], [63, 36.5], [72, 37], [79.5, 35.5], [84, 33.5]],
  // السوق road → الطاحونة
  [[45, 22.5], [34.5, 22], [25, 20], [18, 14.5]],
  // الخلوة road → الفرن → المقابر
  [[45, 52.5], [35.5, 54.5], [27, 58], [19.5, 60], [13.5, 61]],
  // plaza → الجروف
  [[51, 41.5], [59.5, 46.5], [67, 52], [72, 54]],
  // السوق → المشرع
  [[72, 19], [76.5, 22], [82, 25]],
];

/** 0..255 path weight per splat texel: soft edges, width wandering along the path. */
async function pathWeight() {
  const sw = W * SPLAT;
  const sh = HT * SPLAT;
  const pts = [];
  for (const line of PATHS) {
    const p = [line[0], ...line, line[line.length - 1]];
    const seg = [];
    for (let i = 1; i < p.length - 2; i++) {
      for (let k = 0; k < 10; k++) {
        const t = k / 10;
        const cr = (a, b, c, d) =>
          0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
        seg.push([cr(p[i - 1][0], p[i][0], p[i + 1][0], p[i + 2][0]), cr(p[i - 1][1], p[i][1], p[i + 1][1], p[i + 2][1])]);
      }
    }
    seg.push(line[line.length - 1]);
    pts.push(seg);
  }
  const rand = rng(31337);
  const nw = W + 1;
  const nh = HT + 1;
  const noise = Buffer.alloc(nw * nh);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(rand() * 255);
  const n = await sharp(noise, { raw: { width: nw, height: nh, channels: 1 } })
    .resize(sw, sh, { kernel: "cubic" })
    .blur(SPLAT * 0.4)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const out = Buffer.alloc(sw * sh);
  const HALF = 0.62;
  const SOFT = 0.3;
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const tx = (x + 0.5) / SPLAT;
      const ty = (y + 0.5) / SPLAT;
      let d = Infinity;
      for (const seg of pts) {
        for (let i = 0; i < seg.length - 1; i++) {
          const [ax, ay] = seg[i];
          const [bx, by] = seg[i + 1];
          const dx = bx - ax;
          const dy = by - ay;
          const t = Math.max(0, Math.min(1, ((tx - ax) * dx + (ty - ay) * dy) / (dx * dx + dy * dy || 1)));
          d = Math.min(d, Math.hypot(tx - ax - dx * t, ty - ay - dy * t));
        }
      }
      const half = HALF + ((n[y * sw + x] - 128) / 128) * 0.25;
      out[y * sw + x] = Math.round(255 * Math.max(0, Math.min(1, (half + SOFT / 2 - d) / SOFT)));
    }
  }
  return out;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

const onPath = (x, y) =>
  PATHS.some((line) =>
    line.slice(1).some(([bx, by], i) => {
      const [ax, ay] = line[i];
      const dx = bx - ax;
      const dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
      return Math.hypot(x - ax - dx * t, y - ay - dy * t) < 1.9;
    }),
  );

/** Dry grass tufts on open sand, clear of every placed piece and path; same layout on every run. */
function scatterGrass(placed, ground) {
  const rand = rng(4242);
  const out = [];
  const clear = (x, y) =>
    placed.every((p) => {
      const spec = pieces[p.name];
      const w = spec.px[0] / ART;
      const h = spec.px[1] / ART;
      return x < p.cx - w / 2 - 0.6 || x > p.cx + w / 2 + 0.6 || y < p.foot - h - 0.3 || y > p.foot + 1;
    });
  for (let tries = 0; tries < 8000 && out.length < 160; tries++) {
    const x = 1.5 + rand() * (W - 3);
    const y = 1.5 + rand() * (HT - 3);
    const sandAround = [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => ground[(Math.floor(y) + dy) * W + Math.floor(x) + dx] === SAND));
    if (!sandAround || !clear(x, y) || onPath(x, y) || out.some((o) => Math.hypot(o.cx - x, o.foot - y) < 3)) continue;
    out.push({ name: `grass-${1 + Math.floor(rand() * 6)}`, cx: +x.toFixed(2), foot: +y.toFixed(2) });
  }
  return out;
}

function buildGround() {
  const g = new Uint8Array(W * HT);
  const inEllipse = (x, y, cx, cy, rx, ry) =>
    ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;
  for (let y = 0; y < HT; y++) {
    const wobble = Math.round(1.6 * Math.sin(y / 7) + Math.sin(y / 15 + 1));
    for (let x = 0; x < W; x++) {
      let t = SAND;
      if (inEllipse(x, y, 45.5, 36.5, 7, 6)) t = PLAZA;
      if (inEllipse(x, y, 62.5, 12, 13, 6.5)) t = PLAZA;
      if (inEllipse(x, y, 44.5, 61.5, 5.5, 4.5)) t = PLAZA;
      if (inEllipse(x, y, 11.5, 63, 10, 8.5)) t = GRAVES;
      // الجروف: the river's soil, farmed down to the water.
      if (inEllipse(x, y, 78, 61.5, 8.5, 9)) t = BANK;
      if (x >= 84 + wobble) t = BANK;
      if (x >= 88 + wobble) t = RIVER;
      g[y * W + x] = t;
    }
  }
  return g;
}

/** Soft, noisy-edged weight (0–255) of one ground type over the whole map, SPLAT texels per tile. */
async function layerWeight(ground, type) {
  const sw = W * SPLAT;
  const sh = HT * SPLAT;
  const mask = Buffer.alloc(W * HT);
  ground.forEach((t, i) => (mask[i] = t === type ? 255 : 0));
  const soft = await sharp(mask, { raw: { width: W, height: HT, channels: 1 } })
    .resize(sw, sh, { kernel: "cubic" })
    .blur((14 / 64) * SPLAT)
    .extractChannel(0)
    .raw()
    .toBuffer();
  // Low-frequency noise so edges don't follow the tile grid.
  const rand = rng(type * 977 + 13);
  const nw = W / 2 + 1;
  const nh = HT / 2 + 1;
  const noise = Buffer.alloc(nw * nh);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(rand() * 255);
  const n = await sharp(noise, { raw: { width: nw, height: nh, channels: 1 } })
    .resize(sw, sh, { kernel: "cubic" })
    .blur((20 / 64) * SPLAT)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const out = Buffer.alloc(sw * sh);
  for (let i = 0; i < out.length; i++) {
    const v = soft[i] / 255 + ((n[i] - 128) / 255) * 0.5;
    const k = Math.max(0, Math.min(1, (v - 0.3) / 0.4));
    out[i] = Math.round(k * k * (3 - 2 * k) * 255);
  }
  return out;
}

/** Map border tiles (the river blocks through its collision shapes). */
function buildWalls() {
  const walls = new Uint8Array(W * HT);
  for (let x = 0; x < W; x++) {
    walls[x] = 1;
    walls[(HT - 1) * W + x] = 1;
  }
  for (let y = 0; y < HT; y++) walls[y * W] = 1;
  return walls;
}

/** Rectangles (world px) covering the cells where the water weight is over half, except under dry (decks). */
function waterRects(weight, dry = []) {
  const cell = H.COLLIDE_CELL;
  const per = (SPLAT * cell) / T; // splat texels per collision cell
  const cw = (W * T) / cell;
  const ch = (HT * T) / cell;
  const wet = (cx, cy) => {
    const sx = Math.min(W * SPLAT - 1, Math.floor((cx + 0.5) * per));
    const sy = Math.min(HT * SPLAT - 1, Math.floor((cy + 0.5) * per));
    const x = (cx + 0.5) * cell;
    const y = (cy + 0.5) * cell;
    if (dry.some((d) => x >= d.x0 && x < d.x1 && y >= d.y0 && y < d.y1)) return false;
    return weight[sy * W * SPLAT + sx] >= 128;
  };
  const rows = [];
  for (let cy = 0; cy < ch; cy++) {
    const runs = [];
    for (let cx = 0; cx < cw; cx++) {
      if (!wet(cx, cy)) continue;
      const last = runs[runs.length - 1];
      if (last && last[1] === cx) last[1] = cx + 1;
      else runs.push([cx, cx + 1]);
    }
    rows.push(runs);
  }
  // Stack equal runs of consecutive rows into one rectangle.
  const rects = [];
  const open = new Map();
  rows.forEach((runs, cy) => {
    const next = new Map();
    for (const [a, b] of runs) {
      const key = `${a},${b}`;
      const r = open.get(key) || { a, b, y0: cy };
      r.y1 = cy + 1;
      next.set(key, r);
      open.delete(key);
    }
    for (const r of open.values()) rects.push(r);
    open.clear();
    for (const [k, v] of next) open.set(k, v);
  });
  for (const r of open.values()) rects.push(r);
  return rects.map((r) => ({ x: r.a * cell, y: r.y0 * cell, w: (r.b - r.a) * cell, h: (r.y1 - r.y0) * cell }));
}

/** World polygons of a placed piece's footprint. */
function footprint(p) {
  const spec = pieces[p.name];
  const [sl, st, sw, sh] = spec.solidBox;
  // The piece's image box in world px (see the art objects below).
  const left = p.box.x;
  const top = p.box.bottom - p.box.h;
  return (spec.shape || []).map((poly) =>
    poly.map(([u, v]) => ({
      x: Math.round(left + (sl + u * sw) * K),
      y: Math.round(top + (st + v * sh) * K),
    })),
  );
}

// ---- Tiled output ----

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const d of ["art", "images"])
    fs.mkdirSync(path.join(outDir, d), { recursive: true });

  const placed = PROPS.map(([name, cx, foot, station]) => {
    if (!pieces[name]) throw new Error(`unknown piece ${name}`);
    return { name, cx, foot, station };
  });
  const ground = buildGround();
  placed.push(...scatterGrass(placed, ground));
  const walls = buildWalls();

  // Editing tileset: one swatch per ground type, then the wall marker.
  const SW = ["#d9b27a", "#c9a06a", "#2f5f7a", "#8a6a48", "#6e665c", "#b03030"];
  const swatch = await sharp({
    create: {
      width: T * SW.length,
      height: T,
      channels: 3,
      background: "#000",
    },
  })
    .composite(
      SW.map((c, i) => ({
        input: { create: { width: T, height: T, channels: 3, background: c } },
        left: i * T,
        top: 0,
      })),
    )
    .png()
    .toBuffer();
  fs.writeFileSync(path.join(outDir, "editor.png"), swatch);

  const artTiles = [];
  const tileId = (file, wpx, hpx) => {
    let t = artTiles.find((a) => a.image === file);
    if (!t) {
      t = {
        id: artTiles.length,
        image: file,
        imagewidth: wpx,
        imageheight: hpx,
      };
      artTiles.push(t);
    }
    return t.id;
  };
  const ARTGID = 1 + SW.length;
  let nextId = 1;
  const objects = [];
  const tileObject = (id, x, bottom, w, h, props) => ({
    id: nextId++,
    gid: ARTGID + id,
    x,
    y: bottom,
    width: w,
    height: h,
    rotation: 0,
    visible: true,
    name: "",
    type: "",
    properties: Object.entries(props).map(([name, value]) => ({
      name,
      type: typeof value === "boolean" ? "bool" : typeof value === "string" ? "string" : "float",
      value,
    })),
  });

  // Ground: the five textures and their blend weights, drawn by the scene's ground shader.
  const weights = new Map();
  for (const [type] of LAYERS) weights.set(type, type === PATH ? await pathWeight() : await layerWeight(ground, type));
  const sw = W * SPLAT;
  const sh = HT * SPLAT;
  for (const img of ["a", "b"]) {
    const rgb = Buffer.alloc(sw * sh * 3);
    for (const [type, which, ch] of LAYERS) {
      if (which !== img) continue;
      const wgt = weights.get(type);
      for (let i = 0; i < sw * sh; i++) rgb[i * 3 + ch] = wgt[i];
    }
    await sharp(rgb, { raw: { width: sw, height: sh, channels: 3 } })
      .png()
      .toFile(path.join(outDir, "images", `ground-splat-${img}.png`));
  }
  const texSize = (await sharp(path.join(artDir, "ground", "sand.png")).metadata()).width;
  for (const g of GROUND_NAMES)
    fs.copyFileSync(path.join(artDir, "ground", `${g}.png`), path.join(outDir, "images", `ground-${g}.png`));

  for (const p of placed) {
    const spec = pieces[p.name];
    const file = `art/${p.name}.png`;
    if (!fs.existsSync(path.join(outDir, file)))
      fs.copyFileSync(
        path.join(artDir, "pieces", `${p.name}.png`),
        path.join(outDir, file),
      );
    const w = spec.px[0] * K;
    const h = spec.px[1] * K;
    const footPx = spec.foot * K;
    const props = { ...(spec.flat ? { flat: true } : { foot: footPx }), ...(p.station ? { station: p.station } : {}) };
    const solidCx = (spec.solidBox[0] + spec.solidBox[2] / 2) * K;
    p.box = {
      x: Math.round(p.cx * T - solidCx),
      bottom: Math.round(p.foot * T + footPx),
      w,
      h,
    };
    objects.push(
      tileObject(
        tileId(file, spec.px[0], spec.px[1]),
        p.box.x,
        p.box.bottom,
        w,
        h,
        props,
      ),
    );
  }

  // Collision: piece footprints, then the river.
  const shapes = [];
  const polygonObject = (poly, name, sight) => {
    const x0 = Math.min(...poly.map((q) => q.x));
    const y0 = Math.min(...poly.map((q) => q.y));
    return {
      id: nextId++,
      name,
      type: "",
      x: x0,
      y: y0,
      rotation: 0,
      visible: true,
      polygon: poly.map((q) => ({ x: q.x - x0, y: q.y - y0 })),
      ...(sight ? { properties: [{ name: "sight", type: "bool", value: true }] } : {}),
    };
  };
  for (const p of placed) for (const poly of footprint(p)) shapes.push(polygonObject(poly, p.name, pieces[p.name].sight));
  // The drum (a sprite drawn by the scene, standing on its base 6 px below the drum point).
  const drumX = H.tileCenter(DRUM.tx);
  const drumY = H.tileCenter(DRUM.ty);
  shapes.push({ id: nextId++, name: "drum", type: "", x: drumX - 14, y: drumY - 8, width: 28, height: 14, rotation: 0, visible: true });
  const boxes = placed
    .filter((p) => !pieces[p.name].flat)
    .map((p) => {
      const pts = footprint(p).flat();
      if (!pts.length) return null;
      const xs = pts.map((q) => q.x);
      const ys = pts.map((q) => q.y);
      return { p, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    })
    .filter(Boolean);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1)
        console.log(`overlap: ${a.p.name} (${a.p.cx}, ${a.p.foot}) and ${b.p.name} (${b.p.cx}, ${b.p.foot})`);
    }
  const decks = placed
    .filter((p) => pieces[p.name].walk)
    .map((p) => {
      const [sl, st, sw, sh] = pieces[p.name].solidBox;
      const [u0, v0, u1, v1] = pieces[p.name].walk;
      const top = p.box.bottom - p.box.h;
      return { x0: p.box.x + (sl + u0 * sw) * K, x1: p.box.x + (sl + u1 * sw) * K, y0: top + (st + v0 * sh) * K, y1: top + (st + v1 * sh) * K };
    });
  for (const r of waterRects(weights.get(RIVER), decks))
    shapes.push({ id: nextId++, name: "river", type: "", x: r.x, y: r.y, width: r.w, height: r.h, rotation: 0, visible: true });

  for (const f of fs.readdirSync(path.join(artDir, "sprites")).filter((n) => !n.startsWith("face-")))
    fs.copyFileSync(
      path.join(artDir, "sprites", f),
      path.join(outDir, "images", f),
    );
  // Processed sounds (hella-art/sounds), if any, go into the pack as they are.
  const soundsDir = path.join(artDir, "sounds");
  if (fs.existsSync(soundsDir)) {
    fs.mkdirSync(path.join(outDir, "sounds"), { recursive: true });
    for (const f of fs.readdirSync(soundsDir)) fs.copyFileSync(path.join(soundsDir, f), path.join(outDir, "sounds", f));
  }

  const point = (cls, name, tx, ty, properties) => ({
    id: nextId++,
    name,
    class: cls,
    type: cls,
    point: true,
    x: H.tileCenter(tx),
    y: H.tileCenter(ty),
    width: 0,
    height: 0,
    rotation: 0,
    visible: true,
    ...(properties ? { properties } : {}),
  });
  const radius = (r) => [{ name: "radius", type: "float", value: r }];
  const places = [
    point("drum", "", DRUM.tx, DRUM.ty),
    // HELLA_TEST_SPAWN="tx,ty" moves the spawn, for looking at one corner of the map.
    point(
      "spawn",
      "",
      ...(process.env.HELLA_TEST_SPAWN
        ? process.env.HELLA_TEST_SPAWN.split(",").map(Number)
        : [DRUM.tx, DRUM.ty]),
    ),
    ...LAMPS.map((l) => point("lamp", "", l.tx, l.ty, radius(l.r))),
    ...ZONES.map((z) => point("zone", z.name, z.tx, z.ty, radius(z.r))),
    ...STATIONS.map((s) =>
      point("station", s.id, s.tx, s.ty, [
        { name: "label", type: "string", value: s.label },
      ]),
    ),
    ...STEPS.map(([chore, label, tx, ty], i) =>
      point("step", chore, tx, ty, [
        { name: "order", type: "int", value: STEPS.slice(0, i).filter((s) => s[0] === chore).length + 1 },
        { name: "label", type: "string", value: label },
      ]),
    ),
  ];

  const layer = (id, name, data) => ({
    id,
    name,
    type: "tilelayer",
    width: W,
    height: HT,
    x: 0,
    y: 0,
    opacity: 1,
    visible: false,
    data,
  });
  const tiled = {
    type: "map",
    version: "1.10",
    tiledversion: "1.11.0",
    orientation: "orthogonal",
    renderorder: "right-down",
    infinite: false,
    width: W,
    height: HT,
    tilewidth: T,
    tileheight: T,
    nextlayerid: 6,
    nextobjectid: nextId,
    properties: [
      { name: "defaultZone", type: "string", value: "بيوت الجالوص" },
      { name: "artTile", type: "int", value: ART },
      { name: "groundTile", type: "float", value: texSize / ART },
      { name: "splat", type: "int", value: SPLAT },
      // Inside the ring of beds, round the drum.
      { name: "spawnRadius", type: "float", value: 1.75 },
    ],
    layers: [
      layer(
        1,
        "ground",
        Array.from(ground, (t) => t + 1),
      ),
      layer(
        2,
        "walls",
        Array.from(walls, (v) => (v ? SW.length : 0)),
      ),
      {
        id: 3,
        name: "art",
        type: "objectgroup",
        draworder: "index",
        opacity: 1,
        visible: true,
        x: 0,
        y: 0,
        objects,
      },
      {
        id: 4,
        name: "places",
        type: "objectgroup",
        draworder: "topdown",
        opacity: 1,
        visible: true,
        x: 0,
        y: 0,
        objects: places,
      },
      {
        id: 5,
        name: "collision",
        type: "objectgroup",
        draworder: "topdown",
        opacity: 1,
        visible: false,
        x: 0,
        y: 0,
        objects: shapes,
      },
    ],
    tilesets: [
      {
        firstgid: 1,
        name: "editor",
        image: "editor.png",
        imagewidth: T * SW.length,
        imageheight: T,
        tilewidth: T,
        tileheight: T,
        tilecount: SW.length,
        columns: SW.length,
        margin: 0,
        spacing: 0,
      },
      {
        firstgid: ARTGID,
        name: "art",
        columns: 0,
        tilewidth: ART * 10,
        tileheight: ART * 10,
        tilecount: artTiles.length,
        margin: 0,
        spacing: 0,
        grid: { orientation: "orthogonal", width: 1, height: 1 },
        tiles: artTiles,
      },
    ],
  };

  const level = H.levelFromTiled(tiled);
  const problems = H.checkLevel(level);
  fs.writeFileSync(path.join(outDir, "map.tmj"), JSON.stringify(tiled));
  console.log(
    `village: ${placed.length} pieces, ${shapes.length} collision shapes, ${artTiles.length} art images`,
  );
  if (problems.length) console.log(`PROBLEMS:\n  - ${problems.join("\n  - ")}`);
  const mini = await paintMap(placed, level, MINIMAP_K);
  await sharp(mini.base).composite(mini.layers).png().toFile(path.join(outDir, "images", "minimap.png"));
  if (previewFile) await preview(placed, level);
}

/** Ground and pieces at k map px per world px: { base png, composite layers }. */
async function paintMap(placed, level, k) {
  const pw = W * T * k;
  const ph = HT * T * k;
  const groundTile = level.tiled.properties.find((q) => q.name === "groundTile").value;
  const texPx = Math.round(groundTile * T * k);
  const tiledTexture = async (name) => {
    const tex = await sharp(path.join(outDir, "images", `ground-${name}.png`)).resize(texPx, texPx).png().toBuffer();
    const comp = [];
    for (let y = 0; y < ph; y += texPx) for (let x = 0; x < pw; x += texPx) comp.push({ input: tex, left: x, top: y });
    return sharp({ create: { width: pw, height: ph, channels: 3, background: "#000" } }).composite(comp).removeAlpha().raw().toBuffer();
  };
  const splat = {};
  for (const img of ["a", "b"])
    splat[img] = await sharp(path.join(outDir, "images", `ground-splat-${img}.png`)).resize(pw, ph).removeAlpha().raw().toBuffer();
  const rgb = Buffer.from(await tiledTexture("sand"));
  for (const [type, which, ch] of LAYERS) {
    const t = await tiledTexture(GROUND_NAMES[type]);
    const wgt = splat[which];
    for (let i = 0; i < pw * ph; i++) {
      const a = wgt[i * 3 + ch] / 255;
      for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgb[i * 3 + c] * (1 - a) + t[i * 3 + c] * a;
    }
  }
  const base = await sharp(rgb, { raw: { width: pw, height: ph, channels: 3 } }).png().toBuffer();
  const layers = [];
  const sorted = [...placed].sort(
    (a, b) =>
      (pieces[a.name].flat ? -1 : 0) - (pieces[b.name].flat ? -1 : 0) ||
      a.foot - b.foot,
  );
  for (const p of sorted) {
    const img = await sharp(path.join(outDir, `art/${p.name}.png`))
      .resize(Math.round(p.box.w * k), Math.round(p.box.h * k))
      .toBuffer();
    const left = Math.round(p.box.x * k);
    const top = Math.round((p.box.bottom - p.box.h) * k);
    layers.push({ input: img, left: Math.max(0, left), top: Math.max(0, top) });
  }
  return { base, layers };
}

/** The whole map at half the world size (16 px per tile); --walls tints the collision grid. */
async function preview(placed, level) {
  const k = 0.5; // preview px per world px
  const pw = W * T * k;
  const ph = HT * T * k;
  const { base, layers } = await paintMap(placed, level, k);
  if (process.argv.includes("--walls")) {
    const g = level.collide;
    const red = Buffer.alloc(g.w * g.h * 4);
    g.cells.forEach((v, i) => {
      if (v) red.set([255, 0, 0, 110], i * 4);
    });
    layers.push({
      input: await sharp(red, { raw: { width: g.w, height: g.h, channels: 4 } })
        .resize(pw, ph, { kernel: "nearest" })
        .png()
        .toBuffer(),
      left: 0,
      top: 0,
    });
  }
  const dot = async (t, color, size, file) => ({
    input: file
      ? await sharp(file).resize(size, size).toBuffer()
      : await sharp({
          create: { width: size, height: size, channels: 4, background: color },
        })
          .png()
          .toBuffer(),
    left: Math.round(H.tileCenter(t.tx) * k - size / 2),
    top: Math.round(H.tileCenter(t.ty) * k - size / 2),
  });
  for (const s of level.stations) {
    const icon = path.join(outDir, "images", `icon-${s.id}.png`);
    layers.push(fs.existsSync(icon) ? await dot(s, null, 28, icon) : await dot(s, "#f0b14a", 20));
  }
  for (const [, , tx, ty] of STEPS) layers.push(await dot({ tx, ty }, "#2c64c9", 16));
  layers.push(
    await dot(level.drum, null, 40, path.join(outDir, "images", "drum.png")),
  );
  for (const l of level.lamps) layers.push(await dot(l, "#ffd27a", 10));
  for (let i = 0; i < 15; i++) {
    const p = H.spawnPoint(level, i);
    layers.push({
      input: await sharp({
        create: { width: 6, height: 6, channels: 4, background: "#00ffff" },
      })
        .png()
        .toBuffer(),
      left: Math.round(p.x * k - 3),
      top: Math.round(p.y * k - 3),
    });
  }
  await sharp(base).composite(layers).jpeg({ quality: 85 }).toFile(previewFile);
  console.log(`preview → ${previewFile}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
