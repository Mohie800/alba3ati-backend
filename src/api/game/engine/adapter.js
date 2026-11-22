// Maps a Room document to the engine's plain state and back.
const { pidOf } = require("../roomUtils");

const toObject = (m) => {
  if (!m) return {};
  if (m instanceof Map) return Object.fromEntries(m);
  if (typeof m.toObject === "function") return { ...m.toObject() };
  return { ...m };
};

const roomToState = (room) => ({
  players: room.players
    .filter((p) => pidOf(p))
    .map((p) => ({
      id: pidOf(p),
      name: p.player && p.player.name,
      roleId: p.roleId,
      alive: p.status === "alive",
    })),
  round: room.roundNumber,
  used: {
    damazeenAttack: [...(room.damazeenAttackUsedBy || [])],
    damazeenProtect: [...(room.damazeenProtectUsedBy || [])],
    ballah: [...(room.ballahAttackUsedBy || [])],
    kabeerConvert: [...(room.ba3atiKabeerConvertUsedBy || [])],
    wadAlzalat: [...(room.wadAlzalatUsedBy || [])],
  },
  lastAl3omdaTargets: toObject(room.lastAl3omdaTargets),
});

// Tonight's submitted actions, in the order the engine expects per type.
const nightActionsFromRoom = (room) => {
  const actions = [];
  const add = (type, list) =>
    (list || []).forEach((t) => actions.push({ type, player: t.player, target: t.target }));
  add("ba3atiKill", room.ba3atiTargets);
  add("al3omdaProtect", room.al3omdaTargets);
  add("damazeenKill", room.damazeenTargets);
  if (room.damazeenProtection) actions.push({ type: "damazeenProtect", player: null });
  add("ballahKill", room.ballahTargets);
  add("wadAlzalatSplash", room.wadAlzalatTargets);
  add("abuJanzeerKill", room.abuJanzeerTargets);
  add("kabeerKill", room.ba3atiKabeerTargets);
  add("kabeerConvert", room.ba3atiKabeerConvertTargets);
  return actions;
};

// Writes engine player status/role back onto the room's player entries.
const applyPlayersToRoom = (room, state) => {
  const byId = new Map(state.players.map((p) => [p.id, p]));
  room.players.forEach((entry) => {
    const s = byId.get(pidOf(entry));
    if (!s) return;
    const status = s.alive ? "alive" : "dead";
    if (entry.status !== status) entry.status = status;
    if (entry.roleId !== s.roleId) entry.roleId = s.roleId;
  });
};

module.exports = { roomToState, nightActionsFromRoom, applyPlayersToRoom };
