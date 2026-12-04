import "@supabase/functions-js/edge-runtime.d.ts";
import { withSupabase } from "@supabase/server";

export default {
  fetch: withSupabase({ auth: ["publishable", "secret"] }, async (req) => {
    if (req.method !== "POST") {
      return Response.json({ error: "Use POST to search TMDB." }, { status: 405 });
    }

    let body: { query?: unknown };
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: "Request body must be valid JSON." }, { status: 400 });
    }

    if (!body || typeof body !== "object" || typeof body.query !== "string" || !body.query.trim()) {
      return Response.json({ error: "A search query is required." }, { status: 400 });
    }

    const apiKey = Deno.env.get("TMDB_API_KEY");
    if (!apiKey) {
      console.error("TMDB_API_KEY is not configured.");
      return Response.json({ error: "TMDB search is not configured." }, { status: 500 });
    }

    const tmdbUrl = new URL("https://api.themoviedb.org/3/search/multi");
    tmdbUrl.searchParams.set("api_key", apiKey);
    tmdbUrl.searchParams.set("query", body.query.trim());
    tmdbUrl.searchParams.set("include_adult", "false");

    const tmdbResponse = await fetch(tmdbUrl);
    if (!tmdbResponse.ok) {
      console.error(`TMDB search failed with status ${tmdbResponse.status}.`);
      return Response.json({ error: "TMDB search request failed." }, { status: 502 });
    }

    const result = await tmdbResponse.json();
    if (!Array.isArray(result.results)) {
      console.error("TMDB search returned an unexpected response.");
      return Response.json({ error: "TMDB returned an invalid search response." }, { status: 502 });
    }

    return Response.json({
      results: result.results.filter((item: { media_type?: string }) => item.media_type !== "person"),
    });
  }),
};
