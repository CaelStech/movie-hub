# Movie Hub project guide

This guide documents the Supabase database, Explore page, authentication, and navigation work currently in the project. It also notes which pages still use sample content.

## Project structure

- `index.html` — dashboard
- `explore.html` — public movie and series catalog
- `watchlist.html` — watchlist layout
- `history.html` — watch-history layout
- `auth.html` — sign-in, account creation, and sign-out
- `script/script.js` — shared Supabase client, auth handlers, and Explore data loading
- `css/style.css` — shared styling
- `supabase/schema.sql` — PostgreSQL tables, constraints, indexes, and RLS policies

Each HTML file is a separate page. Navigation between them performs a normal browser page load.

## Database design

Run [`supabase/schema.sql`](./supabase/schema.sql) in the Supabase SQL Editor to create the database objects.

### Tables

- `public.titles` stores shared catalog entries. Its `type` is `movie` or `series`; it also stores genre, year, runtime, rating, description, poster URL, and creation time.
- `public.episodes` stores numbered episodes for a series and references `titles`.
- `public.user_library` joins a Supabase Auth user to a title. It stores `status` (`plan_to_watch`, `watching`, or `completed`), `progress_minutes`, personal rating, review, and timestamps.

The schema creates empty tables; it does not add example titles. The frontend currently reads `titles` in Explore. Watchlist, History, and Dashboard have not yet been connected to `user_library`.

### Row-level security (RLS)

RLS is enabled on all three tables:

- Anyone can read titles and episodes.
- Signed-in users can read, insert, update, and delete only their own `user_library` rows. The policies compare `user_id` to `auth.uid()`.
- There are no browser policies to insert or edit shared catalog entries; manage those through the Supabase dashboard or a trusted server.

RLS is the security boundary for database records. A frontend redirect or hidden page is not a substitute for RLS.

## Explore page

`script/script.js` checks for the Explore page's `#titles-grid` element before running the catalog behavior. It then:

1. Selects supported fields from `public.titles` and orders newest first.
2. Builds genre options from the catalog rows and renders them using DOM text nodes.
3. Searches TMDB when a non-empty query is entered, then applies genre and movie/series filters.
4. Updates both result counts from the same filtered rows.
5. Shows loading, no-results, and query-error messages.

The page uses the shared Supabase client and the existing publishable key. The key is intended for browser use; never place a Supabase `service_role` key in frontend code.

## TMDB search

Explore searches TMDB when a query is entered and shows movie and TV matches. Signed-in users can add selected results to their personal watchlist; these records are stored in `public.user_tmdb_titles`, protected by row-level security, and do not appear in the shared Explore catalog. The Watchlist page displays saved TMDB titles under Plan to Watch.

The browser helper remains available as `window.searchTMDB` for manual testing. In the browser console, call:

```js
window.searchTMDB("resident evil").then(console.log).catch(console.error);
```

Both search and add operations use the Supabase Edge Function named `tmdb`. Adding a result requires a signed-in user and saves only that user's record; no service-role key is exposed in the browser. Run `supabase/migrations/20261205143700_create_user_tmdb_titles.sql` in the Supabase SQL Editor to create the private table and its RLS policies.

Set the TMDB v3 API key as an Edge Function secret named `TMDB_API_KEY`; do not put it in `script.js`, HTML, or a frontend `.env` file. Deploy the current `supabase/functions/tmdb/index.ts` function after setting the secret. The hosted function must be redeployed separately from editing the local file. For local Supabase development, set `TMDB_API_KEY` in the ignored local Supabase function secrets file and run the Supabase stack. `supabase/config.jsonc` enables the `tmdb` function with platform JWT verification disabled; the function wrapper allows publishable-key searches and requires a signed-in user for adding titles.

## Authentication

`auth.html` provides:

- Email/password sign-in using `db.auth.signInWithPassword`.
- Account creation using `db.auth.signUp`.
- Sign-out using `db.auth.signOut`.
- Current-session display using `db.auth.getSession`.
- Visible status and error messages, including a prompt to confirm email when Supabase requires it.

Passwords are handled by Supabase Auth and are not stored in Movie Hub tables. The Supabase SDK persists the browser session.

### Supabase dashboard setup

1. Under **Authentication → Providers**, enable **Email**.
2. Under **Authentication → URL Configuration**, set the Site URL to the local server URL you use.
3. Add the account page URL to allowed redirect URLs for local development and deployment, for example:
   - `http://localhost:8000/auth.html`
   - `https://your-site.example/auth.html`
4. Choose whether users must confirm their email. If confirmation is enabled, they must follow the email link before signing in.

Use the same host and port in the browser as in Supabase's URL settings. Serve the project over HTTP; opening the HTML files as `file://` does not support the ES module import reliably.

## Navigation and visual fixes

- Every page has an Account link with the same SVG user icon. Each page defines its own inline SVG symbol because the sprite is local to that HTML document.
- Account-page navigation uses the same icons and shared sidebar styling as the other pages.
- All five pages are navigable while signed out. A previous client-side session gate sent signed-out visitors back to Account and caused a content flash; that gate was removed.
- The Account forms use a single-column layout on desktop and mobile.

Dashboard, Watchlist, and History are currently static mockups. They remain navigable while signed out because they do not yet query private collection data. When those pages are connected to `user_library`, keep RLS enabled and add a sign-in prompt as a user-experience improvement if desired.

## Local run and test checklist

From the project directory, start a static server, for example:

```powershell
python -m http.server 8000
```

Then open `http://localhost:8000/`. For a quick manual check:

1. Visit Explore and check that titles, genre filtering, type filtering, and search work.
2. Use the sidebar to visit Dashboard, Watchlist, History, Explore, and Account.
3. Create an account and confirm the email if required by the Supabase project.
4. Sign in, verify the Account page shows the signed-in email, then sign out.
5. Check browser errors if Supabase reports a missing table, blocked redirect URL, or failed query.

During development, the auth UI and page navigation were checked in a browser using mocked Supabase responses. JavaScript syntax was checked with `node --check script\script.js`. This does not replace testing sign-up against the real Supabase project.

## Next implementation step

Connect Watchlist, History, and Dashboard to `user_library`:

- Read rows for the current authenticated user and join each row to its `titles` entry.
- Add and remove titles from a user's library.
- Update status, progress, ratings, and reviews.
- Replace static counts and cards with values derived from the user's rows.
- Test with two accounts to confirm RLS prevents cross-user access.
