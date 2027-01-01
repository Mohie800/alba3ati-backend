const config = require("../../config/config");
const { pidOf } = require("../game/roomUtils");

// Shortest real match on record: 54 s. The scripts of 2026-12-31 took 8 to 17 s.
const MIN_SECONDS = 25;
const MIN_ACTORS = 4;
const REASON = "تم إيقاف الحساب مؤقتاً للمراجعة: اللعب كان أسرع من الممكن";

// Pure: the accounts that played faster than people can, or [] for a normal match.
function scriptedPlayers(room, endedAt, endedBy) {
  const startedAt = room.deal?.at;
  if (!startedAt || !["vote", "night", "kill"].includes(endedBy)) return [];
  if (endedAt - startedAt >= MIN_SECONDS * 1000) return [];
  const seated = new Set(room.players.map(pidOf).filter(Boolean));
  const acted = new Set((room.actionLog || []).filter((a) => a.player).map((a) => String(a.player)));
  const actors = [...acted].filter((id) => seated.has(id));
  return actors.length >= MIN_ACTORS ? actors : [];
}

// Local test bots play this fast on purpose.
const enabled = () => config.env === "production" || process.env.SCRIPT_GUARD === "1";

// Freezes the accounts. Call without awaiting: kicking takes the room lock the game's end is holding.
async function freeze(io, room, ids, endedAt) {
  const { accountBan, banAccount } = require("./accountBan.service");
  const game = {
    roomId: room.roomId,
    gameNumber: room.gamesCompleted,
    mode: room.mode || "classic",
    seconds: Math.round((endedAt - room.deal.at) / 1000),
    players: room.players.filter((p) => p.player).length,
  };
  console.warn(`[scriptGuard] ${game.roomId} #${game.gameNumber}: ${game.seconds}s, freezing ${ids.length} accounts`);
  for (const id of ids) {
    try {
      if (await accountBan(id)) continue;
      await banAccount(io, id, { status: "frozen", reason: REASON, game });
    } catch (err) {
      console.error(`[scriptGuard] could not freeze ${id}:`, err);
    }
  }
}

module.exports = { scriptedPlayers, enabled, freeze, MIN_SECONDS };
