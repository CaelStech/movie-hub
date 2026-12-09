# Movie Hub system and authentication guide

This guide describes the current implementation in this repository. Supabase project settings may differ between local development and the hosted project; verify both when deploying.

## Changes made on December 10, 2026

- Explore, Watchlist, Watch History, and the connected TMDB Watchlist now open TMDB details in a dark, dismissible preview dialog.
- Account settings can connect or disconnect a separate TMDB account. Its TMDB session is stored in the private `user_tmdb_connections` table and is accessed only through the Edge Function.
- Watchlist can view the connected TMDB account's saved movies and series without importing them into the Movie Hub list.
- Apply `20261210000500_add_private_tmdb_account_connections.sql` to an existing database, then deploy the updated `tmdb` Edge Function.
- The connected TMDB Watchlist handles empty movie or series lists as an empty state; deploy the current Edge Function to include this pagination fix.

## Changes made on December 9, 2026

- Explore now supports loading additional pages of trending and search results with the **Load more titles** button. The TMDB Edge Function accepts pages 1–500 and returns pagination metadata.
- Deploy the updated function from the repository root with `supabase functions deploy tmdb`.
- Authentication behavior, guest sessions, and database access policies were not changed.

## What the app does

Movie Hub is a browser-based movie and series catalog built as separate static HTML pages. It uses Supabase for authentication and database access, and a Supabase Edge Function to search TMDB and save TMDB titles to a user's list.

| Page | Current behavior |
| --- | --- |
| `index.html` | Dashboard layout and sample statistics/cards. It does not load user data. |
| `explore.html` | Loads weekly trending movies and series from TMDB by default; a search query searches TMDB. Signed-in users and guest sessions can add TMDB results to a watchlist. |
| `watchlist.html` | Loads the current user's saved TMDB titles and, when connected, their separate TMDB account watchlist. Supports title search, movie/series filtering, and sorting. |
| `history.html` | Shows the current user's completed titles, completion dates, personal ratings, and live summary/filter controls. |
| `auth.html` | Account profile, completed-title count, password settings for registered users, guest/session state, email/password sign-in and account creation, and optional TMDB account connection. |

Navigation is regular browser navigation between HTML files. All pages are accessible while signed out; the Watchlist offers sign-in for an existing list or a link to Explore to start a guest list.

## Implemented features

- **Authentication and Account:** Email/password sign-up and sign-in, guest sessions, display-name and email editing, registered-user password changes, session sign-out, and a completed-title count.
- **Explore:** Weekly TMDB trending titles and search results, movie/series and genre filters, poster cards, add-to-watchlist actions, and a detail preview for each title.
- **Watch History:** Loads completed titles for the current signed-in or guest user, computes completion and rating summaries, and supports searching, filtering, sorting, and personal-rating edits.
- **Watchlist:** Reads the current user's saved TMDB titles, supports searching, movie/series filtering, and sorting by date added, title, or release year, and opens title details from its posters and titles.
- **Optional TMDB account:** A user can authorize TMDB separately from their Movie Hub login. The private TMDB session is kept server-side; the Watchlist page can show the connected TMDB account's movies and series watchlists.
- **Title previews:** Explore, Watchlist, Watch History, and the connected TMDB Watchlist can fetch and display detailed TMDB metadata in a dismissible dialog.
- **Data protection:** Per-user rows are restricted by Supabase RLS. Guest sessions use the same authenticated role and user-scoped policies as registered accounts.

## Project files

- `script/script.js` — shared Supabase client, authentication, Explore, Watchlist, and Watch History behavior. Page-specific code runs only when that page's expected elements exist.
- `history.html` — completed-title history, summaries, filters, and personal-rating editor.
- `css/style.css` — shared styles.
- `supabase/schema.sql` — catalog, episodes, personal library, and personal TMDB-title tables, constraints, triggers, grants, and row-level security (RLS) policies.
- `supabase/migrations/20261205143700_create_user_tmdb_titles.sql` — migration for the personal TMDB-title table and its access policies.
- `supabase/functions/tmdb/index.ts` — server-side TMDB search, details, save, and optional account/watchlist actions.
- `supabase/migrations/20261209230000_add_completed_history_fields.sql` — adds personal ratings and completion timestamps, backfills existing completed titles, and installs the completion-date trigger without changing RLS policies.
- `supabase/migrations/20261210000500_add_private_tmdb_account_connections.sql` — creates service-role-only storage for TMDB request/session credentials; browser roles receive no table access.
- `supabase/functions/tmdb/deno.json` — Edge Function import mappings.
- `supabase/config.jsonc` — local Supabase and Edge Function settings.
- `.gitignore` — excludes `.env` files and `node modules/.env`.

## Authentication

The Account page uses Supabase Auth:

- Sign-in calls `signInWithPassword` with the submitted email and password.
- Account creation calls `signUp` and sets the confirmation redirect to the current site's `auth.html`.
- If sign-up returns a session, the user is sent to the requested in-app destination (or Dashboard). Otherwise, the page asks the user to check their email.
- Sign-out calls `signOut`. The page checks `getSession` on load, identifies guest sessions separately, and warns before ending a guest session.
- The Account profile saves a display name to Supabase Auth user metadata and can request an email change through Supabase Auth. Email changes may require confirmation based on the project's Auth settings.
- Registered users can change their password through `updateUser`; guest sessions have no password, so the Security panel is hidden for them.
- The workspace summary counts the current user's completed `user_tmdb_titles` rows under RLS.
- If an Explore visitor has no session, adding a title creates a Supabase anonymous session with `signInAnonymously`; the resulting access token is sent to the `tmdb` Edge Function.
- Anonymous users still have a Supabase user ID and use the `authenticated` database role. Existing per-user RLS policies continue to restrict rows to that ID.
- Guest watchlists are stored in Supabase but their session is held in that browser. Signing out or clearing site data can make the guest list inaccessible; guest-to-account linking is not implemented.
- The `returnTo` parameter is restricted to known in-app pages on the same origin; other destinations fall back to Dashboard.
- The Supabase JavaScript client manages the browser session. Passwords are handled by Supabase Auth and are not stored in Movie Hub's public tables.

The sign-up form requires a password of at least six characters. Supabase's local config also sets the minimum to six; configure the hosted project separately if a different policy is required.

### Configure Auth URLs and email

The checked-in local config currently uses `http://127.0.0.1:3000` as its Site URL, enables email sign-up, and disables email confirmation. These values apply to local Supabase development only; hosted project settings are managed separately.

For the environment you are using:

1. Enable the Email provider in Supabase Auth if email/password accounts should remain available.
2. Enable anonymous sign-ins in Supabase Auth. The local `supabase/config.jsonc` enables `enable_anonymous_sign_ins`; enable the equivalent setting separately in the hosted project's Auth settings.
3. Set the Site URL to the exact origin used to serve the app, such as `http://127.0.0.1:3000`.
4. Add the account redirect URL to the allowed redirect URLs, such as `http://127.0.0.1:3000/auth.html`. Use the matching HTTPS URL for deployment.
5. Choose whether email confirmation is required. When enabled, users must confirm before signing in; configure working email delivery for the hosted project.
6. Use the same hostname and port in the browser as in the Site URL and redirect settings. `localhost` and `127.0.0.1` are different origins.

The local `additional_redirect_urls` entry currently lists `https://127.0.0.1:3000`, while the Site URL is HTTP and the app requests a redirect to `/auth.html`. Ensure the actual account-page redirect URL is allowed in the Supabase environment being tested.

## Database and access control

For a fresh database, apply `supabase/schema.sql` in the Supabase SQL Editor. For an existing project, apply only migrations that have not already been applied, in this order: `20261205143700_create_user_tmdb_titles.sql`, `20261209134500_add_tmdb_title_metadata_columns.sql`, `20261209230000_add_completed_history_fields.sql`, then `20261210000500_add_private_tmdb_account_connections.sql`. Do not reapply the full schema to an existing project. The history migration adds `personal_rating` (0–5) and `completed_at`, backfills existing completed rows from their last update/creation time, and automatically sets a completion timestamp when a title is marked completed. The TMDB-connection migration adds private credential storage without changing the existing per-user RLS policies on `user_tmdb_titles`.

### Tables

- `public.titles` — shared catalog records, including type (`movie` or `series`), genre, release year, runtime, rating, description, poster URL, and creation time.
- `public.episodes` — numbered episodes linked to a catalog title.
- `public.user_library` — a user's relationship to a shared catalog title, with status (`plan_to_watch`, `watching`, or `completed`), progress, personal rating, review, and timestamps.
- `public.user_tmdb_titles` — a user's saved TMDB title and copied display metadata, including genre, release year, runtime, TMDB ID, status, personal rating (0–5), completion timestamp, and creation/update timestamps. Each user can save a given TMDB ID once.
- `public.user_tmdb_connections` — private TMDB account IDs, short-lived authorization requests, and TMDB session credentials. RLS is enabled, browser-role privileges are revoked, and only the Edge Function's service role accesses this table.

The schema creates tables but does not seed catalog titles. Explore gets its default and search results directly from TMDB through the Edge Function, not from `public.titles`.

### RLS and grants

RLS is enabled on all five tables:

- Catalog titles and episodes can be read by anonymous and authenticated users.
- `user_library` and `user_tmdb_titles` allow authenticated users—including Supabase anonymous users—to select, insert, update, and delete rows only when `user_id` matches `auth.uid()`.
- `user_tmdb_connections` has no browser-facing policies or grants. Only the `tmdb` Edge Function can access it with its server-side service role.
- There are no browser policies to create or edit shared catalog titles or episodes.
- Update triggers maintain `updated_at` on the two personal tables.

RLS and database grants enforce data access; hiding a page or checking sign-in in JavaScript is only a user-experience measure. Never put a Supabase `service_role` key in browser code.

### Implemented versus not yet connected

The Watchlist reads the current user's `public.user_tmdb_titles` rows and supports changing their status. The Watch History page reads `completed` rows from the same table, calculates title/type/month/rating summaries, supports search and filters, saves personal ratings under RLS, and opens title previews. The database sets `completed_at` when a title is marked completed and preserves an existing completion timestamp. The Dashboard remains a static mockup.

`public.user_library` is defined and protected by RLS, but no current page reads or writes it. Dashboard remains a static mockup; its sample numbers are not a user's actual data.

## Explore and TMDB

When Explore loads, it requests TMDB's weekly trending movies and TV series through the Edge Function. Typing a query searches TMDB; the request is debounced by 350 ms. Both the trending feed and search results can be filtered by movie/series type and genre, and the Load more titles button fetches additional pages. Clearing the query returns to the trending feed. Loading, empty, and error states are shown on the page.

TMDB requests go through the Edge Function named `tmdb`:

- Trending sends `{ action: "trending", page }` and returns this week's trending movies and TV series with normalized metadata and pagination details.
- Search sends `{ action: "search", query, page }` and returns matching movie and TV results with pagination details.
- Add sends `{ action: "add", tmdbId, mediaType }`, fetches the title details server-side, and inserts the title into the caller's `user_tmdb_titles` rows with `plan_to_watch` status.
- Details sends `{ action: "details", tmdbId, mediaType }` and returns normalized title details for the preview dialog.
- Account connection uses `tmdb_connect_start`, TMDB's request-token approval redirect, and `tmdb_connect_complete`. The Edge Function stores the TMDB session privately and never returns it to the browser. `tmdb_connection_status` and `tmdb_disconnect` expose only connection metadata and disconnect/revoke the session.
- The connected account's movie and TV watchlists are read through `tmdb_watchlist` with pagination. They are displayed separately from the Movie Hub watchlist and are not imported automatically. Empty media lists are valid; if both lists are empty, the page displays the empty state.
- Search accepts the public/publishable client; adding requires a user session. The function prioritizes user auth over publishable auth, checks `ctx.authMode` for the add action, and gets the row owner from `ctx.userClaims.id`. Explore sends the current session's access token; RLS still limits database access to that user.
- TMDB account actions require the current user's Supabase session. Keep `SUPABASE_SERVICE_ROLE_KEY` and TMDB session credentials server-side; never expose or log them in browser code.
- The function rejects unsupported methods/actions and invalid inputs, and returns explicit errors when TMDB or database operations fail.
- `window.searchTMDB(query, page)` is available for browser-console testing and returns `{ results, totalPages }`.

### TMDB secret and deployment

Set the TMDB v3 API key as an Edge Function secret named `TMDB_API_KEY`. Do not put this secret in HTML, `script/script.js`, or any other browser-delivered file. Deploy the `tmdb` function after setting the secret; editing the local function source does not update the hosted deployment.

The TMDB connection returns to the same-origin `auth.html` page that started authorization. Use HTTPS for a hosted site; local development is supported on `localhost` or `127.0.0.1`. The TMDB session ID remains server-side; the standard Supabase Auth session is managed by the browser's Supabase client.

From the repository root, deploy the function with:

```powershell
supabase functions deploy tmdb
```

`supabase/config.jsonc` enables the function and sets platform `verify_jwt` to `false`; the function wrapper handles user versus publishable-key authentication, with `user` listed first so a valid user JWT takes precedence when both credentials are present. The add action still explicitly requires a user. Keep that application-level check and the table's RLS policies in place.

For local development, configure `TMDB_API_KEY` through Supabase's local function secrets mechanism, then start the local Supabase stack and serve the frontend over HTTP. Do not commit local secrets.

## Run locally

1. Configure and start the Supabase project. Apply the schema or the required migrations, set the TMDB secret, and deploy the current `tmdb` Edge Function.
2. Serve the repository over HTTP. For example, from the project root:

   ```powershell
   python -m http.server 3000 --bind 127.0.0.1
   ```

3. Open `http://127.0.0.1:3000/` and confirm the Auth Site URL and allowed redirect URL match that origin.
4. Open Account to create an account or sign in. With local email confirmation enabled, view the confirmation message in the local Supabase email testing service; hosted email delivery must be configured separately.

Do not open the HTML files using `file://`; the app imports the Supabase SDK as an ES module.

## Troubleshooting

- **Redirect URL not allowed:** Add the exact account-page URL for the origin/port in use to Supabase's allowed redirect URLs.
- **Account confirmation does not arrive:** Check whether confirmation is enabled, inspect the local email testing service for local development, or verify hosted SMTP/email delivery.
- **Explore cannot load trending titles:** Set `TMDB_API_KEY` and deploy the current `tmdb` Edge Function, which must support the `trending` action.
- **TMDB search reports it is not configured:** Set `TMDB_API_KEY` as an Edge Function secret and deploy/restart the function in the target environment.
- **TMDB function returns an unexpected response:** Confirm the deployed function matches `supabase/functions/tmdb/index.ts` and check its logs and TMDB API key.
- **TMDB account connection fails:** Confirm the private-connection migration was applied, `TMDB_API_KEY` is configured, the deployed function is current, and the browser returned to the same Movie Hub `auth.html` origin used to start authorization.
- **TMDB Watchlist reports invalid pagination:** Deploy the current `tmdb` Edge Function; it accepts empty movie or TV lists and returns the Watchlist empty state.
- **TMDB Watchlist is unavailable:** Connect the TMDB account on Account settings; if the session has expired or been revoked at TMDB, disconnect and connect it again.
- **Watchlist query fails:** Confirm the table migration/schema was applied and that the signed-in user is authenticated. RLS is expected to prevent access to other users' rows.
- **Watch History query reports missing columns:** Apply `20261209230000_add_completed_history_fields.sql` after the earlier `user_tmdb_titles` migrations.
- **Supabase request fails locally:** Confirm the local Supabase services are running and that the frontend client URL/key in `script/script.js` point to the intended Supabase project.

## Manual verification

There is no package manifest or automated test suite in the current repository. A basic JavaScript syntax check is:

```powershell
node --check script\script.js
```

Then manually verify:

1. Explore loads trending TMDB titles by default; its type/genre filters, TMDB search, and Load more titles action work.
2. Click a title poster or name in Explore, Watchlist, and Watch History. Verify the preview details load and the dialog closes with its close button, Escape, and an outside/backdrop click. Confirm action controls do not open the preview.
3. A signed-out visitor can navigate all pages; Watchlist prompts for sign-in.
4. Sign-up, email confirmation (if enabled), sign-in, session display, sign-out, and a valid `returnTo` destination work.
5. A registered or guest user can add a TMDB result, see it in Watchlist, and search/filter/sort the saved list. Change a title's status to completed and confirm it appears in Watch History with a completion date.
6. In Watch History, verify summary totals, type/rating/month filters, sorting, and saving or clearing a personal rating from 0 to 5.
7. Connect a TMDB account from Account settings, view its separate Watchlist, verify empty-list and pagination states, and disconnect it. Confirm the Movie Hub account still works independently.
8. Use two test accounts to verify each account can only read and update its own saved rows.

## Next steps

- Populate and manage the shared catalog through a trusted administrative workflow.
- Connect Dashboard and `user_library` to authenticated user data.
- Add title removal from the Movie Hub Watchlist.
- Add a safe guest-to-account upgrade flow that preserves the guest's saved titles.
- Add focused automated tests for auth redirects, TMDB function behavior, and personal-data access.
