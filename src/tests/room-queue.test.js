const test = require("node:test");
const assert = require("node:assert/strict");
const { inRoomQueue } = require("../api/game/roomQueue");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test("room changes of one socket never overlap and keep their order", async () => {
  const socket = {};
  const log = [];
  const op = (name, ms) =>
    inRoomQueue(socket, async () => {
      log.push(`${name}>`);
      await wait(ms);
      log.push(`<${name}`);
    });
  await Promise.all([op("a", 15), op("b", 1), op("c", 5)]);
  assert.deepEqual(log, ["a>", "<a", "b>", "<b", "c>", "<c"]);
});

test("a failed change doesn't block the next one", async (t) => {
  t.mock.method(console, "error", () => {});
  const socket = {};
  inRoomQueue(socket, async () => {
    throw new Error("boom");
  });
  let ran = false;
  await inRoomQueue(socket, () => {
    ran = true;
  });
  assert.ok(ran);
});
