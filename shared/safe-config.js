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

export function keyLooksLikeServiceRole(key) {
  const parts = String(key || "").split(".");
  if (parts.length < 2) return false;
  try {
    const pad = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = pad + "=".repeat((4 - (pad.length % 4)) % 4);
    const json = JSON.parse(atob(padded));
    return json.role === "service_role";
  } catch {
    return false;
  }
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
      reason: "service_role",
      message: "Scores stay on this device. Haris needs to swap the secret key in config.js for the public anon key."
    };
  }
  if (urlSet && keySet && siteSet) {
    return {
      mode: "cloud",
      reason: "ready",
      message: "Scores are shared with friends on every device."
    };
  }
  if ((urlSet || keySet) && !siteSet) {
    return {
      mode: "local",
      reason: "turnstile",
      message: "Scores stay on this device until the Turnstile check is added."
    };
  }
  if ((urlSet || siteSet) && !keySet) {
    return {
      mode: "local",
      reason: "incomplete",
      message: "Scores stay on this device until the score cloud is finished."
    };
  }
  return {
    mode: "local",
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
