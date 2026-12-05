import assert from "node:assert/strict";
import test from "node:test";
import { handleClaimRequest, handleSubmitRequest } from "../supabase/functions/_shared/handlers.mjs";
import { createLiveDeps, serviceKeyFromEnv } from "../supabase/functions/_shared/live_deps.mjs";

const SERVICE = "service-role-secret-value";
const TURNSTILE = "turnstile-secret-value";
const PEPPER = "pepper-pepper-pepper-pepper";

function jsonResponse(body, status = 200) {
  return Response.json(body, { status });
}

function installFetch(db, calls) {
  return async function fetchImpl(url, opts = {}) {
    const href = String(url);
    calls.push({ href, opts });
    if (href.includes("siteverify")) {
      const params = new URLSearchParams(opts.body);
      if (params.get("secret") !== TURNSTILE || params.get("response") !== "ok-turnstile") {
        return jsonResponse({ success: false, hostname: "developer251125.github.io" });
      }
      return jsonResponse({ success: true, hostname: "developer251125.github.io" });
    }
    if (href.includes("games.json")) {
      return jsonResponse({ games: [{ slug: "math-land", maxScore: 180 }] });
    }
    if (href.includes("/rpc/bump_rate_limit")) {
      return jsonResponse([{ allowed: true, hits: 1, retry_after: 0 }]);
    }
    const parsed = new URL(href);
    const method = opts.method || "GET";
    const auth = opts.headers && opts.headers.Authorization;
    if (auth !== "Bearer " + SERVICE) return jsonResponse({ message: "nope" }, 401);
    if (parsed.pathname.endsWith("/players") && method === "GET") {
      const nameKey = parsed.searchParams.get("name_key");
      const tokenHash = parsed.searchParams.get("token_hash");
      let rows = db.players;
      if (nameKey) rows = rows.filter((player) => player.name_key === nameKey.slice(3));
      if (tokenHash) rows = rows.filter((player) => player.token_hash === tokenHash.slice(3));
      return jsonResponse(rows);
    }
    if (parsed.pathname.endsWith("/players") && method === "POST") {
      const row = JSON.parse(opts.body);
      if (db.players.some((player) => player.name_key === row.name_key)) {
        return jsonResponse({ code: "23505", message: "duplicate" }, 409);
      }
      const player = { id: "id-" + (db.players.length + 1), ...row };
      db.players.push(player);
      return jsonResponse([player], 201);
    }
    if (parsed.pathname.endsWith("/scores") && method === "GET") {
      const playerId = (parsed.searchParams.get("player_id") || "").slice(3);
      const slug = (parsed.searchParams.get("game_slug") || "").slice(3);
      return jsonResponse(db.scores.filter((row) => row.player_id === playerId && row.game_slug === slug));
    }
    if (parsed.pathname.endsWith("/scores") && method === "POST") {
      const row = JSON.parse(opts.body);
      db.scores.push(row);
      return jsonResponse([row], 201);
    }
    return jsonResponse({ message: "missing " + href }, 500);
  };
}

function depsFor(db, calls, now) {
  return createLiveDeps({
    env: {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      TURNSTILE_SECRET_KEY: TURNSTILE,
      TOKEN_PEPPER: PEPPER,
      GAMES_MANIFEST_URL: "https://developer251125.github.io/fun-games/games.json"
    },
    fetchImpl: installFetch(db, calls),
    now: now || (() => 1_700_000_000_000)
  });
}

async function post(handler, deps, body) {
  const response = await handler(new Request("https://fn.test/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.7" },
    body: JSON.stringify({ turnstileToken: "ok-turnstile", ...body })
  }), deps);
  return { status: response.status, json: await response.json() };
}

test("live edge deps hash secrets and never return them", async () => {
  const db = { players: [], scores: [] };
  const calls = [];
  const deps = depsFor(db, calls);
  const claimed = await post(handleClaimRequest, deps, { name: "Muzammil" });
  assert.equal(claimed.status, 200, JSON.stringify(claimed.json));
  assert.equal(db.players[0].token_hash, await deps.hash("token:" + claimed.json.playerToken));
  assert.equal(db.players[0].recovery_hash, await deps.hash("recovery:" + claimed.json.recoveryCode.replaceAll("-", "")));
  assert.notEqual(db.players[0].token_hash, claimed.json.playerToken);
  assert.equal(JSON.stringify(db.players[0]).includes(claimed.json.playerToken), false);
  const clientBody = JSON.stringify(claimed.json);
  assert.equal(clientBody.includes(SERVICE), false);
  assert.equal(clientBody.includes(TURNSTILE), false);
  assert.equal(clientBody.includes(PEPPER), false);
  const verify = calls.find((call) => call.href.includes("siteverify"));
  assert.match(String(verify.opts.body), new RegExp(TURNSTILE));
  const insert = calls.find((call) => call.href.includes("/players") && call.opts.method === "POST");
  assert.equal(insert.opts.headers.Authorization, "Bearer " + SERVICE);

  const saved = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land",
    score: 180,
    playerToken: claimed.json.playerToken
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.json));
  assert.equal(saved.json.score, 180);
  const tooHigh = await post(handleSubmitRequest, deps, {
    gameSlug: "math-land",
    score: 181,
    playerToken: claimed.json.playerToken
  });
  assert.equal(tooHigh.status, 400);
  assert.equal(tooHigh.json.error, "score_cap");
});

test("a Turnstile token for the wrong site is rejected", async () => {
  const db = { players: [], scores: [] };
  const deps = createLiveDeps({
    env: {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: SERVICE,
      TURNSTILE_SECRET_KEY: TURNSTILE,
      TOKEN_PEPPER: PEPPER
    },
    fetchImpl: async (url) => {
      if (String(url).includes("siteverify")) {
        return jsonResponse({ success: true, hostname: "evil.example" });
      }
      return jsonResponse([{ allowed: true, hits: 1, retry_after: 0 }]);
    }
  });
  const claimed = await post(handleClaimRequest, deps, { name: "Omar" });
  assert.equal(claimed.status, 403);
  assert.equal(db.players.length, 0);
});

test("the service key comes from the injected secret map, then the legacy env var", () => {
  assert.equal(serviceKeyFromEnv({
    SUPABASE_SECRET_KEYS: JSON.stringify({ default: "sb_secret_default", billing: "sb_secret_other" }),
    SUPABASE_SERVICE_ROLE_KEY: "legacy-jwt"
  }), "sb_secret_default");
  assert.equal(serviceKeyFromEnv({ SUPABASE_SERVICE_ROLE_KEY: "legacy-jwt" }), "legacy-jwt");
  assert.equal(serviceKeyFromEnv({}), "");
});

test("without a Turnstile secret, a claim is allowed and the new secret key is not sent as a JWT", async () => {
  const db = { players: [], scores: [] };
  const calls = [];
  const secretKey = "sb_secret_from_the_platform";
  const deps = createLiveDeps({
    env: {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEYS: JSON.stringify({ default: secretKey }),
      TOKEN_PEPPER: PEPPER,
      GAMES_MANIFEST_URL: ""
    },
    fetchImpl: async (url, opts = {}) => {
      calls.push({ href: String(url), opts });
      const href = String(url);
      if (href.includes("/rpc/bump_rate_limit")) return jsonResponse([{ allowed: true, hits: 1, retry_after: 0 }]);
      const parsed = new URL(href);
      const method = opts.method || "GET";
      assert.equal(opts.headers.apikey, secretKey);
      assert.equal(opts.headers.Authorization, undefined);
      if (parsed.pathname.endsWith("/players") && method === "GET") return jsonResponse([]);
      if (parsed.pathname.endsWith("/players") && method === "POST") {
        const row = JSON.parse(opts.body);
        const player = { id: "id-1", ...row };
        db.players.push(player);
        return jsonResponse([player], 201);
      }
      return jsonResponse({ message: "missing" }, 500);
    }
  });
  const response = await handleClaimRequest(new Request("https://fn.test/", {
    method: "POST",
    headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.8" },
    body: JSON.stringify({ name: "Sara" })
  }), deps);
  const json = await response.json();
  assert.equal(response.status, 200, JSON.stringify(json));
  assert.equal(json.name, "Sara");
  assert.equal(calls.some((call) => call.href.includes("siteverify")), false);
  assert.equal(db.players[0].token_hash, await deps.hash("token:" + json.playerToken));
});
