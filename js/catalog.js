const Catalog = {
  LIST_MOVIE: "https://vidrock.to/list/movie.json",
  LIST_TV: "https://vidrock.to/list/tv.json",
  SYNC_INTERVAL_MS: 60 * 60 * 1000,

  async fetchList(url) {
    const res = await fetch(url, {
      headers: { Accept: "application/json" },
      credentials: "omit",
    });
    const text = await res.text();
    if (text.trimStart().startsWith("<")) {
      throw new Error("Catalog endpoint returned HTML (try opening site via local server)");
    }
    return JSON.parse(text);
  },

  normalizeListItem(raw, type) {
    if (typeof raw === "string") {
      const imdb = raw.startsWith("tt") ? raw : null;
      const tmdb = !imdb ? raw : null;
      return { type, imdb_id: imdb, tmdb_id: tmdb ? Number(tmdb) || tmdb : null };
    }
    if (raw && typeof raw === "object") {
      return {
        type,
        imdb_id: raw.imdb_id || raw.imdb || (String(raw.id || "").startsWith("tt") ? raw.id : null),
        tmdb_id: raw.tmdb_id || raw.tmdb || (typeof raw.id === "number" ? raw.id : null),
        title: raw.title || raw.name,
        poster_path: raw.poster_path,
      };
    }
    return null;
  },

  async syncCatalog({ onProgress } = {}) {
    const results = { movies: 0, tv: 0, enriched: 0, error: null };
    try {
      onProgress?.("Fetching movie catalog…");
      const moviesRaw = await this.fetchList(this.LIST_MOVIE);
      const movies = (Array.isArray(moviesRaw) ? moviesRaw : moviesRaw.movies || moviesRaw.data || [])
        .map((x) => this.normalizeListItem(x, "movie"))
        .filter(Boolean);
      NovaStorage.setCatalog("movie", movies);
      results.movies = movies.length;

      onProgress?.("Fetching TV catalog…");
      const tvRaw = await this.fetchList(this.LIST_TV);
      const tv = (Array.isArray(tvRaw) ? tvRaw : tvRaw.tv || tvRaw.data || [])
        .map((x) => this.normalizeListItem(x, "tv"))
        .filter(Boolean);
      NovaStorage.setCatalog("tv", tv);
      results.tv = tv.length;

      const meta = NovaStorage.getCatalogMeta();
      const settings = NovaStorage.getSettings();
      if (settings.tmdbKey) {
        const sample = [...movies.slice(0, 40), ...tv.slice(0, 20)];
        for (let i = 0; i < sample.length; i++) {
          const item = sample[i];
          const key = item.imdb_id || String(item.tmdb_id);
          if (meta[key]?.title) continue;
          onProgress?.(`Enriching metadata ${i + 1}/${sample.length}…`);
          try {
            const enriched = await TMDB.enrichItem(item);
            if (enriched.title) {
              NovaStorage.mergeCatalogMeta({ [key]: enriched });
              results.enriched++;
            }
          } catch {
            /* skip single failures */
          }
          await new Promise((r) => setTimeout(r, 80));
        }
      }

      localStorage.setItem(
        "nova_catalog_synced_at",
        JSON.stringify({ at: Date.now(), ...results })
      );
    } catch (e) {
      results.error = e.message;
      if (NovaStorage.getSettings().tmdbKey) {
        onProgress?.("Vidrock list unavailable — loading TMDB catalog…");
        try {
          await this.ensureBrowseFeed("movie", { pages: 2 });
          await this.ensureBrowseFeed("tv", { pages: 2 });
          results.movies = NovaStorage.getCatalog("movie").length;
          results.tv = NovaStorage.getCatalog("tv").length;
          results.error = null;
        } catch (inner) {
          results.error = inner.message || e.message;
        }
      }
    }
    return results;
  },

  getDisplayItems(type, limit = 48) {
    const catalog = NovaStorage.getCatalog(type === "tv" ? "tv" : "movie");
    const meta = NovaStorage.getCatalogMeta();
    return catalog
      .slice(0, limit)
      .map((item) => {
        const key = item.imdb_id || String(item.tmdb_id);
        return { ...item, ...meta[key], type: type === "tv" ? "tv" : "movie" };
      })
      .filter((item) => item.title && item.poster_path);
  },

  hasBrowseableCatalog(type) {
    return this.getDisplayItems(type, 12).length >= 8;
  },

  /** Fill catalog from TMDB when Vidrock list sync is empty or unavailable. */
  async ensureBrowseFeed(type = "movie", { pages = 3 } = {}) {
    const mediaType = type === "tv" ? "tv" : "movie";
    if (this.hasBrowseableCatalog(mediaType)) return this.getDisplayItems(mediaType, 120);

    const settings = NovaStorage.getSettings();
    if (!settings.tmdbKey) throw new Error("TMDB_API_KEY");

    const collected = [];
    const seen = new Set();

    const fetchPage = async (page) => {
      if (mediaType === "tv") {
        try {
          return await TMDB.onTheAir(page);
        } catch {
          return TMDB.popular("tv", page);
        }
      }
      try {
        return await TMDB.nowPlaying(page);
      } catch {
        return TMDB.popular("movie", page);
      }
    };

    for (let p = 1; p <= pages; p++) {
      const data = await fetchPage(p);
      for (const r of data.results || []) {
        if (seen.has(r.id)) continue;
        seen.add(r.id);
        collected.push(r);
      }
    }

    const catalog = [];
    const metaPatch = {};
    for (const r of collected) {
      catalog.push({ type: mediaType, tmdb_id: r.id });
      metaPatch[String(r.id)] = {
        type: mediaType,
        tmdb_id: r.id,
        title: r.title || r.name,
        overview: r.overview,
        poster_path: r.poster_path,
        backdrop_path: r.backdrop_path,
        release_date: r.release_date || r.first_air_date,
        vote_average: r.vote_average,
      };
    }

    const existing = NovaStorage.getCatalog(mediaType);
    const mergedIds = new Set(existing.map((x) => x.tmdb_id));
    for (const entry of catalog) {
      if (!mergedIds.has(entry.tmdb_id)) existing.push(entry);
    }
    NovaStorage.setCatalog(mediaType, existing.length ? existing : catalog);
    NovaStorage.mergeCatalogMeta(metaPatch);
    document.dispatchEvent(new CustomEvent("novastream:catalog"));

    localStorage.setItem(
      "nova_catalog_synced_at",
      JSON.stringify({
        at: Date.now(),
        movies: mediaType === "movie" ? catalog.length : NovaStorage.getCatalog("movie").length,
        tv: mediaType === "tv" ? catalog.length : NovaStorage.getCatalog("tv").length,
        enriched: catalog.length,
        source: "tmdb",
      })
    );

    return this.getDisplayItems(mediaType, 120);
  },

  scheduleAutoSync() {
    const last = JSON.parse(localStorage.getItem("nova_catalog_synced_at") || "null");
    const due = !last || Date.now() - last.at > this.SYNC_INTERVAL_MS;
    if (due && NovaStorage.getSettings().tmdbKey) {
      this.syncCatalog().then((r) => {
        if (!r.error) document.dispatchEvent(new CustomEvent("novastream:catalog"));
      });
    }
  },
};