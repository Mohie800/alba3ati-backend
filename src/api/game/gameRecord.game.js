const GameRecord = require("../models/gameRecord.model");
const { didPlayerWin } = require("./statsUpdate.game");
const { pidOf } = require("./roomUtils");

// Call right after dealing roles, before the save: remembers the deal for the game's record.
function markDealt(room, distribution = null) {
  room.deal = { by: room.host, at: new Date(), distribution: distribution || undefined };
  room.players.forEach((p) => {
    p.dealtRoleId = p.roleId;
  });
}

// Never throws: a failed record must not stop the game from ending.
async function recordGame(room, result, endedAt) {
  try {
    const deal = room.deal || {};
    const isNew = !!deal.at; // false for games dealt before records existed
    await GameRecord.create({
      roomId: room.roomId,
      gameNumber: room.gamesCompleted,
      mode: room.mode || "classic",
      isPublic: room.isPublic,
      isQuickPlay: room.isQuickPlay,
      dealtBy: deal.by || null,
      distribution: deal.distribution,
      result,
      rounds: room.roundNumber,
      startedAt: deal.at || null,
      endedAt,
      players: room.players
        .filter((p) => p.player)
        .map((p) => ({
          user: pidOf(p),
          dealtRoleId: isNew ? p.dealtRoleId : null,
          roleId: p.roleId,
          outcome: didPlayerWin(p.roleId, result),
          status: p.status,
          kills: p.kills || 0,
          leftMidGame: !!p.leftMidGame,
        })),
    });
  } catch (error) {
    console.error(`[gameRecord] ${room.roomId} #${room.gamesCompleted}:`, error);
  }
}

// Account deletion: the game stays, the link to the person goes.
function forgetPlayer(userId) {
  return GameRecord.updateMany(
    { "players.user": userId },
    { $set: { "players.$[p].user": null } },
    { arrayFilters: [{ "p.user": userId }] },
  );
}

module.exports = { markDealt, recordGame, forgetPlayer };
