const GameRecord = require("../models/gameRecord.model");
const User = require("../models/user.model");
const weekly = require("./weeklyLeaderboard.service");

// Normal-looking first-round wins only count when bunched: this many within this many games in a row.
const REPEAT_MIN = 3;
const REPEAT_WINDOW = 5;
// الحلة: small games are honestly won on the first night about 60% of the time, so this takes many rematches.
const HELLA_MIN = 7;
const HELLA_WINDOW = 10;
const BA3ATI = ["1", "7"];

const idOf = (x) => (x ? String(x) : null);
const count = (game, ids) =>
  game.players.filter((p) => ids.includes(p.dealtRoleId || p.roleId)).length;

// "oneSided" | "sacrifice" | "quick" (first-round village win, fine on its own) | null
function classify(game) {
  if (game.mode === "hella" || game.isQuickPlay) return null;
  const n = game.players.length;
  const ba3ati = count(game, BA3ATI);
  if (!ba3ati || ba3ati * 2 >= n) return "oneSided";
  if (game.result !== "2" || game.rounds > 1) return null;
  const damazeen = count(game, ["3"]);
  return damazeen >= 2 && damazeen * 2 >= n ? "sacrifice" : "quick";
}

// Village win before the second night. The vote that ends night 1 already moves the round to 2.
function firstNightWin(game) {
  if (game.mode !== "hella" || game.result !== "2") return false;
  if (game.rounds <= 1) return true;
  if (game.rounds > 2 || (game.endedBy && game.endedBy !== "vote")) return false;
  return !(game.actions || []).some((a) => a.round > 1);
}

const onSharedPhone = (game) => game.players.filter((p) => p.phone);

const userIds = (game) => game.players.map((p) => idOf(p.user)).filter(Boolean);

// Same room, or at least half of the smaller game's players in common.
function sameGroup(a, b) {
  if (a.roomId === b.roomId) return true;
  const inA = new Set(userIds(a));
  const idsB = userIds(b);
  const shared = idsB.filter((id) => inA.has(id)).length;
  return shared >= 2 && shared * 2 >= Math.min(inA.size, idsB.length);
}

// marks: one boolean per game in order. True where the game sits in a bunched window.
function bunched(marks, min = REPEAT_MIN, size = REPEAT_WINDOW) {
  const out = marks.map(() => false);
  marks.forEach((_, start) => {
    const window = marks.slice(start, start + size);
    if (window.filter(Boolean).length < min) return;
    window.forEach((m, i) => {
      if (m) out[start + i] = true;
    });
  });
  return out;
}

// Drops the quick wins that aren't bunched among everything the group played.
function keepFlagged(items, records) {
  const flagged = new Set(items.map((x) => x.game));
  const played = records.filter((r) => items.some((x) => sameGroup(x.game, r)));
  const hot = bunched(played.map((r) => flagged.has(r)));
  return items.filter((x) => x.reason !== "quick" || hot[played.indexOf(x.game)]);
}

// Pure: records (oldest first) in, groups of flagged games out (most games first).
function findGroups(records) {
  let groups = [];
  for (const game of records) {
    let reason = classify(game);
    if ((!reason || reason === "quick") && onSharedPhone(game).length) reason = "samePhone";
    if (!reason) continue;
    const item = { game, reason };
    const joined = groups.filter((g) => g.some((x) => sameGroup(x.game, game)));
    groups = groups.filter((g) => !joined.includes(g));
    groups.push([...joined.flat(), item]);
  }
  return groups
    .map((g) => keepFlagged(g, records))
    .filter((g) => g.length)
    .map((g) => g.sort((a, b) => a.game.endedAt - b.game.endedAt))
    .sort((a, b) => b.length - a.length || b.at(-1).game.endedAt - a.at(-1).game.endedAt);
}

// Pure: الحلة records (oldest first) in, one entry per room with flagged games out.
function findHellaRooms(records) {
  const rooms = new Map();
  for (const g of records) rooms.set(g.roomId, [...(rooms.get(g.roomId) || []), g]);
  return [...rooms.values()]
    .map((played) => {
      const wins = played.map(firstNightWin);
      const hot = bunched(wins, HELLA_MIN, HELLA_WINDOW);
      const items = played
        .map((game, i) => ({
          game,
          reason: hot[i] ? "firstNight" : onSharedPhone(game).length ? "samePhone" : null,
        }))
        .filter((x) => x.reason);
      return { played, firstNight: wins.filter(Boolean).length, items };
    })
    .filter((r) => r.items.length)
    .sort((a, b) => b.items.length - a.items.length || b.played.at(-1).endedAt - a.played.at(-1).endedAt);
}

// How each player did as Ba3ati over these games, most games first.
function ba3atiRecord(games) {
  const by = new Map();
  for (const g of games)
    for (const p of g.players) {
      if (!p.user || !BA3ATI.includes(p.dealtRoleId)) continue;
      const r = by.get(idOf(p.user)) || { games: 0, wins: 0 };
      r.games++;
      if (p.outcome === "win") r.wins++;
      by.set(idOf(p.user), r);
    }
  return [...by].map(([id, r]) => ({ id, ...r })).sort((a, b) => b.games - a.games);
}

// The first round's votes: how many hit a Ba3ati, and Ba3ati who voted for themselves.
function firstVote(game) {
  const ba3ati = new Set(
    game.players.filter((p) => BA3ATI.includes(p.dealtRoleId)).map((p) => idOf(p.user)),
  );
  const votes = (game.actions || []).filter((a) => a.round === 1 && a.type === "vote");
  return {
    votes: votes.length,
    hits: votes.filter((a) => ba3ati.has(idOf(a.target))).length,
    self: votes.filter((a) => a.player && ba3ati.has(idOf(a.player)) && idOf(a.player) === idOf(a.target)).length,
  };
}

const farmedWin = (p) => p.outcome === "win" && !p.leftMidGame;

// userId -> { wins, games } played in flagged games. A shared phone only counts against its own accounts.
function countFlagged(groups) {
  const totals = new Map();
  for (const { game, reason } of groups.flat())
    for (const p of game.players) {
      if (!p.user || (reason === "samePhone" && !p.phone)) continue;
      const t = totals.get(idOf(p.user)) || { wins: 0, games: 0 };
      t.games++;
      if (farmedWin(p)) t.wins++;
      totals.set(idOf(p.user), t);
    }
  return totals;
}

// scores: the week's ranking in order. Rank after = same ranking rules without the flagged games.
function comparePlayers(scores, farmed) {
  const before = new Map(scores.map((s, i) => [idOf(s.user), { rank: i + 1, wins: s.wins }]));
  const after = new Map(
    scores
      .map((s, i) => {
        const f = farmed.get(idOf(s.user)) || { wins: 0, games: 0 };
        return { id: idOf(s.user), i, wins: s.wins - f.wins, games: s.games - f.games };
      })
      .filter((s) => s.wins > 0)
      .sort((a, b) => b.wins - a.wins || a.games - b.games || a.i - b.i)
      .map((s, i) => [s.id, i + 1]),
  );
  return [...farmed]
    .filter(([, f]) => f.wins)
    .map(([id, { wins: n }]) => {
      const b = before.get(id);
      return {
        id,
        farmed: n,
        wins: b?.wins ?? 0,
        rank: b?.rank ?? null,
        winsAfter: Math.max(0, (b?.wins ?? 0) - n),
        rankAfter: after.get(id) ?? null,
      };
    })
    .sort((a, b) => b.farmed - a.farmed || (a.rank ?? 1e9) - (b.rank ?? 1e9));
}

// On night 1, how many attacking Damazeen went straight for a Ba3ati.
function firstNightHits(game) {
  const ba3ati = new Set(
    game.players.filter((p) => BA3ATI.includes(p.dealtRoleId)).map((p) => idOf(p.user)),
  );
  const attacks = (game.actions || []).filter((a) => a.round === 1 && a.type === "damazeenKill");
  return { hits: attacks.filter((a) => ba3ati.has(idOf(a.target))).length, attacks: attacks.length };
}

// One game with names and roles, for the admin pages. user: id -> { _id, name } | null
function presentGame(game, user) {
  return {
    _id: idOf(game._id),
    roomId: game.roomId,
    gameNumber: game.gameNumber,
    result: game.result,
    rounds: game.rounds,
    endedBy: game.endedBy || null,
    endedAt: game.endedAt,
    seconds: game.startedAt ? Math.round((game.endedAt - game.startedAt) / 1000) : null,
    dealtBy: user(game.dealtBy),
    firstNight: firstNightHits(game),
    firstVote: firstVote(game),
    players: game.players.map((p) => ({
      user: user(p.user),
      roleId: p.dealtRoleId || p.roleId,
      endRoleId: p.roleId,
      outcome: p.outcome,
      status: p.status,
      kills: p.kills || 0,
      leftMidGame: p.leftMidGame,
      phone: p.phone || null,
    })),
    actions: (game.actions || []).map((a) => ({
      round: a.round,
      type: a.type,
      player: user(a.player),
      target: user(a.target),
      target2: user(a.target2),
      at: a.at,
    })),
  };
}

async function weekReport(week) {
  const { startsAt, endsAt } = weekly.weekBounds(week);
  const [records, scores, first] = await Promise.all([
    GameRecord.find({
      endedAt: { $gte: startsAt, $lt: endsAt },
    })
      .sort({ endedAt: 1 })
      .lean(),
    weekly.getScores(week),
    GameRecord.findOne().sort({ endedAt: 1 }).select("endedAt").lean(),
  ]);

  const groups = findGroups(records.filter((r) => r.mode !== "hella"));
  const hellaRooms = findHellaRooms(records.filter((r) => r.mode === "hella"));
  const flagged = [...groups, ...hellaRooms.map((r) => r.items)];
  const players = comparePlayers(scores, countFlagged(flagged));

  const ids = new Set(players.map((p) => p.id));
  for (const r of hellaRooms) r.played.forEach((g) => userIds(g).forEach((id) => ids.add(id)));
  for (const { game } of flagged.flat()) {
    userIds(game).forEach((id) => ids.add(id));
    if (game.dealtBy) ids.add(game.dealtBy);
  }
  const users = await User.find({ _id: { $in: [...ids] } }).select("name").lean();
  const byId = new Map(users.map((u) => [idOf(u._id), { _id: idOf(u._id), name: u.name }]));
  const user = (id) => byId.get(idOf(id)) || null;

  const showGame = ({ game, reason }) => ({ ...presentGame(game, user), reason });

  return {
    week,
    startsAt,
    endsAt,
    recordsFrom: first?.endedAt || null,
    checked: records.length,
    players: players.map(({ id, ...p }) => ({ ...p, _id: id, user: user(id) })),
    groups: groups.map((g) => ({
      _id: idOf(g[0].game._id),
      games: g.map(showGame),
    })),
    hellaRooms: hellaRooms.map((r) => ({
      _id: r.items[0].game.roomId,
      played: r.played.length,
      firstNight: r.firstNight,
      ba3ati: ba3atiRecord(r.played).map(({ id, ...x }) => ({ user: user(id), ...x })),
      games: r.items.map(showGame),
    })),
  };
}

module.exports = {
  classify,
  bunched,
  findGroups,
  firstNightWin,
  findHellaRooms,
  ba3atiRecord,
  firstVote,
  countFlagged,
  comparePlayers,
  firstNightHits,
  presentGame,
  weekReport,
};
