// Pressing "leave" while alive in a running الحلة game: a warning, then a growing wait before the next game.
const User = require("../models/user.model");
const { dayOf } = require("./xp.service");

const WAIT_MINUTES = [0, 5, 15, 30]; // 1st, 2nd, 3rd, 4th+ leave of the day (Khartoum)
const waitFor = (leavesBefore) => WAIT_MINUTES[Math.min(leavesBefore, WAIT_MINUTES.length - 1)];

const read = async (userId) => (await User.findById(userId).select("leaveWait").lean())?.leaveWait || {};
const leavesToday = (saved, now) => (saved.day === dayOf(now) ? saved.count || 0 : 0);

/** Minutes the next leave would cost. */
const nextWait = async (userId, now = new Date()) => waitFor(leavesToday(await read(userId), now));

const recordLeave = async (userId, now = new Date()) => {
  const saved = await read(userId);
  const before = leavesToday(saved, now);
  const until = new Date(now.getTime() + waitFor(before) * 60000);
  const leaveWait = { day: dayOf(now), count: before + 1, until: saved.until > until ? saved.until : until };
  await User.updateOne({ _id: userId }, { $set: { leaveWait } });
};

/** Seconds left before they may play again; 0 = free. */
const secondsLeft = async (userId, now = new Date()) => {
  const { until } = await read(userId);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
};

const minutesText = (n) => (n === 1 ? "دقيقة" : n === 2 ? "دقيقتين" : n <= 10 ? `${n}\u00a0دقايق` : `${n}\u00a0دقيقة`);

/** What to tell a player who must still wait, or null. */
const refusal = async (userId, now = new Date()) => {
  const waitSeconds = await secondsLeft(userId, now);
  if (!waitSeconds) return null;
  return {
    message: `طلعت من لعبة قبل ما تنتهي. بتقدر تلعب تاني بعد ${minutesText(Math.ceil(waitSeconds / 60))}.`,
    waitSeconds,
  };
};

module.exports = { WAIT_MINUTES, waitFor, nextWait, recordLeave, secondsLeft, refusal, minutesText };
