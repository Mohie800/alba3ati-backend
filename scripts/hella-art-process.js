// Turns the accepted Gemini art (hella-art/raw) into game-ready PNGs at 64 px per tile.
// usage: node scripts/hella-art-process.js <hella-art dir>
// Writes <dir>/pieces (map pieces), <dir>/sprites (villager, body, prints, icons, lamp, drum)
// and <dir>/ground (seamless textures). hella-village-src.js reads these.
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const ART = 128; // px per tile in the art (about one phone pixel per art pixel); 32 world px per tile
const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/hella-art-process.js <hella-art dir>");
  process.exit(1);
}
const raw = (f) => path.join(dir, "raw", f);

// Display width in tiles; flat = drawn under walkers instead of depth-sorted.
// shape: the ground footprint that blocks movement, as polygons in the object's box without
// its shadow (0,0 top-left, 1,1 bottom-right), fitted by eye to where the art meets the ground.
// sight: tall enough to block line of sight (and muffle voices).
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const PIECES = {
  "house-small": { w: 6.5, sight: true, shape: [rect(0.01, 0.77, 0.99, 1)] },
  "house-large": { w: 9, sight: true, shape: [rect(0.01, 0.4, 0.99, 1)] },
  "wall-h": { w: 8, sight: true, shape: [rect(0, 0.35, 1, 1)] },
  "wall-h-alt": { w: 8, sight: true, shape: [rect(0, 0.35, 1, 1)] },
  "wall-v": { w: 1, sight: true, shape: [rect(0.05, 0.02, 0.95, 1)] },
  // Eight beds round the drum; each blocks only its middle, so the corners between beds stay open.
  diwan: {
    w: 6.5,
    flat: true,
    shape: [
      rect(0.4, 0.02, 0.6, 0.12),
      rect(0.41, 0.88, 0.6, 0.99),
      rect(0.01, 0.42, 0.11, 0.61),
      rect(0.89, 0.42, 0.99, 0.61),
      [[0.097, 0.189], [0.217, 0.059], [0.283, 0.121], [0.163, 0.251]],
      [[0.903, 0.189], [0.783, 0.059], [0.717, 0.121], [0.837, 0.251]],
      [[0.097, 0.811], [0.217, 0.941], [0.283, 0.879], [0.163, 0.749]],
      [[0.903, 0.811], [0.783, 0.941], [0.717, 0.879], [0.837, 0.749]],
    ],
  },
  "stall-pots": { w: 3.5, shape: [rect(0.08, 0.6, 0.95, 0.97)] },
  "stall-spices": { w: 3.5, shape: [rect(0.03, 0.55, 0.97, 0.98)] },
  dunki: { w: 4.5, shape: [[[0.02, 0.55], [0.98, 0.5], [0.98, 0.85], [0.65, 0.92], [0.27, 0.92], [0.02, 0.88]]] },
  mill: { w: 4.5, shape: [rect(0.08, 0.55, 0.94, 0.92), rect(0.06, 0.9, 0.12, 0.97), rect(0.9, 0.9, 0.96, 0.97)] },
  zariba: { w: 6, sight: true, shape: [[[0.06, 0.2], [0.94, 0.2], [1, 0.45], [0.97, 0.78], [0.82, 0.94], [0.5, 0.98], [0.18, 0.94], [0.03, 0.78], [0, 0.45]]] },
  graves: {
    w: 5,
    shape: [rect(0.03, 0.3, 0.21, 0.9), rect(0.23, 0.3, 0.4, 0.9), rect(0.42, 0.3, 0.58, 0.9), rect(0.62, 0.3, 0.78, 0.9), rect(0.8, 0.3, 0.98, 0.9)],
  },
  palm: { w: 4, key: "hard", shape: [rect(0.42, 0.92, 0.56, 1)] },
  "tree-neem": { w: 5, key: "hard", shape: [rect(0.4, 0.86, 0.54, 0.96)] },
  felucca: { w: 4.5 },
  angareeb: { w: 2.2, shape: [rect(0.02, 0.45, 0.98, 0.98)] },
  bush: { w: 1.8, shape: [rect(0.28, 0.78, 0.72, 1)] },
  rocks: { w: 1.6, shape: [rect(0.04, 0.55, 0.97, 0.98)] },
  zir: { w: 2.2, shape: [rect(0.03, 0.7, 0.97, 1)] },
  "donkey-cart": { w: 3.6, shape: [rect(0.42, 0.55, 0.98, 0.97)] },
  firewood: { w: 2.6, shape: [rect(0.02, 0.45, 0.48, 0.75), rect(0.45, 0.55, 0.98, 0.97)] },
  // Open shade: only the four posts and the pot block; the roof fades when you walk under it.
  rakuba: {
    w: 4.5,
    shape: [
      rect(0.09, 0.93, 0.15, 1),
      rect(0.85, 0.93, 0.91, 1),
      rect(0.17, 0.56, 0.22, 0.63),
      rect(0.79, 0.56, 0.84, 0.63),
      rect(0.62, 0.7, 0.75, 0.8),
    ],
  },
  well: { w: 2.3, shape: [[[0.1, 0.75], [0.25, 0.62], [0.5, 0.58], [0.75, 0.62], [0.88, 0.75], [0.8, 0.93], [0.5, 1], [0.18, 0.93]]] },
  baskets: { w: 2.6, shape: [rect(0.01, 0.4, 0.9, 0.92)] },
  // Round 4: the big village.
  oven: { w: 3.6, shape: [rect(0.05, 0.4, 0.63, 0.95), rect(0.74, 0.62, 0.98, 0.84)] },
  // The building, the four porch posts and the water jar; the porch itself is open.
  khalwa: {
    w: 8,
    sight: true,
    shape: [
      rect(0.08, 0.3, 0.93, 0.76),
      rect(0.07, 0.94, 0.1, 0.99),
      rect(0.335, 0.94, 0.365, 0.99),
      rect(0.63, 0.94, 0.66, 0.99),
      rect(0.9, 0.94, 0.93, 0.99),
      rect(0.78, 0.74, 0.89, 0.98), // the jar, closing the gap behind it
    ],
  },
  saqia: { w: 4.5, shape: [rect(0.28, 0.72, 0.97, 0.98), rect(0.02, 0.74, 0.28, 0.9)] },
  field: { w: 6, flat: true },
  "canal-gate": { w: 2.5, flat: true },
  fodder: { w: 2.6, shape: [rect(0.08, 0.45, 0.95, 0.88)] },
  // walk: [u0, v0, u1, v1] of the deck, kept open over the river.
  jetty: { w: 6, flat: true, walk: [0.1, 0.15, 0.97, 1] },
  // Round 5. Compound walls stand 1.63 tiles, like house-large's yard wall; the village script cuts them to length.
  "hosh-wall": { w: 6.7, sight: true, shape: [rect(0, 0.7, 1, 1)] },
  "hosh-gate-blue": { w: 7.1, sight: true, shape: [rect(0, 0.7, 1, 1)] },
  // base: the wall meets the ground this many tiles above the jar's feet.
  "hosh-gate-teal": { w: 7, base: 0.17, sight: true, shape: [rect(0, 0.62, 1, 0.9)] },
  // A wall running away from the camera: its top as a strip, its end face at the bottom. Drawn narrowing
  // towards the top, so each row is stretched back to the full width.
  "hosh-side": { w: 1.3, sight: true, straighten: true, shape: [rect(0.1, 0, 0.9, 1)] },
  "house-small-white": { w: 6.5, sight: true, shape: [rect(0.01, 0.77, 0.99, 1)] },
  "house-small-brick": { w: 6.5, sight: true, shape: [rect(0.01, 0.77, 0.99, 1)] },
  "house-large-white": { w: 9, sight: true, shape: [rect(0.01, 0.4, 0.99, 1)] },
  "house-large-brick": { w: 9, sight: true, shape: [rect(0.01, 0.4, 0.99, 1)] },
  mosque: { w: 8, sight: true, shape: [rect(0.02, 0.86, 0.98, 1)] },
  "water-tank": { w: 2.8, shape: [rect(0.12, 0.95, 0.88, 1)] },
};

/** Stretches every row's opaque span to the image's full width (a strip drawn in perspective made straight). */
async function straighten(buf) {
  const { data, info } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h } = info;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    let l = -1;
    let r = -1;
    for (let x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] > 128) (l < 0 && (l = x)), (r = x);
    if (l < 0) continue;
    for (let x = 0; x < w; x++) {
      const t = l + ((x + 0.5) / w) * (r - l + 1) - 0.5;
      const a = Math.max(l, Math.min(r, Math.floor(t)));
      const b = Math.min(r, a + 1);
      const k = Math.max(0, Math.min(1, t - a));
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(data[(y * w + a) * 4 + c] * (1 - k) + data[(y * w + b) * 4 + c] * k);
    }
  }
  return sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}
// Round 6: where a compound wall turns. Drawn over the straight pieces (no collision of their own), so each is
// fitted to them: the across arm as tall as hosh-wall, the strip as wide as hosh-side (Gemini drew it narrower).
const CORNERS = {
  "hosh-corner-bl": { left: true, top: false },
  "hosh-corner-br": { left: false, top: false },
  "hosh-corner-tl": { left: true, top: true },
  "hosh-corner-tr": { left: false, top: true },
};
const CORNER_ARM = 0.4; // tiles of the across arm kept past the strip
const CORNER_STRIP = 0.6; // tiles of the strip kept past the across arm

/** One corner: rows scaled so the across arm is wallH px tall, the strip's columns stretched to stripW px. */
async function corner(file, { left, top }, wallH, stripW) {
  const k = await key(file);
  const { data, W, H } = k;
  const alpha = (x, y) => data[(y * W + x) * 4 + 3];
  const span = (y) => {
    let l = -1;
    let r = -1;
    for (let x = 0; x < W; x++) if (alpha(x, y) > 200) (l < 0 && (l = x)), (r = x);
    return [l, r];
  };
  // The across arm's rows, from a column well along it.
  const solid = bbox(k, 230);
  const colX = Math.round(solid.left + solid.width * (left ? 0.7 : 0.3));
  let a0 = -1;
  let a1 = -1;
  for (let y = 0; y < H; y++) if (alpha(colX, y) > 128) (a0 < 0 && (a0 = y)), (a1 = y);
  const s = wallH / (a1 - a0 + 1);
  const armPx = Math.round(CORNER_ARM * ART);
  const stripLen = Math.round(CORNER_STRIP * ART);
  const outW = stripW + armPx;
  const outH = wallH + stripLen;
  const off = left ? 0 : armPx; // the strip's first column in the output
  const [jl, jr] = span(top ? a1 + 4 : a0 - 4); // the strip just past the turn
  const sample = (x, y, out, o) => {
    const x0 = Math.max(0, Math.min(W - 2, Math.floor(x)));
    const y0 = Math.max(0, Math.min(H - 2, Math.floor(y)));
    const fx = Math.max(0, Math.min(1, x - x0));
    const fy = Math.max(0, Math.min(1, y - y0));
    let a = 0;
    const c = [0, 0, 0];
    for (const [dx, dy, w] of [[0, 0, (1 - fx) * (1 - fy)], [1, 0, fx * (1 - fy)], [0, 1, (1 - fx) * fy], [1, 1, fx * fy]]) {
      const i = ((y0 + dy) * W + x0 + dx) * 4;
      const wa = w * data[i + 3];
      a += wa;
      for (let ch = 0; ch < 3; ch++) c[ch] += wa * data[i + ch];
    }
    out[o + 3] = Math.round(a);
    for (let ch = 0; ch < 3; ch++) out[o + ch] = a > 0 ? Math.round(c[ch] / a) : 0;
  };
  const out = Buffer.alloc(outW * outH * 4);
  for (let oy = 0; oy < outH; oy++) {
    const across = top ? oy < wallH : oy >= stripLen;
    const iy = a0 + (top ? oy : oy - stripLen) / s;
    const [rl, rr] = across ? [jl, jr] : span(Math.max(0, Math.min(H - 1, Math.round(iy))));
    if (rl < 0) continue;
    for (let ox = 0; ox < outW; ox++) {
      const inStrip = ox >= off && ox < off + stripW;
      if (!inStrip && !across) continue;
      const ix = inStrip ? rl + ((ox - off + 0.5) * (rr - rl + 1)) / stripW - 0.5 : left ? jr + 1 + (ox - off - stripW) / s : jl - (armPx - ox) / s;
      sample(ix, iy, out, (oy * outW + ox) * 4);
    }
  }
  // The across arm past the strip, for matching colour against hosh-wall like for like.
  const arm = [];
  for (let oy = top ? 0 : stripLen; oy < (top ? wallH : outH); oy++)
    for (let ox = left ? stripW : 0; ox < (left ? outW : armPx); ox++) arm.push(...out.subarray((oy * outW + ox) * 4, (oy * outW + ox) * 4 + 4));
  return { out, outW, outH, foot: top ? stripLen : 0, strip: [off, stripW], arm: Buffer.from(arm) };
}

/** Mean colour of the opaque pixels of an RGBA buffer. */
function meanColour(buf) {
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < buf.length; i += 4)
    if (buf[i + 3] > 200) {
      for (let c = 0; c < 3; c++) sum[c] += buf[i + c];
      n++;
    }
  return sum.map((v) => v / Math.max(1, n));
}

// Sheets of small decals (3 columns × 2 rows) cut into grass-1… : flat, no collision.
const DECAL_SHEETS = { grass: { file: "grass-tufts.jpg", w: 0.8 } };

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

// Other characters, as edits of the man's frames. tall: height against the man's; allCloth: tint the head cover too.
const CHARACTERS = {
  w: { src: "woman", tall: 0.96, allCloth: true },
};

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

// Frame canvas (ART px): feet at FOOT_Y, head centre on the middle column.
const FRAME_W = 168;
const FRAME_H = 224;
const FOOT_Y = 212;
// A head in profile measures ~11% narrower than from the front.
const HEAD_W = { down: 46, up: 46, side: 41 };

/**
 * Splits a frame in two: the jalabiya (bright, unsaturated pixels below the face) on its own,
 * so the game can tint it per player, and everything else.
 */
function splitRobe(buf, W = FRAME_W, H = FRAME_H, allCloth = false) {
  const base = Buffer.from(buf);
  const robe = Buffer.alloc(buf.length);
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
  while (y < H && whiteIn(y) > W * 0.036) y++; // turban
  while (y < H && whiteIn(y) <= W * 0.072) y++; // face and neck
  // allCloth: a tob covers the head too, so all of it takes the colour.
  const robeTop = allCloth ? 0 : Math.max(y, turbanTop + Math.round(H * 0.16));
  for (let yy = robeTop; yy < H; yy++)
    for (let x = 0; x < W; x++) {
      const i = (yy * W + x) * 4;
      if (!isWhite(i)) continue;
      for (let c = 0; c < 4; c++) robe[i + c] = buf[i + c];
      base[i + 3] = 0;
    }
  return { base, robe, robeTop };
}

/** height: scale the figure to this many px instead of by head width (to match another character's frame). */
async function villagerFrame(file, flip, dir, { height, allCloth } = {}) {
  const { k, bb, hw, hx } = await figure(file, flip);
  const s = height ? height / bb.height : HEAD_W[dir] / hw;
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
  return { ...splitRobe(canvas, FRAME_W, FRAME_H, allCloth), height: fm.height };
}

async function writeRaw(buf, w, h, file) {
  await sharp(buf, { raw: { width: w, height: h, channels: 4 } }).png().toFile(file);
}

// ---- pets (الحلة shop) ----

const PETS = ["goat"];
const SHEET_ORDER = ["down-stand", "down-step", "up-stand", "up-step", "side-stand", "side-step1", "side-step2", "rest"];
const PET_PAD = 8; // art px under the feet; VillageScene sets the origin from it

/** Column runs with solid pixels in rows y0..y1, split where the gap is wider than 12 px. */
function columnRuns(k, y0, y1) {
  const runs = [];
  let s = -1;
  let gap = 0;
  for (let x = 0; x <= k.W; x++) {
    let solid = false;
    for (let y = y0; x < k.W && y < y1 && !solid; y++) solid = k.data[(y * k.W + x) * 4 + 3] >= 200;
    if (solid) {
      if (s < 0) s = x;
      gap = 0;
    } else if (s >= 0 && ++gap > 12) {
      runs.push([s, x - gap + 1]);
      s = -1;
    }
  }
  return runs;
}

/** Box of one figure: x0..x1 (padded for soft edges), rows y0..y1; sb = lowest solid row (the feet). */
function figureBox(k, x0, x1, y0, y1) {
  let l = k.W;
  let t = k.H;
  let r = -1;
  let b = -1;
  let sb = -1;
  for (let y = y0; y < y1; y++)
    for (let x = Math.max(0, x0 - 25); x < Math.min(k.W, x1 + 25); x++) {
      const a = k.data[(y * k.W + x) * 4 + 3];
      if (a >= 40) (l = Math.min(l, x)), (r = Math.max(r, x)), (t = Math.min(t, y)), (b = Math.max(b, y));
      if (a >= 200) sb = Math.max(sb, y);
    }
  return { l, t, r, b, sb, cx: (x0 + x1) / 2 };
}

/**
 * A pet takes two images: pet-<id>-down-stand.jpg (the pet beside the man, for its size) and
 * pet-<id>-sheet.jpg (2 rows of 4 in SHEET_ORDER). Writes pet-<id>-<dir>-<stand|step1|step2> and pet-<id>-rest.
 */
async function pets(spritesDir) {
  const manBox = bbox(await sharp(path.join(spritesDir, "v-down-stand.png")).ensureAlpha().raw().toBuffer({ resolveWithObject: true }).then(({ data, info }) => ({ data, W: info.width, H: info.height })), 128);
  for (const id of PETS) {
    // Size: the pet's height against the man's in the first image, applied to the game's man.
    const pair = await key(raw(`pet-${id}-down-stand.jpg`));
    const runs = columnRuns(pair, 0, pair.H);
    if (runs.length < 2) throw new Error(`pet ${id}: man and pet not separated`);
    const man = figureBox(pair, ...runs[0], 0, pair.H);
    const pet = figureBox(pair, ...runs[runs.length - 1], 0, pair.H);
    const petPx = ((pet.sb - pet.t) / (man.sb - man.t)) * manBox.height;

    const k = await key(raw(`pet-${id}-sheet.jpg`));
    const boxes = [];
    for (const [y0, y1] of [[0, k.H >> 1], [k.H >> 1, k.H]]) for (const [x0, x1] of columnRuns(k, y0, y1)) boxes.push(figureBox(k, x0, x1, y0, y1));
    if (boxes.length !== 8) throw new Error(`pet ${id}: expected 8 figures in the sheet, found ${boxes.length}`);
    const s = petPx / (boxes[0].sb - boxes[0].t);
    const cut = {};
    for (const [i, bx] of boxes.entries()) {
      const crop = { left: bx.l, top: bx.t, width: bx.r - bx.l + 1, height: bx.b - bx.t + 1 };
      const buf = await img(k).extract(crop).resize({ width: Math.max(1, Math.round(crop.width * s)) }).png().toBuffer();
      const m = await sharp(buf).metadata();
      cut[SHEET_ORDER[i]] = { buf, w: m.width, h: m.height, ax: Math.round((bx.cx - bx.l) * s), ay: Math.round((bx.sb - bx.t) * s) };
    }
    const flop = async (f) => ({ ...f, buf: await sharp(f.buf).flop().png().toBuffer(), ax: f.w - f.ax });
    // Front and back walk: the step and its mirror, like the man's.
    const frames = {
      "down-stand": cut["down-stand"],
      "down-step1": cut["down-step"],
      "down-step2": await flop(cut["down-step"]),
      "up-stand": cut["up-stand"],
      "up-step1": cut["up-step"],
      "up-step2": await flop(cut["up-step"]),
      "side-stand": cut["side-stand"],
      "side-step1": cut["side-step1"],
      "side-step2": cut["side-step2"],
      rest: cut.rest,
    };
    // One canvas for every frame: feet PET_PAD above the bottom, body centre in the middle.
    const all = Object.values(frames);
    const half = Math.max(...all.map((f) => Math.max(f.ax, f.w - f.ax)));
    const W = 2 * half;
    const footY = Math.max(...all.map((f) => f.ay));
    const H = footY + PET_PAD;
    for (const [name, f] of Object.entries(frames)) {
      const top = footY - f.ay;
      const piece = await sharp(f.buf).extract({ left: 0, top: 0, width: f.w, height: Math.min(f.h, H - top) }).toBuffer();
      await sharp({ create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
        .composite([{ input: piece, left: half - f.ax, top }])
        .png()
        .toFile(path.join(spritesDir, `pet-${id}-${name}.png`));
    }
    console.log(`pet ${id}: ${W}x${H}, ${Math.round(petPx)} px tall (man ${manBox.height})`);
  }
}

async function main() {
  const piecesDir = path.join(dir, "pieces");
  const spritesDir = path.join(dir, "sprites");
  const groundDir = path.join(dir, "ground");
  for (const d of [piecesDir, spritesDir, groundDir]) fs.mkdirSync(d, { recursive: true });
  if (process.argv.includes("--pets")) return pets(spritesDir);

  const meta = {};
  for (const [name, spec] of Object.entries(PIECES)) {
    let { buf, foot, solidBox } = await cutout(raw(`${name}.jpg`), spec.w * ART, spec.key);
    if (spec.straighten) {
      const crop = { left: solidBox[0], top: solidBox[1], width: solidBox[2], height: solidBox[3] + foot };
      buf = await straighten(await sharp(buf).extract(crop).toBuffer());
      solidBox = [0, 0, solidBox[2], solidBox[3]];
    }
    if (spec.base) foot += Math.round(spec.base * ART);
    const m = await sharp(buf).metadata();
    fs.writeFileSync(path.join(piecesDir, `${name}.png`), buf);
    meta[name] = { ...spec, px: [m.width, m.height], foot, solidBox };
    console.log(`${name}: ${m.width}x${m.height} foot ${foot}`);
  }
  // Corners take hosh-wall's height, hosh-side's width and hosh-wall's colour.
  const wallRgb = meanColour(await sharp(path.join(piecesDir, "hosh-wall.png")).ensureAlpha().raw().toBuffer());
  for (const [name, spec] of Object.entries(CORNERS)) {
    const c = await corner(raw(`${name}.jpg`), spec, meta["hosh-wall"].solidBox[3], meta["hosh-side"].px[0]);
    const gain = meanColour(c.arm).map((v, i) => wallRgb[i] / v);
    for (let i = 0; i < c.out.length; i += 4) for (let ch = 0; ch < 3; ch++) c.out[i + ch] = Math.min(255, Math.round(c.out[i + ch] * gain[ch]));
    await writeRaw(c.out, c.outW, c.outH, path.join(piecesDir, `${name}.png`));
    meta[name] = { px: [c.outW, c.outH], foot: c.foot, solidBox: [0, 0, c.outW, c.outH - c.foot], strip: c.strip };
    console.log(`${name}: ${c.outW}x${c.outH} foot ${c.foot}, colour gain ${gain.map((g) => g.toFixed(2)).join("/")}`);
  }
  for (const [prefix, sheet] of Object.entries(DECAL_SHEETS)) {
    const k = await key(raw(sheet.file));
    for (let i = 0; i < 6; i++) {
      const cell = { left: Math.round(((i % 3) * k.W) / 3), top: Math.round((Math.floor(i / 3) * k.H) / 2) };
      cell.width = Math.round(k.W / 3);
      cell.height = Math.round(k.H / 2);
      const part = { W: cell.width, H: cell.height, data: await img(k).extract(cell).raw().toBuffer() };
      const box = bbox(part, 64);
      const pad = 6;
      const crop = {
        left: Math.max(0, box.left - pad),
        top: Math.max(0, box.top - pad),
        width: Math.min(part.W - Math.max(0, box.left - pad), box.width + pad * 2),
        height: Math.min(part.H - Math.max(0, box.top - pad), box.height + pad * 2),
      };
      const s = (sheet.w * ART) / box.width;
      const buf = await img(part).extract(crop).resize({ width: Math.round(crop.width * s) }).png().toBuffer();
      const m = await sharp(buf).metadata();
      const name = `${prefix}-${i + 1}`;
      fs.writeFileSync(path.join(piecesDir, `${name}.png`), buf);
      meta[name] = { w: sheet.w, flat: true, px: [m.width, m.height], foot: 0, solidBox: [0, 0, m.width, m.height] };
    }
    console.log(`${prefix}: 6 decals`);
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
  const manHeight = {};
  for (const [name, [file, flip]] of Object.entries(frames)) {
    const { base, robe, robeTop, height } = await villagerFrame(raw(file), flip, name.split("-")[0]);
    manHeight[name] = height;
    await writeRaw(base, FRAME_W, FRAME_H, path.join(spritesDir, `v-${name}.png`));
    await writeRaw(robe, FRAME_W, FRAME_H, path.join(spritesDir, `v-${name}-robe.png`));
    console.log(`v-${name}: robe from y=${robeTop}`);
  }
  // More characters: the same nine frames, each scaled to a share of the man's height in that frame.
  for (const [prefix, c] of Object.entries(CHARACTERS)) {
    if (!fs.existsSync(raw(`${c.src}-down-stand.jpg`))) continue;
    for (const [name, [file, flip]] of Object.entries(frames)) {
      const f = raw(file.replace("villager", c.src));
      const { base, robe } = await villagerFrame(f, flip, name.split("-")[0], { height: manHeight[name] * c.tall, allCloth: c.allCloth });
      await writeRaw(base, FRAME_W, FRAME_H, path.join(spritesDir, `${prefix}-${name}.png`));
      await writeRaw(robe, FRAME_W, FRAME_H, path.join(spritesDir, `${prefix}-${name}-robe.png`));
    }
    console.log(`${prefix}: 9 frames from ${c.src}`);
  }

  const single = async (src, out, widthPx) => fs.writeFileSync(path.join(spritesDir, out), (await cutout(raw(src), widthPx, "unmix", true)).buf);
  await single("villager-dead-clean.jpg", "body.png", 2 * ART);
  for (const [prefix, c] of Object.entries(CHARACTERS))
    if (fs.existsSync(raw(`${c.src}-dead.jpg`))) await single(`${c.src}-dead.jpg`, `body-${prefix}.png`, 2 * ART * c.tall);
  await single("lamp.jpg", "lamp.png", 1.5 * ART);
  await single("drum.jpg", "drum.png", 1.2 * ART);

  // Footprints and icons are already transparent.
  for (const side of ["left", "right"])
    await sharp(path.join(dir, `print-${side}.png`)).resize({ height: 44 }).png().toFile(path.join(spritesDir, `print-${side}.png`));
  const icons = { dunki: "water", mill: "grind", souq: "souq", zariba: "goats", shield: "shield", drum: "drum" };
  for (const [id, f] of Object.entries(icons))
    await sharp(path.join(dir, `icon-${f}.png`)).resize(256, 256, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toFile(path.join(spritesDir, `icon-${id}.png`));

  // HUD button icons: trimmed, centred in a square.
  // Trimmed to the solid object, so a soft drop shadow doesn't pull it off centre.
  const fit = async (k, size, out) => {
    const b = bbox(k, 200);
    await img(k)
      .extract(b)
      .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png()
      .toFile(path.join(spritesDir, out));
  };
  for (const b of ["use", "report", "kill", "map", "mic"]) await fit(await key(raw(`btn-${b}.jpg`)), 256, `btn-${b}.png`);
  // Round 4 icons (on green): the new stations, and long chores as icon-long-<chore>.
  const greenIcons = { khalwa: "khalwa", graves: "graves", mashra3: "mashra3" };
  for (const [chore, f] of Object.entries({ water: "water-carry", lamps: "lamps", canal: "canal", bread: "bread", fodder: "fodder" }))
    greenIcons[`long-${chore}`] = f;
  for (const [id, f] of Object.entries(greenIcons)) await fit(await key(raw(`icon-${f}.jpg`)), 256, `icon-${id}.png`);
  // Cut-outs scaled by height (ghost floats like a villager frame) or width.
  // keepX: share of the trimmed width to keep, from the left (drops a loose cap beside the jerrycan).
  const trimmed = async (file, out, { width, height, mode, keepX = 1 }) => {
    const k = await key(raw(file), mode);
    const box = bbox(k, 32);
    const b = { ...box, width: Math.round(box.width * keepX) };
    await img(k).extract(b).resize(width ? { width } : { height }).png().toFile(path.join(spritesDir, out));
  };
  await trimmed("ghost-down.jpg", "ghost.png", { height: FOOT_Y });
  for (const [prefix, c] of Object.entries(CHARACTERS))
    if (fs.existsSync(raw(`${c.src}-ghost.jpg`))) await trimmed(`${c.src}-ghost.jpg`, `ghost-${prefix}.png`, { height: Math.round(FOOT_Y * c.tall) });
  // Face portraits (app assets, not the pack): the cloth split off for tinting, like the walk frames.
  const FACE = 256;
  for (const [who, allCloth] of [["man", false], ...Object.values(CHARACTERS).map((c) => [c.src, c.allCloth])]) {
    if (!fs.existsSync(raw(`face-${who}.jpg`))) continue;
    const k = await key(raw(`face-${who}.jpg`));
    const b = bbox(k, 128);
    // Square crop on the head: centred on the upper half's middle column, so the face sits mid-circle.
    let sx = 0;
    let n = 0;
    for (let y = b.top; y < b.top + b.height * 0.5; y++)
      for (let x = b.left; x < b.left + b.width; x++)
        if (k.data[(y * k.W + x) * 4 + 3] > 128) {
          sx += x;
          n++;
        }
    const cx = n ? sx / n : b.left + b.width / 2;
    const side = Math.round(Math.min(b.width * 0.94, k.H - b.top));
    const left = Math.max(0, Math.min(k.W - side, Math.round(cx - side / 2)));
    // A little air above the head, so it doesn't touch the ring.
    const top = Math.max(0, Math.round(b.top - side * 0.07));
    const buf = await img(k).extract({ left, top, width: side, height: side }).resize(FACE, FACE).raw().toBuffer();
    const { base, robe } = splitRobe(buf, FACE, FACE, allCloth);
    await writeRaw(base, FACE, FACE, path.join(spritesDir, `face-${who}.png`));
    await writeRaw(robe, FACE, FACE, path.join(spritesDir, `face-${who}-cloth.png`));
    // The cloth's shading as black with alpha: a flat tint under it gives the same result as a multiply (RN can't multiply).
    const shade = Buffer.alloc(robe.length);
    for (let i = 0; i < robe.length; i += 4) {
      const lum = Math.min(1, Math.max(robe[i], robe[i + 1], robe[i + 2]) / 235);
      shade[i + 3] = Math.round((1 - lum) * robe[i + 3]);
    }
    await writeRaw(shade, FACE, FACE, path.join(spritesDir, `face-${who}-shade.png`));
  }
  await trimmed("fx-kill.jpg", "fx-kill.png", { width: 384 });
  for (const [f, w, keepX] of [
    ["mg-pump-handle", 560],
    ["mg-jerrycan", 300, 0.84],
    ["mg-grain-sack", 300],
    ["mg-goat", 180],
    ["mg-tablet", 96],
    ["mg-match", 300],
    ["mg-flame", 56],
    ["mg-rope-end", 280],
  ])
    await trimmed(`${f}.jpg`, `${f}.png`, { width: w, keepX });
  // Market goods: a 3×2 sheet.
  const goods = await key(raw("mg-souq-goods.jpg"));
  for (let i = 0; i < 6; i++) {
    const cell = {
      left: Math.round(((i % 3) * goods.W) / 3),
      top: Math.round((Math.floor(i / 3) * goods.H) / 2),
      width: Math.round(goods.W / 3),
      height: Math.round(goods.H / 2),
    };
    const part = { W: cell.width, H: cell.height, data: await img(goods).extract(cell).raw().toBuffer() };
    await fit(part, 192, `mg-good-${i + 1}.png`);
  }
  // Full scenes: mini-game backgrounds and splashes (opaque).
  for (const f of ["mg-dunki", "mg-mill", "mg-souq", "mg-zariba", "mg-khalwa", "mg-graves", "mg-mashra3"])
    await sharp(raw(`${f}.jpg`)).resize(768, 768).png().toFile(path.join(spritesDir, `${f}.png`));
  for (const f of ["splash-report", "splash-drum", "splash-killed"])
    await sharp(raw(`${f}.jpg`)).resize({ width: 1280 }).png().toFile(path.join(spritesDir, `${f}.png`));

  for (const g of ["sand", "plaza", "river", "bank", "graves"])
    fs.copyFileSync(path.join(dir, `ground-${g}.png`), path.join(groundDir, `${g}.png`));
  await pathTexture(path.join(groundDir, "path.png"));
  console.log("done");
}

/**
 * Footpath ground texture: the solid middle of the path strip (seamless left to right), stacked
 * in shifted copies that cross-fade into each other, so it also tiles top to bottom.
 */
async function pathTexture(out) {
  const k = await key(raw("path-decal.jpg"));
  const solid = [];
  for (let y = 0; y < k.H; y++) {
    let n = 0;
    for (let x = 0; x < k.W; x++) if (k.data[(y * k.W + x) * 4 + 3] > 250) n++;
    if (n > k.W * 0.995) solid.push(y);
  }
  const top = solid[0] + 4;
  const height = solid[solid.length - 1] - 4 - top;
  const SIZE = 1024;
  const bandH = Math.round((height * SIZE) / k.W);
  const band = await img(k).extract({ left: 0, top, width: k.W, height }).resize(SIZE, bandH, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const ov = Math.round(bandH * 0.3);
  const n = Math.ceil(SIZE / (bandH - ov));
  const step = SIZE / n;
  const acc = new Float32Array(SIZE * SIZE * 3);
  const rand = (() => {
    let s = 977;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 0x100000000);
  })();
  const bands = Array.from({ length: n }, () => ({ shift: Math.floor(rand() * SIZE), flip: rand() < 0.5 }));
  // Band i fades in over the one before it; band 0 is drawn again at the end to fade over the last.
  const draw = (i, rows) => {
    const { shift, flip } = bands[i];
    const y0 = Math.round(i * step);
    for (let r = 0; r < rows; r++) {
      const w = r < ov ? r / ov : 1;
      const y = (y0 + r) % SIZE;
      for (let x = 0; x < SIZE; x++) {
        const sx = (flip ? SIZE - 1 - x : x + shift) % SIZE;
        const si = (r * SIZE + sx) * 3;
        const di = (y * SIZE + x) * 3;
        for (let c = 0; c < 3; c++) acc[di + c] = acc[di + c] * (1 - w) + band[si + c] * w;
      }
    }
  };
  for (let i = 0; i < n; i++) draw(i, Math.min(bandH, Math.ceil(step) + ov));
  draw(0, ov);
  // A touch darker than the sand around it, so the track reads at night.
  await sharp(Buffer.from(acc.map((v) => Math.round(v))), { raw: { width: SIZE, height: SIZE, channels: 3 } })
    .modulate({ brightness: 0.88, saturation: 1.08 })
    .png()
    .toFile(out);
  console.log(`path texture: ${n} bands of ${bandH}px`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
