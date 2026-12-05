const BbcAuth = {
  token: "",
  user: null,
  timer: null,

  start(onReady) {
    this.onReady = onReady;
    this.token = localStorage.getItem("bbcflix_token") || "";
    document.getElementById("gateForm").addEventListener("submit", (event) => {
      event.preventDefault();
      this.login();
    });
    document.getElementById("btnSignOut").addEventListener("click", () => this.signOut());
    document.addEventListener("bbcflix:watch", (event) => this.reportWatch(event.detail));
    document.getElementById("announceClose").addEventListener("click", () => {
      const box = document.getElementById("siteAnnounce");
      if (box.dataset.key) sessionStorage.setItem("bbcflix_announce_hide", box.dataset.key);
      box.hidden = true;
    });
    this.loadNotice();
    if (!this.token) {
      this.showGate();
      return;
    }
    this.session().then((ok) => {
      if (ok) this.enter();
      else if (!document.getElementById("bannedScreen").hidden) {
        if (this.token) this.watchLock();
      } else this.showGate();
    });
  },

  async login() {
    const name = document.getElementById("gateName").value.trim();
    const invite = document.getElementById("gateKey").value.trim();
    const error = document.getElementById("gateError");
    error.textContent = "";
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, invite }),
      });
      const data = await res.json();
      if (!res.ok) {
        error.textContent = data.error || "Could not sign in.";
        this.noticeFrom(res.status, data);
        return;
      }
      this.token = data.token;
      this.user = data.user;
      localStorage.setItem("bbcflix_token", this.token);
      this.enter();
    } catch {
      error.textContent = "The local server is not running. Start start-server.bat first.";
    }
  },

  async session() {
    try {
      const res = await fetch("/api/session", { headers: { Authorization: `Bearer ${this.token}` } });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          localStorage.removeItem("bbcflix_token");
          this.token = "";
        }
        this.noticeFrom(res.status, data);
        return false;
      }
      this.user = data.user;
      if (data.notice) this.applyNotice(data.notice);
      return true;
    } catch {
      return false;
    }
  },

  enter() {
    document.body.classList.add("authed");
    document.getElementById("gate").hidden = true;
    document.getElementById("bannedScreen").hidden = true;
    const signOut = document.getElementById("btnSignOut");
    signOut.hidden = false;
    signOut.title = this.user ? this.user.name : "Sign out";
    if (!this.readyFired) {
      this.readyFired = true;
      this.onReady();
    }
    clearInterval(this.timer);
    this.timer = setInterval(() => this.heartbeat(), 15000);
  },

  async heartbeat() {
    if (!this.token) return;
    try {
      const res = await fetch("/api/heartbeat", {
        method: "POST",
        headers: { Authorization: `Bearer ${this.token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        localStorage.removeItem("bbcflix_token");
        this.token = "";
        clearInterval(this.timer);
        this.showGate();
        return;
      }
      if (!res.ok) this.noticeFrom(res.status, data);
      else {
        if (data.notice) this.applyNotice(data.notice);
        if (!document.body.classList.contains("authed")) this.enter();
      }
    } catch {
      /* server restarted */
    }
  },

  async reportWatch(detail) {
    if (!this.token || !detail) return;
    const stamp = `${detail.mediaId}:${detail.season || ""}:${detail.episode || ""}`;
    if (this.lastWatch === stamp) return;
    this.lastWatch = stamp;
    try {
      const res = await fetch("/api/watch", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(detail),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) this.noticeFrom(res.status, data);
    } catch {
      /* ignore */
    }
  },

  async loadNotice() {
    try {
      const res = await fetch("/api/notice");
      if (res.ok) this.applyNotice(await res.json());
    } catch {
      /* server offline */
    }
  },

  applyNotice(data) {
    const gate = document.querySelector("#gate .gate-copy");
    if (gate) {
      gate.textContent = data.gateMessage || "Use the key you were given. The first time also sets your name.";
    }
    const box = document.getElementById("siteAnnounce");
    const item = data.announcement || {};
    const key = `${item.title}|${item.message}|${item.tone}`;
    if (!item.on || !item.message || sessionStorage.getItem("bbcflix_announce_hide") === key) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.dataset.key = key;
    box.classList.toggle("alert", item.tone === "alert");
    document.getElementById("announceTitle").textContent = item.title || "bbcflix";
    document.getElementById("announceText").textContent = item.message;
  },

  watchLock() {
    clearInterval(this.timer);
    this.timer = setInterval(() => this.heartbeat(), 15000);
  },

  showGate() {
    document.body.classList.remove("authed");
    document.getElementById("gate").hidden = false;
    document.getElementById("bannedScreen").hidden = true;
    document.getElementById("btnSignOut").hidden = true;
  },

  noticeFrom(status, data) {
    const reason = data.reason || (status === 423 ? "site" : status === 403 ? "banned" : "");
    if (reason === "site") this.showNotice("Locked", data.error || "bbcflix is locked right now.", true);
    else if (reason === "locked") this.showNotice("Account locked", data.error || "This account is locked.", true);
    else if (reason === "banned" || status === 403) this.showNotice("Banned", data.error || "This invite has been banned.");
  },

  showNotice(title, message, keepSession) {
    if (!keepSession) {
      localStorage.removeItem("bbcflix_token");
      this.token = "";
      clearInterval(this.timer);
    }
    document.body.classList.remove("authed");
    document.getElementById("gate").hidden = true;
    document.getElementById("bannedScreen").hidden = false;
    document.getElementById("bannedScreen").querySelector(".gate-kicker").textContent = keepSession ? "Paused" : "Access removed";
    document.getElementById("bannedTitle").textContent = title;
    document.getElementById("bannedText").textContent = message;
    document.getElementById("btnSignOut").hidden = true;
  },

  signOut() {
    localStorage.removeItem("bbcflix_token");
    location.reload();
  },
};
