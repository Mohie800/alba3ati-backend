const Room = require("../models/room.model");
const AppSettings = require("../models/appSettings.model");
const Notification = require("../models/notification.model");
const { sendPushNotification } = require("./pushNotification.service");

const TYPE = "game_forming";

const khartoumHour = () =>
  Number(
    new Date().toLocaleString("en-US", {
      timeZone: "Africa/Khartoum",
      hour: "2-digit",
      hour12: false,
    }),
  ) % 24;

// fromHour..toHour in Khartoum time; toHour 24 = midnight, from > to wraps past midnight.
const inWindow = (hour, from, to) =>
  from === to || (from < to ? hour >= from && hour < to : hour >= from || hour < to);

let lastSentAt = 0;

// Push "a game is starting" once per public room when it reaches the admin's player threshold.
async function maybeNotifyGameForming(room) {
  try {
    if (!room || !room.isPublic || room.isQuickPlay || room.mode === "hella" || room.status !== "waiting") return;
    if (room.publicRoomReadyNotifiedAt) return;

    const settings = await AppSettings.getSettings();
    const cfg = settings.publicRoomPush || {};
    if (!cfg.enabled) return;
    if (room.players.length < (cfg.minPlayers || 3)) return;
    if (!inWindow(khartoumHour(), cfg.fromHour ?? 12, cfg.toHour ?? 24)) return;

    const cooldownMs = (cfg.cooldownMinutes ?? 60) * 60 * 1000;
    if (Date.now() - lastSentAt < cooldownMs) return;
    const recent = await Notification.exists({
      type: TYPE,
      sentAt: { $gt: new Date(Date.now() - cooldownMs) },
    });
    if (recent) return;

    // Claim the room so concurrent joins send at most one push.
    const claimed = await Room.updateOne(
      { _id: room._id, publicRoomReadyNotifiedAt: null, status: "waiting", isPublic: true },
      { $set: { publicRoomReadyNotifiedAt: new Date() } },
    );
    if (claimed.modifiedCount !== 1) return;
    lastSentAt = Date.now();

    // Anyone already in a live room is playing; don't pull them out.
    const busy = await Room.distinct("players.player", {
      status: { $in: ["waiting", "playing"] },
    });
    const filter = {
      _id: { $nin: busy },
      "notificationPreferences.publicRooms": { $ne: false },
    };
    if (cfg.audience === "new") filter["stats.gamesPlayed"] = { $in: [0, null] };

    const count = room.players.length;
    await sendPushNotification({
      title: "في لعبة بتبدأ هسه! 🎭",
      body: `${count} لاعبين منتظرين في غرفة عامة، ادخل والعب معاهم`,
      data: { type: TYPE, screen: "room", roomId: room.roomId },
      userFilter: filter,
      audience: { auto: TYPE, roomId: room.roomId, players: count, target: cfg.audience || "all" },
      type: TYPE,
    });
  } catch (err) {
    console.error("[gameFormingPush] error:", err);
  }
}

module.exports = { maybeNotifyGameForming, GAME_FORMING_TYPE: TYPE };
