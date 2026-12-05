import { normalizeRecoveryCode, validateName } from "./names.js";
import { apiKeyHeaders, escapeHtml, gameSlugFromPath, inspectConfig } from "./safe-config.js";

export const STORAGE_KEY = "fun-games.v1";
export { gameSlugFromPath };

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function emptyState() {
  return { v: 1, player: null, localNames: {}, localScores: {} };
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem(key) { return map.has(key) ? map.get(key) : null; },
    setItem(key, value) { map.set(key, String(value)); },
    removeItem(key) { map.delete(key); }
  };
}

function safeStorage(storage) {
  if (!storage) return memoryStorage();
  try {
    const probe = STORAGE_KEY + ".probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    return memoryStorage();
  }
}

function wholeScore(score) {
  const value = typeof score === "number" ? score : Number(String(score == null ? "" : score).trim());
  if (!Number.isFinite(value) || value < 0 || Math.floor(value) !== value || value > 1000000) return null;
  return value;
}

async function fetchTimeout(fetchImpl, url, options, ms = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function cssText() {
  return `
.fg-modal{position:fixed;inset:0;z-index:50;background:rgba(43,35,80,.45);display:flex;align-items:flex-end;justify-content:center;padding:16px}
.fg-modal .fg-card{width:min(440px,100%);background:#fffdf8;color:#2b2350;border:4px solid #2b2350;border-radius:28px;box-shadow:0 10px 0 #2b2350;padding:18px 16px 16px;font-family:Fredoka,"Trebuchet MS","Comic Sans MS",sans-serif}
.fg-modal h2{margin:0 0 6px;font-size:28px}
.fg-modal p{margin:6px 0;font-size:17px;line-height:1.35}
.fg-modal label{display:block;font-weight:700;margin-top:10px}
.fg-modal input{width:100%;font:inherit;font-size:18px;padding:12px 14px;border:3px solid #2b2350;border-radius:16px;background:#fff}
.fg-btn{font:inherit;font-weight:700;font-size:18px;border:3px solid #2b2350;border-radius:999px;padding:12px 16px;margin:10px 8px 0 0;cursor:pointer;background:#ffd23f;color:#2b2350;box-shadow:0 4px 0 #2b2350}
.fg-btn:active{transform:translateY(3px);box-shadow:0 1px 0 #2b2350}
.fg-btn.alt{background:#fff}
.fg-btn.ghost{background:transparent;box-shadow:none}
.fg-error{color:#e4426d;font-weight:700;min-height:1.2em}
.fg-code{font-size:34px;letter-spacing:2px;font-weight:700;text-align:center;user-select:text;-webkit-user-select:text;background:#fff;border:3px dashed #5b3a8c;border-radius:16px;padding:10px}
.fg-board{margin:12px auto;max-width:420px;text-align:left;font-family:Fredoka,"Trebuchet MS","Comic Sans MS",sans-serif;color:#2b2350}
.fg-board h2{font-size:22px;margin:0 0 8px;text-align:center}
.fg-board ol{list-style:none;margin:0;padding:0}
.fg-board li{display:flex;justify-content:space-between;gap:8px;background:#fff;border:3px solid #2b2350;border-radius:999px;padding:6px 12px;margin-top:6px;font-weight:700}
.fg-note{text-align:center;font-size:15px;margin:8px 0 0}
.fg-turnstile-host{position:fixed;left:50%;bottom:12px;transform:translateX(-50%);z-index:60}
@media (min-width:700px){.fg-modal{align-items:center}}
`;
}

export function createFunGames(env = {}) {
  const storage = safeStorage(env.localStorage);
  const config = env.config || {};
  const fetchImpl = env.fetch || globalThis.fetch;
  const doc = env.document || null;
  const status = inspectConfig(config);
  let prompting = null;
  let styled = false;
  let acceptedLocalFallback = false;

  function read() {
    try {
      const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || "");
      if (!parsed || typeof parsed !== "object") return emptyState();
      return {
        v: 1,
        player: parsed.player || null,
        localNames: parsed.localNames || {},
        localScores: parsed.localScores || {}
      };
    } catch {
      return emptyState();
    }
  }

  function write(state) {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  }

  function getPlayer() {
    const player = read().player;
    if (!player || !player.name) return null;
    return player;
  }

  function remember(player) {
    const state = read();
    state.player = player;
    if (player && player.mode === "local") state.localNames[player.key] = player.name;
    write(state);
  }

  function forgetPlayer() {
    const state = read();
    state.player = null;
    write(state);
  }

  function saveLocal(slug, player, score) {
    const state = read();
    const bucket = state.localScores[slug] || {};
    const prev = bucket[player.key];
    const improved = !prev || score > prev.score;
    const best = prev ? Math.max(prev.score, score) : score;
    bucket[player.key] = {
      name: player.name,
      score: best,
      at: improved ? new Date().toISOString() : prev.at
    };
    state.localScores[slug] = bucket;
    write(state);
    return { best, improved };
  }

  function localTop(slug, limit) {
    const rows = Object.values((read().localScores || {})[slug] || {});
    rows.sort((a, b) => b.score - a.score || String(a.at).localeCompare(String(b.at)));
    return rows.slice(0, limit).map((row) => ({ name: row.name, score: row.score, at: row.at }));
  }

  function ensureStyle() {
    if (!doc || styled) return;
    const style = doc.createElement("style");
    style.id = "fg-scores-style";
    style.textContent = cssText();
    (doc.head || doc.documentElement).appendChild(style);
    styled = true;
  }

  async function cloudPost(name, payload) {
    const base = String(config.supabaseUrl || "").replace(/\/$/, "");
    const response = await fetchTimeout(fetchImpl, base + "/functions/v1/" + name, {
      method: "POST",
      headers: apiKeyHeaders(config.supabaseAnonKey, {
        "Content-Type": "application/json",
        Accept: "application/json"
      }),
      body: JSON.stringify(payload)
    });
    let data = {};
    try { data = await response.json(); } catch { data = {}; }
    return { status: response.status, data };
  }

  function turnstileMount(container) {
    const usable = container && container !== doc.body && container !== doc.documentElement;
    if (usable) return { host: container, owned: false };
    const host = doc.createElement("div");
    host.className = "fg-turnstile-host";
    (doc.body || doc.documentElement).appendChild(host);
    return { host, owned: true };
  }

  async function turnstileToken(action, container) {
    if (typeof env.getTurnstileToken === "function") return env.getTurnstileToken(action);
    if (!doc || !config.turnstileSiteKey) throw new Error("turnstile");
    await loadTurnstile(doc);
    const turnstile = doc.defaultView ? doc.defaultView.turnstile : globalThis.turnstile;
    if (!turnstile) throw new Error("turnstile");
    const mounted = turnstileMount(container);
    try {
      return await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => finish(reject, new Error("turnstile")), 20000);
        function finish(fn, value) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          fn(value);
        }
        try {
          const widgetId = turnstile.render(mounted.host, {
            sitekey: config.turnstileSiteKey,
            size: "flexible",
            appearance: "interaction-only",
            execution: "execute",
            callback: (token) => finish(resolve, token),
            "error-callback": () => finish(reject, new Error("turnstile")),
            "timeout-callback": () => finish(reject, new Error("turnstile"))
          });
          turnstile.execute(widgetId, { action });
        } catch (err) {
          finish(reject, err);
        }
      });
    } finally {
      if (mounted.owned && mounted.host.remove) mounted.host.remove();
    }
  }

  function openDialog() {
    ensureStyle();
    const previous = read().player;
    if (!doc) return Promise.resolve(previous);
    const overlay = doc.createElement("div");
    overlay.className = "fg-modal";
    overlay.innerHTML = `
      <form class="fg-card" id="fg-form">
        <h2 id="fg-title">${previous ? "Who is playing?" : "What is your name?"}</h2>
        <p>${status.mode === "cloud"
          ? "The first person to pick a name keeps it. Friends will see it on the leaderboard."
          : "Your name stays on this device until the score cloud is connected."}</p>
        <label for="fg-name">Name</label>
        <input id="fg-name" name="name" maxlength="16" autocomplete="nickname" autocapitalize="words" enterkeyhint="done" required>
        <div id="fg-recover-box" hidden>
          <label for="fg-code">Recovery code</label>
          <input id="fg-code" name="code" maxlength="12" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH">
        </div>
        <div id="fg-turnstile"></div>
        <p id="fg-error" class="fg-error" role="alert"></p>
        <button class="fg-btn" type="submit" id="fg-go">This is me</button>
        ${status.mode === "cloud" ? '<button class="fg-btn alt" type="button" id="fg-toggle">I have a recovery code</button>' : ""}
        <button class="fg-btn ghost" type="button" id="fg-skip">Skip for now</button>
      </form>`;
    (doc.body || doc.documentElement).appendChild(overlay);
    const form = overlay.querySelector("#fg-form");
    const nameInput = overlay.querySelector("#fg-name");
    const error = overlay.querySelector("#fg-error");
    const recoverBox = overlay.querySelector("#fg-recover-box");
    const turnstileBox = overlay.querySelector("#fg-turnstile");
    const toggle = overlay.querySelector("#fg-toggle");
    let recoverMode = false;
    if (nameInput && typeof nameInput.focus === "function") nameInput.focus();

    function showError(message) {
      if (error) error.textContent = message || "";
    }

    function showRecoveryCode(playerName, code) {
      form.innerHTML = `
        <h2>Write this code down</h2>
        <p class="fg-code" id="fg-secret">${escapeHtml(code)}</p>
        <p>This is for <strong>${escapeHtml(playerName)}</strong>. You will not see it again. It lets you use the same name on another device.</p>
        <button class="fg-btn" type="button" id="fg-copy">Copy code</button>
        <button class="fg-btn alt" type="button" id="fg-done">I wrote it down</button>`;
      const copy = form.querySelector("#fg-copy");
      const done = form.querySelector("#fg-done");
      if (copy) {
        copy.addEventListener("click", async () => {
          try {
            const clipboard = (doc.defaultView || globalThis).navigator && (doc.defaultView || globalThis).navigator.clipboard;
            if (clipboard) await clipboard.writeText(code);
            copy.textContent = "Copied";
          } catch {
            copy.textContent = "Copy it from the screen";
          }
        });
      }
      return new Promise((resolve) => {
        if (done) done.addEventListener("click", () => resolve());
      });
    }

    if (toggle) {
      toggle.addEventListener("click", () => {
        recoverMode = !recoverMode;
        recoverBox.hidden = !recoverMode;
        toggle.textContent = recoverMode ? "I need a new name" : "I have a recovery code";
        showError("");
      });
    }

    return new Promise((resolve) => {
      const finish = (player) => {
        if (overlay.parentNode) overlay.remove();
        if (player && player.name && !player.token) acceptedLocalFallback = true;
        resolve(player && player.name ? player : null);
      };
      overlay.querySelector("#fg-skip").addEventListener("click", () => finish(previous));
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const parsed = validateName(nameInput.value);
        if (!parsed.ok) {
          showError(parsed.error);
          return;
        }
        const go = overlay.querySelector("#fg-go");
        if (go) go.disabled = true;
        try {
          if (status.mode !== "cloud") {
            const state = read();
            if (state.localNames[parsed.key] && (!previous || previous.key !== parsed.key)) {
              showError("That name is already used on this device. Pick another.");
              return;
            }
            const player = { name: parsed.name, key: parsed.key, token: null, mode: "local" };
            remember(player);
            finish(player);
            return;
          }

          let token = "";
          try {
            token = await turnstileToken(recoverMode ? "recover" : "claim", turnstileBox);
          } catch {
            if (previous && previous.token && previous.key === parsed.key) {
              finish(previous);
              return;
            }
            showError("The check did not load, so this name stays on this device.");
            const player = { name: parsed.name, key: parsed.key, token: null, mode: "local" };
            remember(player);
            finish(player);
            return;
          }

          const endpoint = recoverMode ? "recover-name" : "claim-name";
          const payload = recoverMode
            ? { name: parsed.name, recoveryCode: normalizeRecoveryCode(form.querySelector("#fg-code") && form.querySelector("#fg-code").value), turnstileToken: token }
            : { name: parsed.name, playerToken: previous && previous.token, turnstileToken: token };
          let result;
          try {
            result = await cloudPost(endpoint, payload);
          } catch {
            if (previous && previous.token && previous.key === parsed.key) {
              finish(previous);
              return;
            }
            showError("The score cloud could not be reached, so this name stays on this device.");
            const player = { name: parsed.name, key: parsed.key, token: null, mode: "local" };
            remember(player);
            finish(player);
            return;
          }

          if (!result.data || result.data.ok !== true) {
            showError((result.data && result.data.message) || "Please try again.");
            if (result.data && result.data.error === "name_taken" && recoverBox) {
              recoverBox.hidden = false;
              recoverMode = true;
            }
            return;
          }

          const player = {
            name: result.data.name || parsed.name,
            key: (result.data.name || parsed.name).toLocaleLowerCase("en-US"),
            token: result.data.playerToken || (previous && previous.token) || null,
            mode: result.data.playerToken || (previous && previous.token) ? "cloud" : "local"
          };
          if (!player.token) {
            showError("The score cloud did not return a key. Please try again.");
            return;
          }
          remember(player);
          if (result.data.recoveryCode) await showRecoveryCode(player.name, result.data.recoveryCode);
          finish(player);
        } finally {
          const button = overlay.querySelector("#fg-go");
          if (button) button.disabled = false;
        }
      });
    });
  }

  async function ensurePlayer(options = {}) {
    const existing = getPlayer();
    if (!options.force && existing) {
      if (existing.token || status.mode !== "cloud" || acceptedLocalFallback) return existing;
    }
    if (!prompting) {
      prompting = openDialog().finally(() => { prompting = null; });
    }
    return prompting;
  }

  async function saveScore(gameSlug, score) {
    const slug = String(gameSlug || "");
    const whole = wholeScore(score);
    if (!SLUG.test(slug) || slug.length > 40 || whole == null) {
      return { ok: false, stored: "skipped", message: "That score could not be saved." };
    }
    const player = await ensurePlayer();
    if (!player) {
      return { ok: false, stored: "skipped", message: "Score not saved. Add your name to keep it." };
    }
    const localResult = () => {
      const saved = saveLocal(slug, player, whole);
      return {
        ok: true,
        stored: "local",
        name: player.name,
        gameSlug: slug,
        score: saved.best,
        submitted: whole,
        improved: saved.improved,
        message: saved.improved
          ? "Score saved on this device."
          : "Saved on this device. Your best is still " + saved.best + "."
      };
    };

    if (status.mode !== "cloud" || !player.token) return localResult();

    try {
      const token = await turnstileToken("score", null);
      const result = await cloudPost("submit-score", {
        gameSlug: slug,
        score: whole,
        playerToken: player.token,
        turnstileToken: token
      });
      if (result.data && result.data.ok) {
        saveLocal(slug, player, whole);
        return {
          ok: true,
          stored: "cloud",
          name: result.data.name || player.name,
          gameSlug: slug,
          score: result.data.score,
          submitted: whole,
          improved: result.data.improved,
          message: result.data.message || "Score saved to the leaderboard!"
        };
      }
      const fallback = localResult();
      fallback.message = ((result.data && result.data.message) || "The score cloud said no.") + " It was saved on this device instead.";
      return fallback;
    } catch {
      const fallback = localResult();
      fallback.message = "Score saved on this device. The score cloud could not be reached.";
      return fallback;
    }
  }

  async function getTopScores(gameSlug, limit = 10) {
    const slug = String(gameSlug || "");
    const size = Math.max(1, Math.min(50, Number(limit) || 10));
    if (!SLUG.test(slug)) return { scores: [], source: "local", message: "" };
    if (status.reads === "cloud") {
      try {
        const base = String(config.supabaseUrl || "").replace(/\/$/, "");
        const url = base + "/rest/v1/scores?select=player_name,score,updated_at&game_slug=eq." +
          encodeURIComponent(slug) + "&order=score.desc,updated_at.asc&limit=" + size;
        const response = await fetchTimeout(fetchImpl, url, {
          headers: apiKeyHeaders(config.supabaseAnonKey, { Accept: "application/json" })
        });
        if (!response.ok) throw new Error("leaderboard " + response.status);
        const rows = await response.json();
        const scores = (Array.isArray(rows) ? rows : []).map((row) => ({
          name: row.player_name,
          score: row.score,
          at: row.updated_at
        }));
        return { scores, source: "cloud", message: status.mode === "cloud" ? "" : status.message };
      } catch {
        return {
          scores: localTop(slug, size),
          source: "local",
          message: "The leaderboard could not be loaded. Showing scores from this device."
        };
      }
    }
    return { scores: localTop(slug, size), source: "local", message: "" };
  }

  function paintBoardMessage(element, message) {
    if (!element) return;
    ensureStyle();
    element.innerHTML = '<section class="fg-board" aria-live="polite" aria-label="Top players"><h2>🏆 Top players</h2><p class="fg-note">' +
      escapeHtml(message) + "</p></section>";
  }

  function mountLeaderboard(element, gameSlug, limit = 10) {
    if (!element) return Promise.resolve();
    paintBoardMessage(element, "Loading scores…");
    return getTopScores(gameSlug, limit).then((result) => {
      const items = (result.scores || []).map((row, index) =>
        `<li><span>${index + 1}. ${escapeHtml(row.name)}</span><span>${escapeHtml(row.score)}</span></li>`
      ).join("");
      const empty = items ? "" : '<p class="fg-note">No scores yet. You could be first!</p>';
      const note = result.message ? `<p class="fg-note">${escapeHtml(result.message)}</p>` : "";
      element.innerHTML = `<section class="fg-board" aria-live="polite" aria-label="Top players"><h2>🏆 Top players</h2><ol>${items}</ol>${empty}${note}</section>`;
      return result;
    }, () => {
      paintBoardMessage(element, "The leaderboard could not be loaded.");
    });
  }

  function scrollIntoView(element) {
    if (!element || typeof element.scrollIntoView !== "function") return;
    try { element.scrollIntoView({ block: "center" }); } catch { /* older browsers */ }
  }

  // Sets the saving message immediately, then fills in the result and the board.
  function publishScore(note, board, slug, score, limit = 5) {
    if (note) note.textContent = "Saving…";
    paintBoardMessage(board, "Saving your score…");
    scrollIntoView(note || board);
    return (async () => {
      let result;
      try {
        result = await saveScore(slug, score);
      } catch {
        result = { ok: false, stored: "skipped", message: "That score could not be saved." };
      }
      if (note) note.textContent = (result && result.message) || "That score could not be saved.";
      scrollIntoView(note || board);
      try {
        await mountLeaderboard(board, slug, limit);
      } catch {
        paintBoardMessage(board, "The leaderboard could not be loaded.");
      }
      return result;
    })();
  }

  function gameSlug() {
    const pathname = env.location ? env.location.pathname : (globalThis.location ? globalThis.location.pathname : "");
    return gameSlugFromPath(pathname);
  }

  return {
    saveScore,
    publishScore,
    getTopScores,
    mountLeaderboard,
    ensurePlayer,
    getPlayer,
    forgetPlayer,
    gameSlug,
    status
  };
}

function loadTurnstile(doc) {
  const view = doc.defaultView || globalThis;
  if (view.turnstile) return Promise.resolve();
  if (view.__fgTurnstile) return view.__fgTurnstile;
  view.__fgTurnstile = new Promise((resolve, reject) => {
    const script = doc.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("turnstile"));
    (doc.head || doc.documentElement).appendChild(script);
  });
  return view.__fgTurnstile;
}

if (typeof document !== "undefined") {
  const browser = createFunGames({
    localStorage: globalThis.localStorage,
    document,
    fetch: globalThis.fetch,
    config: globalThis.FUN_GAMES_CONFIG || {},
    location: globalThis.location
  });
  globalThis.FunGames = browser;
  globalThis.dispatchEvent(new Event("fun-games-ready"));
}
