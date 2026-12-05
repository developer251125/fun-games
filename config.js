/* Fun Games public config.
   Leave every value as an empty string until Supabase and Turnstile are ready.
   Scores then stay on this device.

   When you are ready, fill in ONLY public values:
   - supabaseUrl: Project URL, like https://abcdefgh.supabase.co
   - supabaseAnonKey: the anon public key (never the secret service key)
   - turnstileSiteKey: the Turnstile site key (never the secret Turnstile key)

   Secret keys belong in Supabase's secret store, not in this file.
   This file is published on the internet. */
window.FUN_GAMES_CONFIG = {
  supabaseUrl: "https://supabase.com/dashboard/project/eoyhdgcarmxnqecarsgy/",
  supabaseAnonKey: "0x4AAAAAAGfkzDRsyLdrEiEO",
  turnstileSiteKey: "0x4AAAAAAGfkzNqNI5B37_VkFnlFKBJV_7Q"
};
