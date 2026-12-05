import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { validateName } from "../supabase/functions/_shared/names.js";
import { gameSlugFromPath, inspectConfig, keyLooksLikeServiceRole } from "../shared/safe-config.js";

const allowed = ["Muzammil", "Haris", "Ahmed", "Aisha", "Sara", "Omar", "Ali", "Noah", "Emma", "Liam", "Olivia", "Cassandra", "Bass", "Glass", "Essex", "Nazir", "Anne-Marie", "O'Neil", "Bo", "José", "Player2", "Scunthorpe", "class"];
const blocked = ["A", "  ", "ass", "Ass", "poop", "admin", "f u c k", "f-u-c-k", "sh1t", "shit", "nigger", "<script>", "Ann--Marie", "-Bo"];

test("allows kind names, including ones that merely contain fragments", () => {
  for (const name of allowed) {
    const result = validateName(name);
    assert.equal(result.ok, true, name + " " + (result.error || ""));
  }
});

test("blocks short, rude, and unsafe names", () => {
  for (const name of blocked) {
    assert.equal(validateName(name).ok, false, name);
  }
  assert.equal(validateName("Muzammil").key, validateName("muzammil").key);
  assert.equal(validateName("Muzammil").name, "Muzammil");
});

test("names files used by the site and the edge functions stay identical", () => {
  const site = fs.readFileSync(new URL("../shared/names.js", import.meta.url), "utf8");
  const edge = fs.readFileSync(new URL("../supabase/functions/_shared/names.js", import.meta.url), "utf8");
  assert.equal(site, edge);
});

test("public config accepts a publishable key and rejects secret keys", () => {
  const blank = inspectConfig({ supabaseUrl: "", supabaseAnonKey: "", turnstileSiteKey: "" });
  assert.equal(blank.mode, "local");
  assert.equal(blank.reads, "local");
  const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url");
  const secret = header + "." + payload + ".sig";
  assert.equal(keyLooksLikeServiceRole(secret), true);
  assert.equal(keyLooksLikeServiceRole("sb_secret_example"), true);
  assert.equal(keyLooksLikeServiceRole("sb_publishable_example"), false);
  const unsafe = inspectConfig({
    supabaseUrl: "https://abc.supabase.co",
    supabaseAnonKey: "sb_secret_example",
    turnstileSiteKey: "site-key"
  });
  assert.equal(unsafe.mode, "local");
  assert.equal(unsafe.reads, "local");
  assert.equal(unsafe.reason, "service_role");
  const jwtUnsafe = inspectConfig({
    supabaseUrl: "https://abc.supabase.co",
    supabaseAnonKey: secret,
    turnstileSiteKey: "site-key"
  });
  assert.equal(jwtUnsafe.reason, "service_role");
  const readsOnly = inspectConfig({
    supabaseUrl: "https://eoyhdgcarmxnqecarsgy.supabase.co",
    supabaseAnonKey: "sb_publishable_example",
    turnstileSiteKey: ""
  });
  assert.equal(readsOnly.mode, "local");
  assert.equal(readsOnly.reads, "cloud");
  assert.equal(readsOnly.reason, "turnstile");
  const ready = inspectConfig({
    supabaseUrl: "https://abc.supabase.co",
    supabaseAnonKey: "sb_publishable_example",
    turnstileSiteKey: "site-key"
  });
  assert.equal(ready.mode, "cloud");
  assert.equal(ready.reads, "cloud");
});

test("game slug comes from the games folder", () => {
  assert.equal(gameSlugFromPath("/fun-games/games/math-land/"), "math-land");
  assert.equal(gameSlugFromPath("/fun-games/games/math-land/index.html"), "math-land");
  assert.equal(gameSlugFromPath("/template/game/index.html"), "");
});
