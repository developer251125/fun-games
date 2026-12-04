import assert from "node:assert/strict";
import test from "node:test";
import { handleClaimRequest, handleRecoverRequest, handleSubmitRequest } from "../supabase/functions/_shared/handlers.mjs";
import { applyRateLimit } from "../supabase/functions/_shared/rate.js";
import { createMemoryDeps } from "./memory-deps.mjs";

async function post(handler, deps, body, ip = "203.0.113.8") {
  const response = await handler(new Request("https://example.test/fn", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": ip, Origin: "https://developer251125.github.io" },
    body: JSON.stringify(body)
  }), deps);
  return { status: response.status, json: await response.json(), headers: response.headers };
}

test("rate limit window allows the cap, then resets", () => {
  const store = new Map();
  const start = 1_000_000;
  assert.equal(applyRateLimit(store, "bucket", 2, 10, start).allowed, true);
  assert.equal(applyRateLimit(store, "bucket", 2, 10, start + 1000).allowed, true);
  const blocked = applyRateLimit(store, "bucket", 2, 10, start + 2000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec > 0);
  assert.equal(applyRateLimit(store, "bucket", 2, 10, start + 10000).allowed, true);
});

test("claim stores only hashes and shows the recovery code once", async () => {
  const deps = createMemoryDeps();
  const claimed = await post(handleClaimRequest, deps, { name: "Muzammil", turnstileToken: "ok-turnstile" });
  assert.equal(claimed.status, 200);
  assert.equal(claimed.json.name, "Muzammil");
  assert.match(claimed.json.recoveryCode, /^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.ok(claimed.json.playerToken.length >= 20);
  const stored = deps.players[0];
  assert.equal(stored.token_hash, await deps.hash("token:" + claimed.json.playerToken));
  assert.equal(JSON.stringify(stored).includes(claimed.json.playerToken), false);
  assert.equal(JSON.stringify(stored).includes(claimed.json.recoveryCode), false);
  const again = await post(handleClaimRequest, deps, {
    name: "muzammil",
    turnstileToken: "ok-turnstile",
    playerToken: claimed.json.playerToken
  });
  assert.equal(again.json.alreadyYours, true);
  assert.equal(again.json.recoveryCode, undefined);
  const taken = await post(handleClaimRequest, deps, { name: "Muzammil", turnstileToken: "ok-turnstile" });
  assert.equal(taken.status, 409);
  assert.equal(taken.json.error, "name_taken");
});

test("bad names and failed checks do not create a player", async () => {
  const deps = createMemoryDeps();
  const rude = await post(handleClaimRequest, deps, { name: "poop", turnstileToken: "ok-turnstile" });
  assert.equal(rude.status, 400);
  const bot = await post(handleClaimRequest, deps, { name: "Haris", turnstileToken: "not-a-real-token" });
  assert.equal(bot.status, 403);
  assert.equal(deps.players.length, 0);
});

test("recovery rotates the device token and the old one stops working", async () => {
  const deps = createMemoryDeps();
  const claimed = await post(handleClaimRequest, deps, { name: "Haris", turnstileToken: "ok-turnstile" });
  const recovered = await post(handleRecoverRequest, deps, {
    name: "haris",
    recoveryCode: claimed.json.recoveryCode,
    turnstileToken: "ok-turnstile"
  });
  assert.equal(recovered.status, 200);
  assert.notEqual(recovered.json.playerToken, claimed.json.playerToken);
  const oldScore = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land",
    score: 20,
    playerToken: claimed.json.playerToken,
    turnstileToken: "ok-turnstile"
  });
  assert.equal(oldScore.status, 401);
  const newScore = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land",
    score: 20,
    playerToken: recovered.json.playerToken,
    turnstileToken: "ok-turnstile"
  });
  assert.equal(newScore.status, 200);
  assert.equal(newScore.json.score, 20);
  const mismatch = await post(handleRecoverRequest, deps, {
    name: "Nobody",
    recoveryCode: "ABCD-EFGH",
    turnstileToken: "ok-turnstile"
  });
  const wrong = await post(handleRecoverRequest, deps, {
    name: "Haris",
    recoveryCode: "ZZZZ-ZZZZ",
    turnstileToken: "ok-turnstile"
  });
  assert.equal(mismatch.json.message, wrong.json.message);
});

test("scores keep the best, honor the cap, and wait between saves", async () => {
  const deps = createMemoryDeps();
  const claimed = await post(handleClaimRequest, deps, { name: "Aisha", turnstileToken: "ok-turnstile" });
  const token = claimed.json.playerToken;
  const high = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land", score: 180, playerToken: token, turnstileToken: "ok-turnstile"
  });
  assert.equal(high.json.improved, true);
  const tooSoon = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land", score: 180, playerToken: token, turnstileToken: "ok-turnstile"
  });
  assert.equal(tooSoon.status, 429);
  deps.setNow(deps.now() + 4000);
  const lower = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land", score: 40, playerToken: token, turnstileToken: "ok-turnstile"
  });
  assert.equal(lower.json.improved, false);
  assert.equal(lower.json.score, 180);
  const cheat = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land", score: 201, playerToken: token, turnstileToken: "ok-turnstile"
  });
  assert.equal(cheat.status, 400);
  assert.equal(cheat.json.error, "score_cap");
  const unknown = await post(handleSubmitRequest, deps, {
    gameSlug: "not-a-game", score: 1, playerToken: token, turnstileToken: "ok-turnstile"
  });
  assert.equal(unknown.status, 400);
  assert.equal(deps.scores[0].score, 180);
});

test("claim bursts from one address are slowed down", async () => {
  const deps = createMemoryDeps();
  let last = null;
  for (let i = 1; i <= 21; i += 1) {
    last = await post(handleClaimRequest, deps, { name: "Kid" + i, turnstileToken: "ok-turnstile" });
  }
  assert.equal(last.status, 429);
  assert.equal(deps.players.length, 20);
});

test("preflight allows the GitHub Pages origin", async () => {
  const response = await handleClaimRequest(new Request("https://example.test/fn", {
    method: "OPTIONS",
    headers: { Origin: "https://developer251125.github.io" }
  }), createMemoryDeps());
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://developer251125.github.io");
});
