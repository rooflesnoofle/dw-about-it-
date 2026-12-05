const NovaStorage = {
  KEYS: {
    settings: "nova_settings",
    library: "nova_library",
    catalogMovies: "nova_catalog_movies",
    catalogTv: "nova_catalog_tv",
    catalogMeta: "nova_catalog_meta",
    progress: "vidRockProgress",
    progressEnriched: "nova_progress_ui",
  },

  getSettings() {
    const defaults = {
      tmdbKey: "",
      themeColor: "e50914",
      autoplay: true,
      autonext: true,
      subtitleEn: false,
    };
    try {
      const saved = JSON.parse(localStorage.getItem(this.KEYS.settings) || "{}");
      const merged = { ...defaults, ...saved, themeColor: "e50914" };
      if (!merged.tmdbKey && typeof window.NOVA_TMDB_KEY === "string") {
        merged.tmdbKey = window.NOVA_TMDB_KEY;
      }
      return merged;
    } catch {
      const fallback = { ...defaults };
      if (typeof window.NOVA_TMDB_KEY === "string") fallback.tmdbKey = window.NOVA_TMDB_KEY;
      return fallback;
    }
  },

  saveSettings(data) {
    localStorage.setItem(this.KEYS.settings, JSON.stringify(data));
  },

  getLibrary() {
    try {
      return JSON.parse(localStorage.getItem(this.KEYS.library) || "[]");
    } catch {
      return [];
    }
  },

  addToLibrary(item) {
    const lib = this.getLibrary();
    const key = `${item.type}:${item.imdb_id || item.tmdb_id}`;
    if (!lib.some((x) => `${x.type}:${x.imdb_id || x.tmdb_id}` === key)) {
      lib.unshift({ ...item, addedAt: Date.now() });
      localStorage.setItem(this.KEYS.library, JSON.stringify(lib.slice(0, 500)));
    }
  },

  getCatalog(type) {
    const key = type === "tv" ? this.KEYS.catalogTv : this.KEYS.catalogMovies;
    try {
      return JSON.parse(localStorage.getItem(key) || "[]");
    } catch {
      return [];
    }
  },

  setCatalog(type, list) {
    const key = type === "tv" ? this.KEYS.catalogTv : this.KEYS.catalogMovies;
    localStorage.setItem(key, JSON.stringify(list));
  },

  getCatalogMeta() {
    try {
      return JSON.parse(localStorage.getItem(this.KEYS.catalogMeta) || "{}");
    } catch {
      return {};
    }
  },

  mergeCatalogMeta(entries) {
    const meta = this.getCatalogMeta();
    for (const [id, value] of Object.entries(entries)) {
      meta[id] = { ...meta[id], ...value };
    }
    localStorage.setItem(this.KEYS.catalogMeta, JSON.stringify(meta));
    return meta;
  },

  getProgress() {
    try {
      const raw = localStorage.getItem(this.KEYS.progress);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  },

  getContinueWatching(limit = 12) {
    const items = this.getProgress()
      .filter((x) => x.progress?.duration > 0)
      .map((x) => {
        const watched = x.progress?.watched || 0;
        const duration = x.progress?.duration || 1;
        const pct = Math.min(100, (watched / duration) * 100);
        if (pct >= 98) return null;
        return { ...x, percent: pct };
      })
      .filter(Boolean)
      .sort((a, b) => (b.last_updated || 0) - (a.last_updated || 0));
    return items.slice(0, limit);
  },
};