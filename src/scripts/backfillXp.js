/**
 * Starting levels: gives each player XP once for the الحلة games they finished before levels existed.
 *   node src/scripts/backfillXp.js           shows the result, changes nothing
 *   node src/scripts/backfillXp.js --apply   saves it
 * Run after the level update is live. Safe to run again: a player with xpBackfilled is skipped.
 * Classic is left out. الحلة paid no coins before HELLA_PAID_FROM, so every game payment before it was classic.
 */
const mongoose = require("mongoose");
const config = require("../config/config");
const User = require("../api/models/user.model");
const CoinTransaction = require("../api/models/coinTransaction.model");
const GameRecord = require("../api/models/gameRecord.model");
const { XP, levelFor } = require("../api/game/hella/xp.game");

const HELLA_PAID_FROM = new Date("2026-12-13T15:02:00Z");
// Game records start here; between the two, the payment's room says which mode it was.
const RECORDS_FROM = new Date("2026-12-24T12:40:00Z");

// Map of player id -> { games, wins }
const byPlayer = (rows) => new Map(rows.map((r) => [String(r._id), r]));
const recordCounts = (match) =>
  GameRecord.aggregate([
    { $match: match },
    { $unwind: "$players" },
    { $match: { "players.user": { $ne: null } } },
    { $group: { _id: "$players.user", games: { $sum: 1 }, wins: { $sum: { $cond: [{ $eq: ["$players.outcome", "win"] }, 1, 0] } } } },
  ]);

/** XP for past الحلة games: what's left of the stats after classic games and games that already gave XP. */
function startingXp(stats, ...others) {
  const minus = (key) => others.reduce((n, o) => n + (o?.[key] || 0), 0);
  const games = Math.max(0, (stats?.gamesPlayed || 0) - minus("games"));
  const wins = Math.min(games, Math.max(0, (stats?.gamesWon || 0) - minus("wins")));
  return games * XP.finish + wins * XP.winVillager;
}

async function backfill({ apply = false, log = console.log } = {}) {
  const [oldClassic, decClassic, classic, counted] = await Promise.all([
    CoinTransaction.aggregate([
      { $match: { type: { $in: ["game_win", "game_complete"] }, createdAt: { $lt: HELLA_PAID_FROM } } },
      { $group: { _id: "$user", games: { $sum: 1 }, wins: { $sum: { $cond: [{ $eq: ["$type", "game_win"] }, 1, 0] } } } },
    ]).then(byPlayer),
    CoinTransaction.aggregate([
      { $match: { type: { $in: ["game_win", "game_complete"] }, createdAt: { $gte: HELLA_PAID_FROM, $lt: RECORDS_FROM } } },
      { $lookup: { from: "rooms", localField: "meta.roomId", foreignField: "roomId", pipeline: [{ $project: { mode: 1 } }], as: "room" } },
      { $match: { "room.0": { $exists: true }, "room.mode": { $ne: "hella" } } },
      { $group: { _id: "$user", games: { $sum: 1 }, wins: { $sum: { $cond: [{ $eq: ["$type", "game_win"] }, 1, 0] } } } },
    ]).then(byPlayer),
    recordCounts({ mode: "classic" }).then(byPlayer),
    recordCounts({ mode: "hella", "players.xp": { $exists: true } }).then(byPlayer),
  ]);

  const users = User.find({ "stats.gamesPlayed": { $gt: 0 }, xpBackfilled: { $exists: false } }).select("stats xp").lean().cursor();
  const levels = [];
  let skipped = 0;
  for await (const u of users) {
    const id = String(u._id);
    const add = startingXp(u.stats, oldClassic.get(id), decClassic.get(id), classic.get(id), counted.get(id));
    if (apply) {
      // Only if no game ended for them since the read; a second run picks up whoever was skipped.
      const before = u.xp || 0;
      const res = await User.updateOne(
        { _id: u._id, xp: before || { $in: [0, null] }, "stats.gamesPlayed": u.stats.gamesPlayed, xpBackfilled: { $exists: false } },
        { $set: { xp: before + add, level: levelFor(before + add), xpBackfilled: add } },
      );
      if (!res.modifiedCount) {
        skipped++;
        continue;
      }
    }
    levels.push(levelFor((u.xp || 0) + add));
  }
  levels.sort((a, b) => b - a);
  const bands = [[1, 1], [2, 4], [5, 9], [10, 19], [20, 49], [50, Infinity]];
  log(`${apply ? "Saved" : "Dry run, nothing saved"}: ${levels.length} players, skipped ${skipped}`);
  for (const [a, b] of bands) log(`  level ${a}${b === a ? "" : b === Infinity ? "+" : `-${b}`}: ${levels.filter((l) => l >= a && l <= b).length}`);
  log(`  highest: ${levels.slice(0, 10).join(", ")}`);
  return { levels, skipped };
}

module.exports = { backfill, startingXp };

if (require.main === module) {
  mongoose
    .connect(config.mongo.uri)
    .then(() => backfill({ apply: process.argv.includes("--apply") }))
    .then(() => mongoose.disconnect())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
