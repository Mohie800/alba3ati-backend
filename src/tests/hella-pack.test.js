// Content pack: build script → server level loader → lobby readiness gate.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hella-pack-"));
process.env.HELLA_PACKS_DIR = path.join(tmp, "packs");

const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const { currentPackVersion, levelFor, currentLevel } = require("../api/game/hella/level.game");
const readiness = require("../api/game/hella/readiness.game");

const root = path.join(__dirname, "..", "..");
const node = (script, ...args) => execFileSync(process.execPath, [path.join(root, "scripts", script), ...args], { stdio: "pipe" });

after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test("no pack published: the built-in map, and nothing to wait for", () => {
  assert.equal(currentPackVersion(), 0);
  assert.equal(currentLevel().stations.length, 4);
  assert.deepEqual(readiness.startCheck("r0", ["a", "b"], false), { ok: true });
});

test("a built pack is served and loaded; old versions stay readable", () => {
  const src = path.join(tmp, "src");
  node("hella-placeholder-src.js", src);
  node("build-hella-pack.js", src);
  // Manifest mtime granularity: make sure the second build is seen as a change.
  const manifest = path.join(process.env.HELLA_PACKS_DIR, "manifest.json");
  fs.utimesSync(manifest, new Date(), new Date(Date.now() - 5000));
  assert.equal(currentPackVersion(), 1);
  node("build-hella-pack.js", src);
  assert.equal(currentPackVersion(), 2);

  const pack = JSON.parse(fs.readFileSync(manifest, "utf8"));
  for (const f of pack.files) assert.ok(fs.existsSync(path.join(process.env.HELLA_PACKS_DIR, "v2", f.path)), f.path);
  assert.equal(levelFor(1).packVersion, 1);
  assert.equal(levelFor(2).stations.length, 4);
  // A version that doesn't exist falls back to the current one.
  assert.equal(levelFor(99).packVersion, 2);

  // A broken manifest keeps the last good pack.
  fs.writeFileSync(manifest, "{ broken");
  assert.equal(currentPackVersion(), 2);
});

test("start waits for everyone's pack; the host can force it after the wait", () => {
  const v = currentPackVersion();
  readiness.modeSet("r1");
  const now = Date.now();
  const first = readiness.startCheck("r1", ["a", "b"], false, now);
  assert.equal(first.ok, false);
  assert.deepEqual(first.waiting, ["a", "b"]);
  readiness.set("r1", "a", v);
  readiness.set("r1", "b", v - 1); // an old pack doesn't count
  assert.deepEqual(readiness.startCheck("r1", ["a", "b"], false, now).waiting, ["b"]);
  assert.equal(readiness.startCheck("r1", ["a", "b"], true, now).ok, false, "too early to force");
  assert.equal(readiness.startCheck("r1", ["a", "b"], true, now + readiness.FORCE_START_AFTER_MS).ok, true);
  readiness.set("r1", "b", v);
  assert.equal(readiness.startCheck("r1", ["a", "b"], false, now).ok, true);
  readiness.clear("r1");
});
