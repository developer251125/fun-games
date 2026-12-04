import "../shared/scores.js";
import { escapeHtml } from "../shared/safe-config.js";

const COLORS = ["#ffd23f", "#9be7a6", "#a9d1ff", "#ffb8c9", "#e6d6ff", "#ffd0a8"];
const grid = document.querySelector("#grid");
const banner = document.querySelector("#banner");
const who = document.querySelector("#who");

function paintWho() {
  const player = window.FunGames.getPlayer();
  who.textContent = player ? "Hi, " + player.name : "Who is playing?";
}

function safeThumb(slug, thumbnail) {
  if (!thumbnail) return "";
  if (!/^[a-zA-Z0-9._/-]+$/.test(thumbnail) || thumbnail.includes("..")) return "";
  return "games/" + slug + "/" + thumbnail.replace(/^\//, "");
}

function scoreList(result) {
  if (!result) return '<p class="empty-score">Loading scores…</p>';
  const scores = result.scores || [];
  if (!scores.length) return '<p class="empty-score">No scores yet. You could be first!</p>';
  return "<ol class=\"tops\">" + scores.map((row, index) =>
    "<li><span>" + (index + 1) + ". " + escapeHtml(row.name) + "</span><span>" + escapeHtml(row.score) + "</span></li>"
  ).join("") + "</ol>";
}

function card(game, result, index) {
  const thumb = safeThumb(game.slug, game.thumbnail);
  const face = thumb
    ? '<img src="' + escapeHtml(thumb) + '" alt="">'
    : escapeHtml(game.emoji || "🎮");
  const note = result && result.message && result.source === "local" && window.FunGames.status.mode === "cloud"
    ? '<p class="empty-score">Scores from this device</p>'
    : "";
  return '<a class="card" data-slug="' + escapeHtml(game.slug) + '" href="games/' + escapeHtml(game.slug) + '/">' +
    '<div class="face" style="background:' + COLORS[index % COLORS.length] + '">' + face + "</div>" +
    "<h2>" + escapeHtml(game.title) + "</h2>" +
    "<p>" + escapeHtml(game.description || "") + "</p>" +
    '<p class="by">Made by ' + escapeHtml(game.author || "a friend") + "</p>" +
    scoreList(result) + note +
    '<p class="play">Play →</p></a>';
}

async function showGames() {
  banner.textContent = window.FunGames.status.message;
  let payload;
  try {
    const response = await fetch(new URL("../games.json", import.meta.url));
    if (!response.ok) throw new Error("missing");
    payload = await response.json();
  } catch {
    grid.innerHTML = '<p class="empty">The games list is missing. It is built when the site is published.</p>';
    return;
  }
  const games = Array.isArray(payload.games) ? payload.games : [];
  if (!games.length) {
    grid.innerHTML = '<p class="empty">No games yet. Copy the template folder into games to add one.</p>';
    return;
  }
  grid.innerHTML = games.map((game, index) => card(game, null, index)).join("");
  const lists = await Promise.all(games.map((game) =>
    window.FunGames.getTopScores(game.slug, 3).catch(() => ({ scores: [], source: "local", message: "" }))
  ));
  grid.innerHTML = games.map((game, index) => card(game, lists[index], index)).join("");
}

who.addEventListener("click", async () => {
  who.disabled = true;
  try {
    await window.FunGames.ensurePlayer({ force: true });
    paintWho();
    await showGames();
  } finally {
    who.disabled = false;
  }
});

paintWho();
showGames();
