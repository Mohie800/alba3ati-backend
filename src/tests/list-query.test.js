const test = require("node:test");
const assert = require("node:assert");
const { dateRange, roomRegex } = require("../utils/listQuery");

test("a plain day is a Khartoum day, end included", () => {
  const r = dateRange("2026-12-25", "2026-12-25");
  assert.equal(r.$gte.toISOString(), "2026-12-24T22:00:00.000Z");
  assert.equal(r.$lt.toISOString(), "2026-12-25T22:00:00.000Z");
});

test("a full time is used as it is", () => {
  const r = dateRange("2026-12-24T21:00:00.000Z", "2026-12-24T21:00:00.000Z");
  assert.equal(r.$gte.toISOString(), "2026-12-24T21:00:00.000Z");
  assert.equal(r.$lt.toISOString(), "2026-12-25T21:00:00.000Z");
  assert.equal(dateRange("x", ""), null);
});

test("room search matches the start of the code", () => {
  const rx = new RegExp(roomRegex(" Ab(1 ").$regex);
  assert.ok(rx.test("ab(12"));
  assert.ok(!rx.test("xab(12"));
});
