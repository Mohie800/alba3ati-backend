// Lays out the الحلة village from the processed art and writes it as content-pack source.
// usage: node scripts/hella-village-src.js <hella-art dir> <outDir> [--preview <file.jpg>]
// Run scripts/hella-art-process.js first; then: node scripts/build-hella-pack.js <outDir>
//
// Map contract on top of levelFromTiled (shared.js): tile layers "ground" and "walls" are
// hidden editing aids; object layer "art" holds tile objects from the image-collection
// tileset "art" (properties: flat = drawn under walkers, repeat = tiled across its box,
// foot = px from the bottom to the ground line, used for depth). Sprites live in images/.
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");
const H = require("../src/api/game/hella/shared");

const T = H.TILE;
const ART = 64; // art px per tile
const W = 64;
const HT = 48;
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
// Trees block only their trunk (tiles wide).
const TRUNK = { palm: 0.6, "tree-neem": 1 };

// ---- layout (tile units; foot = y of the line where the piece meets the ground) ----

const PROPS = [
  // السوق
  ["stall-pots", 41, 10],
  ["stall-spices", 47.5, 10],
  // الطاحونة
  ["mill", 10.5, 9],
  // الزريبة
  ["zariba", 20, 41],
  // الدونكي
  ["dunki", 49.5, 24],
  // المقابر
  ["graves", 6, 40],
  ["graves", 12.5, 40.5],
  ["graves", 6.5, 44.5],
  ["graves", 13, 45],
  ["tree-neem", 16.5, 38],
  // الديوان: the ring centred on the drum
  ["diwan", 32.5, 24.5 + 242 / 2 / T],
  // شط النيل
  ["felucca", 56.5, 10],
  ["felucca", 56, 36],
  ["palm", 52.5, 4],
  ["palm", 55.5, 19],
  ["palm", 52, 31],
  ["palm", 55, 45],
  // houses
  ["house-large", 21, 7],
  ["house-small", 30.5, 6],
  ["house-small", 4.5, 5],
  ["house-small", 3.8, 14],
  ["house-large", 13, 17],
  ["house-small", 30, 13],
  ["house-small", 4.6, 25.5],
  ["house-large", 13, 28],
  ["house-small", 3.9, 34],
  ["house-small", 30, 37],
  ["house-large", 39, 41],
  ["house-small", 28, 45],
  ["house-large", 47, 19],
  ["house-small", 45, 31],
  ["house-small", 50, 41],
  // walls, trees, beds
  ["wall-h", 13, 21],
  ["wall-h-alt", 22, 33],
  ["wall-v", 24.5, 45],
  ["tree-neem", 36.5, 8],
  ["tree-neem", 6, 21],
  ["tree-neem", 45, 37],
  ["palm", 22, 15],
  ["palm", 41.5, 32],
  ["palm", 2.5, 30],
  ["palm", 34.5, 46],
  ["angareeb", 7, 17],
  ["angareeb", 34, 8],
  ["angareeb", 47, 33],
  ["angareeb", 17.5, 30],
  ["tree-neem", 20.5, 24],
  ["palm", 21.5, 29],
  ["angareeb", 19.5, 26.5],
  ["palm", 41, 21.5],
  ["tree-neem", 24.5, 11],
  ["palm", 35.5, 34.5],
  ["palm", 54.5, 28.5],
  ["palm", 53.5, 13],
  ["angareeb", 25, 39],
  ["tree-neem", 60, 2],
  ["palm", 17.5, 47.5],
  ["palm", 46, 47.5],
];

const STATIONS = [
  { id: "dunki", label: "الدونكي", tx: 49, ty: 25 },
  { id: "mill", label: "الطاحونة", tx: 10, ty: 10 },
  { id: "souq", label: "السوق", tx: 44, ty: 12 },
  { id: "zariba", label: "الزريبة", tx: 20, ty: 42 },
];
const DRUM = { tx: 32, ty: 24 };
const LAMPS = [
  { tx: 35, ty: 21, r: 5 },
  { tx: 38, ty: 12, r: 4 },
  { tx: 52, ty: 26, r: 4 },
];
const ZONES = [
  { name: "الديوان", tx: 32, ty: 24, r: 8 },
  { name: "المقابر", tx: 9, ty: 42, r: 7 },
  { name: "شط النيل", tx: 56, ty: 10, r: 6 },
  { name: "شط النيل", tx: 56, ty: 38, r: 6 },
  ...STATIONS.map((s) => ({ name: s.label, tx: s.tx, ty: s.ty, r: 6 })),
];

// ---- ground and walls ----

const SAND = 0;
const PLAZA = 1;
const RIVER = 2;
const BANK = 3;
const GRAVES = 4;
const GROUND_NAMES = ["sand", "plaza", "river", "bank", "graves"];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function buildGround() {
  const g = new Uint8Array(W * HT);
  const inEllipse = (x, y, cx, cy, rx, ry) =>
    ((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2 <= 1;
  for (let y = 0; y < HT; y++) {
    const wobble = Math.round(Math.sin(y / 4) + Math.sin(y / 9 + 1));
    for (let x = 0; x < W; x++) {
      let t = SAND;
      if (inEllipse(x, y, 32.5, 24.5, 9, 7.5)) t = PLAZA;
      if (inEllipse(x, y, 44.5, 9.5, 8.5, 5)) t = PLAZA;
      if (inEllipse(x, y, 9.5, 42, 9, 6.5)) t = GRAVES;
      if (x >= 54 + wobble) t = BANK;
      if (x >= 58 + wobble) t = RIVER;
      g[y * W + x] = t;
    }
  }
  return g;
}

function buildWalls(ground, placed) {
  const walls = new Uint8Array(W * HT);
  const set = (x, y) => {
    if (x >= 0 && y >= 0 && x < W && y < HT) walls[y * W + x] = 1;
  };
  for (let x = 0; x < W; x++) {
    set(x, 0);
    set(x, HT - 1);
  }
  for (let y = 0; y < HT; y++) set(0, y);
  ground.forEach((t, i) => {
    if (t === RIVER) walls[i] = 1;
  });
  for (const p of placed) {
    const spec = pieces[p.name];
    if (!spec.solid) continue;
    const solidH = (spec.solidBox[3] / ART) * spec.solid;
    const solidW = TRUNK[p.name] ?? spec.solidBox[2] / ART;
    const x0 = Math.floor(p.cx - solidW / 2 + 0.25);
    const x1 = Math.floor(p.cx + solidW / 2 - 0.25 - 1e-6);
    const y1 = Math.ceil(p.foot) - 1;
    const y0 = Math.min(y1, Math.round(p.foot - solidH));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) set(x, y);
  }
  return walls;
}

/** Connected areas of one ground type, each as a map-sized 0/1 mask. */
function areas(ground, type) {
  const seen = new Uint8Array(W * HT);
  const out = [];
  for (let start = 0; start < W * HT; start++) {
    if (ground[start] !== type || seen[start]) continue;
    const mask = new Uint8Array(W * HT);
    const q = [start];
    seen[start] = 1;
    while (q.length) {
      const i = q.pop();
      mask[i] = 1;
      const x = i % W;
      for (const n of [
        x > 0 ? i - 1 : -1,
        x < W - 1 ? i + 1 : -1,
        i - W,
        i + W,
      ]) {
        if (n < 0 || n >= W * HT || seen[n] || ground[n] !== type) continue;
        seen[n] = 1;
        q.push(n);
      }
    }
    out.push(mask);
  }
  return out;
}

/** One soft-edged image per ground area, cut from its type's seamless texture at world position. */
async function groundPatch(area, type) {
  let x0 = W;
  let y0 = HT;
  let x1 = -1;
  let y1 = -1;
  area.forEach((v, i) => {
    if (!v) return;
    const x = i % W;
    const y = (i / W) | 0;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  });
  if (x1 < 0) return null;
  // One tile of margin for the feathered edge (clipped to the map).
  x0 = Math.max(0, x0 - 1);
  y0 = Math.max(0, y0 - 1);
  x1 = Math.min(W - 1, x1 + 1);
  y1 = Math.min(HT - 1, y1 + 1);
  const tw = x1 - x0 + 1;
  const th = y1 - y0 + 1;
  const mask = Buffer.alloc(tw * th);
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++)
      mask[y * tw + x] = area[(y0 + y) * W + x0 + x] ? 255 : 0;
  const pw = tw * ART;
  const ph = th * ART;
  const soft = await sharp(mask, {
    raw: { width: tw, height: th, channels: 1 },
  })
    .resize(pw, ph, { kernel: "cubic" })
    .blur(14)
    .extractChannel(0)
    .raw()
    .toBuffer();
  // Low-frequency noise so edges don't follow the tile grid.
  const rand = rng(type * 977 + 13);
  const nw = Math.ceil(tw / 2) + 1;
  const nh = Math.ceil(th / 2) + 1;
  const noise = Buffer.alloc(nw * nh);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.floor(rand() * 255);
  const n = await sharp(noise, { raw: { width: nw, height: nh, channels: 1 } })
    .resize(pw, ph, { kernel: "cubic" })
    .blur(20)
    .extractChannel(0)
    .raw()
    .toBuffer();
  const alpha = Buffer.alloc(pw * ph);
  for (let i = 0; i < alpha.length; i++) {
    const v = soft[i] / 255 + ((n[i] - 128) / 255) * 0.5;
    const k = Math.max(0, Math.min(1, (v - 0.3) / 0.4));
    alpha[i] = Math.round(k * k * (3 - 2 * k) * 255);
  }
  // Texture tiled in world coordinates, so neighbouring patches of one type line up.
  const texFile = path.join(artDir, "ground", `${GROUND_NAMES[type]}.png`);
  const tex = await sharp(texFile).metadata();
  const ox = (x0 * ART) % tex.width;
  const oy = (y0 * ART) % tex.height;
  const reps = [];
  for (let y = -oy; y < ph; y += tex.height)
    for (let x = -ox; x < pw; x += tex.width) reps.push({ x, y });
  const bigW = Math.ceil((pw + ox) / tex.width) * tex.width;
  const bigH = Math.ceil((ph + oy) / tex.height) * tex.height;
  const tiled = await sharp({
    create: { width: bigW, height: bigH, channels: 3, background: "#000" },
  })
    .composite(
      reps.map((r) => ({ input: texFile, left: r.x + ox, top: r.y + oy })),
    )
    .png()
    .toBuffer();
  const rgb = await sharp(tiled)
    .extract({ left: ox, top: oy, width: pw, height: ph })
    .removeAlpha()
    .raw()
    .toBuffer();
  const rgba = Buffer.alloc(pw * ph * 4);
  for (let i = 0; i < pw * ph; i++) {
    rgba[i * 4] = rgb[i * 3];
    rgba[i * 4 + 1] = rgb[i * 3 + 1];
    rgba[i * 4 + 2] = rgb[i * 3 + 2];
    rgba[i * 4 + 3] = alpha[i];
  }
  const buf = await sharp(rgba, { raw: { width: pw, height: ph, channels: 4 } })
    .png()
    .toBuffer();
  return { buf, x: x0 * T, y: (y1 + 1) * T, w: tw * T, h: th * T };
}

// ---- Tiled output ----

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const d of ["art", "images"])
    fs.mkdirSync(path.join(outDir, d), { recursive: true });

  const placed = PROPS.map(([name, cx, foot]) => {
    if (!pieces[name]) throw new Error(`unknown piece ${name}`);
    return { name, cx, foot };
  });
  const ground = buildGround();
  const walls = buildWalls(ground, placed);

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
      type: typeof value === "boolean" ? "bool" : "float",
      value,
    })),
  });

  // Base sand across the whole map, then the patches.
  const sandFile = "art/ground-sand.png";
  fs.copyFileSync(
    path.join(artDir, "ground", "sand.png"),
    path.join(outDir, sandFile),
  );
  const sandMeta = await sharp(path.join(outDir, sandFile)).metadata();
  objects.push(
    tileObject(
      tileId(sandFile, sandMeta.width, sandMeta.height),
      0,
      HT * T,
      W * T,
      HT * T,
      { flat: true, repeat: true },
    ),
  );
  const patches = [];
  for (const type of [BANK, RIVER, PLAZA, GRAVES]) {
    for (const [n, area] of areas(ground, type).entries()) {
      const p = await groundPatch(area, type);
      if (!p) continue;
      const file = `art/ground-${GROUND_NAMES[type]}-${n + 1}.png`;
      fs.writeFileSync(path.join(outDir, file), p.buf);
      objects.push(
        tileObject(tileId(file, p.w * 2, p.h * 2), p.x, p.y, p.w, p.h, {
          flat: true,
        }),
      );
      patches.push({ ...p, file });
    }
  }
  for (const p of placed) {
    const spec = pieces[p.name];
    const file = `art/${p.name}.png`;
    if (!fs.existsSync(path.join(outDir, file)))
      fs.copyFileSync(
        path.join(artDir, "pieces", `${p.name}.png`),
        path.join(outDir, file),
      );
    const w = spec.px[0] / 2;
    const h = spec.px[1] / 2;
    const footPx = spec.foot / 2;
    const props = spec.flat ? { flat: true } : { foot: footPx };
    const solidCx = (spec.solidBox[0] + spec.solidBox[2] / 2) / 2;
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

  for (const f of fs.readdirSync(path.join(artDir, "sprites")))
    fs.copyFileSync(
      path.join(artDir, "sprites", f),
      path.join(outDir, "images", f),
    );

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
    nextlayerid: 5,
    nextobjectid: nextId,
    properties: [
      { name: "defaultZone", type: "string", value: "بيوت الجالوص" },
      { name: "artTile", type: "int", value: ART },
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
    `village: ${placed.length} pieces, ${patches.length} ground patches, ${artTiles.length} art images`,
  );
  if (problems.length) console.log(`PROBLEMS:\n  - ${problems.join("\n  - ")}`);
  if (previewFile) await preview(tiled, placed, patches, walls, level);
}

/** The whole map at 1/4 of the art size, walls in red, places marked. */
async function preview(tiled, placed, patches, walls, level) {
  const k = 0.5; // preview px per world px
  const pw = W * T * k;
  const ph = HT * T * k;
  const sand = await sharp(path.join(outDir, "art/ground-sand.png"))
    .resize(Math.round(512 * k))
    .png()
    .toBuffer();
  const sm = await sharp(sand).metadata();
  const comp = [];
  for (let y = 0; y < ph; y += sm.height)
    for (let x = 0; x < pw; x += sm.width)
      comp.push({ input: sand, left: x, top: y });
  let base = await sharp({
    create: {
      width: pw + sm.width,
      height: ph + sm.height,
      channels: 4,
      background: "#000",
    },
  })
    .composite(comp)
    .png()
    .toBuffer();
  base = await sharp(base)
    .extract({ left: 0, top: 0, width: pw, height: ph })
    .png()
    .toBuffer();
  const layers = [];
  for (const p of patches)
    layers.push({
      input: await sharp(path.join(outDir, p.file))
        .resize(Math.round(p.w * k), Math.round(p.h * k))
        .toBuffer(),
      left: Math.round(p.x * k),
      top: Math.round((p.y - p.h) * k),
    });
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
  if (process.argv.includes("--walls")) {
    const red = Buffer.alloc(W * HT * 4);
    walls.forEach((v, i) => {
      if (v) red.set([255, 0, 0, 90], i * 4);
    });
    layers.push({
      input: await sharp(red, { raw: { width: W, height: HT, channels: 4 } })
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
  for (const s of level.stations)
    layers.push(
      await dot(s, null, 28, path.join(outDir, "images", `icon-${s.id}.png`)),
    );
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
