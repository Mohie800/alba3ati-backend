const test = require("node:test");
const assert = require("node:assert");
const readiness = require("../api/game/hella/readiness.game");
const { currentPackVersion } = require("../api/game/hella/level.game");

test("snapshot lists only players on the current pack", () => {
  const v = currentPackVersion();
  readiness.set("r1", "a", v);
  readiness.set("r1", "b", v + 1);
  const s = readiness.snapshot("r1");
  assert.deepStrictEqual(s.ready, ["a"]);
  assert.strictEqual(s.roomId, "r1");
  assert.strictEqual(s.packVersion, v);
  assert.ok(s.canForceAt - s.serverNow <= readiness.FORCE_START_AFTER_MS);
  readiness.clear("r1");
});
