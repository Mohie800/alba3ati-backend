// Saves XP, levels and level-up coins on the player's account.
const User = require("../models/user.model");
const CoinTransaction = require("../models/coinTransaction.model");
const { XP, xpForLevel, levelFor, levelCoins } = require("../game/hella/xp.game");

const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Khartoum", year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (date) => dayFmt.format(date);

/** Where a total stands: level, XP inside it, and XP the whole level takes. */
function progressOf(xp) {
  const level = levelFor(xp);
  return { level, into: xp - xpForLevel(level), need: xpForLevel(level + 1) - xpForLevel(level) };
}

const FIELDS = "xp level xpDay coins";
const MAX_TRIES = 4;

// The same player can finish two games at once (left one after dying), so each write checks the xp it read.
async function awardOne(userId, { total, won }, endedAt, meta) {
  const day = dayOf(endedAt);
  for (let i = 0; i < MAX_TRIES; i++) {
    const user = await User.findById(userId).select(FIELDS).lean();
    if (!user) return null;
    const before = user.xp || 0;
    const today = user.xpDay?.day === day ? user.xpDay : { day, earned: 0, won: false };
    const bonus = won && total > 0 && !today.won ? XP.firstWin : 0;
    const gained = Math.min(total + bonus, Math.max(0, XP.dayCap - today.earned));
    const from = levelFor(before);
    const after = before + gained;
    const to = levelFor(after);
    const coins = levelCoins(from, to);
    const changed = gained > 0 || bonus > 0;
    const updated = !changed
      ? user
      : await User.findOneAndUpdate(
          { _id: userId, xp: before || { $in: [0, null] } },
          {
            $set: { xp: after, level: to, xpDay: { day, earned: today.earned + gained, won: today.won || bonus > 0 } },
            ...(coins && { $inc: { coins } }),
          },
          { new: true, projection: FIELDS },
        ).lean();
    if (!updated) continue;
    if (coins) {
      await CoinTransaction.create({ user: userId, amount: coins, balance: updated.coins, type: "level_up", meta: { ...meta, from, to } }).catch(
        (err) => console.error("[xp] coin transaction:", err),
      );
    }
    return {
      gained,
      total: after,
      firstWin: bonus,
      capped: gained < total + bonus,
      from: progressOf(before),
      to: progressOf(after),
      levelCoins: coins,
      balance: updated.coins,
    };
  }
  console.error(`[xp] gave up on ${userId}: too many writes at once`);
  return null;
}

/**
 * score: scoreGame()'s result. Returns { [playerId]: awardOne()'s result }.
 * Never throws: failed XP must not stop the game from ending.
 */
async function awardXp(score, wonIds, endedAt, meta) {
  const out = {};
  await Promise.all(
    score.players.map(async (row) => {
      try {
        const res = await awardOne(row.player, { total: row.total, won: wonIds.has(row.player) }, endedAt, meta);
        if (res) out[row.player] = res;
      } catch (err) {
        console.error(`[xp] ${row.player}:`, err);
      }
    }),
  );
  return out;
}

module.exports = { awardXp, awardOne, progressOf, dayOf };
