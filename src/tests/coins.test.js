const test = require("node:test");
const assert = require("node:assert");
const path = require("path");

// Stub the models/services statsUpdate needs, so no Mongo is required.
const balances = new Map();
const stub = (rel, exports) => {
  const file = require.resolve(path.join(__dirname, "..", rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
stub("api/models/user.model", {
  bulkWrite: async (ops) => {
    for (const op of ops) {
      const id = String(op.updateOne.filter._id);
      const inc = op.updateOne.update.$inc;
      if (inc?.coins) balances.set(id, (balances.get(id) || 0) + inc.coins);
    }
  },
  find: async ({ _id }) => _id.$in.map((id) => ({ _id: id, coins: balances.get(String(id)) || 0, stats: {} })),
});
stub("api/models/coinTransaction.model", { insertMany: async () => {} });
stub("api/models/appSettings.model", { getSettings: async () => ({ coinRewards: { gameComplete: 10, gameWin: 20 } }) });
stub("api/services/referral.service", { payDueReferrals: async () => {} });
stub("api/services/weeklyLeaderboard.service", { recordWeeklyGame: async () => {} });

const { updatePlayerStats } = require("../api/game/statsUpdate.game");

const room = (mode) => ({
  roomId: "r1",
  mode,
  players: [
    { player: "ba3ati", roleId: "1" },
    { player: "villager", roleId: "10" },
    { player: "quitter", roleId: "10", leftMidGame: true },
  ],
});

test("الحلة pays coins like classic, except to players who left", async () => {
  for (const mode of ["hella", "classic"]) {
    balances.clear();
    const rewards = await updatePlayerStats(room(mode), "2");
    assert.deepStrictEqual(rewards.villager, { earned: 20, newBalance: 20 }, mode);
    assert.deepStrictEqual(rewards.ba3ati, { earned: 10, newBalance: 10 }, mode);
    assert.strictEqual(rewards.quitter.earned, 0, mode);
  }
});
