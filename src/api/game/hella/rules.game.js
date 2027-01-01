// Pure hella rules on the server (no I/O). Map/geometry rules live in shared.js.
const { isBa3atiTeam } = require("../engine/rules");
const H = require("./shared");
const { HELLA_MAX_PLAYERS } = require("../../../utils/constants");

const BA3ATI = "1";
const OMDA = "2"; // العمدة: one shield per game
const JENABU = "8"; // جنابو: sees the Ba3ati's trail after a kill
// أهل الحلة: plain villager, hella-only (not in constants.ROLES, never sold).
const HELLA_VILLAGER = "10";

const HELLA_MIN_PLAYERS = 5;
// HELLA_WALK_TIME lengthens the walk phase for local testing only.
const WALK_TIME = (process.env.NODE_ENV !== "production" && Number(process.env.HELLA_WALK_TIME)) || 360; // 6 min: the 96x72 village takes longer to cross
const MEETING_TIME = 7;
const HELLA_DISCUSSION_TIME = 180;
// Everyone declares a role in discussion: 3 min, plus 30 s for each living player above 6.
const DISCUSSION_BASE_PLAYERS = 6;
const DISCUSSION_SEC_PER_PLAYER = 30;
const discussionTimeFor = (alive) =>
  HELLA_DISCUSSION_TIME + DISCUSSION_SEC_PER_PLAYER * Math.max(0, alive - DISCUSSION_BASE_PLAYERS);
const CHORES_PER_PLAYER = 3; // short chores; plus one long chore when the map has any

const ba3atiCountFor = (n) => (n >= 12 ? 3 : n >= 8 ? 2 : 1);
// Special villagers: جنابو from 6 players, العمدة from 7.
const specialsFor = (n) => [...(n >= 6 ? [JENABU] : []), ...(n >= 7 ? [OMDA] : [])];

function shuffle(list, rng) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** { playerId: roleId } */
function dealHellaRoles(playerIds, rng = Math.random) {
  const order = shuffle(playerIds, rng);
  const k = ba3atiCountFor(playerIds.length);
  const specials = specialsFor(playerIds.length);
  const out = {};
  order.forEach((id, i) => (out[id] = i < k ? BA3ATI : specials[i - k] || HELLA_VILLAGER));
  return out;
}

/** Every player gets a list (Ba3ati too, so the list doesn't give them away); theirs are fake. */
// The long chore never has a step at one of the player's stations (the Use button would be ambiguous).
// canLong(player) false: an app without the long-chore client, so short chores only.
function dealChores(roles, stations, rng = Math.random, longChores = [], canLong = () => true) {
  const chores = [];
  const near = (a, b) => H.withinTiles(H.posOf(a), H.posOf(b), 2 * H.CHORE_RANGE_TILES);
  for (const [player, roleId] of Object.entries(roles)) {
    const fake = isBa3atiTeam(roleId);
    const picked = shuffle(stations, rng).slice(0, CHORES_PER_PLAYER);
    for (const s of picked) chores.push({ player, station: s.id, done: false, fake });
    if (!canLong(player)) continue;
    const options = longChores.filter((c) => !c.steps.some((st) => picked.some((s) => near(st, s))));
    if (options.length) {
      const c = options[Math.floor(rng() * options.length)];
      chores.push({ player, long: c.id, step: 0, readyAt: null, done: false, fake });
    }
  }
  return chores;
}

/** A long chore's state after its current step is done: { step, readyAt, done }. */
function advanceLong(level, id, step, now) {
  const c = H.longChoreById(level, id);
  const next = step + 1;
  if (!c || next >= H.longSteps(level, id).length) return { step: next, readyAt: null, done: true };
  return { step: next, readyAt: c.kind === "timed" ? now + c.waitMs : null, done: false };
}

/** Dead villagers' chores stay in the total (their ghosts can finish them); a leaver's open ones are excused. */
function choreProgress(chores) {
  const real = (chores || []).filter((c) => !c.fake && (c.done || !c.excused));
  return { done: real.filter((c) => c.done).length, total: real.length };
}

const choresComplete = (chores) => {
  const { done, total } = choreProgress(chores);
  return total > 0 && done >= total;
};

/** Mutates: the open chores of players who left no longer count. True if any changed. */
function excuseChores(chores, left) {
  const open = (chores || []).filter((c) => !c.done && !c.excused && left.includes(c.player));
  for (const c of open) c.excused = true;
  return open.length > 0;
}

module.exports = {
  BA3ATI,
  OMDA,
  JENABU,
  HELLA_VILLAGER,
  HELLA_MIN_PLAYERS,
  HELLA_MAX_PLAYERS,
  WALK_TIME,
  MEETING_TIME,
  HELLA_DISCUSSION_TIME,
  discussionTimeFor,
  CHORES_PER_PLAYER,
  ba3atiCountFor,
  specialsFor,
  dealHellaRoles,
  dealChores,
  advanceLong,
  choreProgress,
  choresComplete,
  excuseChores,
};
