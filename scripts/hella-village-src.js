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
const W = 128;
const HT = 96;
const MINIMAP_K = 0.375; // minimap px per world px: 1536×1152, sharp enough for pinch zoom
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
  ["diwan", 60.5, 48.5 + 242 / 2 / T],
  // السوق: two rows of stalls round a market square
  ["stall-spices", 70, 12],
  ["stall-pots", 76, 12],
  ["stall-pots", 82.5, 12, "souq"],
  ["stall-spices", 89, 12],
  ["stall-pots", 95, 12],
  ["stall-pots", 70, 20],
  ["stall-spices", 76.5, 20],
  ["stall-pots", 89, 20],
  ["stall-spices", 95, 20],
  ["baskets", 85.5, 16.5],
  ["donkey-cart", 101, 15],
  // الطاحونة
  ["mill", 19, 16, "mill"],
  ["firewood", 25.5, 18],
  ["baskets", 13, 17.5],
  // الزريبة
  ["zariba", 16, 48, "zariba"],
  ["well", 24, 43],
  // الدونكي
  ["dunki", 100, 50, "dunki"],
  // المشرع: boats on the river, the landing on the bank
  ["felucca", 117, 31],
  ["felucca", 118.5, 38],
  ["baskets", 108, 31.5],
  ["jetty", 116.5, 34],
  // المقابر
  ["graves", 9.5, 75],
  ["graves", 19.5, 75.5],
  ["graves", 10, 86],
  ["graves", 20, 86.5],
  ["graves", 15, 93],
  ["tree-neem", 27, 74],
  ["tree-neem", 4, 81],
  // الفرن
  ["oven", 40, 74],
  ["firewood", 45, 75.5],
  ["zir", 35.5, 75],
  // الخلوة and its yard
  ["khalwa", 57, 80, "khalwa"],
  ["angareeb", 55, 85.5],
  ["angareeb", 61, 86],
  // الجروف: the saqia feeds three rows of fields through three gates
  ["saqia", 111, 70],
  ["fodder", 93, 70.5],
  ["field", 98, 75.5],
  ["field", 105, 75.5],
  ["canal-gate", 104, 78.5],
  ["field", 100.5, 82],
  ["field", 107, 82],
  ["canal-gate", 98, 85.5],
  ["field", 96.5, 89],
  ["field", 103.5, 89],
  ["canal-gate", 100, 91.5],
  // houses: blocks round the plaza, narrow alleys between them
  ["house-large", 38, 11],
  ["house-small", 48.5, 10.5],
  ["house-small", 37, 20],
  ["house-large", 48, 22],
  ["house-small", 33.5, 36],
  ["house-small", 43.5, 37],
  ["house-large", 38.5, 44],
  ["house-large", 35, 58],
  ["house-small", 45.5, 57.5],
  ["house-small", 37, 65],
  ["house-small", 73, 37],
  ["house-large", 83.5, 38],
  ["house-small", 74.5, 43.5],
  ["house-small", 79, 57],
  ["house-small", 89, 57.5],
  ["house-large", 75, 76],
  ["house-small", 83, 83.5],
  ["house-small", 73, 88],
  ["house-small", 4.5, 6],
  ["house-large", 6, 28],
  ["house-small", 4, 63],
  ["house-small", 112, 6],
  ["house-large", 30, 92],
  ["house-small", 16, 27],
  ["house-small", 9, 35],
  ["house-large", 19, 36.5],
  ["house-small", 62, 12],
  ["house-small", 59, 21],
  ["house-small", 96, 36],
  ["house-large", 15, 62],
  ["house-small", 13, 70],
  ["house-small", 23, 69],
  ["house-small", 86, 77],
  ["house-large", 84, 92],
  ["house-small", 42, 88],
  // walls that close off alleys
  ["wall-h", 28, 29],
  ["wall-h-alt", 52, 67],
  ["wall-v", 67.5, 88],
  ["wall-h", 96, 41],
  // trees, palms along the river, beds, lived-in details
  ["palm", 108.5, 8],
  ["palm", 110, 18],
  ["palm", 107, 25],
  ["palm", 109, 45],
  ["palm", 106.5, 55],
  ["palm", 109, 62],
  ["palm", 103, 6],
  ["palm", 99, 24],
  ["palm", 27, 38],
  ["palm", 52, 38],
  ["palm", 68, 38],
  ["palm", 52, 60],
  ["palm", 69, 61],
  ["palm", 48, 92],
  ["palm", 3, 40],
  ["palm", 30, 52],
  ["tree-neem", 60, 4],
  ["tree-neem", 27, 8],
  ["tree-neem", 8, 57],
  ["tree-neem", 88, 46],
  ["tree-neem", 64, 70],
  ["tree-neem", 90, 30],
  ["tree-neem", 122, 3],
  ["angareeb", 19, 29],
  ["angareeb", 53, 28],
  ["angareeb", 88, 64],
  ["angareeb", 25, 62],
  ["zir", 44, 25],
  ["zir", 79, 44],
  ["rakuba", 63, 30],
  ["donkey-cart", 32, 30.5],
  ["bush", 15, 9],
  ["bush", 56, 15],
  ["bush", 66, 94],
  ["bush", 3, 70],
  ["rocks", 10, 38],
  ["rocks", 84, 70],
  ["rocks", 76, 4],
  ["rocks", 104, 32],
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
  { id: "graves", tx: 15, ty: 80 },
  { id: "mashra3", tx: 117, ty: 33 },
].map((s) => ({ ...s, label: STATION_LABELS[s.id] }));
const DRUM = { tx: 60, ty: 48 };
const LAMPS = [
  { tx: 60, ty: 37, r: 5 },
  { tx: 60, ty: 61, r: 5 },
  { tx: 46, ty: 48, r: 4 },
  { tx: 75, ty: 48, r: 4 },
  { tx: 72, ty: 26, r: 4 },
  { tx: 83, ty: 16, r: 5 },
  { tx: 93, ty: 47, r: 4 },
  { tx: 59, ty: 72, r: 4 },
  { tx: 80, ty: 65, r: 4 },
  { tx: 106, ty: 36, r: 4 },
  { tx: 33, ty: 25, r: 4 },
  { tx: 17, ty: 80, r: 3 },
];
const ZONES = [
  { name: "الديوان", tx: 60, ty: 48, r: 9 },
  { name: "السوق", tx: 83, ty: 16, r: 13 },
  { name: "الطاحونة", tx: 19, ty: 15, r: 8 },
  { name: "الزريبة", tx: 16, ty: 47, r: 8 },
  { name: "الدونكي", tx: 100, ty: 49, r: 6 },
  { name: "المشرع", tx: 112, ty: 34, r: 7 },
  { name: "المقابر", tx: 15, ty: 83, r: 12 },
  { name: "الفرن", tx: 40, ty: 74, r: 6 },
  { name: "الخلوة", tx: 59, ty: 81, r: 8 },
  { name: "الجروف", tx: 100, ty: 80, r: 13 },
  { name: "شط النيل", tx: 113, ty: 12, r: 8 },
  { name: "شط النيل", tx: 112, ty: 58, r: 8 },
];
// Long chores: steps in order. The server doesn't read these yet ("step" places are ignored by levelFromTiled).
const STEPS = [
  ["water", "املا من البحر", 113, 43],
  ["water", "كُب في زير الخلوة", 60, 80],
  ["lamps", "فانوس السوق 1", 69, 9],
  ["lamps", "فانوس السوق 2", 82, 7],
  ["lamps", "فانوس السوق 3", 95, 9],
  ["lamps", "فانوس السوق 4", 96, 23],
  ["canal", "شغّل الساقية", 111, 70],
  ["canal", "الجدول الأول", 104, 78],
  ["canal", "الجدول التاني", 98, 85],
  ["canal", "الجدول التالت", 100, 91],
  ["bread", "خت العجين في الفرن", 40, 74],
  ["grind", "اطحن العيش", 19, 16],
  ["fodder", "شيل العلف", 93, 71],
  ["fodder", "ودّي العلف للزريبة", 21, 51],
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
  [[60, 40], [60, 30], [67, 27.5], [75, 25.5]],
  // plaza → الزريبة
  [[51, 48.5], [40, 48.5], [29, 49], [22, 51.5]],
  // plaza → الخلوة
  [[60, 57], [60, 66], [60, 74], [61, 79]],
  // plaza → الدونكي → the bank
  [[69, 48.5], [84, 48.5], [96, 49], [106, 47], [112, 44.5]],
  // السوق road → الطاحونة
  [[60, 30], [46, 29.5], [33, 26.5], [24, 19]],
  // الخلوة road → الفرن → المقابر
  [[60, 70], [47, 72.5], [36, 77], [26, 80], [18, 81]],
  // plaza → الجروف
  [[68, 55], [79, 62], [89, 69], [96, 72]],
  // السوق → المشرع
  [[96, 25], [102, 29], [109, 33]],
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
      if (inEllipse(x, y, 60.5, 48.5, 9.5, 8)) t = PLAZA;
      if (inEllipse(x, y, 83, 16, 17, 8.5)) t = PLAZA;
      if (inEllipse(x, y, 59, 82, 7.5, 6)) t = PLAZA;
      if (inEllipse(x, y, 15, 84, 13, 11)) t = GRAVES;
      // الجروف: the river's soil, farmed down to the water.
      if (inEllipse(x, y, 104, 82, 11, 12)) t = BANK;
      if (x >= 112 + wobble) t = BANK;
      if (x >= 117 + wobble) t = RIVER;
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
  for (const [chore, label, tx, ty] of STEPS) {
    if (!H.canStand(level.collide, H.tileCenter(tx), H.tileCenter(ty))) problems.push(`step ${chore} "${label}" is not on open ground`);
  }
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
