const { randomInt } = require("crypto");

const MIN_NAME = 3; // name changes only; same as PLAYER_NAME_MIN in the app
const MAX_NAME = 15; // same as PLAYER_NAME_MAX in the app
// Name parts that mean nothing without the word after them.
const UNFINISHED = /^(عبد|أبو|ابو|أبي|ابي|أم|ام|بن|بنت|آل|abd|abdel|abdul|abdal|abu|al|el|bin|ibn)$/i;

const clean = (name) => (typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "");

// Fits a name in the limit: whole words where possible, else cut without splitting a character.
function shortenName(name) {
  const full = clean(name);
  if (full.length <= MAX_NAME) return full;

  const words = [];
  for (const word of full.split(" ")) {
    if ([...words, word].join(" ").length > MAX_NAME) break;
    words.push(word);
  }
  while (words.length && UNFINISHED.test(words[words.length - 1])) words.pop();
  if (words.length) return words.join(" ");

  let cut = "";
  for (const { segment } of new Intl.Segmenter().segment(full)) {
    if (cut.length + segment.length > MAX_NAME) break;
    cut += segment;
  }
  return cut.trim();
}

// False for emoji-only names. Keycap emojis (1️⃣) contain a plain digit, so they go first.
const hasLetters = (name) => /[\p{L}\p{N}]/u.test(clean(name).replace(/[0-9]\uFE0F?\u20E3/g, ""));

// No usable name from Google or Apple: "لاعب 482".
const accountName = (name) => {
  const short = shortenName(name);
  return hasLetters(short) ? short : `لاعب ${randomInt(100, 1000)}`;
};

module.exports = { MIN_NAME, MAX_NAME, shortenName, hasLetters, accountName };
