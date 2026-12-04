import { normalizeRecoveryCode, validateName } from "./names.js";
import { safeEqual } from "./crypto.js";
import { clientIp, corsHeaders, jsonResponse, readJson } from "./http.js";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ABSOLUTE_CAP = 1000000;
const MIN_SCORE_GAP_MS = 3000;

const CLAIM_LIMIT = 20;
const CLAIM_WINDOW = 3600;
const CLAIM_DAY_LIMIT = 80;
const CLAIM_DAY_WINDOW = 86400;
const RECOVER_LIMIT = 10;
const RECOVER_WINDOW = 3600;
const SCORE_PLAYER_LIMIT = 30;
const SCORE_PLAYER_WINDOW = 600;
const SCORE_IP_LIMIT = 60;
const SCORE_IP_WINDOW = 3600;

function fail(status, error, message, extra) {
  return { status, body: { ok: false, error, message, ...extra } };
}

function succeed(body) {
  return { status: 200, body: { ok: true, ...body } };
}

async function guardTurnstile(deps, token, ip, action) {
  const passed = await deps.verifyTurnstile(token, ip, action);
  if (!passed) {
    return fail(403, "turnstile", "Please complete the check and try again.");
  }
  return null;
}

async function guardRate(deps, bucket, limit, windowSec) {
  const result = await deps.rateLimit(bucket, limit, windowSec);
  if (!result.allowed) {
    return fail(429, "rate", "Too many tries. Please wait a bit and try again.", {
      retryAfterSec: result.retryAfterSec || windowSec
    });
  }
  return null;
}

function friendlyFailure(err) {
  console.error("fun-games", err && err.message ? err.message.slice(0, 300) : "error");
  return fail(500, "server", "The score cloud hiccuped. Please try again.");
}

export async function claimName(body, ctx, deps) {
  try {
    const parsed = validateName(body && body.name);
    if (!parsed.ok) return fail(400, "bad_name", parsed.error);
    const turnstile = await guardTurnstile(deps, body.turnstileToken, ctx.ip, "claim");
    if (turnstile) return turnstile;

    const ipHash = await deps.hash("ip:" + ctx.ip);
    const hourly = await guardRate(deps, "claim:" + ipHash, CLAIM_LIMIT, CLAIM_WINDOW);
    if (hourly) return hourly;
    const daily = await guardRate(deps, "claimday:" + ipHash, CLAIM_DAY_LIMIT, CLAIM_DAY_WINDOW);
    if (daily) return daily;

    const existing = await deps.findPlayerByNameKey(parsed.key);
    if (existing) {
      if (typeof body.playerToken === "string" && body.playerToken) {
        const tokenHash = await deps.hash("token:" + body.playerToken);
        if (safeEqual(tokenHash, existing.token_hash)) {
          return succeed({ name: existing.name, alreadyYours: true });
        }
      }
      return fail(409, "name_taken", "That name belongs to another player. Try a different name, or use your recovery code.");
    }

    const playerToken = deps.randomToken();
    const recoveryCode = deps.randomRecoveryCode();
    const inserted = await deps.insertPlayer({
      name: parsed.name,
      name_key: parsed.key,
      token_hash: await deps.hash("token:" + playerToken),
      recovery_hash: await deps.hash("recovery:" + normalizeRecoveryCode(recoveryCode))
    });
    if (!inserted.ok && inserted.conflict) {
      return fail(409, "name_taken", "That name belongs to another player. Try a different name, or use your recovery code.");
    }
    if (!inserted.ok) return fail(500, "server", "The score cloud hiccuped. Please try again.");
    return succeed({ name: parsed.name, playerToken, recoveryCode });
  } catch (err) {
    return friendlyFailure(err);
  }
}

export async function recoverName(body, ctx, deps) {
  try {
    const parsed = validateName(body && body.name);
    if (!parsed.ok) return fail(400, "bad_name", parsed.error);
    const code = normalizeRecoveryCode(body && body.recoveryCode);
    if (!/^[A-Z0-9]{8}$/.test(code)) {
      return fail(400, "bad_code", "Recovery codes look like ABCD-EFGH.");
    }
    const turnstile = await guardTurnstile(deps, body.turnstileToken, ctx.ip, "recover");
    if (turnstile) return turnstile;
    const ipHash = await deps.hash("ip:" + ctx.ip);
    const limited = await guardRate(deps, "recover:" + ipHash, RECOVER_LIMIT, RECOVER_WINDOW);
    if (limited) return limited;

    const existing = await deps.findPlayerByNameKey(parsed.key);
    const recoveryHash = await deps.hash("recovery:" + code);
    if (!existing || !safeEqual(recoveryHash, existing.recovery_hash)) {
      return fail(403, "recover_failed", "That name and recovery code do not match.");
    }
    const playerToken = deps.randomToken();
    await deps.rotateToken(existing.id, await deps.hash("token:" + playerToken));
    return succeed({
      name: existing.name,
      playerToken,
      message: "Welcome back! This device can save scores for " + existing.name + " now."
    });
  } catch (err) {
    return friendlyFailure(err);
  }
}

export async function submitScore(body, ctx, deps) {
  try {
    const slug = body && typeof body.gameSlug === "string" ? body.gameSlug : "";
    if (!SLUG.test(slug) || slug.length > 40) {
      return fail(400, "bad_game", "That game is not on the list yet.");
    }
    const score = body && body.score;
    if (!Number.isInteger(score) || score < 0 || score > ABSOLUTE_CAP) {
      return fail(400, "bad_score", "Score must be a whole number.");
    }
    const playerToken = body && body.playerToken;
    if (typeof playerToken !== "string" || playerToken.length < 20 || playerToken.length > 200) {
      return fail(401, "auth", "Please pick your name again.");
    }
    const turnstile = await guardTurnstile(deps, body.turnstileToken, ctx.ip, "score");
    if (turnstile) return turnstile;

    const cap = await deps.getGameCap(slug);
    if (cap == null) return fail(400, "bad_game", "That game is not on the list yet.");
    if (score > cap) {
      return fail(400, "score_cap", "That score is too high for this game (max " + cap + ").");
    }

    const ipHash = await deps.hash("ip:" + ctx.ip);
    const ipLimit = await guardRate(deps, "scoreip:" + ipHash, SCORE_IP_LIMIT, SCORE_IP_WINDOW);
    if (ipLimit) return ipLimit;

    const tokenHash = await deps.hash("token:" + playerToken);
    const player = await deps.findPlayerByTokenHash(tokenHash);
    if (!player || !safeEqual(tokenHash, player.token_hash)) {
      return fail(401, "auth", "Please pick your name again.");
    }

    const playerLimit = await guardRate(deps, "scorep:" + player.id, SCORE_PLAYER_LIMIT, SCORE_PLAYER_WINDOW);
    if (playerLimit) {
      return fail(429, "rate", "Wow, that is a lot of scores! Please wait a few minutes.", {
        retryAfterSec: playerLimit.body.retryAfterSec
      });
    }

    const existing = await deps.findScore(player.id, slug);
    const now = ctx.now || Date.now();
    if (existing && existing.last_submitted_at) {
      const last = Date.parse(existing.last_submitted_at);
      if (Number.isFinite(last) && now - last < MIN_SCORE_GAP_MS) {
        return fail(429, "rate", "Please wait a moment before saving another score.", { retryAfterSec: 3 });
      }
    }

    const best = existing ? Math.max(existing.score, score) : score;
    const improved = !existing || score > existing.score;
    const iso = new Date(now).toISOString();
    await deps.saveScore({
      exists: Boolean(existing),
      playerId: player.id,
      playerName: player.name,
      gameSlug: slug,
      score: best,
      updatedAt: improved ? iso : (existing.updated_at || iso),
      lastSubmittedAt: iso
    });

    const message = improved
      ? "You made the leaderboard!"
      : "Saved! Your best score is still " + best + ".";
    return succeed({
      name: player.name,
      gameSlug: slug,
      score: best,
      submitted: score,
      improved,
      message
    });
  } catch (err) {
    return friendlyFailure(err);
  }
}

function context(request, deps) {
  return { ip: clientIp(request), now: deps.now ? deps.now() : Date.now() };
}

async function handle(request, deps, action) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...corsHeaders(request),
        "Cache-Control": "no-store"
      }
    });
  }
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method", message: "Use POST." }, 405, request);
  }
  const parsed = await readJson(request);
  if (!parsed.ok || !parsed.body || typeof parsed.body !== "object") {
    return jsonResponse({ ok: false, error: "bad_json", message: "The score cloud could not read that." }, 400, request);
  }
  const result = await action(parsed.body, context(request, deps), deps);
  return jsonResponse(result.body, result.status, request);
}

export function handleClaimRequest(request, deps) {
  return handle(request, deps, claimName);
}

export function handleRecoverRequest(request, deps) {
  return handle(request, deps, recoverName);
}

export function handleSubmitRequest(request, deps) {
  return handle(request, deps, submitScore);
}
