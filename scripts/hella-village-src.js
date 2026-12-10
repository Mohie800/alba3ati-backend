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

// The village on a 2-tile grid (48×36 cells): # = compound blocks, built into walls and houses by
// blockPieces; . = open ground; ~ = the river side. Streets 4 tiles wide; the ديوان square has 4 exits
// and four loops run round it; the mill, the graveyard and the farm each have one way in.
const CELL = 2;
const GRID = [
  "########################################....~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#..........##############...................~~~~",
  "#######..################...................~~~~",
  "###........................#############....~~~~",
  "###........................#############....~~~~",
  "###..#################..################....~~~~",
  "###..#################..################....~~~~",
  "###..##############........#############....~~~~",
  "#..........#######..........######..........~~~~",
  "#..........#######..........######..........~~~~",
  "#...........................................~~~~",
  "#...........................................~~~~",
  "#............#####..........####............~~~~",
  "#............#####..........####............~~~~",
  "#............######........#####............~~~~",
  "###########..#########..########..##########~~~~",
  "###########.......................##########~~~~",
  "###########.......................##########~~~~",
  "############......####..########..##########~~~~",
  "#..........#......####..########............~~~~",
  "#..........#......#........#####............~~~~",
  "#.................#........#####............~~~~",
  "#.................#........#####............~~~~",
  "#..........########........#####............~~~~",
  "#..........########........#####............~~~~",
  "#..........########........#####............~~~~",
  "#..........########........#####............~~~~",
  "#..........########........#####............~~~~",
  "################################............~~~~",
];

// Props in the open rooms (blocks get theirs from blockPieces).
const PROPS = [
  // الديوان: the ring centred on the drum
  ["diwan", 45.5, 36.5 + 242 / 2 / T],
  ["palm", 39.5, 31],
  ["palm", 52, 31],
  ["angareeb", 39.5, 42],
  ["zir", 52, 42],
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
  ["palm", 77.5, 4.5],
  ["palm", 74.5, 18],
  // الطاحونة: a walled yard off the upper road
  ["mill", 14.5, 12, "mill"],
  ["firewood", 19, 13.5],
  ["baskets", 10, 13],
  ["tree-neem", 5, 6],
  ["bush", 12, 5],
  ["rocks", 4, 15.5],
  // الزريبة
  ["zariba", 12, 36, "zariba"],
  ["well", 18, 32.5],
  ["tree-neem", 4.5, 33],
  ["angareeb", 19, 42.5],
  // الدونكي
  ["dunki", 75, 37.5, "dunki"],
  ["palm", 70, 32],
  ["rocks", 78.5, 42],
  // المشرع: boats on the river, the landing on the bank
  ["felucca", 89, 22],
  ["felucca", 89.5, 29.5],
  ["baskets", 81, 23.5],
  ["jetty", 87.5, 25.5],
  // شط النيل
  ["palm", 81.5, 6],
  ["palm", 82.5, 13.5],
  ["palm", 80.5, 19],
  ["palm", 82, 34],
  ["palm", 80, 41.5],
  // المقابر: walled, one way in from the oven yard
  ["graves", 7, 56.5],
  ["graves", 14.5, 56.5],
  ["graves", 7.5, 64.5],
  ["graves", 15, 65],
  ["graves", 11, 68.5],
  ["tree-neem", 19.5, 54.5],
  ["tree-neem", 3, 61],
  // الفرن
  ["oven", 30, 55.5],
  ["firewood", 34, 56.5],
  ["zir", 26.5, 56.5],
  // الخلوة and its yard
  ["khalwa", 43, 60, "khalwa"],
  ["angareeb", 41.5, 64],
  ["angareeb", 46, 64.5],
  ["tree-neem", 51, 67.5],
  // الجروف: the saqia feeds three rows of fields through three gates
  ["saqia", 83.5, 54.5],
  ["fodder", 70, 55],
  ["field", 73, 59],
  ["field", 80, 59],
  ["canal-gate", 77.5, 61.2],
  ["field", 74.5, 64],
  ["field", 81, 64],
  ["canal-gate", 73.5, 65.9],
  ["field", 74, 69.3],
  ["field", 80.5, 69.3],
  ["canal-gate", 77, 70.4],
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
// Street corners and the rooms; the mill is left dark.
const LAMPS = [
  { tx: 45, ty: 26, r: 4 },
  { tx: 45, ty: 45, r: 4 },
  { tx: 16, ty: 21, r: 4 },
  { tx: 33, ty: 21, r: 4 },
  { tx: 7, ty: 27, r: 3 },
  { tx: 28, ty: 35, r: 4 },
  { tx: 24, ty: 42, r: 3 },
  { tx: 30, ty: 47, r: 4 },
  { tx: 58, ty: 47, r: 4 },
  { tx: 61, ty: 35, r: 4 },
  { tx: 62, ty: 12, r: 5 },
  { tx: 83, ty: 20, r: 4 },
  { tx: 75, ty: 32, r: 4 },
  { tx: 44, ty: 56, r: 4 },
  { tx: 13, ty: 60, r: 3 },
];
// Every street and room has a name, so a body is never just "in the village".
const ZONES = [
  { name: "الديوان", tx: 45, ty: 36, r: 12 },
  { name: "السوق", tx: 63, ty: 10, r: 13 },
  { name: "السوق", tx: 54, ty: 13, r: 8 },
  { name: "السوق", tx: 73, ty: 6, r: 8 },
  { name: "السوق", tx: 74, ty: 16, r: 6 },
  { name: "السوق", tx: 53, ty: 4, r: 5 },
  { name: "الطاحونة", tx: 11, ty: 9, r: 13 },
  { name: "الزريبة", tx: 10, ty: 36, r: 13 },
  { name: "الدونكي", tx: 73, ty: 36, r: 10 },
  { name: "المشرع", tx: 85, ty: 25, r: 6 },
  { name: "شط النيل", tx: 84, ty: 10, r: 9 },
  { name: "شط النيل", tx: 85, ty: 18, r: 5 },
  { name: "شط النيل", tx: 85, ty: 3, r: 6 },
  { name: "شط النيل", tx: 81, ty: 21, r: 3 },
  { name: "شط النيل", tx: 83, ty: 37, r: 8 },
  { name: "المقابر", tx: 11, ty: 61, r: 14 },
  { name: "الفرن", tx: 29, ty: 54, r: 8 },
  { name: "الخلوة", tx: 45, ty: 61, r: 12 },
  { name: "الجروف", tx: 76, ty: 62, r: 15 },
  { name: "الجروف", tx: 86, ty: 53, r: 4 },
  { name: "الدرب الفوقاني", tx: 12, ty: 21, r: 6 },
  { name: "الدرب الفوقاني", tx: 18, ty: 21, r: 4 },
  { name: "الدرب الفوقاني", tx: 25, ty: 21, r: 7 },
  { name: "الدرب الفوقاني", tx: 38, ty: 21, r: 7 },
  { name: "الدرب الفوقاني", tx: 49, ty: 21, r: 6 },
  { name: "زقاق الطاحونة", tx: 7, ty: 26, r: 5 },
  { name: "درب الزريبة", tx: 28, ty: 35.5, r: 7 },
  { name: "زقاق الفرن", tx: 23, ty: 42, r: 5 },
  { name: "الدرب التحتاني", tx: 28, ty: 47, r: 6 },
  { name: "الدرب التحتاني", tx: 40, ty: 47, r: 6 },
  { name: "الدرب التحتاني", tx: 54, ty: 47, r: 7 },
  { name: "الدرب التحتاني", tx: 22, ty: 48, r: 3 },
  { name: "الدرب التحتاني", tx: 34, ty: 47, r: 4 },
  { name: "الدرب التحتاني", tx: 46, ty: 48, r: 3 },
  { name: "الدرب التحتاني", tx: 62, ty: 48, r: 4 },
  { name: "درب البحر", tx: 61, ty: 35.5, r: 6 },
  { name: "درب الجروف", tx: 65, ty: 43, r: 6 },
  { name: "درب الجروف", tx: 66, ty: 50, r: 4 },
]
// Long chores (H.LONG_CHORES): [chore, label, tx, ty], each chore's steps in order. checkLevel checks them like stations.
const STEPS = [
  ["water", "املا من البحر", 83, 32],
  ["water", "املى زير الخلوة", 45, 60],
  ["lamps", "الفانوس الأول", 52, 7],
  ["lamps", "الفانوس التاني", 62, 5],
  ["lamps", "الفانوس التالت", 71, 7],
  ["lamps", "الفانوس الرابع", 72, 17],
  ["canal", "شغّل الساقية", 83, 55],
  ["canal", "الجدول الأول", 77, 60],
  ["canal", "الجدول التاني", 73, 65],
  ["canal", "الجدول التالت", 77, 70],
  ["bread", "خت العجين في الفرن", 30, 56],
  ["grind", "اطحن العيش", 14, 12],
  ["fodder", "شيل العلف", 70, 55],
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

// Worn footpaths down the middle of the streets, smoothed into curves; drawn under the plaza, bank and graves.
const PATHS = [
  // the upper road, from the mill gate to the souq
  [[16, 14], [16, 21], [30, 21.5], [45, 21.5], [52, 20], [58, 14]],
  // ديوان north exit
  [[45, 21.5], [45, 29]],
  // the mill alley down to the zariba
  [[16, 21], [8, 22], [8, 30], [12, 33]],
  // the zariba road into the ديوان, then the sea road out to the bank
  [[16, 37], [24, 36], [37, 36], [54, 36], [66, 36], [78, 35], [84, 32]],
  // the oven lane and the lower road
  [[24, 36], [24, 47], [45, 47.5], [66, 47]],
  // ديوان south exit to the khalwa
  [[45, 43], [45, 50], [45, 56]],
  // the farm road
  [[66, 36], [66, 47], [67, 52], [72, 56]],
  // oven yard to the graves
  [[28, 49], [27, 57], [18, 58], [12, 60]],
  // souq to the landing
  [[72, 12], [80, 13], [83, 20], [84, 26]],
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
      if (inEllipse(x, y, 45.5, 36, 9.5, 8)) t = PLAZA;
      if (inEllipse(x, y, 63, 10.5, 14, 8)) t = PLAZA;
      if (inEllipse(x, y, 45.5, 61.5, 7, 7)) t = PLAZA;
      if (inEllipse(x, y, 11.5, 61, 10, 9)) t = GRAVES;
      // الجروف: the river's soil, farmed down to the water.
      if (inEllipse(x, y, 77, 62, 12, 10.5)) t = BANK;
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

// ---- blocks ----

const CUTS = [2, 4, 6]; // wall lengths cut from hosh-wall / hosh-side (both a bit over 6 tiles long)
const FIT_CUTS = [1, ...CUTS]; // also 1 tile long, to fill a stretch exactly instead of running past its ends
const SIDE_FACE = 1.5; // tiles of hosh-side's end face, below the strip
const PX = 1 / T; // one world px: a corner's ground sits this much lower, so it's drawn over the walls it joins
const CORNER_OVERLAP = 0.2; // tiles a side strip runs under a corner's strip arm
const CORNER_CLEAR = 1.8; // tiles from an outer corner kept free of gates (the strip and the corner's arm)
const INNER_CLEAR = 1.1; // the same where the wall runs on into the block (an inner corner)
// Each quarter has its own houses; the mud ones are the old house-small / house-large.
const quarterOf = (x, y) => (y < 20 ? "-white" : x >= 54 ? "-brick" : "");
// Landmarks, seen over the walls: the mosque faces the upper road, the water tank stands in a yard.
const LANDMARKS = [
  { name: "mosque", cx: 36, foot: 20 },
  { name: "water-tank", cx: 67, foot: 28, deco: true },
];

// Wall pieces cut to length: hosh-wall-L (along a street) and hosh-side-L / hosh-side-end-L (running
// away from the camera; only the bottom piece shows the end face). writeWallCuts makes their images.
{
  const h = pieces["hosh-wall"];
  const v = pieces["hosh-side"];
  const sw = v.solidBox[2];
  const face = SIDE_FACE * ART;
  for (const L of FIT_CUTS) {
    pieces[`hosh-wall-${L}`] = { ...h, px: [L * ART, h.px[1]], solidBox: [0, h.solidBox[1], L * ART, h.solidBox[3]] };
    const end = L * ART + face;
    pieces[`hosh-side-end-${L}`] = { ...v, px: [sw, end + v.foot], solidBox: [0, 0, sw, end], shape: [rectShape(0.1, face / end, 0.9, 1)] };
    // The strip's ground line is the end face's height below the image (3/4 view: tops are drawn raised).
    pieces[`hosh-side-${L}`] = { ...v, px: [sw, L * ART], foot: -face, solidBox: [0, 0, sw, L * ART], shape: [rectShape(0.1, face / (L * ART), 0.9, 1 + face / (L * ART))] };
  }
}
// Corners (hosh-corner-tl/tr/bl/br) are drawn over the turn; the side strip stops short under their strip arm,
// so each corner blocks the side wall's ground it took over: from the block edge down to where the strip
// resumes (top corners), or from where the strip stops to the wall along the street (bottom corners).
const WALL_H = pieces["hosh-wall"].solidBox[3] / ART;
const CORNER_ARM = (pieces["hosh-corner-tl"].px[1] - pieces["hosh-wall"].solidBox[3]) / ART; // strip arm length
// Where the side strip resumes below a top corner / stops above a bottom corner, from the street wall's foot.
const SIDE_BELOW_TOP = CORNER_ARM - CORNER_OVERLAP + SIDE_FACE;
const SIDE_ABOVE_BOTTOM = WALL_H + CORNER_ARM - CORNER_OVERLAP - SIDE_FACE;
for (const name of ["hosh-corner-tl", "hosh-corner-tr", "hosh-corner-bl", "hosh-corner-br"]) {
  const c = pieces[name];
  const top = name.includes("-t");
  const [off, sw] = c.strip;
  const u0 = (off + 0.1 * sw) / c.px[0];
  const u1 = (off + 0.9 * sw) / c.px[0];
  // v in the solid box, which ends at the street wall's foot; y0 / y1 are tiles from that foot.
  const h = c.solidBox[3] / ART;
  const v = (y) => (y + h) / h;
  const [y0, y1] = top ? [-0.55, SIDE_BELOW_TOP + 0.1] : [-SIDE_ABOVE_BOTTOM - 0.1, 0];
  Object.assign(c, { sight: true, shape: [rectShape(u0, v(y0), u1, v(y1))] });
}
// The ground inside the blocks, darkened so it reads as out of bounds: a flat shade stretched over each block.
const SHADE = { r: 28, g: 16, b: 6, alpha: 0.42 };
pieces.shade = { flat: true, px: [16, 16], foot: 0, solidBox: [0, 0, 16, 16] };

/** The blocks of GRID as rectangles (tiles): runs of # in a row, stacked where rows repeat. */
function shadeRects() {
  const out = [];
  const open = new Map();
  GRID.forEach((row, cy) => {
    const next = new Map();
    for (const m of row.matchAll(/#+/g)) {
      const key = `${m.index},${m[0].length}`;
      const r = open.get(key) || { x0: m.index * CELL, x1: (m.index + m[0].length) * CELL, y0: cy * CELL };
      r.y1 = (cy + 1) * CELL;
      next.set(key, r);
      open.delete(key);
    }
    out.push(...open.values());
    open.clear();
    for (const [k, v] of next) open.set(k, v);
  });
  return [...out, ...open.values()];
}

function rectShape(x0, y0, x1, y1) {
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

async function writeWallCuts() {
  await sharp({ create: { width: 16, height: 16, channels: 4, background: SHADE } }).png().toFile(path.join(outDir, "art", "shade.png"));
  const cut = (src, e, file) => sharp(path.join(artDir, "pieces", src)).extract(e).png().toFile(path.join(outDir, "art", file));
  const [hw, hh] = pieces["hosh-wall"].px;
  const [vw, vh] = pieces["hosh-side"].px;
  for (const L of FIT_CUTS) {
    const w = L * ART;
    await cut("hosh-wall.png", { left: Math.round(((hw - w) * L) / 7), top: 0, width: w, height: hh }, `hosh-wall-${L}.png`);
    const end = pieces[`hosh-side-end-${L}`].px[1];
    await cut("hosh-side.png", { left: 0, top: vh - end, width: vw, height: end }, `hosh-side-end-${L}.png`);
    await cut("hosh-side.png", { left: 0, top: Math.round(((vh - pieces["hosh-side"].foot - SIDE_FACE * ART - L * ART) * L) / 7), width: vw, height: L * ART }, `hosh-side-${L}.png`);
  }
}

/** A placed piece's image rectangle in tiles. */
function imageRect(name, cx, foot) {
  const s = pieces[name];
  const x0 = cx - (s.solidBox[0] + s.solidBox[2] / 2) / ART;
  const y1 = foot + s.foot / ART;
  return { x0, x1: x0 + s.px[0] / ART, y0: y1 - s.px[1] / ART, y1 };
}
const solidWidth = (name) => pieces[name].solidBox[2] / ART;

/** Walls round every block of GRID, houses and gates on the faces that look onto a street, roofs and trees inside. */
function blockPieces() {
  const rows = GRID.length;
  const cols = GRID[0].length;
  const at = (cx, cy) => (cy < 0 || cy >= rows || cx < 0 || cx >= cols ? "x" : GRID[cy][cx]);
  const isBlock = (cx, cy) => at(cx, cy) === "#";
  const isOpen = (cx, cy) => at(cx, cy) === ".";
  // A run's end reaches into the block corner it turns at, or under the water.
  const reach = (c) => (c === "#" ? 0.5 : c === "~" ? 0.4 : 0);
  const runs = (n, face) => {
    const out = [];
    let a = null;
    for (let i = 0; i <= n; i++) {
      if (i < n && face(i)) a ??= i;
      else if (a !== null) out.push([a, i - 1]), (a = null);
    }
    return out;
  };
  // A piece longer than the stretch left overhangs the covered end: "end" when it runs under a house there.
  const lay = (start, end, put, covered = "start") => {
    let x = start;
    for (; end - x >= 6 - 1e-6; x += 6) put(6, x);
    if (end - x > 1e-6) {
      const L = CUTS.find((l) => l >= end - x - 1e-6);
      put(L, x > start || covered === "start" ? end - L : start);
    }
  };
  // A stretch with nothing to hide an overshoot at either end (corners, the side strip between two corners):
  // the pieces overlap each other instead.
  const fill = (start, end, put) => {
    let x = start;
    for (; end - x >= 6 - 1e-6; x += 6) put(6, x);
    const r = end - x;
    if (r <= 1e-6) return;
    if (r < 1) return put(1, end - 1); // runs up under the top corner's strip arm, below its turn
    const a = [...FIT_CUTS].reverse().find((l) => l <= r + 1e-6);
    if (x === start) put(a, x);
    if (r - a > 1e-6 || x > start) {
      const b = FIT_CUTS.find((l) => l >= (x === start ? r - a : r) - 1e-6);
      put(b, end - b);
    }
  };
  const rand = rng(777);
  const walls = [];
  const gates = [];
  const corners = [];
  // A corner piece whose strip lies on the side wall at x; ground = the street wall's foot.
  const cornerAt = (name, x, ground) => {
    const c = pieces[name];
    const x0 = x - (c.strip[0] + c.strip[1] / 2) / ART;
    corners.push({ name, cx: x0 + (c.solidBox[0] + c.solidBox[2] / 2) / ART, foot: ground + PX });
  };
  // Room kept free of gates at a run's end, by what's past it: open ground (outer corner) or more block (inner).
  const turnRoom = (c) => (c === "." ? CORNER_CLEAR : c === "#" ? INNER_CLEAR : 0.5);
  const houses = [];
  const taken = LANDMARKS.map((m) => imageRect(m.name, m.cx, m.foot));
  // A stretch of wall along a street, with a gate in it now and then.
  // m0 / m1: room kept free of gates at each end (more at an outer corner). The random draws are the same
  // whatever the room, so the rest of the village doesn't move.
  const wallLine = (x0, x1, foot, gateChance, covered, m0 = 0.5, m1 = 0.5) => {
    const gate = rand() < 0.5 ? "hosh-gate-blue" : "hosh-gate-teal";
    const gw = solidWidth(gate);
    // covered: the end under a house front or a gate, which may hide an overshoot; with none, fit exactly.
    const put = (a, b, covered) => {
      if (b - a <= 0.05) return;
      const wall = (L, x) => walls.push({ name: `hosh-wall-${L}`, cx: x + L / 2, foot });
      if (covered) lay(a, b, wall, covered);
      else fill(a, b, wall);
    };
    const roll = x1 - x0 >= gw + 1 && rand() < gateChance ? rand() : null;
    if (roll !== null && x1 - x0 >= gw + m0 + m1) {
      const g0 = x0 + m0 + roll * (x1 - x0 - gw - m0 - m1);
      gates.push({ name: gate, cx: g0 + gw / 2, foot });
      put(x0, g0 + 0.2, covered === "start" ? "start" : "end");
      put(g0 + gw - 0.2, x1, covered === "end" ? "end" : "start");
    } else put(x0, x1, covered);
  };
  for (let cy = 0; cy < rows; cy++)
    for (const dy of [1, -1])
      for (const [a, b] of runs(cols, (cx) => isBlock(cx, cy) && isOpen(cx, cy + dy))) {
        const y = (dy > 0 ? cy + 1 : cy) * CELL;
        const x0 = a * CELL - reach(at(a - 1, cy));
        const x1 = (b + 1) * CELL + reach(at(b + 1, cy));
        if (dy < 0) {
          wallLine(x0, x1, y + 0.5, 0.35, undefined, turnRoom(at(a - 1, cy)), turnRoom(at(b + 1, cy)));
          continue;
        }
        // Houses face the street where the block behind is deep enough for their roofs; walls and gates between.
        const depth = (cx) => {
          let k = 0;
          while (isBlock(cx, cy - k)) k++;
          return k * CELL;
        };
        const fronts = LANDMARKS.filter((m) => !m.deco && m.foot === y && m.cx > x0 && m.cx < x1).map((m) => {
          const r = imageRect(m.name, m.cx, y);
          return [m.cx - solidWidth(m.name) / 2, m.cx + solidWidth(m.name) / 2, r];
        });
        // Clear of the side walls (1.3 tiles inside the block) at either end.
        const side = (c) => (isOpen(c, cy) ? 0.3 : 1.5);
        const xEnd = (b + 1) * CELL - side(b + 1);
        for (let x = a * CELL + side(a - 1); x < xEnd; ) {
          const kind = ["house-large", "house-small"].find((n, i) => {
            if (i === 0 && rand() > 0.45) return false;
            const r = imageRect(n, 0, y);
            const w = r.x1 - r.x0;
            if (x + w > xEnd || fronts.some(([, , m]) => x < m.x1 && x + w > m.x0)) return false;
            for (let cx = Math.floor(x / CELL); cx <= Math.floor((x + w) / CELL); cx++) if (depth(cx) < y - r.y0 + 0.8) return false;
            return true;
          });
          if (!kind) {
            x += 1;
            continue;
          }
          const name = kind + quarterOf(x, y);
          const r0 = imageRect(name, 0, y);
          const cx = x - r0.x0;
          houses.push({ name, cx, foot: y });
          taken.push(imageRect(name, cx, y));
          fronts.push([cx - solidWidth(name) / 2, cx + solidWidth(name) / 2, imageRect(name, cx, y)]);
          x += r0.x1 - r0.x0 + 0.3 + rand() * 1.6;
        }
        // The wall runs on under each front by 0.3 tiles, so the line stays closed.
        fronts.sort((p, q) => p[0] - q[0]);
        let from = x0;
        for (const [f0, f1] of fronts) {
          if (f0 - from > 0.3) wallLine(from, f0 + 0.3, y - 0.02, 0.5, "end", from === x0 ? turnRoom(at(a - 1, cy)) : 0.5);
          from = Math.max(from, f1 - 0.3);
        }
        if (x1 - from > 0.3)
          wallLine(from, x1, y - 0.02, 0.5, fronts.length ? "start" : undefined, from === x0 ? turnRoom(at(a - 1, cy)) : 0.5, turnRoom(at(b + 1, cy)));
      }
  for (let cx = 0; cx < cols; cx++)
    for (const dx of [-1, 1])
      for (const [a, b] of runs(rows, (cy) => isBlock(cx, cy) && isOpen(cx + dx, cy))) {
        const x = dx < 0 ? cx * CELL + 0.6 : (cx + 1) * CELL - 0.6;
        const y0 = a * CELL - reach(at(cx, a - 1));
        const y1 = (b + 1) * CELL + reach(at(cx, b + 1));
        const strip = (L, y) => walls.push({ name: `hosh-side-${L}`, cx: x, foot: y + L });
        // Where the side wall meets a wall along a street. Outer corner: the block ends there and the wall
        // turns round it (the street wall's foot is the block's top + 0.5 or bottom − 0.02). Inner corner: the
        // block steps out there and the side wall meets the street wall along the step; seen from the
        // south that's the same L, mirrored (a ┌ on the block's right side, a ┐ on its left).
        const [own, other] = dx < 0 ? ["l", "r"] : ["r", "l"];
        const turn = (c, outer, inner, cellY) => {
          const foot = c === "." ? outer : c === "#" && at(cx + dx, cellY) === "#" ? inner : null;
          if (foot === null) return null;
          // A house front (or the mosque) over the end hides the join already.
          const hidden = [...houses, ...LANDMARKS.filter((m) => !m.deco)].some(
            (h) => Math.abs(h.foot - foot) < 0.05 && Math.abs(h.cx - x) < solidWidth(h.name) / 2 + 0.65,
          );
          return hidden ? null : { foot, letter: c === "." ? own : other };
        };
        const top = turn(at(cx, a - 1), a * CELL + 0.5, a * CELL - 0.02, a - 1);
        const bot = turn(at(cx, b + 1), (b + 1) * CELL - 0.02, (b + 1) * CELL + 0.5, b + 1);
        const topTurn = !!top;
        const ys = top ? top.foot + SIDE_BELOW_TOP : y0;
        if (top) cornerAt(`hosh-corner-t${top.letter}`, x, top.foot);
        if (bot) {
          cornerAt(`hosh-corner-b${bot.letter}`, x, bot.foot);
          fill(ys, bot.foot - SIDE_ABOVE_BOTTOM, strip);
          continue;
        }
        // Under a top corner the end piece's strip must stay below the corner's turn.
        const cuts = topTurn ? FIT_CUTS : CUTS;
        const end = [...cuts].reverse().find((l) => l <= y1 - ys + (topTurn ? SIDE_FACE : 0) + 1e-6) ?? cuts[0];
        walls.push({ name: `hosh-side-end-${end}`, cx: x, foot: y1 });
        if (y1 - end - ys > 0.05) lay(ys, y1 - end + 0.3, strip, "end");
      }
  // Inside: roofs and trees seen over the walls (nobody can reach them, so no collision).
  // mx keeps clear of the side walls, my of the walls along the top and bottom.
  const inside = (r, mx, my) => {
    for (let y = r.y0 - my; y <= r.y1 + my + 1e-6; y += 0.5)
      for (let x = r.x0 - mx; x <= r.x1 + mx + 1e-6; x += 0.5) if (!isBlock(Math.floor(x / CELL), Math.floor(y / CELL))) return false;
    return true;
  };
  const free = (r) => taken.every((t) => r.x1 + 0.2 <= t.x0 || t.x1 + 0.2 <= r.x0 || r.y1 - 0.4 <= t.y0 || t.y1 - 0.4 <= r.y0);
  const deco = [];
  for (const [names, tries] of [[["house-large", "house-small", "house-small"], 30000], [["palm", "tree-neem", "tree-neem"], 6000]])
    for (let i = 0; i < tries; i++) {
      const pick = names[Math.floor(rand() * names.length)];
      const cx = +(rand() * cols * CELL).toFixed(1);
      const foot = +(rand() * rows * CELL).toFixed(1);
      const name = pick.startsWith("house") ? pick + quarterOf(cx, foot) : pick;
      const r = imageRect(name, cx, foot);
      if (!inside(r, 1.35, 0.15) || !free(r)) continue;
      taken.push(r);
      deco.push({ name, cx, foot, deco: true });
    }
  return [...walls, ...gates, ...corners, ...LANDMARKS, ...houses, ...deco];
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
  placed.push(...blockPieces());
  await writeWallCuts();
  const ground = buildGround();
  placed.push(...scatterGrass(placed, ground));
  // After the grass, so the tufts inside the blocks are dimmed too.
  for (const r of shadeRects()) placed.push({ name: "shade", cx: (r.x0 + r.x1) / 2, foot: r.y1, size: [r.x1 - r.x0, r.y1 - r.y0] });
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
    // size: [w, h] tiles, for a piece stretched to fit (the block shades).
    const w = p.size ? p.size[0] * T : spec.px[0] * K;
    const h = p.size ? p.size[1] * T : spec.px[1] * K;
    const footPx = spec.foot * K;
    const props = { ...(spec.flat ? { flat: true } : { foot: footPx }), ...(p.station ? { station: p.station } : {}) };
    const solidCx = p.size ? w / 2 : (spec.solidBox[0] + spec.solidBox[2] / 2) * K;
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
  for (const p of placed) if (!p.deco) for (const poly of footprint(p)) shapes.push(polygonObject(poly, p.name, pieces[p.name].sight));
  // The drum (a sprite drawn by the scene, standing on its base 6 px below the drum point).
  const drumX = H.tileCenter(DRUM.tx);
  const drumY = H.tileCenter(DRUM.ty);
  shapes.push({ id: nextId++, name: "drum", type: "", x: drumX - 14, y: drumY - 8, width: 28, height: 14, rotation: 0, visible: true });
  const boxes = placed
    .filter((p) => !pieces[p.name].flat && !p.deco && !p.name.startsWith("hosh"))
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
  const k = Number(process.env.PREVIEW_K) || 0.5; // preview px per world px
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
