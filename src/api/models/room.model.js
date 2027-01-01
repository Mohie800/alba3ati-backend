const mongoose = require("mongoose");
const { EventEmitter } = require("events");
const { choreProgress } = require("../game/hella/rules.game");
const { fillColors } = require("../game/hella/colors.game");
const RoomSchema = new mongoose.Schema(
  {
    roomId: { type: String, required: true, unique: true },
    host: { type: String, required: true },
    players: [
      {
        player: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        roleId: { type: String || null, default: null },
        dealtRoleId: { type: String, default: null }, // secret, for the game record
        status: { type: String, enum: ["alive", "dead"], default: "alive" },
        night: { type: Number, default: 1 },
        kills: { type: Number, default: 0 },
        target: { type: String || null, default: null },
        playStatus: {
          type: String,
          enum: ["playing", "done"],
          default: "playing",
        },
        color: { type: Number, default: null }, // الحلة robe, see hella/colors.game.js
        leftMidGame: { type: Boolean, default: false },
        leftDead: { type: Boolean, default: false }, // left after dying; secret until the game ends
      },
    ],
    status: {
      type: String,
      enum: ["waiting", "playing", "ended"],
      default: "waiting",
    },
    roundNumber: { type: Number, default: 1 },
    votes: [{ type: String, ref: "User" }],
    activePlayers: { type: Number, default: 0 },
    isPublic: { type: Boolean, default: false },
    isQuickPlay: { type: Boolean, default: false },
    discussionTime: { type: Number, default: 1 },
    votesVisible: { type: Boolean, default: false },
    deadChat: { type: Boolean, default: false },
    // Set by the host in the lobby (roomSettings.game.js); rematches keep them.
    settings: {
      revealVotes: { type: Boolean, default: true }, // hella: show who voted for whom
    },
    gamePhase: { type: String, default: "lobby" },
    mode: { type: String, enum: ["classic", "hella"], default: "classic" },
    // Set when the host picked the mode before creating the room; hellaSetMode then refuses.
    modeLocked: { type: Boolean, default: false },
    // الحلة match state. Positions are never stored (in memory in the sim).
    hella: {
      // Private: who has which chore (Ba3ati get fake ones) and where bodies lie.
      // A short chore has a station; a long one has long (its id), step and readyAt (timed chores).
      chores: [{ _id: false, player: String, station: String, long: String, step: Number, readyAt: Date, done: Boolean, fake: Boolean, excused: Boolean }],
      // Who left since the last meeting; secret, a killed player leaving would give the kill away.
      left: [{ type: String }],
      // Set when the game ends (xp.game.js scoreGame): what each player's XP was for, and نجم الحلة.
      scores: [{ _id: false, player: String, choresDone: Number, goodVotes: Number, finish: Number, win: Number, chores: Number, votes: Number, kills: Number, leftCut: Number, total: Number }],
      star: { type: String, default: null },
      shortGame: { type: Boolean, default: false }, // too short to give XP
      bodies: [{ _id: false, player: String, x: Number, y: Number, zone: String, at: Date }],
      drumUsedBy: [{ type: String }],
      // العمدة's shield: who used theirs, and who is shielded now (both secret: stripped in toJSON).
      shieldUsedBy: [{ type: String }],
      shields: [{ type: String }],
      walkStartedAt: { type: Date, default: null },
      // Content pack this game runs on (0 = built-in placeholder map).
      packVersion: { type: Number, default: 0 },
      // Public header of the current meeting.
      meeting: {
        reason: { type: String, default: null }, // body | drum | dawn | restart
        by: { type: String, default: null },
        found: { type: String, default: null },
        zone: { type: String, default: null },
        victims: [{ type: String }],
      },
    },
    // When the current timed phase ends; null for phases that wait on players.
    phaseEndsAt: { type: Date, default: null },
    gameResult: { type: String, default: null },
    // How the running game was dealt; secret, for the game record.
    deal: {
      by: { type: String },
      at: { type: Date },
      distribution: { type: Map, of: Number },
    },
    // Every accepted night action of the running game; secret, for the game record.
    actionLog: [
      { _id: false, round: Number, type: { type: String }, player: String, target: String, target2: String, at: Date },
    ],
    // Rematches reuse this document; these keep what earlier games in the room did
    gamesCompleted: { type: Number, default: 0 },
    gameHistory: [
      {
        _id: false,
        result: String,
        endedAt: Date,
        playerCount: Number,
        rounds: Number,
      },
    ],
    // Discussion/phase state kept on the room so it survives a restart.
    skipVotes: [{ type: String }],
    mutedPlayers: [{ type: String }],
    roleDeclarations: { type: Map, of: String, default: {} },
    publicRoomReadyNotifiedAt: { type: Date, default: null },

    //actions
    ba3atiTargets: [{ player: { type: String }, target: { type: String } }],
    al3omdaTargets: [{ player: { type: String }, target: { type: String } }],
    damazeenTargets: [{ player: { type: String }, target: { type: String } }],
    damazeenProtection: { type: Boolean, default: false },
    damazeenAttackUsedBy: [{ type: String }],
    damazeenProtectUsedBy: [{ type: String }],
    lastAl3omdaTargets: { type: Map, of: String, default: {} },
    sitAlwada3Targets: [{ player: { type: String }, target: { type: String } }],
    abuJanzeerTargets: [{ player: { type: String }, target: { type: String } }],
    ballahTargets: [{ player: { type: String }, target: { type: String } }],
    ballahAttackUsedBy: [{ type: String }],
    ba3atiKabeerTargets: [
      { player: { type: String }, target: { type: String } },
    ],
    ba3atiKabeerConvertTargets: [
      { player: { type: String }, target: { type: String } },
    ],
    ba3atiKabeerConvertUsedBy: [{ type: String }],
    jenabuTargets: [
      {
        player: { type: String },
        target1: { type: String },
        target2: { type: String },
      },
    ],
    wadAlzalatTargets: [{ player: { type: String }, target: { type: String } }],
    wadAlzalatUsedBy: [{ type: String }],
    rematchAccepted: [{ type: String }],
    rematchQueue: [{ type: String }], // watchers waiting for a rematch seat, in order
    secondRoomIds: [{ type: String }], // signed up for a second room, in order
    secondRoomId: { type: String, default: null }, // the last one opened from here
    spectators: [
      {
        user: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        joinedAt: { type: Date, default: Date.now },
      },
    ],
  },
  { timestamps: true },
);

RoomSchema.index({ status: 1, isPublic: 1 });
RoomSchema.index({ isQuickPlay: 1, status: 1 });
// Stale-room cleanup: { status: $in, activePlayers: 0, updatedAt: $lt }
// runs every 5 min in socket.io.js. Status prefix + updatedAt range filter.
RoomSchema.index({ status: 1, updatedAt: -1 });
// "home" event DB fallback + per-user room lookup:
// Room.findOne({ status: $in, "players.player": playerId })
// "players.player" is multikey; status is scalar — safe compound.
// roomId already has a unique index from `unique: true`, so it's not re-declared here.
RoomSchema.index({ "players.player": 1, status: 1 });

// Entries whose User was deleted populate to null; clients would crash on them.
RoomSchema.set("toJSON", {
  transform(doc, ret) {
    if (Array.isArray(ret.players)) ret.players = ret.players.filter((p) => p.player);
    (ret.players || []).forEach((p) => {
      delete p.dealtRoleId;
      delete p.leftDead;
    });
    delete ret.deal;
    delete ret.actionLog;
    if (ret.hella) {
      const { chores, bodies, shields, shieldUsedBy, left, ...pub } = ret.hella;
      ret.hella = { ...pub, progress: choreProgress(chores) };
    }
    return ret;
  },
});

// Emits ("statusChanged", roomId, status) after any save that changes status.
const roomEvents = new EventEmitter();
RoomSchema.pre("save", function () {
  this.$locals.statusChanged = this.isNew || this.isModified("status");
});
RoomSchema.pre("save", function () {
  return fillColors(this);
});
RoomSchema.post("save", function (doc) {
  if (doc.$locals.statusChanged) {
    roomEvents.emit("statusChanged", doc.roomId, doc.status);
  }
});

module.exports = mongoose.model("Room", RoomSchema);
module.exports.roomEvents = roomEvents;
