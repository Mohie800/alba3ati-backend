const { AccessToken, RoomServiceClient } = require("livekit-server-sdk");
const config = require("../../config/config");
const Room = require("../models/room.model");

// LiveKit room names are namespaced as `alba3ati-<roomId>` (see livekit.route.js
// and the mobile client). Strip/add this prefix to map between the two.
const ROOM_PREFIX = "alba3ati-";

// Identity prefix used for moderator listen-in sessions. These are hidden from
// players (see getVoiceToken) and filtered out of the participant lists so one
// moderator never sees another.
const MONITOR_PREFIX = "admin-monitor-";

// TrackSource enum from the LiveKit protocol: MICROPHONE = 2.
const TRACK_SOURCE_MICROPHONE = 2;

function svcClient() {
  return new RoomServiceClient(
    config.livekitUrl,
    config.livekitApiKey,
    config.livekitApiSecret,
  );
}

// protobuf timestamps come back as seconds (number | bigint). Normalise to ms.
function toMillis(seconds) {
  if (!seconds) return null;
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 ? n * 1000 : null;
}

// GET /api/admin/voice/rooms
// Lists every live LiveKit room (game voice channels), enriched with the
// game-room state from Mongo (host, status, phase). Participant mic state is
// derived from published audio tracks — note this reflects "mic on / muted",
// not real-time speaking, which the listener page tracks live over the socket.
// The game roster from Mongo: who is in the game, their role and alive/dead status.
const rosterOf = (game) =>
  game && game.players
    ? game.players.map((p) => ({
        userId: p.player && p.player._id ? p.player._id.toString() : null,
        name: (p.player && p.player.name) || "Unknown",
        roleId: p.roleId || null,
        status: p.status,
        kills: p.kills || 0,
      }))
    : [];

exports.getActiveRooms = async (req, res) => {
  try {
    const svc = svcClient();
    // Games still show when the voice server can't be reached.
    let voiceAvailable = !!(config.livekitApiKey && config.livekitApiSecret);
    const listed = voiceAvailable
      ? await svc.listRooms().catch((err) => {
          console.error("[voice monitor] listRooms failed:", err.message);
          voiceAvailable = false;
          return [];
        })
      : [];
    const lkRooms = listed.filter((r) => r.name.startsWith(ROOM_PREFIX));

    const withParticipants = await Promise.all(
      lkRooms.map(async (r) => {
        let participants = [];
        try {
          participants = await svc.listParticipants(r.name);
        } catch {
          participants = [];
        }
        return { room: r, participants };
      }),
    );

    // Join with game state in one query. Populate player names so the admin
    // monitor can show each player's role and alive/dead status (the roster),
    // not just the voice participants.
    const roomIds = lkRooms.map((r) => r.name.slice(ROOM_PREFIX.length));
    const gameRooms = await Room.find({ roomId: { $in: roomIds } })
      .select("roomId host status gamePhase mode players")
      .populate("players.player", "name")
      .lean();
    const gameById = {};
    gameRooms.forEach((g) => {
      gameById[g.roomId] = g;
    });

    const rooms = withParticipants.map(({ room, participants }) => {
      const roomId = room.name.slice(ROOM_PREFIX.length);
      const game = gameById[roomId];

      const people = participants
        .filter((p) => !p.identity.startsWith(MONITOR_PREFIX))
        .map((p) => {
          const mic = (p.tracks || []).find(
            (t) => t.source === TRACK_SOURCE_MICROPHONE,
          );
          return {
            identity: p.identity,
            name: p.name || p.identity,
            joinedAt: toMillis(p.joinedAt),
            hasMic: !!mic,
            micOn: mic ? !mic.muted : false,
          };
        });

      // The game roster from Mongo — the authoritative list of who is in the
      // game with their role and alive/dead status (includes players who have
      // already left voice, e.g. after being killed).
      const players = rosterOf(game);

      return {
        roomId,
        livekitRoom: room.name,
        createdAt: toMillis(room.creationTime),
        numParticipants: people.length,
        voiceLive: true,
        mode: game ? game.mode || "classic" : null,
        status: game ? game.status : null,
        gamePhase: game ? game.gamePhase : null,
        host: game ? game.host : null,
        playerCount: players.length,
        participants: people,
        players,
      };
    });

    // Lobbies and games with nobody in voice right now (الحلة walks and meetings have no voice).
    const silent = await Room.find({
      roomId: { $nin: roomIds },
      $or: [{ status: "playing" }, { status: "waiting", activePlayers: { $gt: 0 } }],
    })
      .select("roomId host status gamePhase mode players createdAt")
      .populate("players.player", "name")
      .lean();
    for (const g of silent) {
      const players = rosterOf(g);
      rooms.push({
        roomId: g.roomId,
        livekitRoom: null,
        createdAt: g.createdAt ? new Date(g.createdAt).getTime() : null,
        numParticipants: 0,
        voiceLive: false,
        mode: g.mode || "classic",
        status: g.status,
        gamePhase: g.gamePhase,
        host: g.host,
        playerCount: players.length,
        participants: [],
        players,
      });
    }

    // Live voice first, busiest first.
    rooms.sort((a, b) => Number(b.voiceLive) - Number(a.voiceLive) || b.numParticipants - a.numParticipants);

    res.json({ success: true, data: { rooms, count: rooms.length, voiceAvailable } });
  } catch (err) {
    res
      .status(500)
      .json({ success: false, message: "Failed to list voice rooms" });
  }
};

// GET /api/admin/voice/token?roomId=...
// Mints a listen-only, hidden moderator token for the given room. `hidden`
// keeps the moderator out of every participant's view so monitoring does not
// disrupt the game; `canPublish: false` makes it physically impossible to talk.
exports.getVoiceToken = async (req, res) => {
  const { roomId } = req.query;

  if (!roomId) {
    return res
      .status(400)
      .json({ success: false, message: "roomId is required" });
  }

  if (!config.livekitApiKey || !config.livekitApiSecret) {
    return res
      .status(500)
      .json({ success: false, message: "LiveKit is not configured" });
  }

  const adminId = (req.admin && req.admin.id) || "unknown";

  const at = new AccessToken(config.livekitApiKey, config.livekitApiSecret, {
    identity: `${MONITOR_PREFIX}${adminId}`,
    name: "Moderator",
  });

  at.addGrant({
    roomJoin: true,
    room: `${ROOM_PREFIX}${roomId}`,
    canPublish: false,
    canSubscribe: true,
    hidden: true,
  });

  const token = await at.toJwt();

  res.json({
    success: true,
    data: {
      token,
      // Clients connect over WebSocket; derive wss:// from the configured host.
      url: config.livekitUrl.replace(/^http/, "ws"),
      room: `${ROOM_PREFIX}${roomId}`,
    },
  });
};
