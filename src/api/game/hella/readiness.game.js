// Which seated players have the current content pack (in memory; a restart
// just means clients report again when they reconnect to the lobby).
const { currentPackVersion } = require("./level.game");

// Host may start without everyone after this long; the rest stream art over HTTPS.
const FORCE_START_AFTER_MS = 90000;

const rooms = new Map(); // roomId -> { since, ready: Map<userId, packVersion> }

const entry = (roomId) => {
  let e = rooms.get(roomId);
  if (!e) {
    e = { since: Date.now(), ready: new Map() };
    rooms.set(roomId, e);
  }
  return e;
};

function set(roomId, userId, packVersion) {
  entry(roomId).ready.set(String(userId), packVersion);
}

/** The room switched to hella: the 90 s wait starts now. */
function modeSet(roomId) {
  entry(roomId).since = Date.now();
}

function readyIds(roomId) {
  const v = currentPackVersion();
  const e = rooms.get(roomId);
  if (!e) return [];
  return [...e.ready].filter(([, pv]) => pv === v).map(([id]) => id);
}

/** { ok } or { ok: false, waiting: [userIds], canForceAt } for this room's seated players. */
function startCheck(roomId, playerIds, force, now = Date.now()) {
  if (currentPackVersion() === 0) return { ok: true }; // no pack published: nothing to wait for
  const ready = new Set(readyIds(roomId));
  const waiting = playerIds.filter((id) => !ready.has(id));
  if (waiting.length === 0) return { ok: true };
  const canForceAt = entry(roomId).since + FORCE_START_AFTER_MS;
  if (force && now >= canForceAt) return { ok: true };
  return { ok: false, waiting, canForceAt };
}

const snapshot = (roomId) => ({
  roomId,
  packVersion: currentPackVersion(),
  ready: readyIds(roomId),
  canForceAt: entry(roomId).since + FORCE_START_AFTER_MS,
  serverNow: Date.now(),
});

const broadcast = (io, roomId) => io.to(roomId).emit("hellaReadyState", snapshot(roomId));

const clear = (roomId) => rooms.delete(roomId);

module.exports = { set, modeSet, readyIds, startCheck, snapshot, broadcast, clear, FORCE_START_AFTER_MS };
