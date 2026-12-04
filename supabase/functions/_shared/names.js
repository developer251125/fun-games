/**
 * Player name rules shared by the browser and the Edge Functions.
 * Names are 2–16 characters, start with a letter, and may include
 * letters, numbers, spaces, apostrophes, and hyphens.
 */

const LIMITS = { min: 2, max: 16 };

const RESERVED = new Set([
  "admin",
  "administrator",
  "moderator",
  "system",
  "support",
  "official"
]);

/** Whole-name or whole-token matches. Short words stay here to avoid "class" / "bass". */
const EXACT_BAD = new Set([
  "ass",
  "asses",
  "cum",
  "sex",
  "hell",
  "damn",
  "dammit",
  "dick",
  "dicks",
  "poo",
  "pee",
  "poop",
  "poopy",
  "crap",
  "piss",
  "tits",
  "tit",
  "boob",
  "boobs",
  "cock",
  "cocks",
  "fag",
  "fags",
  "nude",
  "nudes",
  "xxx",
  "nazi",
  "spic",
  "kike",
  "chink"
]);

/** Blocked when found inside the squashed name, unless the whole name is innocent. */
const CONTAINS_BAD = [
  "fuck",
  "shit",
  "bitch",
  "whore",
  "nigger",
  "nigga",
  "faggot",
  "retard",
  "bastard",
  "wanker",
  "asshole",
  "dickhead",
  "bullshit",
  "motherfucker",
  "pussy",
  "jizz",
  "dildo",
  "rapist",
  "hitler",
  "penis",
  "vagina",
  "blowjob",
  "handjob",
  "slut",
  "porn",
  "cunt"
];

/** Real words that contain a blocked fragment and should still be allowed. */
const INNOCENT = new Set([
  "scunthorpe",
  "cassandra",
  "assistant",
  "class",
  "bass",
  "pass",
  "glass",
  "compass",
  "cocktail",
  "essex",
  "hello",
  "shell",
  "document",
  "nazir"
]);

const LEET = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  "$": "s",
  "!": "i"
};

function leetFold(value) {
  let out = "";
  for (const ch of value) out += LEET[ch] || ch;
  return out;
}

function collapseRepeats(value) {
  return value.replace(/(.)\1+/gu, "$1");
}

function squash(value) {
  return value.toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, "");
}

function isBad(name) {
  const lower = name.toLocaleLowerCase("en-US");
  const tokens = lower.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const forms = new Set();
  const seeds = [squash(lower), ...tokens];
  for (const seed of seeds) {
    const folded = leetFold(seed);
    forms.add(seed);
    forms.add(folded);
    forms.add(collapseRepeats(folded));
  }

  for (const form of forms) {
    if (!form || INNOCENT.has(form)) continue;
    if (EXACT_BAD.has(form) || RESERVED.has(form) || CONTAINS_BAD.includes(form)) return true;
    for (const word of CONTAINS_BAD) {
      if (form.includes(word) && !INNOCENT.has(form)) return true;
    }
  }
  return false;
}

export function validateName(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Type a name to play." };
  }
  let name = raw.normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  if (name.length < LIMITS.min || name.length > LIMITS.max) {
    return { ok: false, error: "Names need 2 to 16 characters." };
  }
  if (!/^[\p{L}][\p{L}\p{N} '’-]*[\p{L}\p{N}]$/u.test(name)) {
    return { ok: false, error: "Use letters. Numbers, spaces, and a hyphen are okay." };
  }
  if (/['’-]{2,}/.test(name)) {
    return { ok: false, error: "Use letters. Numbers, spaces, and a hyphen are okay." };
  }
  if (isBad(name)) {
    return { ok: false, error: "Please pick a kind name. That one is not allowed." };
  }
  return { ok: true, name, key: name.toLocaleLowerCase("en-US") };
}

export function normalizeRecoveryCode(raw) {
  return String(raw || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export { LIMITS };
