const { withRoomLock } = require("../roomLock");

// Robe colours: a player holds an index into the app's HELLA_ROBES, unique in the room.
const COLOR_COUNT = 14;
const isColor = (c) => Number.isInteger(c) && c >= 0 && c < COLOR_COUNT;
const idOf = (p) => String(p.player?._id ?? p.player);

// Left after or during the last game: still listed in the room, but holds no colour.
const RELEASED = -1;

/** Players who still need a colour. */
const colorless = (room) =>
  room.mode === "hella" && room.status !== "ended"
    ? room.players.filter((p) => p.player && !isColor(p.color) && p.color !== RELEASED)
    : [];

/** Each gets the colour they last chose if it's free, else a random free one. Mutates only. */
function assignColors(room, favourites = new Map(), random = Math.random) {
  const free = new Set(Array.from({ length: COLOR_COUNT }, (_, i) => i));
  for (const p of room.players) free.delete(p.color);
  for (const p of colorless(room)) {
    const fav = favourites.get(idOf(p));
    const left = [...free];
    p.color = free.has(fav) ? fav : left[Math.floor(random() * left.length)] ?? null;
    free.delete(p.color);
  }
}

/** The colours of `players` are free for the people joining the rematch. Mutates only. */
function releaseColors(players) {
  for (const p of players) p.color = RELEASED;
}

/** They play after all: the next save gives them a colour. Mutates only. */
function reclaimColors(players) {
  for (const p of players) if (p.color === RELEASED) p.color = null;
}

/** Room pre-save: whoever was seated since the last save gets a colour. */
async function fillColors(room) {
  const ids = colorless(room).map(idOf);
  if (!ids.length) return;
  const users = await require("../../models/user.model").find({ _id: { $in: ids } }, "hellaColor").lean();
  assignColors(room, new Map(users.map((u) => [String(u._id), u.hellaColor])));
}

/** A player picks a colour, in the lobby or during the rematch countdown. */
const pickColor = (io, socket, { roomId, color } = {}) =>
  withRoomLock(roomId, async () => {
    const Room = require("../../models/room.model");
    const me = socket.playerId;
    if (!me || socket.gameRoomId !== roomId || !isColor(color)) return { ok: false, reason: "invalid" };
    const room = await Room.findOne({ roomId });
    const mine = room?.players.find((p) => idOf(p) === me);
    const open = room?.mode === "hella" && (room.status === "waiting" || (room.status === "playing" && room.gamePhase === "rematch"));
    if (!mine || !open) return { ok: false, reason: "locked" };
    if (room.players.some((p) => p !== mine && p.color === color)) return { ok: false, reason: "taken" };
    mine.color = color;
    await room.save();
    io.to(roomId).emit("hellaColor", { roomId, playerId: me, color });
    await require("../../models/user.model").updateOne({ _id: me }, { $set: { hellaColor: color } });
    return { ok: true };
  });

module.exports = { COLOR_COUNT, assignColors, releaseColors, reclaimColors, fillColors, pickColor };
