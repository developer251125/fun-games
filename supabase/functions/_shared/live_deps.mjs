import { assertPepper, randomRecoveryCode, randomToken, sha256Hex } from "./crypto.js";

const FALLBACK_CAPS = { "math-land": 200 };
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ABSOLUTE_CAP = 1000000;

function envGet(env, name) {
  if (!env) return "";
  const value = typeof env.get === "function" ? env.get(name) : env[name];
  return value == null ? "" : String(value).trim();
}

/** Prefer the auto-injected new secret map, then the legacy service-role env var. */
export function serviceKeyFromEnv(env) {
  const raw = envGet(env, "SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        if (typeof parsed.default === "string" && parsed.default.trim()) return parsed.default.trim();
        for (const value of Object.values(parsed)) {
          if (typeof value === "string" && value.trim()) return value.trim();
        }
      }
    } catch {
      if (/^sb_secret_/i.test(raw)) return raw;
    }
  }
  return envGet(env, "SUPABASE_SERVICE_ROLE_KEY");
}

function restHeaders(key) {
  const headers = {
    apikey: key,
    "Content-Type": "application/json",
    Accept: "application/json",
    Prefer: "return=representation"
  };
  // sb_secret_ / sb_publishable_ are not JWTs. A Bearer header makes the
  // gateway try to parse them and reject the call.
  if (!/^sb_(secret|publishable)_/i.test(key)) headers.Authorization = "Bearer " + key;
  return headers;
}

function hostAllowed(hostname, env) {
  const list = (envGet(env, "TURNSTILE_ALLOWED_HOSTS") || "developer251125.github.io,localhost,127.0.0.1")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(String(hostname || "").toLowerCase());
}

export function createLiveDeps(options = {}) {
  const env = options.env || {};
  const fetchImpl = options.fetchImpl || fetch;
  const now = options.now || (() => Date.now());
  let pepper;
  try {
    pepper = assertPepper(envGet(env, "TOKEN_PEPPER"));
  } catch (err) {
    pepper = null;
  }

  const cache = { expires: 0, map: null, authoritative: false };

  async function hash(value) {
    if (!pepper) throw new Error("TOKEN_PEPPER must be at least 16 characters.");
    return sha256Hex(pepper, value);
  }

  async function rest(path, { method = "GET", body } = {}) {
    const base = envGet(env, "SUPABASE_URL").replace(/\/$/, "");
    const key = serviceKeyFromEnv(env);
    if (!base || !key) throw new Error("Supabase service environment is missing.");
    const response = await fetchImpl(base + "/rest/v1/" + path, {
      method,
      headers: restHeaders(key),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    return { ok: response.ok, status: response.status, data };
  }

  async function verifyTurnstile(token, ip, action) {
    const secret = envGet(env, "TURNSTILE_SECRET_KEY");
    // No widget yet: the public site does not send cloud writes until the
    // site key exists. Direct calls are allowed only while this secret is unset.
    if (!secret) return true;
    if (typeof token !== "string" || token.length < 10 || token.length > 4096) return false;
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", token);
    if (ip && ip !== "0.0.0.0") form.set("remoteip", ip);
    const response = await fetchImpl("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString()
    });
    if (!response.ok) return false;
    const json = await response.json();
    if (!json || json.success !== true) return false;
    if (!hostAllowed(json.hostname, env)) return false;
    if (action && json.action && json.action !== action) return false;
    return true;
  }

  async function rateLimit(bucket, limit, windowSec) {
    const result = await rest("rpc/bump_rate_limit", {
      method: "POST",
      body: { p_bucket: bucket, p_limit: limit, p_window_seconds: windowSec }
    });
    const row = Array.isArray(result.data) ? result.data[0] : result.data;
    if (!result.ok || !row) throw new Error("rate limit failed " + result.status);
    return {
      allowed: row.allowed === true,
      hits: row.hits,
      retryAfterSec: row.retry_after || 0
    };
  }

  async function findPlayerByNameKey(key) {
    const result = await rest(
      "players?name_key=eq." + encodeURIComponent(key) + "&select=id,name,name_key,token_hash,recovery_hash&limit=1"
    );
    if (!result.ok) throw new Error("player lookup failed " + result.status);
    return Array.isArray(result.data) && result.data[0] ? result.data[0] : null;
  }

  async function findPlayerByTokenHash(tokenHash) {
    const result = await rest(
      "players?token_hash=eq." + encodeURIComponent(tokenHash) + "&select=id,name,name_key,token_hash,recovery_hash&limit=1"
    );
    if (!result.ok) throw new Error("token lookup failed " + result.status);
    return Array.isArray(result.data) && result.data[0] ? result.data[0] : null;
  }

  async function insertPlayer(row) {
    const result = await rest("players", { method: "POST", body: row });
    if (result.status === 409 || (result.data && result.data.code === "23505")) {
      return { ok: false, conflict: true };
    }
    if (!result.ok) return { ok: false, conflict: false };
    const player = Array.isArray(result.data) ? result.data[0] : result.data;
    return { ok: true, player };
  }

  async function rotateToken(id, tokenHash) {
    const result = await rest("players?id=eq." + encodeURIComponent(id), {
      method: "PATCH",
      body: { token_hash: tokenHash, recovered_at: new Date(now()).toISOString() }
    });
    if (!result.ok) throw new Error("token rotate failed " + result.status);
  }

  async function findScore(playerId, gameSlug) {
    const result = await rest(
      "scores?player_id=eq." + encodeURIComponent(playerId) +
      "&game_slug=eq." + encodeURIComponent(gameSlug) +
      "&select=score,updated_at,last_submitted_at&limit=1"
    );
    if (!result.ok) throw new Error("score lookup failed " + result.status);
    return Array.isArray(result.data) && result.data[0] ? result.data[0] : null;
  }

  async function saveScore(row) {
    const payload = {
      player_name: row.playerName,
      score: row.score,
      updated_at: row.updatedAt,
      last_submitted_at: row.lastSubmittedAt
    };
    if (!row.exists) {
      const created = await rest("scores", {
        method: "POST",
        body: {
          player_id: row.playerId,
          game_slug: row.gameSlug,
          ...payload
        }
      });
      if (created.status === 409 || (created.data && created.data.code === "23505")) {
        const patched = await rest(
          "scores?player_id=eq." + encodeURIComponent(row.playerId) + "&game_slug=eq." + encodeURIComponent(row.gameSlug),
          { method: "PATCH", body: payload }
        );
        if (!patched.ok) throw new Error("score update failed " + patched.status);
        return;
      }
      if (!created.ok) throw new Error("score insert failed " + created.status);
      return;
    }
    const patched = await rest(
      "scores?player_id=eq." + encodeURIComponent(row.playerId) + "&game_slug=eq." + encodeURIComponent(row.gameSlug),
      { method: "PATCH", body: payload }
    );
    if (!patched.ok) throw new Error("score update failed " + patched.status);
  }

  async function loadCaps() {
    const nowMs = now();
    if (cache.map && cache.expires > nowMs) {
      return { map: cache.map, authoritative: cache.authoritative };
    }
    const manifestUrl = envGet(env, "GAMES_MANIFEST_URL");
    if (!manifestUrl) {
      cache.expires = nowMs + 30000;
      cache.map = {};
      cache.authoritative = false;
      return { map: cache.map, authoritative: false };
    }
    try {
      const response = await fetchImpl(manifestUrl, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error("manifest " + response.status);
      const json = await response.json();
      const map = {};
      const games = json && Array.isArray(json.games) ? json.games : [];
      for (const game of games) {
        if (!game || typeof game.slug !== "string" || !SLUG.test(game.slug) || game.slug.length > 40) continue;
        const cap = Number(game.maxScore);
        if (!Number.isInteger(cap) || cap < 1 || cap > ABSOLUTE_CAP) continue;
        map[game.slug] = cap;
      }
      cache.expires = nowMs + 5 * 60 * 1000;
      cache.map = map;
      cache.authoritative = true;
      return { map, authoritative: true };
    } catch {
      console.error("fun-games manifest fetch failed");
      cache.expires = nowMs + 30000;
      cache.map = {};
      cache.authoritative = false;
      return { map: cache.map, authoritative: false };
    }
  }

  async function getGameCap(slug) {
    const loaded = await loadCaps();
    if (loaded.map && Object.prototype.hasOwnProperty.call(loaded.map, slug)) return loaded.map[slug];
    if (!loaded.authoritative && Object.prototype.hasOwnProperty.call(FALLBACK_CAPS, slug)) {
      return FALLBACK_CAPS[slug];
    }
    return null;
  }

  return {
    hash,
    verifyTurnstile,
    rateLimit,
    randomToken,
    randomRecoveryCode,
    findPlayerByNameKey,
    findPlayerByTokenHash,
    insertPlayer,
    rotateToken,
    findScore,
    saveScore,
    getGameCap,
    now
  };
}

export { FALLBACK_CAPS };
