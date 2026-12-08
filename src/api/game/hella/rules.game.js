// Pure hella rules on the server (no I/O). Map/geometry rules live in shared.js.
const { isBa3atiTeam } = require("../engine/rules");

const BA3ATI = "1";
const OMDA = "2"; // العمدة: one shield per game
const JENABU = "8"; // جنابو: sees the Ba3ati's trail after a kill
// أهل الحلة: plain villager, hella-only (not in constants.ROLES, never sold).
const HELLA_VILLAGER = "10";

const HELLA_MIN_PLAYERS = 6;
// HELLA_WALK_TIME lengthens the walk phase for local testing only.
const WALK_TIME = (process.env.NODE_ENV !== "production" && Number(process.env.HELLA_WALK_TIME)) || 180;
const MEETING_TIME = 7;
const HELLA_DISCUSSION_TIME = 180;
// Everyone declares a role in discussion: 3 min, plus 30 s for each living player above the minimum.
const DISCUSSION_SEC_PER_PLAYER = 30;
const discussionTimeFor = (alive) =>
  HELLA_DISCUSSION_TIME + DISCUSSION_SEC_PER_PLAYER * Math.max(0, alive - HELLA_MIN_PLAYERS);
const CHORES_PER_PLAYER = 3;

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
function dealChores(roles, stations, rng = Math.random) {
  const chores = [];
  for (const [player, roleId] of Object.entries(roles)) {
    const fake = isBa3atiTeam(roleId);
    for (const s of shuffle(stations, rng).slice(0, CHORES_PER_PLAYER)) {
      chores.push({ player, station: s.id, done: false, fake });
    }
  }
  return chores;
}

/** Dead villagers' chores stay in the total: their ghosts can still finish them. */
function choreProgress(chores) {
  const real = (chores || []).filter((c) => !c.fake);
  return { done: real.filter((c) => c.done).length, total: real.length };
}

const choresComplete = (chores) => {
  const { done, total } = choreProgress(chores);
  return total > 0 && done >= total;
};

module.exports = {
  BA3ATI,
  OMDA,
  JENABU,
  HELLA_VILLAGER,
  HELLA_MIN_PLAYERS,
  WALK_TIME,
  MEETING_TIME,
  HELLA_DISCUSSION_TIME,
  discussionTimeFor,
  CHORES_PER_PLAYER,
  ba3atiCountFor,
  specialsFor,
  dealHellaRoles,
  dealChores,
  choreProgress,
  choresComplete,
};
