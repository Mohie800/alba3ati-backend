const { test } = require("node:test");
const assert = require("node:assert");
const { sweepEndedVoice } = require("../api/game/voiceSweep");

const fakeSvc = (rooms, { failOn } = {}) => {
  const calls = [];
  return {
    calls,
    listRooms: async () => Object.keys(rooms).map((name) => ({ name })),
    listParticipants: async (name) => {
      if (name === failOn) throw new Error("gone");
      return rooms[name].map((identity) => ({ identity }));
    },
    removeParticipant: async (name, identity) => calls.push(`${name}/${identity}`),
  };
};

test("only players in ended rooms are removed, moderators stay", async () => {
  const svc = fakeSvc({
    "alba3ati-ended": ["p1", "admin-monitor-1"],
    "alba3ati-live": ["p2"],
    "alba3ati-unknown": ["p3"],
    "other-ended": ["p4"],
  });
  let asked;
  const now = 1_000_000;
  const removed = await sweepEndedVoice({
    svc,
    now,
    findEnded: async (ids, before) => ((asked = { ids, before }), ["ended"]),
  });
  assert.deepEqual(asked.ids, ["ended", "live", "unknown"]);
  assert.equal(asked.before.getTime(), now - 60_000);
  assert.deepEqual(svc.calls, ["alba3ati-ended/p1"]);
  assert.deepEqual(removed, [{ roomId: "ended", userId: "p1" }]);
});

test("one failing room doesn't stop the others", async () => {
  const svc = fakeSvc({ "alba3ati-a": ["p1"], "alba3ati-b": ["p2"] }, { failOn: "alba3ati-a" });
  await sweepEndedVoice({ svc, findEnded: async (ids) => ids });
  assert.deepEqual(svc.calls, ["alba3ati-b/p2"]);
});
