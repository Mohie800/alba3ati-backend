// Friend requests: what each side sees, and two people adding each other at once. Needs TEST_MONGO_URI.
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const uri = process.env.TEST_MONGO_URI;
const skip = uri ? false : "TEST_MONGO_URI not set";

test("friend requests", { skip }, async (t) => {
  assert.match(uri, /test/i, "refusing to run on a non-test database");
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const User = require("../api/models/user.model");
  const Friendship = require("../api/models/friendship.model");
  const fr = require("../api/services/friendship.service");
  await Friendship.init();
  t.after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  const events = [];
  const pending = {};
  fr.setEmitToUser((to, name, data) => {
    events.push(`${to}:${name}`);
    if (name === "pendingRequestCount") pending[to] = data.count;
  });
  let n = 0;
  const pair = async () => {
    events.length = 0;
    const made = [];
    for (let i = 0; i < 2; i++) made.push(await User.create({ name: `P${++n}`, deviceId: `friends-${n}-${Date.now()}` }));
    return made.map((u) => u._id.toString());
  };
  const seen = async (a, b) => [(await fr.getBatchStatus(a, [b]))[b], (await fr.getBatchStatus(b, [a]))[a]];
  const counts = async (...ids) => Promise.all(ids.map(async (id) => (await User.findById(id)).friendCount || 0));
  const requests = (events_) => events_.filter((e) => e.endsWith("friendRequestReceived")).length;

  await t.test("an unanswered request waits for both, and asking again sends nothing new", async () => {
    const [a, b] = await pair();
    await fr.sendRequest(a, b);
    assert.deepEqual(await seen(a, b), ["pending_sent", "pending_received"]);
    assert.deepEqual(await fr.sendRequest(a, b), { sent: true });
    assert.equal(requests(events), 1);
    assert.equal(await Friendship.countDocuments({ requester: a }), 1);
  });

  await t.test("the other side tapping add accepts the waiting request", async () => {
    const [a, b] = await pair();
    await fr.sendRequest(a, b);
    assert.deepEqual(await fr.sendRequest(b, a), { autoAccepted: true });
    assert.deepEqual(await seen(a, b), ["accepted", "accepted"]);
    assert.deepEqual(await counts(a, b), [1, 1]);
    assert.ok(events.includes(`${a}:friendRequestAccepted`));
  });

  await t.test("both tapping at once become friends, once", async () => {
    for (let i = 0; i < 10; i++) {
      const [a, b] = await pair();
      const res = await Promise.all([fr.sendRequest(a, b), fr.sendRequest(b, a)]);
      assert.equal(res.filter((r) => r.autoAccepted).length, 1);
      assert.deepEqual(await seen(a, b), ["accepted", "accepted"]);
      assert.deepEqual(await counts(a, b), [1, 1]);
      assert.equal(await Friendship.countDocuments({ $or: [{ requester: a }, { requester: b }] }), 1);
    }
  });

  await t.test("accepting twice, or after they became friends, counts once", async () => {
    const [a, b] = await pair();
    await fr.sendRequest(a, b);
    await Promise.all([fr.acceptRequest(b, a), fr.acceptRequest(b, a), fr.sendRequest(b, a)]);
    assert.deepEqual(await counts(a, b), [1, 1]);
  });

  await t.test("an old double request shows accept to both and clears on accept", async () => {
    const [a, b] = await pair();
    await Friendship.create([{ requester: a, recipient: b }, { requester: b, recipient: a }]);
    assert.deepEqual(await seen(a, b), ["pending_received", "pending_received"]);
    await fr.acceptRequest(a, b);
    assert.deepEqual(await seen(a, b), ["accepted", "accepted"]);
    assert.equal((await fr.getIncomingRequests(b)).length, 0);
  });

  await t.test("a request taken back leaves the other side's count", async () => {
    const [a, b] = await pair();
    await fr.sendRequest(a, b);
    assert.equal(pending[b], 1);
    await fr.cancelRequest(a, b);
    assert.equal(pending[b], 0);
    await assert.rejects(fr.acceptRequest(b, a));
  });

  await t.test("a declined request can be sent again; a blocked one can't", async () => {
    const [a, b] = await pair();
    await fr.sendRequest(a, b);
    await fr.declineRequest(b, a);
    assert.deepEqual(await seen(a, b), ["none", "none"]);
    await fr.sendRequest(a, b);
    await fr.blockPlayer(b, a);
    await assert.rejects(fr.sendRequest(a, b));
  });
});
