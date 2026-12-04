import { randomRecoveryCode, randomToken, sha256Hex } from "../supabase/functions/_shared/crypto.js";
import { applyRateLimit } from "../supabase/functions/_shared/rate.js";

export function createMemoryDeps(options = {}) {
  const pepper = options.pepper || "test-pepper-test-pepper";
  const players = [];
  const scores = [];
  const buckets = new Map();
  let clock = options.now || 1_700_000_000_000;
  const caps = options.caps || { "math-land": 200 };

  return {
    players,
    scores,
    now() { return clock; },
    setNow(value) { clock = value; },
    async hash(value) { return sha256Hex(pepper, value); },
    async verifyTurnstile(token) { return token === "ok-turnstile"; },
    async rateLimit(bucket, limit, windowSec) {
      return applyRateLimit(buckets, bucket, limit, windowSec, clock);
    },
    randomToken,
    randomRecoveryCode,
    async findPlayerByNameKey(key) {
      return players.find((player) => player.name_key === key) || null;
    },
    async findPlayerByTokenHash(hash) {
      return players.find((player) => player.token_hash === hash) || null;
    },
    async insertPlayer(row) {
      if (players.some((player) => player.name_key === row.name_key || player.token_hash === row.token_hash)) {
        return { ok: false, conflict: true };
      }
      const player = { id: "p" + (players.length + 1), ...row };
      players.push(player);
      return { ok: true, player };
    },
    async rotateToken(id, tokenHash) {
      const player = players.find((item) => item.id === id);
      if (!player) throw new Error("missing player");
      player.token_hash = tokenHash;
      player.recovered_at = new Date(clock).toISOString();
    },
    async findScore(playerId, slug) {
      return scores.find((row) => row.player_id === playerId && row.game_slug === slug) || null;
    },
    async saveScore(row) {
      let existing = scores.find((item) => item.player_id === row.playerId && item.game_slug === row.gameSlug);
      if (!existing) {
        existing = { player_id: row.playerId, game_slug: row.gameSlug };
        scores.push(existing);
      }
      existing.player_name = row.playerName;
      existing.score = row.score;
      existing.updated_at = row.updatedAt;
      existing.last_submitted_at = row.lastSubmittedAt;
    },
    async getGameCap(slug) {
      return Object.prototype.hasOwnProperty.call(caps, slug) ? caps[slug] : null;
    },
    listScores(slug) {
      return scores
        .filter((row) => row.game_slug === slug)
        .map((row) => ({ player_name: row.player_name, score: row.score, updated_at: row.updated_at }))
        .sort((a, b) => b.score - a.score || String(a.updated_at).localeCompare(String(b.updated_at)));
    }
  };
}
