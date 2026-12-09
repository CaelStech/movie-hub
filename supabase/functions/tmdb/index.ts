import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";
import { createClient } from "@supabase/supabase-js";

type TMDBMediaType = "movie" | "tv";
type GenreMaps = Record<TMDBMediaType, Map<number, string>>;

let genreMapsPromise: Promise<GenreMaps> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function fetchTMDB(
  path: string,
  apiKey: string,
  params: Record<string, string> = {},
): Promise<Record<string, unknown>> {
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.searchParams.set("api_key", apiKey);
  Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value));

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`TMDB returned status ${response.status}.`);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("TMDB returned an invalid response.");
  }

  return data;
}

async function loadGenreMaps(apiKey: string): Promise<GenreMaps> {
  if (!genreMapsPromise) {
    genreMapsPromise = Promise.all([
      fetchTMDB("genre/movie/list", apiKey),
      fetchTMDB("genre/tv/list", apiKey),
    ]).then(([movies, series]) => {
      const readGenres = (value: Record<string, unknown>) => {
        if (!Array.isArray(value.genres)) {
          throw new Error("TMDB returned an invalid genre list.");
        }

        const genres = new Map<number, string>();
        value.genres.forEach((genre) => {
          if (
            isRecord(genre) &&
            typeof genre.id === "number" &&
            typeof genre.name === "string"
          ) {
            genres.set(genre.id, genre.name);
          }
        });
        return genres;
      };

      return {
        movie: readGenres(movies),
        tv: readGenres(series),
      };
    }).catch((error: unknown) => {
      genreMapsPromise = null;
      throw error;
    });
  }

  return genreMapsPromise;
}

function getReleaseYear(value: unknown): number | null {
  if (typeof value !== "string") {
    return null;
  }

  const year = Number(value.slice(0, 4));
  return Number.isInteger(year) && year >= 1888 && year <= 2200 ? year : null;
}

function getPosterUrl(value: unknown): string | null {
  return typeof value === "string" && value
    ? `https://image.tmdb.org/t/p/w500${value}`
    : null;
}

function getBackdropUrl(value: unknown): string | null {
  return typeof value === "string" && value
    ? `https://image.tmdb.org/t/p/w1280${value}`
    : null;
}

function getTMDBRating(value: unknown): number | null {
  return typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 10
    ? Math.round(value * 10) / 10
    : null;
}

async function postTMDB(
  path: string,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.searchParams.set("api_key", apiKey);

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`TMDB returned status ${response.status}.`);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("TMDB returned an invalid response.");
  }
  return data;
}

async function deleteTMDB(
  path: string,
  apiKey: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const url = new URL(`https://api.themoviedb.org/3/${path}`);
  url.searchParams.set("api_key", apiKey);

  const response = await fetch(url, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`TMDB returned status ${response.status}.`);
  }

  const data: unknown = await response.json();
  if (!isRecord(data)) {
    throw new Error("TMDB returned an invalid response.");
  }
  return data;
}

function createPrivateStore() {
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Supabase private storage is not configured.");
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function isValidTMDBRedirect(redirectTo: string, origin: string | null): boolean {
  if (!origin) {
    return false;
  }

  try {
    const redirectUrl = new URL(redirectTo);
    const requestOrigin = new URL(origin);
    const isLocalHttp = redirectUrl.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(redirectUrl.hostname);
    return redirectUrl.origin === requestOrigin.origin &&
      (redirectUrl.protocol === "https:" || isLocalHttp) &&
      redirectUrl.pathname.split("/").pop() === "auth.html" &&
      redirectUrl.searchParams.get("tmdb_connect") === "complete" &&
      !redirectUrl.hash;
  } catch {
    return false;
  }
}

export default {
  fetch: withSupabase({ auth: ["user", "publishable"] }, async (req, ctx) => {
    if (req.method !== "POST") {
      return Response.json({ error: "Use POST to search TMDB." }, { status: 405 });
    }

    let body: Record<string, unknown>;
    try {
      const parsedBody: unknown = await req.json();
      if (!isRecord(parsedBody)) {
        return Response.json({ error: "Request body must be a JSON object." }, { status: 400 });
      }
      body = parsedBody;
    } catch {
      return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    const action = body.action ?? "search";
    console.log(`Action: ${action}, AuthMode: ${ctx.authMode}`);
    const supportedActions = [
      "search",
      "trending",
      "details",
      "add",
      "tmdb_connect_start",
      "tmdb_connect_complete",
      "tmdb_connection_status",
      "tmdb_disconnect",
      "tmdb_watchlist",
    ];
    if (typeof action !== "string" || !supportedActions.includes(action)) {
      return Response.json({ error: "Unsupported TMDB action." }, { status: 400 });
    }

    const userId = ctx.userClaims?.id;
    const requiresUser = action === "add" || action.startsWith("tmdb_");
    if (requiresUser && ctx.authMode !== "user") {
      const error = action === "add"
        ? "Sign in before adding a title to your watchlist."
        : "Sign in to connect your TMDB account.";
      return Response.json({ error }, { status: 401 });
    }
    if (requiresUser && typeof userId !== "string") {
      return Response.json({ error: "A signed-in user is required." }, { status: 401 });
    }

    const apiKey = Deno.env.get("TMDB_API_KEY");
    if (!apiKey) {
      console.error("TMDB_API_KEY is not configured.");
      return Response.json({ error: "TMDB is not configured." }, { status: 500 });
    }

    if (action === "search" || action === "trending") {
      const query = typeof body.query === "string" ? body.query.trim() : "";
      if (action === "search" && !query) {
        return Response.json({ error: "A search query is required." }, { status: 400 });
      }
      const page = body.page ?? 1;
      if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 500) {
        return Response.json({ error: "Page must be an integer between 1 and 500." }, { status: 400 });
      }

      try {
        const isSearch = action === "search";
        const [searchData, genreMaps] = await Promise.all([
          fetchTMDB(
            isSearch ? "search/multi" : "trending/all/week",
            apiKey,
            isSearch
              ? {
                query,
                include_adult: "false",
                language: "en-US",
                page: String(page),
              }
              : { language: "en-US", page: String(page) },
          ),
          loadGenreMaps(apiKey),
        ]);

        if (!Array.isArray(searchData.results)) {
          return Response.json({ error: "TMDB returned an invalid results response." }, { status: 502 });
        }

        const results = searchData.results
          .filter((item): item is Record<string, unknown> => isRecord(item))
          .filter((item) =>
            (item.media_type === "movie" || item.media_type === "tv") &&
            typeof item.id === "number" &&
            Number.isSafeInteger(item.id)
          )
          .map((item) => {
            const mediaType: TMDBMediaType = item.media_type === "movie" ? "movie" : "tv";
            const genreIds = Array.isArray(item.genre_ids)
              ? item.genre_ids.filter((id): id is number => typeof id === "number")
              : [];
            const genres = genreIds
              .map((id) => genreMaps[mediaType].get(id))
              .filter((genre): genre is string => Boolean(genre));
            const releaseDate = mediaType === "movie" ? item.release_date : item.first_air_date;

            return {
              id: item.id,
              media_type: mediaType,
              type: mediaType === "movie" ? "movie" : "series",
              title: mediaType === "movie" ? item.title : item.name,
              genre: genres.join(", ") || null,
              release_year: getReleaseYear(releaseDate),
              runtime_minutes: null,
              rating: typeof item.vote_average === "number"
                ? Math.round(item.vote_average * 10) / 10
                : null,
              description: typeof item.overview === "string" ? item.overview : null,
              poster_url: getPosterUrl(item.poster_path),
            };
          })
          .filter((item) => typeof item.title === "string" && item.title.trim());

        const totalPages = typeof searchData.total_pages === "number" &&
            Number.isSafeInteger(searchData.total_pages) &&
            searchData.total_pages >= 1
          ? Math.min(searchData.total_pages, 500)
          : 1;

        return Response.json({
          results,
          page,
          totalPages,
        });
      } catch {
        console.error(`TMDB ${action} request failed while contacting TMDB.`);
        return Response.json({ error: `TMDB ${action} request failed.` }, { status: 502 });
      }
    }

    if (action === "details") {
      if (
        typeof body.tmdbId !== "number" ||
        !Number.isSafeInteger(body.tmdbId) ||
        body.tmdbId <= 0 ||
        (body.mediaType !== "movie" && body.mediaType !== "tv")
      ) {
        return Response.json({ error: "A valid TMDB title is required." }, { status: 400 });
      }

      const mediaType = body.mediaType as TMDBMediaType;
      try {
        const details = await fetchTMDB(`${mediaType}/${body.tmdbId}`, apiKey, { language: "en-US" });
        const title = mediaType === "movie" ? details.title : details.name;
        if (typeof title !== "string" || !title.trim()) {
          return Response.json({ error: "TMDB did not return a title." }, { status: 502 });
        }

        const genres = Array.isArray(details.genres)
          ? details.genres
            .filter((genre): genre is Record<string, unknown> => isRecord(genre))
            .map((genre) => genre.name)
            .filter((genre): genre is string => typeof genre === "string")
          : [];
        const runtimes = mediaType === "movie"
          ? [details.runtime]
          : Array.isArray(details.episode_run_time)
            ? details.episode_run_time
            : [];
        const runtime = runtimes.find((value) =>
          typeof value === "number" && Number.isInteger(value) && value >= 0
        );
        const releaseDate = mediaType === "movie" ? details.release_date : details.first_air_date;

        return Response.json({
          id: body.tmdbId,
          title: title.trim(),
          type: mediaType === "movie" ? "movie" : "series",
          media_type: mediaType,
          release_year: getReleaseYear(releaseDate),
          runtime_minutes: typeof runtime === "number" ? runtime : null,
          number_of_seasons: typeof details.number_of_seasons === "number"
            ? details.number_of_seasons
            : null,
          rating: getTMDBRating(details.vote_average),
          genre: genres.join(", ") || null,
          description: typeof details.overview === "string" ? details.overview : null,
          poster_url: getPosterUrl(details.poster_path),
          backdrop_url: getBackdropUrl(details.backdrop_path),
        });
      } catch {
        console.error("TMDB title details could not be loaded.");
        return Response.json({ error: "Could not load title details from TMDB." }, { status: 502 });
      }
    }

    if (action.startsWith("tmdb_")) {
      if (typeof userId !== "string") {
        return Response.json({ error: "A signed-in user is required." }, { status: 401 });
      }

      let privateStore;
      try {
        privateStore = createPrivateStore();
      } catch (error) {
        console.error("Could not create secure TMDB connection storage.");
        return Response.json({
          error: error instanceof Error ? error.message : "TMDB connection storage is unavailable.",
        }, { status: 500 });
      }

      if (action === "tmdb_connect_start") {
        const redirectTo = typeof body.redirectTo === "string" ? body.redirectTo : "";
        if (!isValidTMDBRedirect(redirectTo, req.headers.get("origin"))) {
          return Response.json({ error: "Use the Account page on this site to connect TMDB." }, { status: 400 });
        }

        try {
          const tokenData = await fetchTMDB("authentication/token/new", apiKey);
          if (
            tokenData.success !== true ||
            typeof tokenData.request_token !== "string" ||
            typeof tokenData.expires_at !== "string" ||
            Number.isNaN(Date.parse(tokenData.expires_at))
          ) {
            return Response.json({ error: "TMDB did not return a valid authorization request." }, { status: 502 });
          }

          const { error } = await privateStore
            .from("user_tmdb_connections")
            .upsert({
              user_id: userId,
              pending_request_token: tokenData.request_token,
              pending_expires_at: tokenData.expires_at,
            }, { onConflict: "user_id" });
          if (error) {
            console.error("Could not save the pending TMDB authorization request.");
            return Response.json({ error: "Could not securely start TMDB account connection." }, { status: 500 });
          }

          const authorizationUrl = new URL(
            `https://www.themoviedb.org/authenticate/${encodeURIComponent(tokenData.request_token)}`,
          );
          authorizationUrl.searchParams.set("redirect_to", redirectTo);
          return Response.json({ authorizationUrl: authorizationUrl.toString() });
        } catch {
          console.error("TMDB authorization request could not be created.");
          return Response.json({ error: "Could not start TMDB authorization. Try again later." }, { status: 502 });
        }
      }

      if (action === "tmdb_connect_complete") {
        const requestToken = body.requestToken;
        if (typeof requestToken !== "string" || requestToken.length < 8 || requestToken.length > 512) {
          return Response.json({ error: "TMDB returned an invalid authorization token." }, { status: 400 });
        }

        const { data: pendingConnection, error: pendingError } = await privateStore
          .from("user_tmdb_connections")
          .select("pending_request_token, pending_expires_at")
          .eq("user_id", userId)
          .maybeSingle();
        if (pendingError) {
          console.error("Could not verify the pending TMDB authorization request.");
          return Response.json({ error: "Could not verify the TMDB connection request." }, { status: 500 });
        }
        const pendingExpiresAt = typeof pendingConnection?.pending_expires_at === "string"
          ? Date.parse(pendingConnection.pending_expires_at)
          : Number.NaN;
        if (
          !pendingConnection ||
          pendingConnection.pending_request_token !== requestToken ||
          !Number.isFinite(pendingExpiresAt) ||
          pendingExpiresAt <= Date.now()
        ) {
          return Response.json({ error: "This TMDB authorization request is missing or expired. Start again." }, { status: 400 });
        }

        let sessionId: string | null = null;
        let accountId: number;
        let username: string | null;
        try {
          const sessionData = await postTMDB("authentication/session/new", apiKey, {
            request_token: requestToken,
          });
          if (sessionData.success !== true || typeof sessionData.session_id !== "string") {
            return Response.json({ error: "TMDB did not create an account session." }, { status: 502 });
          }
          sessionId = sessionData.session_id;

          const account = await fetchTMDB("account", apiKey, { session_id: sessionId });
          if (
            typeof account.id !== "number" ||
            !Number.isSafeInteger(account.id) ||
            account.id <= 0
          ) {
            throw new Error("TMDB did not return a valid account.");
          }
          accountId = account.id;
          username = typeof account.username === "string" ? account.username : null;
        } catch {
          console.error("TMDB account authorization could not be completed.");
          if (sessionId) {
            try {
              await deleteTMDB("authentication/session", apiKey, { session_id: sessionId });
            } catch {
              console.error("Could not revoke an incomplete TMDB account session.");
            }
          }
          return Response.json({ error: "Could not finish connecting your TMDB account." }, { status: 502 });
        }

        const { data: savedConnection, error: saveError } = await privateStore
          .from("user_tmdb_connections")
          .update({
            tmdb_session_id: sessionId,
            tmdb_account_id: accountId,
            tmdb_username: username,
            pending_request_token: null,
            pending_expires_at: null,
            connected_at: new Date().toISOString(),
          })
          .eq("user_id", userId)
          .eq("pending_request_token", requestToken)
          .select("user_id")
          .maybeSingle();
        if (saveError) {
          console.error("Could not save the TMDB account connection.");
          try {
            await deleteTMDB("authentication/session", apiKey, { session_id: sessionId });
          } catch {
            console.error("Could not revoke an unstored TMDB session.");
          }
          return Response.json({ error: "Could not securely save your TMDB connection." }, { status: 500 });
        }
        if (!savedConnection) {
          console.error("TMDB account connection was not persisted.");
          try {
            await deleteTMDB("authentication/session", apiKey, { session_id: sessionId });
          } catch {
            console.error("Could not revoke an unstored TMDB account session.");
          }
          return Response.json({ error: "Could not securely save your TMDB connection." }, { status: 500 });
        }

        return Response.json({ connected: true, accountId, username });
      }

      if (action === "tmdb_connection_status") {
        const { data, error } = await privateStore
          .from("user_tmdb_connections")
          .select("tmdb_account_id, tmdb_username, tmdb_session_id")
          .eq("user_id", userId)
          .maybeSingle();
        if (error) {
          console.error("Could not load TMDB connection status.");
          return Response.json({ error: "Could not check TMDB connection status." }, { status: 500 });
        }

        const connected = typeof data?.tmdb_session_id === "string" && Boolean(data.tmdb_session_id);
        return Response.json({
          connected,
          accountId: connected ? data.tmdb_account_id : null,
          username: connected ? data.tmdb_username : null,
        });
      }

      if (action === "tmdb_disconnect") {
        const { data: connection, error: connectionError } = await privateStore
          .from("user_tmdb_connections")
          .select("tmdb_session_id")
          .eq("user_id", userId)
          .maybeSingle();
        if (connectionError) {
          console.error("Could not load the TMDB connection for disconnection.");
          return Response.json({ error: "Could not disconnect your TMDB account." }, { status: 500 });
        }

        let warning: string | null = null;
        if (typeof connection?.tmdb_session_id === "string" && connection.tmdb_session_id) {
          try {
            const revokeResult = await deleteTMDB("authentication/session", apiKey, {
              session_id: connection.tmdb_session_id,
            });
            if (revokeResult.success !== true) {
              warning = "Removed the connection from Movie Hub, but TMDB did not confirm session revocation.";
            }
          } catch {
            console.error("Could not revoke the TMDB session.");
            warning = "Removed the connection from Movie Hub, but could not confirm TMDB session revocation.";
          }
        }

        const { error: deleteError } = await privateStore
          .from("user_tmdb_connections")
          .delete()
          .eq("user_id", userId);
        if (deleteError) {
          console.error("Could not delete the TMDB account connection.");
          return Response.json({ error: "Could not remove your TMDB connection from Movie Hub." }, { status: 500 });
        }
        return Response.json({ connected: false, warning });
      }

      if (action === "tmdb_watchlist") {
        const page = body.page ?? 1;
        if (typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 500) {
          return Response.json({ error: "Page must be an integer between 1 and 500." }, { status: 400 });
        }

        const { data: connection, error: connectionError } = await privateStore
          .from("user_tmdb_connections")
          .select("tmdb_account_id, tmdb_session_id")
          .eq("user_id", userId)
          .maybeSingle();
        if (connectionError) {
          console.error("Could not load the TMDB connection for its watchlist.");
          return Response.json({ error: "Could not load the connected TMDB account." }, { status: 500 });
        }
        if (
          !connection ||
          typeof connection.tmdb_account_id !== "number" ||
          !Number.isSafeInteger(connection.tmdb_account_id) ||
          connection.tmdb_account_id <= 0 ||
          typeof connection.tmdb_session_id !== "string" ||
          !connection.tmdb_session_id
        ) {
          return Response.json({ error: "Connect a TMDB account before viewing its watchlist." }, { status: 409 });
        }

        try {
          const [movieData, seriesData, genreMaps] = await Promise.all([
            fetchTMDB(`account/${connection.tmdb_account_id}/watchlist/movies`, apiKey, {
              language: "en-US",
              page: String(page),
              sort_by: "created_at.desc",
              session_id: connection.tmdb_session_id,
            }),
            fetchTMDB(`account/${connection.tmdb_account_id}/watchlist/tv`, apiKey, {
              language: "en-US",
              page: String(page),
              sort_by: "created_at.desc",
              session_id: connection.tmdb_session_id,
            }),
            loadGenreMaps(apiKey),
          ]);
          if (!Array.isArray(movieData.results) || !Array.isArray(seriesData.results)) {
            return Response.json({ error: "TMDB returned an invalid watchlist." }, { status: 502 });
          }

          const normalize = (
            value: unknown,
            mediaType: TMDBMediaType,
          ): Record<string, unknown> | null => {
            if (!isRecord(value) || typeof value.id !== "number" || !Number.isSafeInteger(value.id)) {
              return null;
            }
            const genreIds = Array.isArray(value.genre_ids)
              ? value.genre_ids.filter((id): id is number => typeof id === "number")
              : [];
            const genres = genreIds
              .map((id) => genreMaps[mediaType].get(id))
              .filter((genre): genre is string => Boolean(genre));
            const releaseDate = mediaType === "movie" ? value.release_date : value.first_air_date;
            const title = mediaType === "movie" ? value.title : value.name;
            if (typeof title !== "string" || !title.trim()) {
              return null;
            }

            return {
              id: value.id,
              media_type: mediaType,
              title: title.trim(),
              type: mediaType === "movie" ? "movie" : "series",
              genre: genres.join(", ") || null,
              release_year: getReleaseYear(releaseDate),
              runtime_minutes: null,
              rating: getTMDBRating(value.vote_average),
              description: typeof value.overview === "string" ? value.overview : null,
              poster_url: getPosterUrl(value.poster_path),
              backdrop_url: getBackdropUrl(value.backdrop_path),
            };
          };
          const results = [
            ...movieData.results.map((item) => normalize(item, "movie")),
            ...seriesData.results.map((item) => normalize(item, "tv")),
          ].filter((item): item is Record<string, unknown> => item !== null);
          const getPageCount = (value: unknown, results: unknown[]): number | null => {
            if (
              typeof value === "number" &&
              Number.isSafeInteger(value) &&
              value >= 0 &&
              (value > 0 || results.length === 0)
            ) {
              return value;
            }
            return value === undefined && results.length === 0 ? 0 : null;
          };
          const moviePages = getPageCount(movieData.total_pages, movieData.results);
          const seriesPages = getPageCount(seriesData.total_pages, seriesData.results);
          if (moviePages === null || seriesPages === null) {
            return Response.json({ error: "TMDB returned invalid watchlist pagination." }, { status: 502 });
          }
          const totalPages = Math.min(500, Math.max(1, moviePages, seriesPages));

          return Response.json({ page, totalPages, results });
        } catch {
          console.error("TMDB account watchlist could not be loaded.");
          return Response.json({
            error: "Could not load the TMDB watchlist. Reconnect your TMDB account if its session expired.",
          }, { status: 502 });
        }
      }

      return Response.json({ error: "Unsupported TMDB account action." }, { status: 400 });
    }

    if (typeof userId !== "string") {
      return Response.json({ error: "A signed-in user is required." }, { status: 401 });
    }

    if (
      typeof body.tmdbId !== "number" ||
      !Number.isSafeInteger(body.tmdbId) ||
      body.tmdbId <= 0 ||
      (body.mediaType !== "movie" && body.mediaType !== "tv")
    ) {
      return Response.json({ error: "A valid TMDB title is required." }, { status: 400 });
    }

    const tmdbId = body.tmdbId;
    const mediaType = body.mediaType as TMDBMediaType;
    const { data: existingTitle, error: existingError } = await ctx.supabase
      .from("user_tmdb_titles")
      .select("id")
      .eq("tmdb_id", tmdbId)
      .maybeSingle();

    if (existingError) {
      console.error("Could not check the user's saved TMDB titles.");
      return Response.json({ error: "Could not check your watchlist." }, { status: 500 });
    }

    if (existingTitle) {
      return Response.json({ added: false, alreadyAdded: true, titleId: existingTitle.id });
    }

    try {
      const details = await fetchTMDB(`${mediaType}/${tmdbId}`, apiKey, { language: "en-US" });
      const title = mediaType === "movie" ? details.title : details.name;
      if (typeof title !== "string" || !title.trim()) {
        return Response.json({ error: "TMDB did not return a title." }, { status: 502 });
      }

      const genres = Array.isArray(details.genres)
        ? details.genres
          .filter((genre): genre is Record<string, unknown> => isRecord(genre))
          .map((genre) => genre.name)
          .filter((genre): genre is string => typeof genre === "string")
        : [];
      const runtimes = mediaType === "movie"
        ? [details.runtime]
        : Array.isArray(details.episode_run_time)
          ? details.episode_run_time
          : [];
      const runtime = runtimes.find((value) =>
        typeof value === "number" && Number.isInteger(value) && value >= 0
      );
      const rating = typeof details.vote_average === "number" &&
          Number.isFinite(details.vote_average) &&
          details.vote_average >= 0 &&
          details.vote_average <= 10
        ? Math.round(details.vote_average * 10) / 10
        : null;
      const releaseDate = mediaType === "movie" ? details.release_date : details.first_air_date;

      const { data: savedTitle, error: saveError } = await ctx.supabase
        .from("user_tmdb_titles")
        .insert({
          user_id: userId,
          tmdb_id: tmdbId,
          title: title.trim(),
          type: mediaType === "movie" ? "movie" : "series",
          genre: genres.join(", ") || null,
          release_year: getReleaseYear(releaseDate),
          runtime_minutes: typeof runtime === "number" ? runtime : null,
          rating,
          description: typeof details.overview === "string" ? details.overview : null,
          poster_url: getPosterUrl(details.poster_path),
          status: "plan_to_watch",
        })
        .select("id")
        .single();

      if (saveError?.code === "23505") {
        return Response.json({ added: false, alreadyAdded: true });
      }
      if (saveError) {
        console.error("Could not save the TMDB title to the user's watchlist.");
        return Response.json({ error: "Could not add this title to your watchlist." }, { status: 500 });
      }

      return Response.json({ added: true, alreadyAdded: false, titleId: savedTitle.id });
    } catch {
      console.error("TMDB title details could not be loaded.");
      return Response.json({ error: "Could not load this title from TMDB." }, { status: 502 });
    }
  }),
};
