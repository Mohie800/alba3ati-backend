// playerId -> the phone they last took a seat from. Memory only; players re-seat after a restart.
const phones = new Map();

const phoneOf = (socket) => {
  const id = socket.handshake?.auth?.deviceId;
  return typeof id === "string" ? id.trim().toLowerCase() : "";
};

function rememberPhone(playerId, socket) {
  const phone = phoneOf(socket);
  if (phone) phones.set(String(playerId), phone);
  else phones.delete(String(playerId));
}

// playerId -> group number, only for players who share a phone with another of `playerIds`.
function sharedPhones(playerIds) {
  const byPhone = new Map();
  for (const id of playerIds.map(String)) {
    const phone = phones.get(id);
    if (phone) byPhone.set(phone, [...(byPhone.get(phone) || []), id]);
  }
  const out = new Map();
  let n = 0;
  for (const ids of byPhone.values()) {
    if (ids.length < 2) continue;
    n++;
    ids.forEach((id) => out.set(id, n));
  }
  return out;
}

module.exports = { rememberPhone, sharedPhones };
