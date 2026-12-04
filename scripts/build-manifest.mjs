import fs from "node:fs";
import path from "node:path";

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE = /\.(png|jpe?g|gif|webp|svg)$/i;

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    throw new Error(file + " is not valid JSON. " + err.message);
  }
}

export function buildManifest(rootDir) {
  const gamesDir = path.join(rootDir, "games");
  if (!fs.existsSync(gamesDir)) {
    throw new Error("Add a games folder with one folder per game.");
  }
  const slugs = fs.readdirSync(gamesDir).filter((name) => {
    if (name.startsWith("_") || name.startsWith(".")) return false;
    return fs.statSync(path.join(gamesDir, name)).isDirectory();
  });

  const games = slugs.map((slug) => {
    if (!SLUG.test(slug) || slug.length > 40) {
      throw new Error(
        "The folder games/" + slug + " needs a short name made of lowercase letters, numbers, and hyphens. Example: star-tap"
      );
    }
    const folder = path.join(gamesDir, slug);
    const html = path.join(folder, "index.html");
    const metaFile = path.join(folder, "game.json");
    if (!fs.existsSync(html)) throw new Error("games/" + slug + "/index.html is missing.");
    if (!fs.existsSync(metaFile)) throw new Error("games/" + slug + "/game.json is missing.");
    const meta = readJson(metaFile);
    const title = typeof meta.title === "string" ? meta.title.trim() : "";
    const description = typeof meta.description === "string" ? meta.description.trim() : "";
    const author = typeof meta.author === "string" ? meta.author.trim() : "";
    const emoji = typeof meta.emoji === "string" ? meta.emoji.trim() : "";
    const thumbnail = typeof meta.thumbnail === "string" ? meta.thumbnail.trim() : "";
    if (title.length < 1 || title.length > 40) {
      throw new Error("games/" + slug + "/game.json needs a title (1 to 40 characters).");
    }
    if (description.length < 1 || description.length > 140) {
      throw new Error("games/" + slug + "/game.json needs a description (1 to 140 characters).");
    }
    if (author.length < 1 || author.length > 40) {
      throw new Error("games/" + slug + "/game.json needs an author (1 to 40 characters).");
    }
    if (!Number.isInteger(meta.maxScore) || meta.maxScore < 1 || meta.maxScore > 1000000) {
      throw new Error("games/" + slug + "/game.json needs maxScore, the highest score a real play can reach.");
    }
    if (!emoji && !thumbnail) {
      throw new Error("games/" + slug + "/game.json needs an emoji or a thumbnail.");
    }
    if ([...emoji].length > 8) {
      throw new Error("games/" + slug + "/game.json emoji is too long.");
    }
    if (thumbnail) {
      if (!IMAGE.test(thumbnail) || thumbnail.includes("..") || path.isAbsolute(thumbnail)) {
        throw new Error("games/" + slug + " thumbnail must be an image file inside the game folder.");
      }
      if (!fs.existsSync(path.join(folder, thumbnail))) {
        throw new Error("games/" + slug + "/" + thumbnail + " was not found.");
      }
    }
    return {
      slug,
      title,
      emoji,
      thumbnail,
      description,
      author,
      maxScore: meta.maxScore,
      path: "games/" + slug + "/"
    };
  }).sort((a, b) => a.title.localeCompare(b.title) || a.slug.localeCompare(b.slug));

  const file = path.join(rootDir, "games.json");
  const next = JSON.stringify({ games }, null, 2) + "\n";
  const prev = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  if (prev !== next) fs.writeFileSync(file, next);
  return games;
}
