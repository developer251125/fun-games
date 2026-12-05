/* Fun Games public config.
   supabaseUrl is the project URL.
   supabaseAnonKey is the publishable key. It is safe on the public site.
   turnstileSiteKey stays empty until the Turnstile widget exists.
   Until then, the shared leaderboard can be read, and new scores stay on this device.

   Never put a secret key in this file. Secret keys and the old long service
   key belong in Supabase's own secret store, not in git. */
window.FUN_GAMES_CONFIG = {
  supabaseUrl: "https://eoyhdgcarmxnqecarsgy.supabase.co",
  supabaseAnonKey: "sb_publishable_sva7nrSqlONIIAku0Wvz6w_Cqi67wWJ",
  turnstileSiteKey: ""
};
