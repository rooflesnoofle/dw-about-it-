const App = {
  el: document.getElementById("app"),
  searchDebounce: null,

  init() {
    this.bindChrome();
    window.addEventListener("hashchange", () => this.route());
    document.addEventListener("novastream:progress", () => {
      if (location.hash === "#/" || location.hash === "") this.route();
    });
    document.addEventListener("novastream:catalog", () => this.route());
    this.bootstrapSettings();
    Catalog.scheduleAutoSync();
    Catalog.ensureBrowseFeed("movie").catch(() => {});
    Catalog.ensureBrowseFeed("tv").catch(() => {});
    this.route();
  },

  bootstrapSettings() {
    const s = NovaStorage.getSettings();
    if (!s.tmdbKey) return;
    try {
      const raw = JSON.parse(localStorage.getItem(NovaStorage.KEYS.settings) || "{}");
      if (!raw.tmdbKey) NovaStorage.saveSettings(s);
    } catch {
      NovaStorage.saveSettings(s);
    }
  },

  bindChrome() {
    const overlay = document.getElementById("searchOverlay");
    document.getElementById("btnSearch").onclick = () => this.openSearch();
    document.getElementById("searchClose").onclick = () => this.closeSearch();
    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) this.closeSearch();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.closeSearch();
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        this.openSearch();
      }
    });
    const input = document.getElementById("searchInput");
    input.addEventListener("input", () => {
      clearTimeout(this.searchDebounce);
      this.searchDebounce = setTimeout(() => this.runSearch(input.value), 280);
    });

    document.querySelectorAll(".nav-links a").forEach((a) => {
      a.addEventListener("click", () => {
        document.querySelectorAll(".nav-links a").forEach((x) => x.classList.remove("active"));
        a.classList.add("active");
      });
    });
  },

  loadSettingsForm() {
    const s = NovaStorage.getSettings();
    document.getElementById("tmdbKey").value = s.tmdbKey || "";
    document.getElementById("themeColorHex").value = s.themeColor || "8b5cf6";
    document.getElementById("themeColor").value = `#${s.themeColor || "8b5cf6"}`;
    document.getElementById("optAutoplay").checked = !!s.autoplay;
    document.getElementById("optAutonext").checked = !!s.autonext;
    document.getElementById("optSubtitleEn").checked = !!s.subtitleEn;
    const sync = JSON.parse(localStorage.getItem("nova_catalog_synced_at") || "null");
    const status = document.getElementById("catalogSyncStatus");
    if (sync) {
      status.textContent = `Catalog: ${sync.movies} movies, ${sync.tv} TV — ${new Date(sync.at).toLocaleString()}`;
    }
  },

  saveSettingsForm() {
    NovaStorage.saveSettings({
      tmdbKey: document.getElementById("tmdbKey").value.trim(),
      themeColor: document.getElementById("themeColorHex").value.replace("#", ""),
      autoplay: document.getElementById("optAutoplay").checked,
      autonext: document.getElementById("optAutonext").checked,
      subtitleEn: document.getElementById("optSubtitleEn").checked,
    });
    document.documentElement.style.setProperty("--accent", `#${document.getElementById("themeColorHex").value}`);
  },

  async manualSync() {
    const status = document.getElementById("catalogSyncStatus");
    status.textContent = "Syncing…";
    const r = await Catalog.syncCatalog({
      onProgress: (msg) => {
        status.textContent = msg;
      },
    });
    if (r.error) {
      status.textContent = `Sync failed: ${r.error}`;
      this.toast(r.error, true);
    } else {
      status.textContent = `Catalog: ${r.movies} movies, ${r.tv} TV (${r.enriched} enriched)`;
      this.toast("Catalog updated");
      document.dispatchEvent(new CustomEvent("novastream:catalog"));
    }
  },

  async quickAddImdb() {
    let id = document.getElementById("quickImdb").value.trim();
    const type = document.getElementById("quickType").value;
    if (!id) return;
    if (/^\d+$/.test(id)) id = `tt${id}`;
    if (!id.startsWith("tt")) id = `tt${id}`;
    try {
      const found = await TMDB.findByImdb(id);
      const item = TMDB.normalizeFromFind(found, type);
      if (!item) throw new Error("Not found on TMDB");
      item.imdb_id = id;
      const enriched = await TMDB.enrichItem(item);
      NovaStorage.addToLibrary(enriched);
      NovaStorage.mergeCatalogMeta({ [id]: enriched });
      const cat = NovaStorage.getCatalog(type);
      if (!cat.some((c) => c.imdb_id === id)) {
        cat.unshift({ type, imdb_id: id, tmdb_id: enriched.tmdb_id });
        NovaStorage.setCatalog(type, cat);
      }
      this.toast(`Added ${enriched.title}`);
      document.getElementById("quickImdb").value = "";
      location.hash = `#/detail/${type}/${enriched.tmdb_id}`;
    } catch (e) {
      this.toast(e.message === "TMDB_API_KEY" ? "Add TMDB API key in settings" : e.message, true);
    }
  },

  openSearch() {
    const overlay = document.getElementById("searchOverlay");
    overlay.hidden = false;
    const hints = document.getElementById("searchHints");
    hints.innerHTML = `<div class="hint-pills">
      <span class="hint-pill">Trending week</span>
    </div>`;
    hints.querySelector(".hint-pill").onclick = async () => {
      document.getElementById("searchInput").value = "a";
      document.getElementById("searchInput").dispatchEvent(new Event("input"));
    };
    setTimeout(() => document.getElementById("searchInput").focus(), 50);
  },

  closeSearch() {
    document.getElementById("searchOverlay").hidden = true;
  },

  async runSearch(q) {
    const box = document.getElementById("searchResults");
    if (!q || q.length < 2) {
      box.innerHTML = "";
      return;
    }
    if (!NovaStorage.getSettings().tmdbKey) {
      box.innerHTML = `<p class="field-note">Add a TMDB key in settings to search.</p>`;
      return;
    }
    box.innerHTML = `<p class="field-note">Searching…</p>`;
    try {
      const data = await TMDB.search(q);
      const items = (data.results || []).filter((r) => r.media_type === "movie" || r.media_type === "tv");
      if (!items.length) {
        box.innerHTML = `<p class="field-note">No results.</p>`;
        return;
      }
      box.innerHTML = items
        .slice(0, 12)
        .map((r) => {
          const type = r.media_type === "tv" ? "tv" : "movie";
          const title = r.title || r.name;
          const year = (r.release_date || r.first_air_date || "").slice(0, 4);
          return `<div class="search-result-item" data-type="${type}" data-id="${r.id}">
            <img src="${TMDB.img(r.poster_path, "w92")}" alt="" loading="lazy" onerror="this.style.opacity=0.2" />
            <div>
              <h4>${this.escape(title)}</h4>
              <p>${type === "tv" ? "TV" : "Movie"}${year ? ` · ${year}` : ""}</p>
            </div>
          </div>`;
        })
        .join("");
      box.querySelectorAll(".search-result-item").forEach((row) => {
        row.onclick = () => {
          this.closeSearch();
          location.hash = `#/detail/${row.dataset.type}/${row.dataset.id}`;
        };
      });
    } catch (e) {
      box.innerHTML = `<p class="field-note">${this.escape(e.message)}</p>`;
    }
  },

  route() {
    this.stopInfinite();
    if (this._heroTimer) clearInterval(this._heroTimer);
    this._heroTimer = null;
    const hash = location.hash.replace(/^#\/?/, "") || "/";
    const parts = hash.split("/").filter(Boolean);
    document.querySelectorAll(".nav-links a, .dock a").forEach((a) => {
      a.classList.toggle("active", a.getAttribute("href") === `#/${parts[0] || ""}` || (!parts[0] && a.getAttribute("href") === "#/"));
    });

    const s = NovaStorage.getSettings();
    if (s.themeColor) {
      document.documentElement.style.setProperty("--accent", `#${s.themeColor.replace("#", "")}`);
    }

    if (parts[0] === "watch") return this.renderWatch(parts);
    if (parts[0] === "detail") return this.renderDetail(parts[1], parts[2]);
    if (parts[0] === "movies") return this.renderBrowse("movie", parts[1] || "popular");
    if (parts[0] === "tv") return this.renderBrowse("tv", parts[1] || "popular");
    if (parts[0] === "library") return this.renderLibrary();
    return this.renderHome();
  },

  needsKeyBanner() {
    if (NovaStorage.getSettings().tmdbKey) return "";
    return `<div class="setup-banner"><p>Movie data is unavailable until a TMDB key is set in the local config.</p></div>`;
  },

  toCard(result, fallbackType = "movie") {
    const type = result.media_type === "tv" || result.name && !result.title ? "tv" : result.media_type === "movie" ? "movie" : fallbackType;
    return {
      type,
      tmdb_id: result.id || result.tmdb_id,
      title: result.title || result.name,
      overview: result.overview,
      poster_path: result.poster_path,
      backdrop_path: result.backdrop_path,
      release_date: result.release_date || result.first_air_date,
      vote_average: result.vote_average,
      imdb_id: result.imdb_id,
    };
  },

  stopInfinite() {
    this._io?.disconnect();
    this._io = null;
    if (this._onScroll) window.removeEventListener("scroll", this._onScroll);
    this._onScroll = null;
    this._feed = null;
  },

  feedQueue(type, src) {
    const movie = type !== "tv";
    const discover = {
      id: "discover",
      load: (page, year) =>
        TMDB.discover(movie ? "movie" : "tv", movie
          ? { page, sort_by: "popularity.desc", primary_release_year: year }
          : { page, sort_by: "popularity.desc", first_air_date_year: year }),
    };
    const specs = {
      popular: { id: "popular", load: (page) => TMDB.popular(movie ? "movie" : "tv", page) },
      trending: { id: "trending", load: (page) => TMDB.trending(movie ? "movie" : "tv", "week", page) },
      top: { id: "top", load: (page) => TMDB.topRated(movie ? "movie" : "tv", page) },
      now: { id: "now", load: (page) => (movie ? TMDB.nowPlaying(page) : TMDB.onTheAir(page)) },
      airing: { id: "airing", load: (page) => TMDB.onTheAir(page) },
    };
    const order = {
      popular: ["popular", "trending", "top", "now"],
      trending: ["trending", "popular", "top", "now"],
      top: ["top", "popular", "trending", "now"],
      now: ["now", "popular", "trending", "top"],
      airing: ["airing", "popular", "trending", "top"],
    };
    return (order[src] || order.popular).map((id) => specs[id]).filter(Boolean).concat(discover);
  },

  async renderHome() {
    this.el.innerHTML = `${this.needsKeyBanner()}<div class="empty-state">Loading the lineup…</div>`;
    const continueItems = NovaStorage.getContinueWatching();
    let hero = null;
    const lists = { popular: [], trending: [], top: [], now: [], tv: [], tvTop: [] };

    if (NovaStorage.getSettings().tmdbKey) {
      const settled = await Promise.allSettled([
        TMDB.trending("all", "week"),
        TMDB.popular("movie", 1),
        TMDB.trending("movie", "week"),
        TMDB.topRated("movie", 1),
        TMDB.nowPlaying(1),
        TMDB.popular("tv", 1),
        TMDB.topRated("tv", 1),
      ]);
      const results = (i) => (settled[i].status === "fulfilled" ? settled[i].value.results || [] : []);
      const featured = results(0).find((x) => x.backdrop_path && (x.media_type === "movie" || x.media_type === "tv")) || results(1)[0];
      if (featured) hero = this.toCard(featured, featured.media_type === "tv" ? "tv" : "movie");
      lists.popular = results(1);
      lists.trending = results(2);
      lists.top = results(3);
      lists.now = results(4);
      lists.tv = results(5);
      lists.tvTop = results(6);
    }

    const slides = (lists.popular.length ? lists.popular : [])
      .filter((movie) => movie.backdrop_path)
      .slice(0, 8)
      .map((movie) => this.toCard(movie, "movie"));

    let html = this.needsKeyBanner();
    if (slides.length) html += this.heroCarousel(slides);
    else if (hero) html += this.heroCarousel([hero]);

    if (continueItems.length) {
      html += `<section class="section reveal"><div class="section-head"><h2>Continue watching</h2></div>
        <div class="row-fade"><div class="media-row">${continueItems.map((x) => this.continueCard(x)).join("")}</div></div></section>`;
    }

    const withPoster = (rows, type) => rows.filter((r) => r.poster_path).map((r) => this.toCard(r, type));
    html += this.rowSection("Most popular", "#/movies/popular", withPoster(lists.popular, "movie"));
    html += this.rowSection("Trending this week", "#/movies/trending", withPoster(lists.trending, "movie"));
    html += this.rowSection("Top rated", "#/movies/top", withPoster(lists.top, "movie"));
    html += this.rowSection("In theaters", "#/movies/now", withPoster(lists.now, "movie"));
    html += this.rowSection("Popular series", "#/tv/popular", withPoster(lists.tv, "tv"));
    html += this.rowSection("Top rated series", "#/tv/top", withPoster(lists.tvTop, "tv"));

    if (!hero && !continueItems.length && !lists.popular.length) {
      html += `<div class="empty-state">
        <p>Search any title or add your TMDB key in settings.</p>
        <button type="button" class="btn primary" onclick="document.getElementById('btnSearch').click()">Search</button>
      </div>`;
    }

    this.el.innerHTML = html;
    this.bindCards();
    this.bindHero();
    this.animateIn();
  },

  heroCarousel(slides) {
    const panels = slides.map((hero, index) => {
      const bg = TMDB.img(hero.backdrop_path, "w1280");
      return `<div class="hero-slide${index === 0 ? " is-active" : ""}">
        <div class="hero-backdrop" style="background-image:url('${bg}')"></div>
        <div class="hero-content">
          <span class="hero-badge">Featured ${index + 1} / ${slides.length}</span>
          <h1>${this.escape(hero.title)}</h1>
          <div class="hero-meta">
            ${hero.vote_average ? `<span class="meta-pill rating">★ ${Number(hero.vote_average).toFixed(1)}</span>` : ""}
            <span class="meta-pill">${hero.type === "tv" ? "Series" : "Movie"}</span>
            ${hero.release_date ? `<span class="meta-pill">${hero.release_date.slice(0, 4)}</span>` : ""}
          </div>
          <p>${this.escape(hero.overview || "")}</p>
          <div class="hero-actions">
            ${this.watchBtn(hero, "primary")}
            <a href="#/detail/${hero.type}/${hero.tmdb_id}" class="btn secondary">Details</a>
          </div>
        </div>
      </div>`;
    }).join("");
    const dots = slides.map((_, index) => `<button type="button" class="hero-dot${index === 0 ? " is-active" : ""}" data-dot="${index}" aria-label="Show featured ${index + 1}"></button>`).join("");
    return `<section class="hero hero-carousel" id="heroCarousel">
      ${panels}
      <button type="button" class="hero-arrow prev" aria-label="Previous featured">‹</button>
      <button type="button" class="hero-arrow next" aria-label="Next featured">›</button>
      <div class="hero-dots">${dots}</div>
    </section>`;
  },

  bindHero() {
    const root = document.getElementById("heroCarousel");
    if (!root) return;
    const slides = [...root.querySelectorAll(".hero-slide")];
    const dots = [...root.querySelectorAll(".hero-dot")];
    if (slides.length < 2) {
      root.querySelectorAll(".hero-arrow, .hero-dots").forEach((node) => node.remove());
      return;
    }
    let index = 0;
    const show = (next) => {
      index = (next + slides.length) % slides.length;
      slides.forEach((slide, i) => slide.classList.toggle("is-active", i === index));
      dots.forEach((dot, i) => dot.classList.toggle("is-active", i === index));
    };
    root.querySelector(".prev").onclick = () => show(index - 1);
    root.querySelector(".next").onclick = () => show(index + 1);
    dots.forEach((dot) => {
      dot.onclick = () => show(Number(dot.dataset.dot));
    });
    this._heroTimer = setInterval(() => {
      if (!document.getElementById("heroCarousel")) {
        clearInterval(this._heroTimer);
        return;
      }
      show(index + 1);
    }, 8000);
  },

  rowSection(title, link, items) {
    if (!items.length) return "";
    return `<section class="section reveal"><div class="section-head"><h2>${title}</h2><a href="${link}">See all</a></div>
      <div class="row-fade"><div class="media-row">${items.map((x, i) => this.mediaCard(x, i)).join("")}</div></div></section>`;
  },

  continueCard(item) {
    const pct = item.percent || 0;
    let href = "#";
    if (item.type === "tv" && item.last_season_watched) {
      href = `#/watch/tv/${item.id}/${item.last_season_watched}/${item.last_episode_watched || 1}`;
    } else {
      href = `#/watch/movie/${item.id}`;
    }
    const poster = item.poster_path
      ? TMDB.img(item.poster_path.startsWith("/") ? item.poster_path : `/${item.poster_path}`, "w342")
      : "";
    return `<article class="media-card" data-href="${href}">
      <div class="poster-wrap">
        ${poster ? `<img src="${poster}" alt="" loading="lazy" />` : ""}
        <div class="progress-bar"><span style="width:${pct.toFixed(1)}%"></span></div>
      </div>
      <div class="poster-meta"><h3>${this.escape(item.title)}</h3><p>${Math.round(pct)}% watched</p></div>
    </article>`;
  },

  mediaCard(item, i = 0) {
    const type = item.type || (item.name ? "tv" : "movie");
    const title = item.title || item.name || "Untitled";
    const id = item.tmdb_id || item.id;
    const poster = TMDB.img(item.poster_path, "w342");
    const year = (item.release_date || item.first_air_date || "").slice(0, 4);
    const kind = type === "tv" ? "Series" : "Movie";
    const delay = (i % 12) * 35;
    return `<article class="media-card rise" style="animation-delay:${delay}ms" data-detail="${type}/${id}" data-type="${type}" data-tmdb="${id}" data-imdb="${item.imdb_id || ""}">
      <div class="poster-wrap">
        <img src="${poster}" alt="${this.escape(title)}" loading="lazy" onerror="this.parentElement.classList.add('loading-shimmer')" />
      </div>
      <div class="poster-meta"><h3>${this.escape(title)}</h3><p>${year ? `${year} · ` : ""}${kind}${item.vote_average ? ` · ★ ${Number(item.vote_average).toFixed(1)}` : ""}</p></div>
    </article>`;
  },

  animateIn() {
    this.el.classList.remove("page-in");
    void this.el.offsetWidth;
    this.el.classList.add("page-in");
  },

  bindCards() {
    this.el.querySelectorAll("[data-detail]").forEach((card) => {
      card.onclick = () => {
        location.hash = `#/detail/${card.dataset.detail}`;
      };
    });
    this.el.querySelectorAll("[data-href]").forEach((card) => {
      card.onclick = () => {
        location.hash = card.dataset.href;
      };
    });
  },

  async renderBrowse(type, src = "popular") {
    const label = type === "tv" ? "Shows" : "Movies";
    const chips = type === "tv"
      ? [["popular", "Most popular"], ["trending", "Trending"], ["top", "Top rated"], ["airing", "On the air"]]
      : [["popular", "Most popular"], ["trending", "Trending"], ["top", "Top rated"], ["now", "In theaters"]];
    const known = chips.some(([id]) => id === src) ? src : "popular";
    this.el.innerHTML = `<div class="page-head">
        <div><h1>${label}</h1><p>Keep scrolling. The list keeps loading.</p></div>
        <div class="filters">
          ${chips.map(([id, name]) => `<button class="filter-chip${id === known ? " active" : ""}" data-src="${id}">${name}</button>`).join("")}
        </div>
      </div>
      <section class="section tight"><div class="media-grid" id="browseGrid"></div>
      <div class="scroll-sentinel" id="browseSentinel"><span></span> Loading more</div></section>`;

    document.querySelectorAll(".filter-chip").forEach((chip) => {
      chip.onclick = () => {
        const next = `#/${type === "tv" ? "tv" : "movies"}/${chip.dataset.src}`;
        if (location.hash === next) return;
        location.hash = next;
      };
    });
    this.beginFeed(type, known);
    this.animateIn();
  },

  beginFeed(type, src) {
    this.stopInfinite();
    const grid = document.getElementById("browseGrid");
    if (!grid) return;
    grid.innerHTML = `<div class="media-card loading-shimmer" style="height:240px"></div>`.repeat(12);
    this._feed = {
      type,
      src,
      queue: this.feedQueue(type, src),
      index: 0,
      page: 1,
      year: new Date().getFullYear(),
      seen: new Set(),
      loading: false,
    };
    this.appendFeedPage(true);
    const sentinel = document.getElementById("browseSentinel");
    if (!sentinel) return;
    const check = () => {
      const node = document.getElementById("browseSentinel");
      if (node && node.getBoundingClientRect().top < window.innerHeight + 640) this.appendFeedPage(false);
    };
    this._io = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) check();
    }, { rootMargin: "640px" });
    this._io.observe(sentinel);
    this._onScroll = () => {
      if (this._scrollTick) return;
      this._scrollTick = true;
      requestAnimationFrame(() => {
        this._scrollTick = false;
        check();
      });
    };
    window.addEventListener("scroll", this._onScroll, { passive: true });
  },

  async appendFeedPage(replace) {
    const feed = this._feed;
    const grid = document.getElementById("browseGrid");
    const sentinel = document.getElementById("browseSentinel");
    if (!feed || !grid) return;
    if (feed.loading) {
      feed.queued = true;
      return;
    }
    if (!NovaStorage.getSettings().tmdbKey) {
      grid.innerHTML = `<p class="empty-state">Add your TMDB API key in Settings.</p>`;
      return;
    }
    feed.loading = true;
    sentinel?.classList.add("is-loading");
    try {
      let added = [];
      for (let attempt = 0; attempt < 5 && added.length < 10; attempt++) {
        const spec = feed.queue[Math.min(feed.index, feed.queue.length - 1)];
        const data = await spec.load(feed.page, feed.year);
        const fresh = (data.results || []).filter((r) => r.poster_path && !feed.seen.has(r.id));
        fresh.forEach((r) => feed.seen.add(r.id));
        added = added.concat(fresh);
        const total = Math.min(data.total_pages || 1, 500);
        feed.page += 1;
        if (feed.page > total) {
          feed.page = 1;
          if (spec.id === "discover") {
            feed.year -= 1;
            if (feed.year < 1950) feed.year = new Date().getFullYear();
          } else if (feed.index < feed.queue.length - 1) {
            feed.index += 1;
          }
        }
      }
      const html = added.map((r, i) => this.mediaCard(this.toCard(r, feed.type), i)).join("");
      if (replace) grid.innerHTML = html || `<p class="empty-state">Nothing to show yet.</p>`;
      else if (html) grid.insertAdjacentHTML("beforeend", html);
      this.bindCards();
    } catch (e) {
      if (replace) {
        grid.innerHTML = `<p class="empty-state">${this.escape(e.message === "TMDB_API_KEY" ? "Add your TMDB API key in Settings." : e.message)}</p>`;
      }
    } finally {
      if (this._feed === feed) feed.loading = false;
      sentinel?.classList.remove("is-loading");
      const queued = feed.queued;
      feed.queued = false;
      if (queued && this._feed === feed) this.appendFeedPage(false);
    }
  },

  async renderLibrary() {
    const lib = NovaStorage.getLibrary();
    this.el.innerHTML = `<div class="page-head"><h1>My Library</h1><p>Titles you added by IMDb ID.</p></div>
      <section class="section"><div class="media-grid">${lib.length ? lib.map((x) => this.mediaCard(x)).join("") : '<p class="empty-state">Use Quick add in settings.</p>'}</div></section>`;
    this.bindCards();
  },

  async renderDetail(type, tmdbId) {
    this.el.innerHTML = `<div class="empty-state">Loading details…</div>`;
    try {
      const item = await TMDB.enrichItem({ type, tmdb_id: Number(tmdbId) });
      NovaStorage.mergeCatalogMeta({ [item.imdb_id || tmdbId]: item });
      const bg = TMDB.img(item.backdrop_path, "w1280");
      const genres = (item.genres || []).map((g) => `<span class="tag">${this.escape(g.name)}</span>`).join("");
      const score = item.vote_average ? Number(item.vote_average).toFixed(1) : "–";
      const votes = item.vote_count ? `${Number(item.vote_count).toLocaleString()} ratings` : "TMDB score";
      const cast = (item.cast || []).map((person) => {
        const photo = person.profile_path
          ? `<img src="${TMDB.img(person.profile_path, "w185")}" alt="" />`
          : `<span class="cast-fallback">${this.escape((person.name || "?").slice(0, 1))}</span>`;
        return `<article class="cast-card">
          <div class="cast-photo">${photo}</div>
          <strong>${this.escape(person.name)}</strong>
          <span>${this.escape(person.character || "Cast")}</span>
        </article>`;
      }).join("");
      this.el.innerHTML = `<article class="detail">
        <header class="detail-hero">
          <div class="detail-backdrop" style="background-image:url('${bg}')"></div>
          <div class="detail-layout">
            <div class="detail-poster"><img src="${TMDB.img(item.poster_path, "w500")}" alt="" /></div>
            <div class="detail-info">
              <p class="detail-kicker">${type === "tv" ? "Series" : "Movie"}${item.release_date ? ` · ${item.release_date.slice(0, 4)}` : ""}${item.runtime ? ` · ${this.formatRuntime(item.runtime)}` : ""}</p>
              <h1>${this.escape(item.title)}</h1>
              <div class="score-block">
                <div class="score-num">${score}</div>
                <div>
                  <strong>Audience rating</strong>
                  <span>${votes}</span>
                </div>
              </div>
              <div class="tag-row">${genres}</div>
              <div class="hero-actions">${this.watchBtn(item, "primary")}</div>
            </div>
          </div>
        </header>
        <section class="detail-panel">
          <div class="detail-story">
            <h2>About</h2>
            ${item.tagline ? `<p class="tagline">${this.escape(item.tagline)}</p>` : ""}
            <p>${this.escape(item.overview || "No description is available for this title yet.")}</p>
          </div>
          <div class="detail-cast">
            <h2>Cast</h2>
            ${cast ? `<div class="cast-row">${cast}</div>` : `<p class="field-note">Cast list is not available for this title.</p>`}
          </div>
        </section>
      </article>`;
      this.animateIn();
    } catch (e) {
      this.el.innerHTML = `<div class="empty-state"><p>${e.message === "TMDB_API_KEY" ? "Add TMDB API key in settings." : this.escape(e.message)}</p></div>`;
    }
  },

  formatRuntime(minutes) {
    const value = Number(minutes);
    if (!value) return "";
    const hours = Math.floor(value / 60);
    const mins = value % 60;
    return hours ? `${hours}h ${mins}m` : `${mins}m`;
  },

  watchBtn(item, className = "primary") {
    const id = item.imdb_id || item.tmdb_id;
    const type = item.type || "movie";
    const href =
      type === "tv"
        ? `#/watch/tv/${id}/1/1`
        : `#/watch/movie/${id}`;
    return `<a href="${href}" class="btn ${className}">▶ Play</a>`;
  },

  async renderWatch(parts) {
    const type = parts[1] === "tv" ? "tv" : "movie";
    const id = parts[2];
    const season = type === "tv" ? parts[3] || "1" : null;
    const episode = type === "tv" ? parts[4] || "1" : null;

    const isImdb = String(id).startsWith("tt");
    let item = { type, imdb_id: isImdb ? id : null, tmdb_id: isImdb ? null : Number(id) };

    try {
      if (NovaStorage.getSettings().tmdbKey) {
        item = await TMDB.enrichItem(item);
        NovaStorage.addToLibrary(item);
      }
    } catch {
      /* play with id only */
    }

    const playId = item.imdb_id || item.tmdb_id || id;
    const title = item.title || "Watching";
    document.dispatchEvent(new CustomEvent("bbcflix:watch", {
      detail: {
        title,
        type,
        mediaId: String(playId),
        season,
        episode,
        poster: item.poster_path || "",
      },
    }));

    this.el.innerHTML = `<article class="watch-page">
      <header class="watch-header">
        <div>
          <a href="#/detail/${type}/${item.tmdb_id || id}" class="field-note">← Back</a>
          <h1>${this.escape(title)}${type === "tv" ? ` · S${season}E${episode}` : ""}</h1>
        </div>
      </header>
      <div id="playerMount"></div>
      <div id="episodeSection"></div>
    </article>`;

    VidrockPlayer.renderIframe(document.getElementById("playerMount"), {
      type,
      imdbId: String(playId).startsWith("tt") ? playId : null,
      tmdbId: String(playId).startsWith("tt") ? null : playId,
      season,
      episode,
    });

    if (type === "tv" && item.tmdb_id && NovaStorage.getSettings().tmdbKey) {
      this.renderEpisodePicker(item, season, episode);
    }
  },

  async renderEpisodePicker(item, currentSeason, currentEp) {
    const mount = document.getElementById("episodeSection");
    mount.innerHTML = `<p class="field-note">Loading episodes…</p>`;
    try {
      const details = await TMDB.tvDetails(item.tmdb_id);
      const seasons = (details.seasons || []).filter((s) => s.season_number > 0);
      let html = `<div class="episode-picker"><h3>Episodes</h3><div class="season-tabs">`;
      for (const s of seasons) {
        const active = String(s.season_number) === String(currentSeason) ? "active" : "";
        html += `<button type="button" class="filter-chip ${active}" data-season="${s.season_number}">Season ${s.season_number}</button>`;
      }
      html += `</div><div class="episode-grid" id="epGrid"></div></div>`;
      mount.innerHTML = html;

      const loadSeason = async (sn) => {
        const data = await TMDB.tvSeason(item.tmdb_id, sn);
        const playBase = item.imdb_id || item.tmdb_id;
        document.getElementById("epGrid").innerHTML = (data.episodes || [])
          .map(
            (ep) => `<button type="button" class="episode-btn ${String(sn) === String(currentSeason) && String(ep.episode_number) === String(currentEp) ? "active" : ""}"
              onclick="location.hash='#/watch/tv/${playBase}/${sn}/${ep.episode_number}'">
              E${ep.episode_number}: ${this.escape(ep.name)}<small>${this.escape(ep.overview || "").slice(0, 80)}</small></button>`
          )
          .join("");
      };

      await loadSeason(currentSeason);
      mount.querySelectorAll("[data-season]").forEach((btn) => {
        btn.onclick = async () => {
          mount.querySelectorAll("[data-season]").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          await loadSeason(btn.dataset.season);
        };
      });
    } catch {
      mount.innerHTML = "";
    }
  },

  toast(msg, isError) {
    const el = document.createElement("div");
    el.className = `toast${isError ? " error" : ""}`;
    el.textContent = msg;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  },

  escape(s) {
    const d = document.createElement("h1");
    d.textContent = s || "";
    return d.innerHTML;
  },
};

document.addEventListener("DOMContentLoaded", () => {
  BbcAuth.start(() => App.init());
});