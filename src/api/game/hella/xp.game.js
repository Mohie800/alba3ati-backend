// Pure XP, level and star rules for الحلة (no I/O). The numbers were tuned on real games:
// level-system-report-2027-01-01.pdf
const { isBa3atiTeam } = require("../engine/rules");

const XP = {
  finish: 20,
  winVillager: 40,
  winBa3ati: 60,
  chore: 5,
  vote: 10, // each vote for a real Ba3ati
  kill: 10,
  firstWin: 50, // once a day
  leftDeadKeep: 0.75, // left after dying
  dayCap: 4000,
  minSeconds: 120, // shorter games give nothing
};
const LEVEL_STEP = 60; // level n -> n+1 costs n * 60
const LEVEL_COINS = 5;
const BADGE_EVERY = 10;
const BADGE_COINS = 25;

/** Total XP at which a level starts. */
const xpForLevel = (level) => (LEVEL_STEP / 2) * level * (level - 1);

function levelFor(xp) {
  let level = Math.max(1, Math.floor((1 + Math.sqrt(1 + (8 * Math.max(0, xp || 0)) / LEVEL_STEP)) / 2));
  while (xpForLevel(level + 1) <= xp) level++; // float rounding at the edges
  while (level > 1 && xpForLevel(level) > xp) level--;
  return level;
}

/** Coins for going up from one level to another, badge levels included. */
const levelCoins = (from, to) =>
  Math.max(0, to - from) * LEVEL_COINS +
  Math.max(0, Math.floor(to / BADGE_EVERY) - Math.floor(from / BADGE_EVERY)) * BADGE_COINS;

/**
 * What each player did in a finished game.
 * players: [{ id, roleId, status, kills, left, leftDead, outcome }], votes: [{ round, player, target }]
 * Returns { short, star, players: [{ player, choresDone, goodVotes, finish, win, chores, votes, kills, leftCut, total }] }
 */
function scoreGame({ players, chores = [], votes = [], seconds = null, rng = Math.random }) {
  const short = seconds !== null && seconds < XP.minSeconds;
  const ba3ati = new Set(players.filter((p) => isBa3atiTeam(p.roleId)).map((p) => p.id));
  const lastVote = new Map(votes.map((v) => [`${v.round}:${v.player}`, v]));
  const count = (list, test) => list.reduce((n, x) => n + (test(x) ? 1 : 0), 0);

  const rows = players.map((p) => {
    const evil = ba3ati.has(p.id);
    const done = evil ? 0 : count(chores, (c) => c.player === p.id && c.done && !c.fake);
    const hits = evil ? 0 : count([...lastVote.values()], (v) => v.player === p.id && ba3ati.has(v.target));
    const pays = !short && !p.left;
    const row = {
      player: p.id,
      choresDone: done,
      goodVotes: hits,
      finish: pays ? XP.finish : 0,
      win: pays && p.outcome === "win" ? (evil ? XP.winBa3ati : XP.winVillager) : 0,
      chores: pays ? done * XP.chore : 0,
      votes: pays ? hits * XP.vote : 0,
      kills: pays && evil ? (p.kills || 0) * XP.kill : 0,
    };
    const full = row.finish + row.win + row.chores + row.votes + row.kills;
    row.total = p.leftDead ? Math.round(full * XP.leftDeadKeep) : full;
    row.leftCut = full - row.total;
    return { row, p, perf: row.chores + row.votes + row.kills, hits: hits + (evil ? p.kills || 0 : 0) };
  });

  // Star: most points from play; ties go to the winning side, then votes/kills, then survivors.
  const key = (r) => [r.perf, r.p.outcome === "win" ? 1 : 0, r.hits, r.p.status === "alive" ? 1 : 0];
  const cmp = (a, b) => key(b).reduce((d, v, i) => d || v - key(a)[i], 0);
  const ranked = rows.filter((r) => r.perf > 0 && !r.p.leftDead).sort(cmp);
  const best = ranked.filter((r) => cmp(ranked[0], r) === 0);
  const star = best.length ? best[Math.floor(rng() * best.length)].p.id : null;
  return { short, star, players: rows.map((r) => r.row) };
}

module.exports = { XP, BADGE_EVERY, xpForLevel, levelFor, levelCoins, scoreGame };
