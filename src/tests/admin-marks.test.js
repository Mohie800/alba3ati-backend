const test = require("node:test");
const assert = require("node:assert/strict");
const { updateTime, newestUpdate, errorStates } = require("../api/services/adminMarks.service");

const idAt = (iso) => {
  const h = new Date(iso).getTime().toString(16).padStart(12, "0");
  return `${h.slice(0, 8)}-${h.slice(8)}-7abc-8def-0123456789ab`;
};

test("the publish time is read from the update id", () => {
  assert.equal(updateTime(idAt("2026-12-21T10:00:00Z")).toISOString(), "2026-12-21T10:00:00.000Z");
  assert.equal(updateTime("embedded"), null);
  assert.equal(updateTime("0b9f3c1e-1111-4abc-8def-0123456789ab"), null);
  assert.equal(updateTime(null), null);
  const ids = [idAt("2026-12-01T00:00:00Z"), null, "embedded", idAt("2026-12-26T00:00:00Z")];
  assert.equal(newestUpdate(ids).toISOString(), "2026-12-26T00:00:00.000Z");
  assert.equal(newestUpdate(["embedded", null]), null);
});

test("a fixed error comes back only from a release that didn't have it before", () => {
  const marks = [
    { key: "a", status: "fixed", releases: ["old"] },
    { key: "b", status: "fixed", releases: ["old"] },
    { key: "c", status: "ignored" },
  ];
  const after = new Map([["a", ["old"]], ["b", ["old", "new"]], ["c", ["new"]]]);
  assert.deepEqual([...errorStates(marks, after)], [["a", "fixed"], ["b", "back"], ["c", "ignored"]]);
});
