const TMDB = {
  base: "https://api.themoviedb.org/3",
  img(path, size = "w500") {
    if (!path) return "";
    return `https://image.tmdb.org/t/p/${size}${path}`;
  },

  async fetch(path, params = {}) {
    const settings = NovaStorage.getSettings();
    if (!settings.tmdbKey) {
      throw new Error("TMDB_API_KEY");
    }
    const url = new URL(`${this.base}${path}`);
    url.searchParams.set("api_key", settings.tmdbKey);
    for (const [k, v] of Object.entries(params)) {
      if (v != null) url.searchParams.set(k, v);
    }
    const res = await fetch(url.toString());
    if (!res.ok) {
      const err = await res.text();
      throw new Error(err || `TMDB ${res.status}`);
    }
    return res.json();
  },

  async search(query, page = 1) {
    return this.fetch("/search/multi", { query, page, include_adult: "false" });
  },

  async trending(mediaType = "all", time = "week", page = 1) {
    return this.fetch(`/trending/${mediaType}/${time}`, { page });
  },

  async popular(type = "movie", page = 1) {
    const path = type === "tv" ? "/tv/popular" : "/movie/popular";
    return this.fetch(path, { page });
  },

  async nowPlaying(page = 1) {
    return this.fetch("/movie/now_playing", { page });
  },

  async onTheAir(page = 1) {
    return this.fetch("/tv/on_the_air", { page });
  },

  async topRated(type = "movie", page = 1) {
    const path = type === "tv" ? "/tv/top_rated" : "/movie/top_rated";
    return this.fetch(path, { page });
  },

  async upcoming(page = 1) {
    return this.fetch("/movie/upcoming", { page });
  },

  async discover(type = "movie", params = {}) {
    const path = type === "tv" ? "/discover/tv" : "/discover/movie";
    return this.fetch(path, { include_adult: "false", ...params });
  },

  async movieDetails(id) {
    return this.fetch(`/movie/${id}`, { append_to_response: "external_ids,credits" });
  },

  async tvDetails(id) {
    return this.fetch(`/tv/${id}`, { append_to_response: "external_ids,credits" });
  },

  async findByImdb(imdbId) {
    return this.fetch(`/find/${imdbId}`, { external_source: "imdb_id" });
  },

  async tvSeason(tvId, season) {
    return this.fetch(`/tv/${tvId}/season/${season}`);
  },

  normalizeFromSearch(result) {
    if (result.media_type === "movie" || (!result.media_type && result.title)) {
      return {
        type: "movie",
        tmdb_id: result.id,
        title: result.title || result.name,
        overview: result.overview,
        poster_path: result.poster_path,
        backdrop_path: result.backdrop_path,
        release_date: result.release_date,
        vote_average: result.vote_average,
      };
    }
  },

  normalizeFromFind(findResult, preferType) {
    const pick = (arr) => (arr && arr[0] ? arr[0] : null);
    let item = null;
    if (preferType === "movie") item = pick(findResult.movie_results);
    else if (preferType === "tv") item = pick(findResult.tv_results);
    if (!item) item = pick(findResult.movie_results) || pick(findResult.tv_results);
    if (!item) return null;
    const type = item.title ? "movie" : "tv";
    return {
      type,
      tmdb_id: item.id,
      imdb_id: findResult.imdb_id || item.imdb_id,
      title: item.title || item.name,
      overview: item.overview,
      poster_path: item.poster_path,
      backdrop_path: item.backdrop_path,
      release_date: item.release_date || item.first_air_date,
      vote_average: item.vote_average,
    };
  },

  async enrichItem(partial) {
    if (partial.tmdb_id && partial.imdb_id && partial.overview) return partial;
    if (partial.imdb_id && !partial.tmdb_id) {
      const found = await this.findByImdb(partial.imdb_id);
      const norm = this.normalizeFromFind(found, partial.type);
      if (norm) return { ...norm, ...partial, imdb_id: partial.imdb_id };
    }
    if (partial.tmdb_id) {
      const full =
        partial.type === "tv"
          ? await this.tvDetails(partial.tmdb_id)
          : await this.movieDetails(partial.tmdb_id);
      return {
        type: partial.type || (full.name ? "tv" : "movie"),
        tmdb_id: full.id,
        imdb_id: full.external_ids?.imdb_id || partial.imdb_id,
        title: full.title || full.name,
        overview: full.overview,
        poster_path: full.poster_path,
        backdrop_path: full.backdrop_path,
        release_date: full.release_date || full.first_air_date,
        vote_average: full.vote_average,
        vote_count: full.vote_count,
        runtime: full.runtime || full.episode_run_time?.[0] || null,
        tagline: full.tagline || "",
        genres: full.genres,
        cast: (full.credits?.cast || []).slice(0, 16).map((person) => ({
          name: person.name,
          character: person.character,
          profile_path: person.profile_path,
        })),
        number_of_seasons: full.number_of_seasons,
        seasons: full.seasons,
      };
    }
    return partial;
  },
};