import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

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
    if (action !== "search" && action !== "trending" && action !== "add") {
      return Response.json({ error: "Unsupported TMDB action." }, { status: 400 });
    }

    if (action === "add" && ctx.authMode !== "user") {
      return Response.json({ error: "Sign in before adding a title to your watchlist." }, { status: 401 });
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

    const userId = ctx.userClaims?.id;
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
