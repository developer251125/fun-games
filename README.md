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

`config.js` is public. It now has the project URL and the publishable key (`sb_publishable_...`). The Turnstile site key is still empty, so the shared leaderboard can be read and new scores stay on this device. Never put a secret key (`sb_secret_...`) or the old service-role JWT in that file. If one is pasted there by mistake, the site ignores it and keeps scores on the device.

## Connect the score cloud

The Supabase project exists, the SQL has been run, and `config.js` already has:

- Project URL: `https://eoyhdgcarmxnqecarsgy.supabase.co`
- Publishable key: the `sb_publishable_...` value (this replaced the old anon JWT)
- Turnstile site key: still empty

Supabase now has two public-safe names and two secret names:

| Put in `config.js` | Keep off the website |
| --- | --- |
| Publishable key, `sb_publishable_...` | Secret key, `sb_secret_...` |
| Old anon JWT, if you still have one | Old service-role JWT |

The publishable key can read the leaderboard. It cannot read player secrets or insert scores. That was checked against the live project.

While `turnstileSiteKey` is empty, this website reads the shared board and saves new names and scores on the device. It does not call the Edge Functions. On the server, Turnstile is required only after `TURNSTILE_SECRET_KEY` is set. Before that secret exists, a direct call to a deployed function would skip the check, so set the secret in the same sitting as the deploy.

### 1. Create the Turnstile widget

1. Open the Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Widget name: `Fun Games`.
3. Add the hostname `developer251125.github.io`.
4. Add `localhost` too if you want to test the cloud from your computer.
5. Widget mode: **Managed**.
6. Copy the **site key**. It is public. It goes in `config.js` later.
7. Copy the **secret key**. It stays in Supabase. It must not go in `config.js` or in git.

### 2. Set secrets and deploy the functions

Install the Supabase CLI if you do not have it: <https://supabase.com/docs/guides/cli>

Do not set `SUPABASE_SERVICE_ROLE_KEY` or `SUPABASE_SECRET_KEYS` yourself. Supabase injects them. The functions use `SUPABASE_SECRET_KEYS` (the `default` secret key) when it is present, and otherwise `SUPABASE_SERVICE_ROLE_KEY`.

Publishable keys are not JWTs, so the gateway's JWT check has to be off. `supabase/config.toml` sets `verify_jwt = false`, and the deploy command repeats it with `--no-verify-jwt`.

```bash
npx supabase login
npx supabase link --project-ref eoyhdgcarmxnqecarsgy
npx supabase secrets set \
  TURNSTILE_SECRET_KEY="paste-the-turnstile-secret" \
  TOKEN_PEPPER="$(openssl rand -hex 32)" \
  GAMES_MANIFEST_URL="https://developer251125.github.io/fun-games/games.json" \
  TURNSTILE_ALLOWED_HOSTS="developer251125.github.io,localhost,127.0.0.1"
npx supabase functions deploy claim-name --no-verify-jwt
npx supabase functions deploy submit-score --no-verify-jwt
npx supabase functions deploy recover-name --no-verify-jwt
```

`TOKEN_PEPPER` is a long random string used when hashing device secrets. Do not commit it.

When you add a new game later, you do not redeploy the functions. They read `maxScore` from the published `games.json` (and fall back to Math Land's cap of 200 if that file cannot be fetched).

### 3. Add the Turnstile site key

In `config.js`, set `turnstileSiteKey` to the site key from step 1. Leave the URL and publishable key as they are. Commit and push.

After that push, new names and scores go to the shared board. The site key is public. The Turnstile secret is not.

### Pages

The site is already published at <https://developer251125.github.io/fun-games/> from GitHub Actions. A push to `main` updates it.

## What gets published

The workflow builds `dist/` and deploys that folder. It includes the home page, `config.js`, the games, and the score helper. It does not include `supabase/`, the tests, or this README. `games.json` is generated from each `games/<slug>/game.json` plus `index.html`.

## Troubleshooting

- The home page says the games list is missing. Run `node scripts/build-manifest.mjs`, or open the site through the local server, not as a file.
- A new game does not appear. The folder name must be a slug, and `game.json` needs title, description, author, maxScore, and an emoji or thumbnail. The Actions log prints the reason.
- The banner says new scores stay on this device. That is expected until `turnstileSiteKey` is filled in. The shared board can still load.
- Names save on the device even after Turnstile is added. `config.js` may contain a secret key instead of the publishable key, or the functions were deployed without `--no-verify-jwt`.
- Claim says "The score cloud hiccuped." Run `supabase/migrations/20261205174500_fix_bump_rate_limit_hits.sql` in the SQL editor if the logs say `hits` is ambiguous. If the logs say `permission denied for table players`, run `supabase/migrations/20261205180000_grant_service_role_dml.sql`. Neither one needs a function redeploy. The live project already has both.
- Claim or score says the check failed. The Turnstile secret, site key, or hostname does not match. The widget hostname must be `developer251125.github.io`.
- A fair score is rejected. Raise `maxScore` in that game's `game.json` to the real maximum, push, and wait for the functions' five-minute cache.
- "That name belongs to another player." Use the recovery code, or pick a different spelling.
