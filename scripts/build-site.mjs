import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { keyLooksLikeServiceRole } from "../shared/safe-config.js";
import { buildManifest } from "./build-manifest.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const namesFrom = path.join(root, "supabase/functions/_shared/names.js");
const namesTo = path.join(root, "shared/names.js");
fs.copyFileSync(namesFrom, namesTo);
buildManifest(root);

const dist = path.join(root, "dist");
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const src = path.join(from, entry.name);
    const dest = path.join(to, entry.name);
    if (entry.isDirectory()) copyDir(src, dest);
    else if (entry.isFile()) fs.copyFileSync(src, dest);
  }
}

for (const file of ["index.html", "config.js", "favicon.svg", "site.webmanifest", "games.json", ".nojekyll"]) {
  fs.copyFileSync(path.join(root, file), path.join(dist, file));
}
for (const dir of ["css", "js", "shared", "games"]) {
  copyDir(path.join(root, dir), path.join(dist, dir));
}

const publishedConfig = fs.readFileSync(path.join(dist, "config.js"), "utf8");
const publishedKey = (publishedConfig.match(/supabaseAnonKey:\s*"([^"]*)"/) || [])[1] || "";
if (keyLooksLikeServiceRole(publishedKey)) {
  throw new Error("config.js is using a secret key. Put the publishable key there instead.");
}
