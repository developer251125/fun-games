# Fun Games

A small website where Muzammil and his friends can play little games. Haris publishes it free on GitHub Pages.

The games are plain HTML. There is no build tool to learn and no accounts with email or passwords. Until the score cloud is connected, scores stay on the device you are using.

Live site (after the one Pages switch below): <https://developer251125.github.io/fun-games/>

## Add a game

A game is a folder. The folder name is the game's short name, called a slug. Use lowercase letters, numbers, and hyphens, like `star-tap`.

1. Copy the folder `template/game`.
2. Paste the copy inside `games` and rename it. Example: `games/star-tap`.
3. Open `games/star-tap/game.json` and change it:

```json
{
  "title": "Star Tap",
  "emoji": "⭐",
  "description": "Tap the star before the time runs out.",
  "author": "Muzammil",
  "maxScore": 500
}
```

- `title`: the name on the home page (1 to 40 characters).
- `emoji`: one emoji. Or delete emoji and add `"thumbnail": "cover.png"` for a picture in the same folder.
- `description`: one short sentence (1 to 140 characters).
- `author`: who made it.
- `maxScore`: the highest score a real player can reach, plus a little room. Scores above this are rejected. A perfect game of Math Land is 180, so its cap is 200.

4. Open `index.html` and make the game. Keep these two lines:

```html
<script src="../../config.js"></script>
<script type="module" src="../../shared/scores.js"></script>
```

5. When the game ends, save the score. The slug is the folder name:

```html
<script>
  var slug = FunGames.gameSlug();
  FunGames.saveScore(slug, score);
  FunGames.mountLeaderboard(document.querySelector("#board"), slug, 10);
</script>
```

`saveScore` asks for a name if this device does not have one yet. `getTopScores(slug, 10)` returns the list if you want to draw it yourself.

6. On your computer, refresh the games list, then commit and push:

```bash
node scripts/build-manifest.mjs
git add games/star-tap games.json
git commit -m "Add Star Tap"
git push
```

GitHub rebuilds the list on every push to `main`. Wait about a minute, then refresh the site.

Folders inside `games` whose names start with `_` or `.` are ignored. The template stays in `template/game` so you can copy it again.

## Play on your computer

From this folder:

```bash
node scripts/build-manifest.mjs
python3 -m http.server 8080
```

Open <http://127.0.0.1:8080/>. Do not open the HTML files directly from the file list. The home page has to fetch `games.json`.

`npm test` runs the checks. `npm run build` writes a `dist` folder that matches what GitHub publishes.

## Names and scores

A player is just a name.

- 2 to 16 characters. Letters, numbers, spaces, an apostrophe, or a hyphen.
- The first person to claim a name keeps it. `Muzammil` and `muzammil` are the same name.
- Rude names are refused.
- Claiming a name stores a secret on that device. Only that secret can post scores for the name. The server stores a hash of the secret, not the secret itself.
- The first time a name is claimed in the score cloud, a short recovery code appears once. Write it in a notebook. On another device, choose "I have a recovery code". That moves the name to the new device. The old device will need the code again if you want scores saved there too.
- Each game keeps a player's best score.
- A score has to be a whole number, at least 0, and no higher than that game's `maxScore`.
- Same player, same game: wait a few seconds between saves. There is also a limit per device so a script cannot flood the board.

Before Supabase and Turnstile are filled in, none of the cloud rules can be checked on a server. The name and the best score are saved in this browser instead, and the page says so.

## Shared score helper

`shared/scores.js` is the piece every game can use:

| Function | What it does |
| --- | --- |
| `FunGames.ensurePlayer()` | Asks for a name if needed. Returns `{ name, token, mode }`. |
| `FunGames.getPlayer()` | The name on this device, or `null`. |
| `FunGames.saveScore(slug, score)` | Saves a whole-number score. |
| `FunGames.getTopScores(slug, 10)` | Top scores, cloud or this device. |
| `FunGames.mountLeaderboard(element, slug, 10)` | Draws a leaderboard inside an element. |
| `FunGames.gameSlug()` | The folder name under `games/`. |
| `FunGames.forgetPlayer()` | Clears the name on this device only. |

`config.js` is public. Leave the three strings empty until the steps below are done. Never put the Supabase service key or the Turnstile secret in that file. If a service key is pasted there by mistake, the site ignores it and keeps scores on the device.

## Connect the score cloud

Do these once. The site keeps working, with on-device scores, until the last step is pushed.

### 1. Create a Supabase project

1. Sign in at <https://supabase.com> (the free plan is enough).
2. New project. Pick a region close to you. Save the database password somewhere private.
3. Wait until the project status is healthy.
4. Open **Project Settings → API**.
5. Copy the **Project URL**. It looks like `https://abcdefgh.supabase.co`.
6. Copy the **anon public** key. Do not copy the service_role key or any key labeled secret.

### 2. Run the SQL

1. In the project, open **SQL Editor → New query**.
2. Paste the whole file `supabase/migrations/20261204120000_init.sql`.
3. Run it.

This creates `players`, `scores`, and `rate_limits`, turns on row level security, and lets the public anon key read leaderboard columns only. It cannot read token hashes or write rows. Writes happen in the Edge Functions, which use the service role on the server.

### 3. Create the Turnstile widget

1. Open the Cloudflare dashboard → **Turnstile** → **Add widget**. Direct link pattern: <https://dash.cloudflare.com/> then Turnstile.
2. Widget name: `Fun Games`.
3. Add the hostname `developer251125.github.io`.
4. Add `localhost` too if you want to test the cloud from your computer.
5. Widget mode: **Managed**.
6. Copy the **site key**. It is public. It goes in `config.js`.
7. Copy the **secret key**. It stays in Supabase. It must not go in `config.js` or in git.

### 4. Set secrets and deploy the functions

Install the Supabase CLI if you do not have it: <https://supabase.com/docs/guides/cli>

From this folder, with your project ref (the letters in the Project URL):

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase secrets set \
  TURNSTILE_SECRET_KEY="paste-the-turnstile-secret" \
  TOKEN_PEPPER="$(openssl rand -hex 32)" \
  GAMES_MANIFEST_URL="https://developer251125.github.io/fun-games/games.json" \
  TURNSTILE_ALLOWED_HOSTS="developer251125.github.io,localhost,127.0.0.1"
npx supabase functions deploy claim-name
npx supabase functions deploy submit-score
npx supabase functions deploy recover-name
```

`TOKEN_PEPPER` is a long random string used when hashing device secrets. Do not commit it. Supabase already gives the functions `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. You do not set those yourself, and you do not put them in the website.

`supabase/config.toml` sets `verify_jwt = false` because players do not have Supabase logins. Each function checks the device secret itself.

When you add a new game later, you do not redeploy the functions. They read `maxScore` from the published `games.json` (and fall back to Math Land's cap of 200 if that file cannot be fetched).

### 5. Fill in config.js

```js
window.FUN_GAMES_CONFIG = {
  supabaseUrl: "https://abcdefgh.supabase.co",
  supabaseAnonKey: "the-anon-public-key",
  turnstileSiteKey: "the-turnstile-site-key"
};
```

Commit and push that file. The anon key and the Turnstile site key are meant to be public. The service key and the Turnstile secret are not in this file.

### 6. Turn on GitHub Pages

The workflow is already in `.github/workflows/pages.yml`. GitHub will not publish it until Pages is set to **GitHub Actions**. That switch cannot be flipped from the repo files.

1. Open <https://github.com/developer251125/fun-games/settings/pages>
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. If that choice is missing, push this repo first, then open the setting again.
4. Open the **Actions** tab. The workflow **Publish to GitHub Pages** should run on the push to `main` and finish green.
5. The site is <https://developer251125.github.io/fun-games/>

If the deploy job says it cannot find the Pages site or the `github-pages` environment, the source is not GitHub Actions yet. Fix step 2 and re-run the workflow from the Actions tab.

## What gets published

The workflow builds `dist/` and deploys that folder. It includes the home page, `config.js`, the games, and the score helper. It does not include `supabase/`, the tests, or this README. `games.json` is generated from each `games/<slug>/game.json` plus `index.html`.

## Troubleshooting

- The home page says the games list is missing. Run `node scripts/build-manifest.mjs`, or open the site through the local server, not as a file.
- A new game does not appear. The folder name must be a slug, and `game.json` needs title, description, author, maxScore, and an emoji or thumbnail. The Actions log prints the reason.
- Names save but the banner still says scores stay on this device. One of the three `config.js` values is empty, or the anon key was actually the secret service key.
- Claim or score says the check failed. The Turnstile secret, site key, or hostname does not match. The widget hostname must be `developer251125.github.io`.
- A fair score is rejected. Raise `maxScore` in that game's `game.json` to the real maximum, push, and wait for the functions' five-minute cache.
- "That name belongs to another player." Use the recovery code, or pick a different spelling.
