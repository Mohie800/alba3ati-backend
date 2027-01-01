const GameRecord = require("../models/gameRecord.model");
const { didPlayerWin } = require("./statsUpdate.game");
const { pidOf } = require("./roomUtils");
const { sharedPhones } = require("./seatPhones");

// Call right after dealing roles, before the save: remembers the deal for the game's record.
function markDealt(room, distribution = null) {
  room.deal = { by: room.host, at: new Date(), distribution: distribution || undefined };
  room.actionLog = [];
  room.players.forEach((p) => {
    p.dealtRoleId = p.roleId;
  });
}

// $push fragment for an accepted action; goes in the same update that marks the player done.
const logOf = (room, type, player, target, target2) => ({
  actionLog: { round: room.roundNumber, type, player, target, target2, at: new Date() },
});

// Never throws: a failed record must not stop the game from ending.
async function recordGame(room, result, endedAt, endedBy = null) {
  try {
    const scores = new Map((room.mode === "hella" ? room.hella?.scores || [] : []).map((s) => [s.player, s]));
    const deal = room.deal || {};
    const phones = sharedPhones(room.players.map(pidOf).filter(Boolean));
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
      endedBy,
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
          leftDead: p.leftDead || undefined,
          chores: scores.get(pidOf(p))?.choresDone,
          xp: scores.get(pidOf(p))?.total,
          phone: phones.get(pidOf(p)),
        })),
      actions: (room.actionLog || []).map(({ round, type, player, target, target2, at }) => ({
        round, type, player, target, target2, at,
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
    {
      $set: {
        "players.$[p].user": null,
        "actions.$[a].player": null,
        "actions.$[b].target": null,
        "actions.$[c].target2": null,
      },
    },
    {
      arrayFilters: [
        { "p.user": userId },
        { "a.player": userId },
        { "b.target": userId },
        { "c.target2": userId },
      ],
    },
  );
}

module.exports = { markDealt, logOf, recordGame, forgetPlayer };
