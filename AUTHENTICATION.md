# Movie Hub system and authentication guide

This guide describes the current implementation in this repository. Supabase project settings may differ between local development and the hosted project; verify both when deploying.

## What the app does

Movie Hub is a browser-based movie and series catalog built as separate static HTML pages. It uses Supabase for authentication and database access, and a Supabase Edge Function to search TMDB and save TMDB titles to a user's list.

| Page | Current behavior |
| --- | --- |
| `index.html` | Dashboard layout and sample statistics/cards. It does not load user data. |
| `explore.html` | Loads weekly trending movies and series from TMDB by default; a search query searches TMDB. Signed-in users and guest sessions can add TMDB results to a watchlist. |
| `watchlist.html` | Loads the current user's saved TMDB titles. Supports title search, movie/series filtering, and sorting. |
| `history.html` | Static layout with sample statistics; it is not connected to a user's viewing history. |
| `auth.html` | Account profile, completed-title count, password settings for registered users, guest/session state, and optional email/password sign-in and account creation. |

Navigation is regular browser navigation between HTML files. All pages are accessible while signed out; the Watchlist offers sign-in for an existing list or a link to Explore to start a guest list.

## Implemented features

- **Authentication and Account:** Email/password sign-up and sign-in, guest sessions, display-name and email editing, registered-user password changes, session sign-out, and a completed-title count.
- **Explore:** Weekly TMDB trending titles and search results, movie/series and genre filters, poster cards, and add-to-watchlist actions.
- **Watchlist:** Reads the current user's saved TMDB titles and supports searching, movie/series filtering, and sorting by date added, title, or release year.
- **Data protection:** Per-user rows are restricted by Supabase RLS. Guest sessions use the same authenticated role and user-scoped policies as registered accounts.

## Project files

- `script/script.js` — shared Supabase client, authentication, Explore, and Watchlist behavior. Page-specific code runs only when that page's expected elements exist.
- `css/style.css` — shared styles.
- `supabase/schema.sql` — catalog, episodes, personal library, and personal TMDB-title tables, constraints, triggers, grants, and row-level security (RLS) policies.
- `supabase/migrations/20261205143700_create_user_tmdb_titles.sql` — migration for the personal TMDB-title table and its access policies.
- `supabase/functions/tmdb/index.ts` — server-side TMDB search and save endpoint.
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

Apply `supabase/schema.sql` in the Supabase SQL Editor to create the full schema. If the hosted project already has the base schema and only needs TMDB watchlist support, apply `supabase/migrations/20261205143700_create_user_tmdb_titles.sql`. If `user_tmdb_titles` already existed before that migration, also apply `supabase/migrations/20261209134500_add_tmdb_title_metadata_columns.sql`; `CREATE TABLE IF NOT EXISTS` does not add missing columns to an existing table.

### Tables

- `public.titles` — shared catalog records, including type (`movie` or `series`), genre, release year, runtime, rating, description, poster URL, and creation time.
- `public.episodes` — numbered episodes linked to a catalog title.
- `public.user_library` — a user's relationship to a shared catalog title, with status (`plan_to_watch`, `watching`, or `completed`), progress, personal rating, review, and timestamps.
- `public.user_tmdb_titles` — a user's saved TMDB title and copied display metadata, including genre, release year, runtime, TMDB ID, status, and timestamps. Each user can save a given TMDB ID once.

The schema creates tables but does not seed catalog titles. Explore gets its default and search results directly from TMDB through the Edge Function, not from `public.titles`.

### RLS and grants

RLS is enabled on all four tables:

- Catalog titles and episodes can be read by anonymous and authenticated users.
- `user_library` and `user_tmdb_titles` allow authenticated users—including Supabase anonymous users—to select, insert, update, and delete rows only when `user_id` matches `auth.uid()`.
- There are no browser policies to create or edit shared catalog titles or episodes.
- Update triggers maintain `updated_at` on the two personal tables.

RLS and database grants enforce data access; hiding a page or checking sign-in in JavaScript is only a user-experience measure. Never put a Supabase `service_role` key in browser code.

### Implemented versus not yet connected

The Watchlist currently reads the signed-in user's `public.user_tmdb_titles` rows and renders them in the **Plan to Watch** column. Search, type filtering, and sorting are implemented. The **Currently Watching** and **Completed** columns and their counts are still placeholders; the page does not yet move titles between statuses or remove titles. The database schema supports `plan_to_watch`, `watching`, and `completed`, and its RLS policy/grants permit per-user updates and deletes, but the corresponding Watchlist controls are not implemented. The Account completed-title count reads rows whose stored status is `completed`; there is not yet a Watchlist control to set that status.

`public.user_library` is defined and protected by RLS, but no current page reads or writes it. Dashboard and History remain static mockups; their sample numbers are not a user's actual data.

## Explore and TMDB

When Explore loads, it requests TMDB's weekly trending movies and TV series through the Edge Function. Typing a query searches TMDB; the request is debounced by 350 ms. Both the trending feed and search results can be filtered by movie/series type and genre, and the Load more titles button fetches additional pages. Clearing the query returns to the trending feed. Loading, empty, and error states are shown on the page.

TMDB requests go through the Edge Function named `tmdb`:

- Trending sends `{ action: "trending", page }` and returns this week's trending movies and TV series with normalized metadata and pagination details.
- Search sends `{ action: "search", query, page }` and returns matching movie and TV results with pagination details.
- Add sends `{ action: "add", tmdbId, mediaType }`, fetches the title details server-side, and inserts the title into the caller's `user_tmdb_titles` rows with `plan_to_watch` status.
- Search accepts the public/publishable client; adding requires a user session. The function prioritizes user auth over publishable auth, checks `ctx.authMode` for the add action, and gets the row owner from `ctx.userClaims.id`. Explore sends the current session's access token; RLS still limits database access to that user.
- The function rejects unsupported methods/actions and invalid inputs, and returns explicit errors when TMDB or database operations fail.
- `window.searchTMDB(query, page)` is available for browser-console testing and returns `{ results, totalPages }`.

### TMDB secret and deployment

Set the TMDB v3 API key as an Edge Function secret named `TMDB_API_KEY`. Do not put this secret in HTML, `script/script.js`, or any other browser-delivered file. Deploy the `tmdb` function after setting the secret; editing the local function source does not update the hosted deployment.

`supabase/config.jsonc` enables the function and sets platform `verify_jwt` to `false`; the function wrapper handles user versus publishable-key authentication, with `user` listed first so a valid user JWT takes precedence when both credentials are present. The add action still explicitly requires a user. Keep that application-level check and the table's RLS policies in place.

For local development, configure `TMDB_API_KEY` through Supabase's local function secrets mechanism, then start the local Supabase stack and serve the frontend over HTTP. Do not commit local secrets.

## Run locally

1. Configure and start the Supabase project. Apply the schema or the required migration, set the TMDB secret, and deploy the current `tmdb` Edge Function.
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
- **Watchlist query fails:** Confirm the table migration/schema was applied and that the signed-in user is authenticated. RLS is expected to prevent access to other users' rows.
- **Supabase request fails locally:** Confirm the local Supabase services are running and that the frontend client URL/key in `script/script.js` point to the intended Supabase project.

## Manual verification

There is no package manifest or automated test suite in the current repository. A basic JavaScript syntax check is:

```powershell
node --check script\script.js
```

Then manually verify:

1. Explore loads trending TMDB titles by default; its type/genre filters and TMDB search work.
2. A signed-out visitor can navigate all pages; Watchlist prompts for sign-in.
3. Sign-up, email confirmation (if enabled), sign-in, session display, sign-out, and a valid `returnTo` destination work.
4. A registered or guest user can add a TMDB result, see it in Watchlist, and search/filter/sort the saved list. New titles appear in Plan to Watch; changing status and removing titles are not implemented yet.
5. Use two test accounts to verify each account can only read its own saved rows.

## Next steps

- Populate and manage the shared catalog through a trusted administrative workflow.
- Connect Dashboard, History, and `user_library` to authenticated user data.
- Implement Watchlist status changes, status-column counts, and title removal.
- Add a safe guest-to-account upgrade flow that preserves the guest's saved titles.
- Add focused automated tests for auth redirects, TMDB function behavior, and personal-data access.
