const crypto = require("crypto");

// The /hella socket runs inside the app's WebView and can't reuse the main
// socket's identity, so the main socket hands out single-use tickets.
const TICKET_TTL_MS = 60 * 1000;
const tickets = new Map(); // ticket -> { userId, roomId, name, spectator, expiresAt }

function sweep(now) {
  for (const [t, v] of tickets) if (v.expiresAt <= now) tickets.delete(t);
}

function issueTicket({ userId, roomId, name, spectator = false }, now = Date.now()) {
  sweep(now);
  const ticket = crypto.randomBytes(24).toString("hex");
  tickets.set(ticket, { userId: String(userId), roomId, name, spectator: !!spectator, expiresAt: now + TICKET_TTL_MS });
  return ticket;
}

/** Returns the ticket's identity and burns it, or null if unknown, used or expired. */
function consumeTicket(ticket, now = Date.now()) {
  if (typeof ticket !== "string") return null;
  const v = tickets.get(ticket);
  if (!v) return null;
  tickets.delete(ticket);
  if (v.expiresAt <= now) return null;
  return { userId: v.userId, roomId: v.roomId, name: v.name, spectator: v.spectator };
}

module.exports = { issueTicket, consumeTicket, TICKET_TTL_MS };
