import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildManifest } from "../scripts/build-manifest.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the real games folder publishes Math Land and Spell Star", () => {
  const games = buildManifest(root);
  assert.equal(games.length, 2);
  const math = games.find((game) => game.slug === "math-land");
  const spell = games.find((game) => game.slug === "spell-star");
  assert.equal(math.title, "Muzammil's Math Land");
  assert.equal(math.emoji, "🦉");
  assert.equal(math.author, "Muzammil");
  assert.equal(math.maxScore, 200);
  assert.equal(math.path, "games/math-land/");
  assert.equal(spell.title, "Spell Star");
  assert.equal(spell.emoji, "⭐");
  assert.equal(spell.author, "Muzammil");
  assert.equal(spell.maxScore, 650);
  assert.equal(spell.path, "games/spell-star/");
  const html = fs.readFileSync(path.join(root, "games/spell-star/index.html"), "utf8");
  assert.match(html, /fetch\("words\.json"\)/);
  assert.match(html, /FunGames\.publishScore\(\$\("scoreNote"\),\$\("board"\),"spell-star",G\.score,5\)/);
  assert.match(html, /FunGames\.ensurePlayer/);
  assert.equal(fs.existsSync(path.join(root, "games/spell-star/words.json")), true);
});

test("manifest rules reject a bad folder and ignore private ones", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fun-games-"));
  fs.mkdirSync(path.join(dir, "games", "_draft"), { recursive: true });
  fs.writeFileSync(path.join(dir, "games", "_draft", "index.html"), "<p>hidden</p>");
  fs.writeFileSync(path.join(dir, "games", "_draft", "game.json"), "{}");
  fs.mkdirSync(path.join(dir, "games", "Bad Name"));
  assert.throws(() => buildManifest(dir), /lowercase/);
  fs.rmSync(path.join(dir, "games", "Bad Name"), { recursive: true });
  fs.mkdirSync(path.join(dir, "games", "star-tap"));
  fs.writeFileSync(path.join(dir, "games", "star-tap", "index.html"), "<p>hi</p>");
  fs.writeFileSync(path.join(dir, "games", "star-tap", "game.json"), JSON.stringify({
    title: "Star Tap", description: "Tap.", author: "Aisha"
  }));
  assert.throws(() => buildManifest(dir), /maxScore/);
});

test("Math Land asks for the player name and saves the finish score", () => {
  const html = fs.readFileSync(path.join(root, "games/math-land/index.html"), "utf8");
  assert.match(html, /FunGames\.publishScore\(note, board, 'math-land', score, 5\)/);
  assert.match(html, /ensurePlayer/);
  assert.match(html, /shared\/scores\.js/);
  assert.doesNotMatch(html, /const NAME\s*=\s*['"]Muzammil['"]/);
  assert.doesNotMatch(html, /let NAME\s*=\s*['"]Muzammil['"]/);
});

function rateLimitFunction(sql) {
  const match = sql.match(/create or replace function public\.bump_rate_limit[\s\S]*?\$\$;/);
  assert.ok(match, "bump_rate_limit function missing");
  return match[0];
}

test("the database lets visitors read the leaderboard and nothing else", () => {
  const sql = fs.readFileSync(path.join(root, "supabase/migrations/20261204120000_init.sql"), "utf8");
  assert.match(sql, /enable row level security/i);
  assert.match(sql, /force row level security/i);
  assert.match(sql, /grant select \(game_slug, player_name, score, updated_at\)/i);
  assert.match(sql, /revoke all on function public\.bump_rate_limit\(text, integer, integer\) from anon/i);
  assert.match(sql, /grant execute on function public\.bump_rate_limit\(text, integer, integer\) to service_role/i);
  assert.match(sql, /grant select, insert, update, delete on table public\.players, public\.scores, public\.rate_limits to service_role/i);
  assert.doesNotMatch(sql, /grant (insert|update|delete)[^;]*to (anon|authenticated|public)/i);
});

test("service_role DML grants are repeated for databases that already ran init", () => {
  const init = fs.readFileSync(path.join(root, "supabase/migrations/20261204120000_init.sql"), "utf8");
  const grant = fs.readFileSync(path.join(root, "supabase/migrations/20261205180000_grant_service_role_dml.sql"), "utf8");
  const statement = "grant select, insert, update, delete on table public.players, public.scores, public.rate_limits to service_role;";
  assert.ok(init.includes(statement));
  assert.ok(grant.includes(statement));
  assert.match(grant, /grant usage, select on all sequences in schema public to service_role;/);
  assert.doesNotMatch(grant, /insert into|update public|delete from/i);
});

test("bump_rate_limit qualifies hits so it does not clash with the output column", () => {
  const init = fs.readFileSync(path.join(root, "supabase/migrations/20261204120000_init.sql"), "utf8");
  const fix = fs.readFileSync(path.join(root, "supabase/migrations/20261205174500_fix_bump_rate_limit_hits.sql"), "utf8");
  const initFn = rateLimitFunction(init);
  const fixFn = rateLimitFunction(fix);
  assert.equal(initFn, fixFn);
  assert.match(fixFn, /#variable_conflict use_column/);
  assert.match(fixFn, /returning rl\.hits, rl\.window_start/);
  assert.doesNotMatch(fixFn, /returning hits,/);
  assert.match(fixFn, /returns table\(allowed boolean, hits integer, retry_after integer\)/);
  assert.equal((fix.match(/create or replace function/g) || []).length, 1);
});

test("the Pages build contains the site and not the server code", () => {
  const result = spawnSync(process.execPath, ["scripts/build-site.mjs"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(fs.existsSync(path.join(root, "dist/games/math-land/index.html")), true);
  assert.equal(fs.existsSync(path.join(root, "dist/shared/scores.js")), true);
  assert.equal(fs.existsSync(path.join(root, "dist/games.json")), true);
  assert.equal(fs.existsSync(path.join(root, "dist/supabase")), false);
  const config = fs.readFileSync(path.join(root, "dist/config.js"), "utf8");
  assert.match(config, /https:\/\/eoyhdgcarmxnqecarsgy\.supabase\.co/);
  assert.match(config, /sb_publishable_/);
  assert.doesNotMatch(config, /sb_secret_/);
  assert.doesNotMatch(config, /eyJ/);
  const workflow = fs.readFileSync(path.join(root, ".github/workflows/pages.yml"), "utf8");
  assert.match(workflow, /actions\/deploy-pages@v4/);
  assert.match(workflow, /path: dist/);
});
