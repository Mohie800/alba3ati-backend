const GameRecord = require("../models/gameRecord.model");
const User = require("../models/user.model");
const weekly = require("./weeklyLeaderboard.service");

// Normal-looking first-round wins only count when bunched: this many within this many games in a row.
const REPEAT_MIN = 3;
const REPEAT_WINDOW = 5;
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
function bunched(marks) {
  const out = marks.map(() => false);
  marks.forEach((_, start) => {
    const window = marks.slice(start, start + REPEAT_WINDOW);
    if (window.filter(Boolean).length < REPEAT_MIN) return;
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
    const reason = classify(game);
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

const farmedWin = (p) => p.outcome === "win" && !p.leftMidGame;

// userId -> { wins, games } played in flagged games
function countFlagged(groups) {
  const totals = new Map();
  for (const { game } of groups.flat())
    for (const p of game.players) {
      if (!p.user) continue;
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

async function weekReport(week) {
  const { startsAt, endsAt } = weekly.weekBounds(week);
  const [records, scores, first] = await Promise.all([
    GameRecord.find({
      endedAt: { $gte: startsAt, $lt: endsAt },
      mode: "classic",
      isQuickPlay: false,
    })
      .sort({ endedAt: 1 })
      .lean(),
    weekly.getScores(week),
    GameRecord.findOne().sort({ endedAt: 1 }).select("endedAt").lean(),
  ]);

  const groups = findGroups(records);
  const players = comparePlayers(scores, countFlagged(groups));

  const ids = new Set(players.map((p) => p.id));
  for (const { game } of groups.flat()) {
    userIds(game).forEach((id) => ids.add(id));
    if (game.dealtBy) ids.add(game.dealtBy);
  }
  const users = await User.find({ _id: { $in: [...ids] } }).select("name").lean();
  const byId = new Map(users.map((u) => [idOf(u._id), { _id: idOf(u._id), name: u.name }]));
  const user = (id) => byId.get(idOf(id)) || null;

  return {
    week,
    startsAt,
    endsAt,
    recordsFrom: first?.endedAt || null,
    checked: records.length,
    players: players.map(({ id, ...p }) => ({ ...p, _id: id, user: user(id) })),
    groups: groups.map((g) => ({
      _id: idOf(g[0].game._id),
      games: g.map(({ game, reason }) => ({
        _id: idOf(game._id),
        roomId: game.roomId,
        gameNumber: game.gameNumber,
        reason,
        result: game.result,
        rounds: game.rounds,
        endedAt: game.endedAt,
        seconds: game.startedAt ? Math.round((game.endedAt - game.startedAt) / 1000) : null,
        dealtBy: user(game.dealtBy),
        firstNight: firstNightHits(game),
        players: game.players.map((p) => ({
          user: user(p.user),
          roleId: p.dealtRoleId || p.roleId,
          outcome: p.outcome,
          status: p.status,
          leftMidGame: p.leftMidGame,
        })),
        actions: (game.actions || []).map((a) => ({
          round: a.round,
          type: a.type,
          player: user(a.player),
          target: user(a.target),
          target2: user(a.target2),
          at: a.at,
        })),
      })),
    })),
  };
}

module.exports = { classify, bunched, findGroups, countFlagged, comparePlayers, firstNightHits, weekReport };
