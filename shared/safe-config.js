/** Decide whether the public config is safe to use for cloud scores. */

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

function jwtRole(key) {
  const parts = String(key || "").split(".");
  if (parts.length < 3) return "";
  try {
    const pad = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = pad + "=".repeat((4 - (pad.length % 4)) % 4);
    const json = JSON.parse(atob(padded));
    return typeof json.role === "string" ? json.role : "";
  } catch {
    return "";
  }
}

/** True for sb_secret_ keys and for legacy service_role JWTs. Publishable keys are allowed. */
export function keyLooksLikeServiceRole(key) {
  const value = String(key || "").trim();
  if (/^sb_publishable_/i.test(value)) return false;
  if (/^sb_secret_/i.test(value)) return true;
  return jwtRole(value) === "service_role";
}

/** New sb_ keys are not JWTs. Send them only as apikey, not as Authorization Bearer. */
export function apiKeyHeaders(key, extra = {}) {
  const value = String(key || "");
  const headers = { apikey: value, ...extra };
  const legacyJwt = !/^sb_(publishable|secret)_/i.test(value) && value.split(".").length >= 3;
  if (legacyJwt) headers.Authorization = "Bearer " + value;
  return headers;
}

function filled(value) {
  const text = String(value || "").trim();
  if (!text) return false;
  if (/^(your[_\s-]|paste|todo|change\s?me|xxx+|insert|n\/a|none|null|undefined)$/i.test(text)) return false;
  if (/^<.+>$/.test(text)) return false;
  return true;
}

function urlOk(value) {
  try {
    const url = new URL(String(value).trim());
    if (url.protocol === "https:") return true;
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "http:" && local;
  } catch {
    return false;
  }
}

export function inspectConfig(config) {
  const source = config || {};
  const supabaseUrl = String(source.supabaseUrl || "").trim();
  const supabaseAnonKey = String(source.supabaseAnonKey || "").trim();
  const turnstileSiteKey = String(source.turnstileSiteKey || "").trim();
  const urlSet = filled(supabaseUrl) && urlOk(supabaseUrl);
  const keySet = filled(supabaseAnonKey);
  const siteSet = filled(turnstileSiteKey);

  if (keySet && keyLooksLikeServiceRole(supabaseAnonKey)) {
    return {
      mode: "local",
      reads: "local",
      reason: "service_role",
      message: "Scores stay on this device. config.js has a secret key. It needs the publishable key instead."
    };
  }
  if (urlSet && keySet && siteSet) {
    return {
      mode: "cloud",
      reads: "cloud",
      reason: "ready",
      message: "Scores are shared with friends on every device."
    };
  }
  if (urlSet && keySet && !siteSet) {
    return {
      mode: "local",
      reads: "cloud",
      reason: "turnstile",
      message: "The shared leaderboard is on. New scores stay on this device until the Turnstile check is added."
    };
  }
  if ((urlSet || siteSet) && !keySet) {
    return {
      mode: "local",
      reads: "local",
      reason: "incomplete",
      message: "Scores stay on this device until the score cloud is finished."
    };
  }
  return {
    mode: "local",
    reads: "local",
    reason: "unconfigured",
    message: "Scores stay on this device for now. When the score cloud is connected, your name can travel with you."
  };
}

export function gameSlugFromPath(pathname) {
  const parts = String(pathname || "").split("/").filter(Boolean);
  const index = parts.lastIndexOf("games");
  if (index >= 0 && parts[index + 1] && parts[index + 1] !== "index.html") {
    return parts[index + 1];
  }
  return "";
}
