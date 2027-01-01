const test = require("node:test");
const assert = require("node:assert/strict");
const { scriptedPlayers } = require("../api/services/scriptGuard.service");

const start = new Date("2026-12-31T11:00:00Z");
const ids = Array.from({ length: 20 }, (_, i) => `64b0000000000000000000${String(i + 10)}`);
const room = (n, actors) => ({
  deal: { at: start },
  players: ids.slice(0, n).map((player) => ({ player })),
  actionLog: ids.slice(0, actors).map((player) => ({ player, type: "vote" })),
});
const after = (s) => new Date(start.getTime() + s * 1000);

test("an 8-second match freezes everyone who acted", () => {
  assert.equal(scriptedPlayers(room(20, 20), after(8.5), "night").length, 20);
  assert.equal(scriptedPlayers(room(5, 5), after(17), "vote").length, 5);
});

test("the shortest real matches are left alone", () => {
  assert.deepEqual(scriptedPlayers(room(5, 5), after(53.6), "vote"), []);
  assert.deepEqual(scriptedPlayers(room(5, 5), after(25), "vote"), []);
});

test("a match that ends because people left is not a script", () => {
  assert.deepEqual(scriptedPlayers(room(5, 5), after(5), "left"), []);
  assert.deepEqual(scriptedPlayers(room(5, 3), after(5), "vote"), []);
  assert.deepEqual(scriptedPlayers({ ...room(5, 5), deal: null }, after(5), "vote"), []);
});

test("someone who did nothing is not frozen with the others", () => {
  assert.equal(scriptedPlayers(room(6, 5), after(9), "vote").includes(ids[5]), false);
});
