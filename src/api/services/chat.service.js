const Room = require("../models/room.model");
const User = require("../models/user.model");

// Phases where the dead stay quiet (unless the room allows dead chat). Lobby and game over are open to all.
const OPEN_PHASES = new Set(["lobby", "gameOver"]);

/** The game socket on the same connection as this chat socket: it knows who the player is and where they sit. */
const gameSocketOf = (io, socket) => {
  for (const s of io.sockets.sockets.values()) if (s.client === socket.client) return s;
  return null;
};

/** Whether this player may post in this room now: seated there, not spectating, and alive mid-game unless dead chat is on. */
async function maySend(game, roomId) {
  if (!game?.playerId || game.gameRoomId !== roomId || game.isSpectator) return false;
  const room = await Room.findOne({ roomId }).select("status gamePhase deadChat players.player players.status").lean();
  if (!room) return false;
  const me = (room.players || []).find((p) => String(p.player) === game.playerId);
  if (!me) return false;
  if (room.status !== "playing" || OPEN_PHASES.has(room.gamePhase) || room.deadChat) return true;
  return me.status !== "dead";
}

// One chat room per connection: joining a room leaves the last one, or a player who moved rooms
// keeps getting the old room's messages.
const initChat = (io) => {
  io.of("/chat").on("connection", (socket) => {
    console.log("User connected to chat namespace");

    // joinRoom may be called as `joinRoom(room)` (legacy) or
    // `joinRoom({ room, isSpectator })` so spectators stay read-only.
    socket.on("joinRoom", (payload) => {
      let room;
      let isSpectator = false;
      if (payload && typeof payload === "object") {
        room = payload.room;
        isSpectator = !!payload.isSpectator;
      } else {
        room = payload;
      }
      if (!room || typeof room !== "string") return;
      for (const r of socket.rooms) if (r !== socket.id && r !== room) socket.leave(r);
      socket.data = socket.data || {};
      socket.data.isSpectator = isSpectator;
      socket.data.room = room;
      socket.join(room);
    });

    // The server checks who is sending and fills in their name: the app's word for either isn't trusted.
    socket.on("sendMessage", async (data) => {
      try {
        if (socket.data?.isSpectator) return;
        if (!data || !data.room || data.room !== socket.data?.room) return;
        if (typeof data.message !== "string" || !data.message.trim()) return;
        const game = gameSocketOf(io, socket);
        if (!(await maySend(game, data.room))) return;
        if (socket.data.nameFor !== game.playerId) {
          const user = await User.findById(game.playerId).select("name").lean();
          if (!user) return;
          socket.data.nameFor = game.playerId;
          socket.data.name = user.name;
        }
        io.of("/chat").to(data.room).emit("newMessage", {
          room: data.room,
          message: data.message.slice(0, 200),
          sender: socket.data.name,
          senderId: game.playerId,
          senderColor: typeof data.senderColor === "string" ? data.senderColor : null,
        });
      } catch (err) {
        console.error("[chat] sendMessage error:", err);
      }
    });
  });
};

/** A player left a game room: their chat (same connection as the game socket) leaves it too. */
const leaveChat = (io, socket, roomId) => {
  for (const s of io.of("/chat").sockets.values()) {
    if (s.client !== socket.client) continue;
    s.leave(roomId);
    if (s.data?.room === roomId) s.data.room = null;
  }
};

module.exports = initChat;
module.exports.leaveChat = leaveChat;
