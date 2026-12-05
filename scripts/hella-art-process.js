// Turns the accepted Gemini art (hella-art/raw) into game-ready PNGs at 64 px per tile.
// usage: node scripts/hella-art-process.js <hella-art dir>
// Writes <dir>/pieces (map pieces), <dir>/sprites (villager, body, prints, icons, lamp, drum)
// and <dir>/ground (seamless textures). hella-village-src.js reads these.
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ART = 64; // px per tile in the art; the game draws it at 32 world px per tile
const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/hella-art-process.js <hella-art dir>");
  process.exit(1);
}
const raw = (f) => path.join(dir, "raw", f);

// Display width in tiles. solid = bottom fraction of the image that blocks movement
// (0 = walk-through), flat = drawn under walkers instead of depth-sorted.
const PIECES = {
  "house-small": { w: 6.5, solid: 0.6 },
  "house-large": { w: 9, solid: 0.75 },
  "wall-h": { w: 8, solid: 1 },
  "wall-h-alt": { w: 8, solid: 1 },
  "wall-v": { w: 1, solid: 1 },
  diwan: { w: 6.5, solid: 0, flat: true },
  "stall-pots": { w: 3.5, solid: 0.45 },
  "stall-spices": { w: 3.5, solid: 0.45 },
  dunki: { w: 4.5, solid: 0.45 },
  mill: { w: 4.5, solid: 0.55 },
  zariba: { w: 6, solid: 0.7 },
  graves: { w: 5, solid: 0 },
  palm: { w: 4, solid: 0.12, key: "hard" },
  "tree-neem": { w: 5, solid: 0.15, key: "hard" },
  felucca: { w: 4.5, solid: 0 },
  angareeb: { w: 2.2, solid: 0 },
};

/**
 * Removes the green background. "unmix": each pixel is read as subject + some share of the
 * background green, which is subtracted (clean soft edges; the shadow on the green comes out
 * as soft black). "hard": a plain threshold, for pieces whose own colour is green (leaves).
 */
async function key(file, mode = "unmix") {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width;
  const H = info.height;
  const border = [[], [], []];
  for (let x = 0; x < W; x += 4)
    for (const y of [0, H - 1]) for (let c = 0; c < 3; c++) border[c].push(data[(y * W + x) * 3 + c]);
  const bg = border.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  const bgExcess = bg[1] - Math.max(bg[0], bg[2]);
  const out = Buffer.alloc(W * H * 4);
  for (let p = 0; p < W * H; p++) {
    const px = [data[p * 3], data[p * 3 + 1], data[p * 3 + 2]];
    const excess = px[1] - Math.max(px[0], px[2]);
    let a;
    if (mode === "hard") a = excess > 70 ? 0 : excess < 20 ? 1 : (70 - excess) / 50;
    else {
      a = Math.max(0, Math.min(1, 1 - excess / bgExcess));
      if (a > 0.92) a = 1;
      if (a < 0.2) a = 0; // the green isn't perfectly even
    }
    let f = px;
    if (mode !== "hard" && a > 0 && a < 1) f = px.map((v, c) => Math.max(0, Math.min(255, (v - (1 - a) * bg[c]) / a)));
    const m = Math.max(f[0], f[2]);
    out[p * 4] = f[0];
    out[p * 4 + 1] = f[1] > m ? m : f[1];
    out[p * 4 + 2] = f[2];
    out[p * 4 + 3] = Math.round(a * 255);
  }
  if (mode !== "hard") earthEdges(out, W, H);
  return { data: out, W, H };
}

/**
 * Gemini fades painted ground patches out through yellow-green; un-mixing can't remove that.
 * Within a band at the edge, pull green pixels toward earth (inner greens are kept).
 */
function earthEdges(out, W, H, band = 48) {
  const dist = new Int16Array(W * H).fill(-1);
  let q = [];
  for (let p = 0; p < W * H; p++)
    if (out[p * 4 + 3] === 0) {
      dist[p] = 0;
      q.push(p);
    }
  for (let d = 1; d <= band && q.length; d++) {
    const next = [];
    for (const p of q) {
      const x = p % W;
      for (const n of [p - 1, p + 1, p - W, p + W]) {
        if (n < 0 || n >= W * H || dist[n] !== -1 || (n === p - 1 && x === 0) || (n === p + 1 && x === W - 1)) continue;
        dist[n] = d;
        next.push(n);
      }
    }
    q = next;
  }
  for (let p = 0; p < W * H; p++) {
    if (dist[p] <= 0) continue;
    const i = p * 4;
    // Sand runs about r:g:b = 1 : 0.8 : 0.5.
    const earthG = 0.8 * out[i];
    // Only yellow-green pixels (little blue): whites and greys stay as they are.
    if (out[i + 1] > earthG && out[i + 2] < 0.6 * out[i + 1]) {
      out[i + 1] = earthG;
      out[i + 2] = Math.max(out[i + 2], 0.45 * out[i]);
    }
  }
}

/** Bounding box of pixels at least this opaque. */
function bbox({ data, W, H }, minA = 24) {
  let x0 = W;
  let y0 = H;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (data[(y * W + x) * 4 + 3] >= minA) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return { left: x0, top: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

const img = (k) => sharp(k.data, { raw: { width: k.W, height: k.H, channels: 4 } });

/**
 * Cut out and scale so the solid object (not its shadow) is widthPx wide.
 * tight: crop close to the object and scale by what's visible (sprites anchored at their base).
 */
async function cutout(file, widthPx, mode, tight = false) {
  const k = await key(file, mode);
  const solid = bbox(k, 230);
  // The object plus room for its shadow; haze further out (uneven green) is dropped.
  const pad = Math.round((tight ? 0.04 : 0.2) * Math.max(solid.width, solid.height));
  const vis = bbox(k, 64);
  const x0 = Math.max(vis.left, solid.left - pad);
  const y0 = Math.max(vis.top, solid.top - pad);
  const x1 = Math.min(vis.left + vis.width, solid.left + solid.width + pad);
  const y1 = Math.min(vis.top + vis.height, solid.top + solid.height + pad);
  const crop = { left: x0, top: y0, width: x1 - x0, height: y1 - y0 };
  const s = widthPx / (tight ? crop.width : solid.width);
  const buf = await img(k).extract(crop).resize({ width: Math.round(crop.width * s) }).png().toBuffer();
  // foot: px from the image bottom up to where the object meets the ground (below it is shadow).
  // solidBox: the object without its shadow, in output px [left, top, width, height].
  const r = (v) => Math.round(v * s);
  return {
    buf,
    foot: r(crop.top + crop.height - (solid.top + solid.height)),
    solidBox: [r(solid.left - crop.left), r(solid.top - crop.top), r(solid.width), r(solid.height)],
  };
}

// ---- villager ----

/** Keyed frame, cropped, plus its head width and head centre (for lining frames up). */
async function figure(file, flip) {
  let k = await key(file);
  if (flip) k = { ...k, data: await img(k).flop().raw().toBuffer() };
  const bb = bbox(k, 128);
  const headRows = Math.round(bb.height * 0.14);
  let hw = 0;
  let hx = 0;
  for (let y = bb.top; y < bb.top + headRows; y++) {
    let a = k.W;
    let b = -1;
    for (let x = bb.left; x < bb.left + bb.width; x++)
      if (k.data[(y * k.W + x) * 4 + 3] > 128) {
        if (x < a) a = x;
        b = x;
      }
    if (b - a > hw) {
      hw = b - a;
      hx = (a + b) / 2;
    }
  }
  return { k, bb, hw, hx };
}

// Frame canvas (2x): feet at FOOT_Y, head centre on the middle column.
const FRAME_W = 84;
const FRAME_H = 112;
const FOOT_Y = 106;
// A head in profile measures ~11% narrower than from the front.
const HEAD_W = { down: 23, up: 23, side: 20.5 };

/**
 * Splits a frame in two: the jalabiya (bright, unsaturated pixels below the face) on its own,
 * so the game can tint it per player, and everything else.
 */
function splitRobe(buf) {
  const base = Buffer.from(buf);
  const robe = Buffer.alloc(buf.length);
  const W = FRAME_W;
  const H = FRAME_H;
  const isWhite = (i) => {
    const r = buf[i];
    const g = buf[i + 1];
    const b = buf[i + 2];
    const mx = Math.max(r, g, b);
    const mn = Math.min(r, g, b);
    return buf[i + 3] > 40 && mx > 95 && (mx - mn) / mx < 0.2;
  };
  // Rows from the top: turban (white), face (little white), then the robe.
  const whiteIn = (y) => {
    let n = 0;
    for (let x = 0; x < W; x++) if (isWhite((y * W + x) * 4)) n++;
    return n;
  };
  let y = 0;
  while (y < H && whiteIn(y) === 0) y++;
  const turbanTop = y;
  while (y < H && whiteIn(y) > 3) y++; // turban
  while (y < H && whiteIn(y) <= 6) y++; // face and neck
  const robeTop = Math.max(y, turbanTop + 18);
  for (let yy = robeTop; yy < H; yy++)
    for (let x = 0; x < W; x++) {
      const i = (yy * W + x) * 4;
      if (!isWhite(i)) continue;
      for (let c = 0; c < 4; c++) robe[i + c] = buf[i + c];
      base[i + 3] = 0;
    }
  return { base, robe, robeTop };
}

async function villagerFrame(file, flip, dir) {
  const { k, bb, hw, hx } = await figure(file, flip);
  const s = HEAD_W[dir] / hw;
  const fig = await img(k)
    .extract(bb)
    .resize({ width: Math.max(1, Math.round(bb.width * s)) })
    .png()
    .toBuffer();
  const fm = await sharp(fig).metadata();
  const left = Math.round(FRAME_W / 2 - (hx - bb.left) * s);
  const top = Math.round(FOOT_Y - fm.height);
  const canvas = await sharp({ create: { width: FRAME_W, height: FRAME_H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: fig, left: Math.max(0, left), top: Math.max(0, top) }])
    .raw()
    .toBuffer();
  return splitRobe(canvas);
}

async function writeRaw(buf, w, h, file) {
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(file);
}

async function main() {
  const piecesDir = path.join(dir, "pieces");
  const spritesDir = path.join(dir, "sprites");
  const groundDir = path.join(dir, "ground");
  for (const d of [piecesDir, spritesDir, groundDir]) fs.mkdirSync(d, { recursive: true });

  const meta = {};
  for (const [name, spec] of Object.entries(PIECES)) {
    const { buf, foot, solidBox } = await cutout(raw(`${name}.jpg`), spec.w * ART, spec.key);
    const m = await sharp(buf).metadata();
    fs.writeFileSync(path.join(piecesDir, `${name}.png`), buf);
    meta[name] = { ...spec, px: [m.width, m.height], foot, solidBox };
    console.log(`${name}: ${m.width}x${m.height} foot ${foot}`);
  }
  fs.writeFileSync(path.join(piecesDir, "pieces.json"), JSON.stringify(meta, null, 1));

  // Down/up step 2 is step 1 mirrored: Gemini couldn't swap the stepping foot.
  const frames = {
    "down-step1": ["villager-down-step1.jpg"],
    "down-step2": ["villager-down-step1.jpg", true],
    "down-stand": ["villager-down-stand.jpg"],
    "up-step1": ["villager-up-step1.jpg"],
    "up-step2": ["villager-up-step1.jpg", true],
    "up-stand": ["villager-up-stand.jpg"],
    "side-step1": ["villager-side-step1.jpg"],
    "side-step2": ["villager-side-step2.jpg"],
    "side-stand": ["villager-side-stand.jpg"],
  };
  for (const [name, [file, flip]] of Object.entries(frames)) {
    const { base, robe, robeTop } = await villagerFrame(raw(file), flip, name.split("-")[0]);
    await writeRaw(base, FRAME_W, FRAME_H, path.join(spritesDir, `v-${name}.png`));
    await writeRaw(robe, FRAME_W, FRAME_H, path.join(spritesDir, `v-${name}-robe.png`));
    console.log(`v-${name}: robe from y=${robeTop}`);
  }

  const single = async (src, out, widthPx) => fs.writeFileSync(path.join(spritesDir, out), (await cutout(raw(src), widthPx, "unmix", true)).buf);
  await single("villager-dead-clean.jpg", "body.png", 2 * ART);
  await single("lamp.jpg", "lamp.png", 1.5 * ART);
  await single("drum.jpg", "drum.png", 1.2 * ART);

  // Footprints and icons are already transparent.
  for (const side of ["left", "right"])
    await sharp(path.join(dir, `print-${side}.png`)).resize({ height: 22 }).png().toFile(path.join(spritesDir, `print-${side}.png`));
  const icons = { dunki: "water", mill: "grind", souq: "souq", zariba: "goats", shield: "shield", drum: "drum" };
  for (const [id, f] of Object.entries(icons))
    await sharp(path.join(dir, `icon-${f}.png`)).resize(128, 128, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(spritesDir, `icon-${id}.png`));

  for (const g of ["sand", "plaza", "river", "bank", "graves"])
    fs.copyFileSync(path.join(dir, `ground-${g}.png`), path.join(groundDir, `${g}.png`));
  console.log("done");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
