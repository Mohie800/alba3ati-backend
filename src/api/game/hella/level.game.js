// Which map the rules use. The current content pack's map, or the built-in
// placeholder when no pack is published. A match keeps the pack version it
// started with (room.hella.packVersion), so publishing a pack mid-match is safe.
const fs = require("fs");
const path = require("path");
const config = require("../../../config/config");
const H = require("./shared");

const cache = new Map(); // packVersion -> level (0 = placeholder)
let current = { packVersion: 0, mtimeMs: -1 };

const packDir = (v) => path.join(config.hellaPacksDir, `v${v}`);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function loadLevel(v) {
  if (!v) return H.placeholderLevel();
  if (cache.has(v)) return cache.get(v);
  const pack = readJson(path.join(packDir(v), "pack.json"));
  const level = H.levelFromTiled(readJson(path.join(packDir(v), pack.map)));
  level.packVersion = v;
  cache.set(v, level);
  return level;
}

/** Version of the published pack (manifest.json), re-read when the file changes. 0 = none. */
function currentPackVersion() {
  const file = path.join(config.hellaPacksDir, "manifest.json");
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    current = { packVersion: 0, mtimeMs: -1 };
    return 0;
  }
  if (stat.mtimeMs !== current.mtimeMs) {
    try {
      const v = Number(readJson(file).packVersion) || 0;
      loadLevel(v); // fail here, not mid-match, on a broken pack
      current = { packVersion: v, mtimeMs: stat.mtimeMs };
    } catch (err) {
      console.error("[hella] bad content pack, keeping the previous one:", err.message);
      current = { ...current, mtimeMs: stat.mtimeMs };
    }
  }
  return current.packVersion;
}

/** The level for a match. A pack that can't be read falls back to the current one. */
function levelFor(packVersion) {
  try {
    return loadLevel(packVersion || 0);
  } catch (err) {
    console.error(`[hella] pack v${packVersion} unreadable:`, err.message);
    return loadLevel(currentPackVersion());
  }
}

const currentLevel = () => levelFor(currentPackVersion());

module.exports = { currentPackVersion, levelFor, currentLevel };
