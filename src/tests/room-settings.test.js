const test = require("node:test");
const assert = require("node:assert/strict");
const Room = require("../api/models/room.model");
const { cleanSettings } = require("../api/game/roomSettings.game");

test("rooms reveal votes unless the host turns it off", () => {
  const room = new Room({ roomId: "r", host: "h" });
  assert.equal(room.toJSON().settings.revealVotes, true);
  assert.equal(Room.hydrate({ roomId: "old", host: "h" }).settings.revealVotes, true);
});

test("only known settings with valid values get through", () => {
  assert.deepEqual(cleanSettings({ revealVotes: false, host: "x", "players.0": 1 }), { revealVotes: false });
  assert.deepEqual(cleanSettings({ revealVotes: "no" }), {});
  assert.deepEqual(cleanSettings(null), {});
  assert.deepEqual(cleanSettings(undefined), {});
});
