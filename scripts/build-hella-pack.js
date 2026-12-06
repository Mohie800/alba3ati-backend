// Builds a الحلة content pack from source art.
// usage: node scripts/build-hella-pack.js <srcDir> [--out <packsDir>] [--min-app <version>]
//
// <srcDir>/map.tmj        Tiled map (JSON, embedded tilesets; contract in shared.js levelFromTiled)
// <srcDir>/<tileset img>  images the map's tilesets point at (image-collection tilesets too)
// <srcDir>/images/*       other images (sprites, HUD) → WebP, keyed by file name; the map
//                         carries the name → file list as its "assets" property
// <srcDir>/sounds/*       sounds, copied as they are, keyed by file name
//
// Output: <packsDir>/v<N>/ (hashed file names + pack.json), then <packsDir>/manifest.json last.
// Publishing to the VPS = upload v<N>/ first, manifest.json after.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const sharp = require("sharp");
const config = require("../src/config/config");
const H = require("../src/api/game/hella/shared");

const args = process.argv.slice(2);
const flag = (name, dflt) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : dflt;
};
const srcDir = args[0];
const outRoot = path.resolve(flag("--out", config.hellaPacksDir));
const minAppVersion = flag("--min-app", "2.1.0");
if (!srcDir || srcDir.startsWith("--")) {
  console.error("usage: node scripts/build-hella-pack.js <srcDir> [--out <packsDir>] [--min-app <version>]");
  process.exit(1);
}

const md5 = (buf) => crypto.createHash("md5").update(buf).digest("hex");
const hashed = (base, buf, ext) => `${base}.${md5(buf).slice(0, 8)}${ext}`;

function nextVersion() {
  let v = 0;
  try {
    v = Number(JSON.parse(fs.readFileSync(path.join(outRoot, "manifest.json"), "utf8")).packVersion) || 0;
  } catch {}
  if (fs.existsSync(outRoot)) {
    for (const d of fs.readdirSync(outRoot)) {
      const m = /^v(\d+)$/.exec(d);
      if (m) v = Math.max(v, Number(m[1]));
    }
  }
  return v + 1;
}

async function main() {
  const tiled = JSON.parse(fs.readFileSync(path.join(srcDir, "map.tmj"), "utf8"));
  for (const ts of tiled.tilesets || []) {
    if (ts.source) throw new Error(`tileset ${ts.source} is external: embed it in the map (Tiled: Embed Tileset)`);
  }
  const level = H.levelFromTiled(tiled);
  const problems = H.checkLevel(level);
  if (problems.length) throw new Error(`map problems:\n  - ${problems.join("\n  - ")}`);

  const version = nextVersion();
  const stage = path.join(outRoot, `.tmp-v${version}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  const files = [];
  const write = (name, buf) => {
    fs.writeFileSync(path.join(stage, name), buf);
    files.push({ path: name, size: buf.length, md5: md5(buf) });
    return name;
  };

  // Tilesets: lossless WebP so tile edges stay exact. Image collections (placed art): lossy.
  for (const ts of tiled.tilesets) {
    if (!ts.image) {
      for (const t of ts.tiles || []) {
        const src = path.resolve(srcDir, t.image);
        const buf = await sharp(fs.readFileSync(src)).webp({ quality: 88, alphaQuality: 100 }).toBuffer();
        t.image = write(hashed(path.parse(src).name, buf, ".webp"), buf);
      }
      continue;
    }
    const src = path.resolve(srcDir, ts.image);
    const img = sharp(fs.readFileSync(src));
    const meta = await img.metadata();
    if (ts.imagewidth && (meta.width !== ts.imagewidth || meta.height !== ts.imageheight)) {
      throw new Error(`${ts.image} is ${meta.width}x${meta.height}, the map expects ${ts.imagewidth}x${ts.imageheight}`);
    }
    const buf = await img.webp({ lossless: true }).toBuffer();
    ts.image = write(hashed(path.parse(src).name, buf, ".webp"), buf);
  }

  const assets = {};
  const imagesDir = path.join(srcDir, "images");
  if (fs.existsSync(imagesDir)) {
    for (const f of fs.readdirSync(imagesDir).sort()) {
      if (!/\.(png|jpe?g|webp)$/i.test(f)) continue;
      // Blend weights are data: lossy blocks would show as seams in the ground.
      const webp = f.startsWith("ground-splat") ? { lossless: true } : { quality: 90, alphaQuality: 100 };
      const buf = await sharp(fs.readFileSync(path.join(imagesDir, f))).webp(webp).toBuffer();
      assets[path.parse(f).name] = write(hashed(path.parse(f).name, buf, ".webp"), buf);
    }
  }
  const soundsDir = path.join(srcDir, "sounds");
  if (fs.existsSync(soundsDir)) {
    for (const f of fs.readdirSync(soundsDir).sort()) {
      if (!/\.(m4a|aac|mp3|ogg|wav)$/i.test(f)) continue;
      const buf = fs.readFileSync(path.join(soundsDir, f));
      const { name, ext } = path.parse(f);
      assets[name] = write(hashed(name, buf, ext.toLowerCase()), buf);
    }
  }

  tiled.properties = (tiled.properties || []).filter((p) => p.name !== "assets");
  if (Object.keys(assets).length) tiled.properties.push({ name: "assets", type: "string", value: JSON.stringify(assets) });
  const mapBuf = Buffer.from(JSON.stringify(tiled));
  const map = write(hashed("map", mapBuf, ".tmj"), mapBuf);

  const pack = {
    packVersion: version,
    minAppVersion,
    map,
    assets,
    files,
    bytes: files.reduce((n, f) => n + f.size, 0),
    builtAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(stage, "pack.json"), JSON.stringify(pack, null, 2));
  fs.renameSync(stage, path.join(outRoot, `v${version}`));
  // Manifest last: until it's swapped, everyone keeps using the previous pack.
  const tmp = path.join(outRoot, ".manifest.tmp");
  fs.writeFileSync(tmp, JSON.stringify(pack, null, 2));
  fs.renameSync(tmp, path.join(outRoot, "manifest.json"));

  console.log(
    `pack v${version}: ${files.length} files, ${(pack.bytes / 1024).toFixed(0)} KB, ` +
      `${level.w}x${level.h} map, ${level.stations.length} stations → ${path.join(outRoot, `v${version}`)}`,
  );
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
