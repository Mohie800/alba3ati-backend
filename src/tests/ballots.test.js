const test = require("node:test");
const assert = require("node:assert/strict");
const { ballotsOf } = require("../api/game/claculateVoteResult.game");

const player = (id, status = "alive") => ({ player: { _id: id }, status });

test("lists this round's votes, then living players who skipped or never voted", () => {
  const room = {
    roundNumber: 2,
    players: [player("a"), player("b"), player("c"), player("d"), player("dead", "dead")],
    actionLog: [
      { round: 1, type: "vote", player: "c", target: "dead" },
      { round: 2, type: "ba3atiKill", player: "a", target: "b" },
      { round: 2, type: "vote", player: "a", target: "b" },
      { round: 2, type: "voteSkip", player: "c" },
    ],
  };
  assert.deepEqual(ballotsOf(room), [
    { voter: "a", target: "b" },
    { voter: "b", target: null },
    { voter: "c", target: null },
    { voter: "d", target: null },
  ]);
});

test("a voter who left after voting is still listed, like their counted vote", () => {
  const room = {
    roundNumber: 1,
    players: [player("a", "dead"), player("b")],
    actionLog: [{ round: 1, type: "vote", player: "a", target: "b" }],
  };
  assert.deepEqual(ballotsOf(room), [
    { voter: "a", target: "b" },
    { voter: "b", target: null },
  ]);
});

test("a game without a log lists nobody as voting", () => {
  assert.deepEqual(ballotsOf({ roundNumber: 1, players: [player("a")] }), [{ voter: "a", target: null }]);
});
