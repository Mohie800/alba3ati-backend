const mongoose = require("mongoose");

// One finished game. Rooms are reused by rematches, so roles and outcomes are kept here for good.
const gameRecordSchema = new mongoose.Schema({
  roomId: { type: String, required: true },
  gameNumber: { type: Number, required: true }, // the room's gamesCompleted when it ended
  mode: { type: String, enum: ["classic", "hella"], default: "classic" },
  isPublic: { type: Boolean, default: false },
  isQuickPlay: { type: Boolean, default: false },
  dealtBy: { type: String, default: null }, // host when the roles were dealt
  distribution: { type: Map, of: Number, default: undefined }, // roleId -> count the host asked for
  result: { type: String, required: true },
  rounds: { type: Number, default: 1 },
  startedAt: { type: Date, default: null },
  endedAt: { type: Date, required: true },
  players: [
    {
      _id: false,
      user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      dealtRoleId: { type: String, default: null },
      roleId: { type: String, default: null }, // at the end: a converted player differs from dealtRoleId
      outcome: { type: String, enum: ["win", "loss", "draw"] },
      status: { type: String, enum: ["alive", "dead"] },
      kills: { type: Number, default: 0 },
      leftMidGame: { type: Boolean, default: false },
    },
  ],
  // Accepted night actions in order (engine action types; hella: hellaKill, hellaShield, hellaKillBlocked).
  actions: [
    {
      _id: false,
      round: Number,
      type: { type: String },
      player: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      target: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      target2: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
      at: Date,
    },
  ],
});

gameRecordSchema.index({ roomId: 1, gameNumber: 1 }, { unique: true });
gameRecordSchema.index({ "players.user": 1, endedAt: -1 });
gameRecordSchema.index({ endedAt: -1 });

module.exports = mongoose.model("GameRecord", gameRecordSchema);
