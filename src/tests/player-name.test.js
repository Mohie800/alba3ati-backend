const { test } = require("node:test");
const assert = require("node:assert");
const { MAX_NAME, shortenName, hasLetters, accountName } = require("../utils/playerName");

test("short names are kept, spaces tidied", () => {
  assert.equal(shortenName("  محمد   علي "), "محمد علي");
  assert.equal(shortenName("a".repeat(MAX_NAME)), "a".repeat(MAX_NAME));
});

test("long names keep the whole words that fit", () => {
  assert.equal(shortenName("Mohammed Ahmed Osman Ali"), "Mohammed Ahmed");
  assert.equal(shortenName("مصطفى عبد الرحمن محمد"), "مصطفى");
  assert.equal(shortenName("Khalid Abdul Rahman Osman"), "Khalid");
});

test("one long word is cut, never through an emoji", () => {
  assert.equal(shortenName("x".repeat(40)), "x".repeat(MAX_NAME));
  assert.equal(shortenName("x".repeat(14) + "👨‍👩‍👧"), "x".repeat(14));
});

test("emoji-only names have no letters", () => {
  for (const n of ["😀😀😀", "👨‍👩‍👧", "🇸🇩🇸🇩", "❤️ ❤️", "1️⃣2️⃣3️⃣", "...", ""]) assert.equal(hasLetters(n), false, n);
  for (const n of ["محمد", "Ali 😀", "😀م", "123", "٣٣٣"]) assert.equal(hasLetters(n), true, n);
  assert.match(accountName("😀😀😀"), /^لاعب [1-9]\d\d$/);
});

test("an account with no usable name gets a numbered one", () => {
  for (const n of [undefined, null, "", "   ", 5]) assert.match(accountName(n), /^لاعب [1-9]\d\d$/);
  assert.ok(new Set(Array.from({ length: 50 }, () => accountName(""))).size > 10);
  assert.equal(accountName("محمد"), "محمد");
});
