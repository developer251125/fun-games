import assert from "node:assert/strict";
import test from "node:test";
import { apiKeyHeaders } from "../shared/safe-config.js";
import { createFunGames, STORAGE_KEY } from "../shared/scores.js";
import { handleClaimRequest, handleSubmitRequest } from "../supabase/functions/_shared/handlers.mjs";
import { createMemoryDeps } from "./memory-deps.mjs";

function memoryStorage() {
  const map = new Map();
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); }
  };
}

test("without cloud settings, scores stay on this device and keep the best", async () => {
  const storage = memoryStorage();
  let called = false;
  const games = createFunGames({
    localStorage: storage,
    config: { supabaseUrl: "", supabaseAnonKey: "", turnstileSiteKey: "" },
    fetch: async () => { called = true; throw new Error("offline"); }
  });
  storage.setItem(STORAGE_KEY, JSON.stringify({
    v: 1,
    player: { name: "Muzammil", key: "muzammil", token: null, mode: "local" },
    localNames: { muzammil: "Muzammil" },
    localScores: {}
  }));
  const first = await games.saveScore("math-land", 80);
  const second = await games.saveScore("math-land", 40);
  const third = await games.saveScore("math-land", 120);
  assert.equal(called, false);
  assert.equal(first.stored, "local");
  assert.equal(second.score, 80);
  assert.equal(second.improved, false);
  assert.equal(third.score, 120);
  const board = await games.getTopScores("math-land", 10);
  assert.equal(board.source, "local");
  assert.equal(board.scores[0].name, "Muzammil");
  assert.equal(board.scores[0].score, 120);
  const host = { innerHTML: "" };
  await games.mountLeaderboard(host, "math-land", 5);
  assert.match(host.innerHTML, /Muzammil/);
  assert.match(host.innerHTML, /120/);
  const skipped = await createFunGames({ localStorage: memoryStorage(), config: {} }).saveScore("math-land", 5);
  assert.equal(skipped.stored, "skipped");
});

test("publishScore shows Saving immediately, then the message and the board", async () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({
    v: 1,
    player: { name: "Muzammil", key: "muzammil", token: null, mode: "local" },
    localNames: { muzammil: "Muzammil" },
    localScores: {}
  }));
  const games = createFunGames({
    localStorage: storage,
    config: {},
    fetch: async () => { throw new Error("offline"); }
  });
  const note = { textContent: "" };
  const board = { innerHTML: "" };
  const pending = games.publishScore(note, board, "math-land", 180, 5);
  assert.equal(note.textContent, "Saving…");
  assert.match(board.innerHTML, /Saving your score/);
  const result = await pending;
  assert.match(result.message, /saved on this device/i);
  assert.match(note.textContent, /saved on this device/i);
  assert.match(board.innerHTML, /Muzammil/);
  assert.match(board.innerHTML, /180/);
});

test("a failed leaderboard read is shown on the board", async () => {
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({
    v: 1,
    player: { name: "Muzammil", key: "muzammil", token: "token-token-token-token", mode: "cloud" },
    localNames: {},
    localScores: { "math-land": { muzammil: { name: "Muzammil", score: 10, at: "2026-12-05T00:00:00.000Z" } } }
  }));
  const games = createFunGames({
    localStorage: storage,
    config: {
      supabaseUrl: "https://eoyhdgcarmxnqecarsgy.supabase.co",
      supabaseAnonKey: "sb_publishable_example",
      turnstileSiteKey: "site-key"
    },
    getTurnstileToken: async () => { throw new Error("turnstile"); },
    fetch: async () => { throw new Error("offline"); }
  });
  const note = { textContent: "" };
  const board = { innerHTML: "" };
  await games.publishScore(note, board, "math-land", 20, 5);
  assert.match(note.textContent, /could not be reached/i);
  assert.match(board.innerHTML, /could not be loaded/i);
  assert.match(board.innerHTML, /Muzammil/);
});

test("a cloud player posts through the edge handler and reads the leaderboard", async () => {
  const deps = createMemoryDeps();
  const claimResponse = await handleClaimRequest(new Request("https://fn.test/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9" },
    body: JSON.stringify({ name: "Muzammil", turnstileToken: "ok-turnstile" })
  }), deps);
  const claim = await claimResponse.json();
  const storage = memoryStorage();
  storage.setItem(STORAGE_KEY, JSON.stringify({
    v: 1,
    player: { name: "Muzammil", key: "muzammil", token: claim.playerToken, mode: "cloud" },
    localNames: {},
    localScores: {}
  }));
  const games = createFunGames({
    localStorage: storage,
    config: {
      supabaseUrl: "https://example.supabase.co",
      supabaseAnonKey: "anon-public-key",
      turnstileSiteKey: "turnstile-site-key"
    },
    getTurnstileToken: async () => "ok-turnstile",
    fetch: async (url, opts = {}) => {
      const { signal, ...rest } = opts;
      void signal;
      const request = new Request(url, rest);
      const pathname = new URL(request.url).pathname;
      if (pathname.endsWith("/submit-score")) return handleSubmitRequest(request, deps);
      if (pathname.endsWith("/scores")) {
        const slug = new URL(request.url).searchParams.get("game_slug").slice(3);
        return Response.json(deps.listScores(slug));
      }
      return new Response("missing", { status: 404 });
    }
  });
  const saved = await games.saveScore("math-land", 180);
  assert.equal(saved.stored, "cloud", JSON.stringify(saved));
  assert.equal(saved.score, 180);
  assert.match(saved.message, /leaderboard/i);
  const top = await games.getTopScores("math-land", 10);
  assert.equal(top.source, "cloud");
  assert.deepEqual(top.scores[0], {
    name: "Muzammil",
    score: 180,
    at: deps.scores[0].updated_at
  });
  const requestAuth = saved;
  assert.equal(requestAuth.ok, true);
  assert.equal(JSON.stringify(deps.players[0]).includes(claim.playerToken), false);
});

test("a publishable key reads the shared board and still saves new scores locally until Turnstile exists", async () => {
  const storage = memoryStorage();
  const calls = [];
  storage.setItem(STORAGE_KEY, JSON.stringify({
    v: 1,
    player: { name: "Muzammil", key: "muzammil", token: null, mode: "local" },
    localNames: { muzammil: "Muzammil" },
    localScores: {}
  }));
  const games = createFunGames({
    localStorage: storage,
    config: {
      supabaseUrl: "https://eoyhdgcarmxnqecarsgy.supabase.co",
      supabaseAnonKey: "sb_publishable_example",
      turnstileSiteKey: ""
    },
    fetch: async (url, opts = {}) => {
      calls.push({ url: String(url), headers: opts.headers });
      if (String(url).includes("/functions/")) return new Response("no", { status: 500 });
      return Response.json([{ player_name: "Aisha", score: 90, updated_at: "2026-12-05T00:00:00.000Z" }]);
    }
  });
  const saved = await games.saveScore("math-land", 40);
  assert.equal(saved.stored, "local");
  assert.equal(calls.some((call) => call.url.includes("/functions/")), false);
  const top = await games.getTopScores("math-land", 10);
  assert.equal(top.source, "cloud");
  assert.equal(top.scores[0].name, "Aisha");
  assert.equal(top.scores[0].score, 90);
  const headers = apiKeyHeaders("sb_publishable_example");
  assert.equal(headers.apikey, "sb_publishable_example");
  assert.equal(headers.Authorization, undefined);
  const legacy = apiKeyHeaders("aaa.bbb.ccc");
  assert.equal(legacy.Authorization, "Bearer aaa.bbb.ccc");
});
