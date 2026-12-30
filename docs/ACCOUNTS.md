# Accounts, sync and visitor counts

Both are optional. Until the values in `js/config.js` are filled in, Daybook works exactly as before: no account button, nothing counted.

- **Accounts and sync** use [Supabase](https://supabase.com) (free plan). People sign in with a code sent by email, or with Google. No passwords.
- **Visitor counts** use [Cloudflare Web Analytics](https://www.cloudflare.com/web-analytics/) (free, no cookies) plus a few anonymous step counts stored in the same Supabase project.

## How sync works

The whole Daybook of one person is one row in the `daybook_state` table. Each device remembers what it changed since it last synced. When it syncs, it reads the row, puts its own changes on top, and saves the result. If two devices edit the same task at the same moment, the last one to sync wins for that task. Everything else merges.

Notion access keys and Obsidian folders are never uploaded. People connect those once per device.

Database rules (row level security) mean a signed-in person can only read and write their own row. The `anon` key in `config.js` is public by design and cannot read anyone's data.

## Set up accounts (about 20 minutes)

### 1. Create the Supabase project

1. Sign up at <https://supabase.com> and choose **New project**.
2. Name it `daybook`. For **Region**, pick **Central EU (Frankfurt)**, which the privacy page promises.
3. Save the database password somewhere safe. Daybook does not need it.

### 2. Create the tables

1. Open **SQL Editor**, choose **New query**.
2. Paste everything from [`supabase/schema.sql`](../supabase/schema.sql) and choose **Run**. It should say "Success. No rows returned".

### 3. Tell Supabase where Daybook lives

**Authentication, URL Configuration**:

- **Site URL**: `https://iszlam93.github.io/Daybook/app/`
- **Redirect URLs**: add `https://iszlam93.github.io/Daybook/app/` and, for testing on your own computer, `http://localhost:8080/app/`

### 4. Make the sign-in email show a code

People who installed Daybook on a phone need the code, because tapping a link opens the browser instead of the app.

**Authentication, Emails, Templates, Magic Link**. Set the subject to `Your Daybook sign-in code` and the body to:

```html
<h2>Sign in to Daybook</h2>
<p>Your code is:</p>
<p style="font-size:28px;font-weight:700;letter-spacing:4px">{{ .Token }}</p>
<p>Type it in Daybook, or <a href="{{ .ConfirmationURL }}">click here to sign in</a>.</p>
<p>The code works for one hour. If you didn't ask for it, you can ignore this email.</p>
```

Do the same for **Confirm signup**, since new people get that one the first time.

### 5. Let Supabase send email to everyone

Supabase's built-in email only reaches the addresses of your own Supabase team, and only a few an hour. For real users, connect a free email service under **Authentication, Emails, SMTP Settings**:

- **Brevo** (free, 300 emails a day): create an account, verify the sender address you want to use, then copy the SMTP host, port, login and key from **SMTP & API**.
- **Resend** (free, 3,000 a month): needs a domain you own, for example `daybook.yourname.com`.

Until this is done, use Google sign-in (step 6) and keep email sign-in for testing with your own address.

### 6. Turn on Google sign-in

1. In [Google Cloud Console](https://console.cloud.google.com), create a project, then **APIs & Services, OAuth consent screen**: choose **External**, add the app name "Daybook", your email, and the privacy page link `https://iszlam93.github.io/Daybook/privacy/`. Then choose **Publish app**. Basic email sign-in does not need Google's review.
2. **Credentials, Create credentials, OAuth client ID**, type **Web application**. Under **Authorized redirect URIs**, add `https://YOUR-PROJECT.supabase.co/auth/v1/callback` (Supabase shows the exact address on its Google page).
3. In Supabase, **Authentication, Sign In / Providers, Google**: switch it on and paste the client ID and secret.

### 7. Fill in `js/config.js`

From Supabase **Project Settings, API Keys**:

```js
supabaseUrl: "https://YOUR-PROJECT.supabase.co",
supabaseAnonKey: "eyJ...",      // the "anon public" key, never the service_role key
googleSignIn: true,             // only after step 6
```

Push to `main`. GitHub Pages updates in a minute or two.

### 8. Try it

1. Open the app, go to **Settings, Account**, and sign in with your own email.
2. Add a task. After a few seconds the sidebar says "Synced".
3. Open Daybook in another browser, sign in with the same email: the task is there.

## Set up visitor counts (5 minutes)

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Analytics & Logs, Web Analytics**, choose **Add a site**, and type `iszlam93.github.io`.
2. Cloudflare shows a snippet with `"token": "..."`. Copy only the token.
3. Paste it into `js/config.js` as `cfAnalyticsToken`, then push.

Counts start appearing within a few minutes. Nothing is counted on `localhost` or for browsers that send Do Not Track.

## Where to see the numbers

| Question | Where |
|---|---|
| How many people visited, from where, which pages | Cloudflare, **Web Analytics** |
| How many opened the app, picked a layout, installed it, connected Notion | Supabase, **Table Editor**, view `daybook_funnel` |
| The same, week by week | view `daybook_by_week` |
| How many accounts, new and active this week | view `daybook_accounts` |

Each step is counted once per browser, so the numbers are close to the number of people (someone using two browsers counts twice).

## Good to know

- **Free plan pause.** Supabase pauses a free project after a week with no activity. Once people use Daybook it stays awake; if it pauses, choose **Restore** in the dashboard. Nothing is lost.
- **Limits.** The free plan holds 500 MB, which is many thousands of Daybooks.
- **Deleting an account** in Daybook runs `delete_my_account()`, which removes the sign-in and the saved copy.
- **Backups.** Supabase's free plan has no point-in-time backups. People can still export a backup file from Settings.
