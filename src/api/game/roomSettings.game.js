const Room = require("../models/room.model");
const { actorOf } = require("../middleware/userAuth");
const { withRoomLock } = require("./roomLock");
const { PLAYER_POPULATE, hasPlayer } = require("./roomUtils");

// Settings the host may change in the lobby, each with its validator.
const ROOM_SETTINGS = {
  revealVotes: (v) => typeof v === "boolean",
};

const cleanSettings = (input) =>
  Object.fromEntries(
    Object.entries(ROOM_SETTINGS)
      .filter(([key, valid]) => input && Object.hasOwn(input, key) && valid(input[key]))
      .map(([key]) => [key, input[key]]),
  );

const updateRoomSettings = (io, socket, { roomId, settings } = {}) => {
  const actor = actorOf(socket);
  if (!roomId || !actor) return;
  return withRoomLock(roomId, async () => {
    try {
      const changes = Object.entries(cleanSettings(settings)).map(([key, v]) => [`settings.${key}`, v]);
      const room =
        changes.length &&
        (await Room.findOneAndUpdate(
          { roomId, host: String(actor), status: "waiting" },
          { $set: Object.fromEntries(changes) },
          { new: true },
        ).populate(PLAYER_POPULATE));
      if (room) return io.to(roomId).emit("roomUpdated", room);
      // Refused: the app already shows the new value, so send the real one back.
      const current = await Room.findOne({ roomId }).populate(PLAYER_POPULATE);
      if (current && hasPlayer(current, actor)) socket.emit("roomUpdated", current);
    } catch (error) {
      console.error("Error updating room settings:", error);
    }
  });
};

module.exports = { updateRoomSettings, cleanSettings };
