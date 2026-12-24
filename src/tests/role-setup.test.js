const test = require("node:test");
const assert = require("node:assert");
const { validateDistribution } = require("../api/game/engine/rules");
const { calculateRandomDistribution } = require("../utils/randomDistribution");
const Room = require("../api/models/room.model");
const { markDealt, logOf } = require("../api/game/gameRecord.game");

test("every random distribution passes the team check", () => {
  const keys = ["damazeen", "sitAlwada3", "abuJanzeer", "ballah", "ba3atiKabeer", "wadAlzalat"];
  for (let n = 5; n <= 20; n++)
    for (let mask = 0; mask < 1 << keys.length; mask++)
      for (let i = 0; i < 20; i++) {
        const included = Object.fromEntries(keys.map((k, b) => [k, !!(mask & (1 << b))]));
        const dist = calculateRandomDistribution(n, included);
        assert.ok(validateDistribution(dist, n).ok, `${n} ${JSON.stringify(dist)}`);
      }
});

test("room payloads never carry the deal", () => {
  const room = new Room({ roomId: "r", host: "h", players: [{ player: "507f1f77bcf86cd799439011", roleId: "7" }] });
  markDealt(room, { 1: 1, 2: 4 });
  assert.equal(room.players[0].dealtRoleId, "7");
  assert.equal(room.deal.distribution.get("2"), 4);
  room.actionLog.push(logOf(room, "kabeerKill", "a", "b").actionLog);
  const json = JSON.stringify(room);
  assert.ok(!json.includes("dealtRoleId") && !json.includes('"deal"') && !json.includes("actionLog"), json);
});
