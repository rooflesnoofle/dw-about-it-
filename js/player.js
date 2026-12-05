const VidrockPlayer = {
  ORIGIN: "https://vidrock.to",

  buildUrl({ type, imdbId, tmdbId, season, episode }) {
    const id = imdbId || tmdbId;
    if (!id) return null;
    const settings = NovaStorage.getSettings();
    const base =
      type === "tv"
        ? `${this.ORIGIN}/tv/${id}/${season || 1}/${episode || 1}`
        : `${this.ORIGIN}/movie/${id}`;
    const params = new URLSearchParams({
      autoplay: settings.autoplay ? "true" : "false",
      autonext: settings.autonext ? "true" : "false",
      theme: (settings.themeColor || "e50914").replace("#", ""),
      download: "false",
      nextbutton: "true",
      episodeselector: "true",
    });
    if (settings.subtitleEn) params.set("lang", "en");
    return `${base}?${params.toString()}`;
  },

  initMessageBridge() {
    if (window.__vidrockBridge) return;
    window.__vidrockBridge = true;

    window.addEventListener("message", (event) => {
      if (event.origin !== this.ORIGIN) return;

      if (event.data?.type === "MEDIA_DATA") {
        const mediaData = event.data.data;
        localStorage.setItem(NovaStorage.KEYS.progress, JSON.stringify(mediaData));
        document.dispatchEvent(new CustomEvent("novastream:progress", { detail: mediaData }));
      }

      if (event.data?.type === "PLAYER_EVENT") {
        document.dispatchEvent(new CustomEvent("novastream:player", { detail: event.data.data }));
      }
    });
  },

  renderIframe(container, opts) {
    const url = this.buildUrl(opts);
    if (!url) {
      container.innerHTML = `<p class="empty-state">Missing IMDb/TMDB ID for this title.</p>`;
      return null;
    }
    container.innerHTML = "";
    const shell = document.createElement("div");
    shell.className = "player-shell";
    const iframe = document.createElement("iframe");
    iframe.src = url;
    iframe.allowFullscreen = true;
    iframe.allow = "autoplay; fullscreen; picture-in-picture";
    iframe.title = "Video player";
    const brand = document.createElement("div");
    brand.className = "player-brand";
    brand.textContent = "bbcflix";
    shell.appendChild(iframe);
    shell.appendChild(brand);
    container.appendChild(shell);
    return url;
  },
};

VidrockPlayer.initMessageBridge();