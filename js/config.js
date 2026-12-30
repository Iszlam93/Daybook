/*
 * Daybook site configuration.
 * Leave a value empty to switch that feature off. Everything else keeps working.
 * See worker/README.md for the Notion helper and docs/ACCOUNTS.md for accounts and visitor counts.
 */
window.DAYBOOK_CONFIG = {
  // URL of your deployed Notion helper, for example "https://daybook-helper.yourname.workers.dev"
  helperUrl: "https://daybook-helper.islam-elsaid.workers.dev",
  // The OAuth client ID of your Notion public integration (this is not a secret)
  notionClientId: "414d872b-594c-81e1-ba72-003764227b69",

  // Optional accounts and sync (docs/ACCOUNTS.md). Both values are public by design:
  // the "anon" key only allows what the database rules in supabase/schema.sql allow.
  supabaseUrl: "",       // for example "https://abcdefghijkl.supabase.co"
  supabaseAnonKey: "",   // Project Settings, API keys, the "anon public" key
  googleSignIn: false,   // set to true once Google is switched on in Supabase

  // Optional visitor counts with Cloudflare Web Analytics (no cookies). Paste the token from the snippet.
  cfAnalyticsToken: ""
};
