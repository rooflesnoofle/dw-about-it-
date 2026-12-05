const Admin = {
  token: localStorage.getItem("bbcflix_admin") || "",
  data: null,
  keyFilter: "all",
  keyCount: 1,
  tone: "note",
  query: "",
  openId: "",
  menuUser: "",
  idleAt: Date.now(),

  init() {
    document.getElementById("loginForm").addEventListener("submit", (event) => {
      event.preventDefault();
      this.login();
    });
    document.getElementById("unlockForm").addEventListener("submit", (event) => {
      event.preventDefault();
      this.unlock();
    });
    document.getElementById("adminOut").addEventListener("click", () => {
      localStorage.removeItem("bbcflix_admin");
      location.reload();
    });
    document.getElementById("keyForm").addEventListener("submit", (event) => {
      event.preventDefault();
      this.createKeys();
    });
    document.getElementById("copyUnused").onclick = () => this.copyUnused();
    document.getElementById("siteLockBtn").onclick = () => this.setSiteLock(!this.data?.locked);
    document.getElementById("siteLock").onchange = (event) => this.setSiteLock(event.target.checked);
    document.getElementById("saveLock").onclick = () => this.setSiteLock(document.getElementById("siteLock").checked);
    document.getElementById("lockPanel").onclick = () => this.lockPanel();
    document.getElementById("lockPanel2").onclick = () => this.lockPanel();
    document.getElementById("clearActivity").onclick = () => this.clearHistory(null, true);
    document.getElementById("saveNotice").onclick = () => this.saveNotice();
    document.getElementById("saveGate").onclick = () => this.saveGate();
    document.querySelectorAll("#keyCount button").forEach((button) => {
      button.onclick = () => {
        this.keyCount = Number(button.dataset.count);
        document.querySelectorAll("#keyCount button").forEach((item) => item.classList.toggle("on", item === button));
      };
    });
    document.querySelectorAll("#announceTone button").forEach((button) => {
      button.onclick = () => {
        this.tone = button.dataset.tone;
        document.querySelectorAll("#announceTone button").forEach((item) => item.classList.toggle("on", item === button));
        this.previewNotice();
      };
    });
    ["announceTitle", "announceMessage", "announceOn"].forEach((id) => {
      document.getElementById(id).addEventListener("input", () => this.previewNotice());
    });
    document.getElementById("actionMenu").onclick = (event) => {
      const action = event.target.closest("[data-act]");
      if (!action) return;
      const id = this.menuUser;
      const user = (this.data?.users || []).find((item) => item.id === id);
      this.closeMenu();
      if (!user) return;
      if (action.dataset.act === "rename") this.rename(id);
      if (action.dataset.act === "lock") this.lockUser(id, !user.locked);
      if (action.dataset.act === "kick") this.kick(id);
      if (action.dataset.act === "history") {
        this.openId = this.openId === id ? "" : id;
        this.render();
      }
      if (action.dataset.act === "clear") this.clearHistory(id, false);
      if (action.dataset.act === "ban") this.ban(id, !user.banned);
    };
    document.addEventListener("pointerdown", (event) => {
      const menu = document.getElementById("actionMenu");
      if (menu.hidden || menu.contains(event.target) || event.target.closest("[data-manage]")) return;
      this.closeMenu();
    });
    document.getElementById("peopleSearch").addEventListener("input", (event) => {
      this.query = event.target.value.trim().toLowerCase();
      this.render();
    });
    document.querySelectorAll(".nav-btn").forEach((button) => {
      button.onclick = () => this.show(button.dataset.view);
    });
    document.querySelectorAll("#keyFilters .chip").forEach((chip) => {
      chip.onclick = () => {
        this.keyFilter = chip.dataset.keys;
        document.querySelectorAll("#keyFilters .chip").forEach((item) => item.classList.toggle("active", item === chip));
        this.render();
      };
    });
    ["pointerdown", "keydown"].forEach((type) => {
      document.addEventListener(type, () => {
        if (!document.getElementById("panelLock").hidden) return;
        this.idleAt = Date.now();
      });
    });
    setInterval(() => {
      if (!this.token || !document.getElementById("panelLock").hidden) return;
      if (Date.now() - this.idleAt > 3 * 60 * 1000) this.lockPanel();
    }, 15000);
    if (this.token) this.refresh();
  },

  async login() {
    const password = document.getElementById("adminPassword").value;
    const error = document.getElementById("loginError");
    error.textContent = "";
    const data = await this.password(password, error);
    if (!data) return;
    this.token = data.token;
    localStorage.setItem("bbcflix_admin", this.token);
    this.idleAt = Date.now();
    this.refresh();
  },

  async unlock() {
    const password = document.getElementById("unlockPassword").value;
    const error = document.getElementById("unlockError");
    error.textContent = "";
    const data = await this.password(password, error);
    if (!data) return;
    this.token = data.token;
    localStorage.setItem("bbcflix_admin", this.token);
    document.getElementById("unlockPassword").value = "";
    document.getElementById("panelLock").hidden = true;
    this.idleAt = Date.now();
  },

  async password(password, error) {
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) {
        error.textContent = data.error || "Could not sign in.";
        return null;
      }
      return data;
    } catch {
      error.textContent = "Start start-server.bat so the admin API is running.";
      return null;
    }
  },

  lockPanel() {
    document.getElementById("panelLock").hidden = false;
    document.getElementById("unlockPassword").focus();
  },

  async api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: {
        Authorization: `Bearer ${this.token}`,
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    if (res.status === 401 && document.getElementById("panelLock").hidden) {
      localStorage.removeItem("bbcflix_admin");
      location.reload();
    }
    return res;
  },

  async refresh() {
    const res = await this.api("/api/admin/overview");
    if (!res.ok) return;
    this.data = await res.json();
    document.getElementById("loginView").hidden = true;
    document.getElementById("appView").hidden = false;
    this.render();
    clearTimeout(this.poll);
    this.poll = setTimeout(() => this.refresh(), 8000);
  },

  show(name) {
    document.querySelectorAll(".nav-btn").forEach((button) => {
      button.classList.toggle("active", button.dataset.view === name);
    });
    document.querySelectorAll(".view").forEach((view) => {
      view.hidden = view.id !== `view-${name}`;
    });
  },

  render() {
    this.closeMenu();
    const users = this.data.users || [];
    const keys = this.data.keys || [];
    const online = users.filter((user) => user.online);
    const unused = keys.filter((key) => !key.used_by && !key.revoked);
    const lockedSite = !!this.data.locked;
    document.getElementById("siteLock").checked = lockedSite;
    const lockBtn = document.getElementById("siteLockBtn");
    lockBtn.textContent = lockedSite ? "Unlock site" : "Lock site";
    lockBtn.classList.toggle("on", lockedSite);
    const banner = document.getElementById("lockBanner");
    banner.hidden = !lockedSite;
    banner.textContent = lockedSite ? (this.data.lockMessage || "The site is locked. Members are paused until you unlock it.") : "";
    const message = document.getElementById("lockMessage");
    if (document.activeElement !== message) message.value = this.data.lockMessage || "";
    this.fillNotice();

    document.getElementById("stats").innerHTML = [
      ["Online", online.length],
      ["Verified", users.length],
      ["Locked", users.filter((user) => user.locked).length],
      ["Banned", users.filter((user) => user.banned).length],
      ["Unused keys", unused.length],
    ].map(([label, value]) => `<article class="stat"><b>${value}</b><span>${label}</span></article>`).join("");

    document.getElementById("onlineList").innerHTML = online.length
      ? online.map((user) => this.personRow(user)).join("")
      : `<p class="empty">${lockedSite ? "The site is locked." : "Nobody is in right now."}</p>`;

    const shownKeys = keys.filter((key) => {
      if (this.keyFilter === "open") return !key.used_by && !key.revoked;
      if (this.keyFilter === "used") return !!key.used_by && !key.revoked;
      if (this.keyFilter === "revoked") return key.revoked;
      return true;
    });
    document.getElementById("keyTable").innerHTML = `<table>
      <thead><tr><th>Key</th><th>Status</th><th>Note</th><th></th></tr></thead>
      <tbody>${shownKeys.map((key) => {
        const owner = users.find((user) => user.id === key.used_by);
        const status = key.revoked ? "Revoked" : owner ? `Used by ${this.escape(owner.name)}` : "Unused";
        return `<tr>
          <td><code>${key.code}</code></td>
          <td>${status}</td>
          <td>${this.escape(key.note || "—")}</td>
          <td class="actions">${key.revoked ? "" : `<button class="mini" data-copy="${key.code}">Copy</button>`}${!key.used_by && !key.revoked ? `<button class="mini danger" data-revoke="${key.id}">Revoke</button>` : ""}</td>
        </tr>`;
      }).join("") || `<tr><td colspan="4">No keys in this view.</td></tr>`}</tbody></table>`;

    const people = users.filter((user) => {
      const hay = `${user.name} ${user.invite}`.toLowerCase();
      return !this.query || hay.includes(this.query);
    });
    document.getElementById("peopleTable").innerHTML = `<table>
      <thead><tr><th>Member</th><th>Status</th><th>Watching</th><th>Last seen</th><th></th></tr></thead>
      <tbody>${people.map((user) => `<tr>
        <td><strong>${this.escape(user.name)}</strong><br><code>${this.escape(user.invite)}</code>
          ${this.openId === user.id ? `<div class="history">${(user.history || []).slice(0, 6).map((item) => this.escape(this.watchLabel(item))).join("<br>") || "No plays yet."}</div>` : ""}
        </td>
        <td>${this.statusPill(user)}</td>
        <td>${user.watching ? this.escape(this.watchLabel(user.watching)) : "—"}</td>
        <td>${this.when(user.lastSeen)}</td>
        <td class="actions"><button class="mini" data-manage="${user.id}">Manage</button></td>
      </tr>`).join("") || `<tr><td colspan="5">No members match.</td></tr>`}</tbody></table>`;

    const activity = this.data.activity || [];
    document.getElementById("activityList").innerHTML = activity.length
      ? activity.map((item) => `<article class="event"><div><strong>${this.escape(item.name)}</strong><span>${this.escape(this.watchLabel(item))}</span></div><span>${this.when(item.at)}</span></article>`).join("")
      : `<p class="empty">No watch history yet.</p>`;
    this.bindRows();
  },

  statusPill(user) {
    if (user.banned) return `<span class="pill banned"><i class="dot"></i>Banned</span>`;
    if (user.locked) return `<span class="pill locked"><i class="dot"></i>Locked</span>`;
    if (user.online) return `<span class="pill online"><i class="dot"></i>Online</span>`;
    return `<span class="pill">Verified</span>`;
  },

  bindRows() {
    document.querySelectorAll("[data-copy]").forEach((button) => {
      button.onclick = async () => {
        await navigator.clipboard.writeText(button.dataset.copy);
        button.textContent = "Copied";
      };
    });
    document.querySelectorAll("[data-revoke]").forEach((button) => {
      button.onclick = () => this.revoke(button.dataset.revoke);
    });
    document.querySelectorAll("[data-manage]").forEach((button) => {
      button.onclick = (event) => {
        event.stopPropagation();
        this.openMenu(button);
      };
    });
  },

  openMenu(button) {
    const user = (this.data?.users || []).find((item) => item.id === button.dataset.manage);
    if (!user) return;
    this.menuUser = user.id;
    const menu = document.getElementById("actionMenu");
    menu.querySelector("[data-act='lock']").textContent = user.locked ? "Unlock" : "Lock";
    menu.querySelector("[data-act='ban']").textContent = user.banned ? "Unban" : "Ban";
    menu.hidden = false;
    const rect = button.getBoundingClientRect();
    const width = menu.offsetWidth || 168;
    menu.style.top = `${rect.bottom + 8}px`;
    menu.style.left = `${Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12))}px`;
  },

  closeMenu() {
    document.getElementById("actionMenu").hidden = true;
  },

  fillNotice() {
    const notice = this.data.notice || { announcement: {}, gateMessage: "" };
    const item = notice.announcement || {};
    const title = document.getElementById("announceTitle");
    const message = document.getElementById("announceMessage");
    const gate = document.getElementById("gateMessage");
    if (document.activeElement !== title) title.value = item.title || "";
    if (document.activeElement !== message) message.value = item.message || "";
    if (document.activeElement !== gate) gate.value = notice.gateMessage || "";
    if (document.activeElement !== document.getElementById("announceOn")) {
      document.getElementById("announceOn").checked = !!item.on;
    }
    if (![title, message].includes(document.activeElement)) {
      this.tone = item.tone === "alert" ? "alert" : "note";
      document.querySelectorAll("#announceTone button").forEach((button) => {
        button.classList.toggle("on", button.dataset.tone === this.tone);
      });
    }
    this.previewNotice();
  },

  previewNotice() {
    const title = document.getElementById("announceTitle").value.trim() || "bbcflix";
    const message = document.getElementById("announceMessage").value.trim() || "Your message shows here.";
    const preview = document.getElementById("announcePreview");
    preview.classList.toggle("alert", this.tone === "alert");
    preview.querySelector("strong").textContent = title;
    preview.querySelector("span").textContent = message;
  },

  async saveNotice() {
    const announcement = {
      on: document.getElementById("announceOn").checked,
      title: document.getElementById("announceTitle").value.trim(),
      message: document.getElementById("announceMessage").value.trim(),
      tone: this.tone,
    };
    await this.api("/api/admin/notice", { method: "POST", body: JSON.stringify({ announcement }) });
    this.refresh();
  },

  async saveGate() {
    const gateMessage = document.getElementById("gateMessage").value.trim();
    await this.api("/api/admin/notice", { method: "POST", body: JSON.stringify({ gateMessage }) });
    this.refresh();
  },

  personRow(user) {
    return `<article class="person"><div><strong>${this.escape(user.name)}</strong><span>${user.watching ? this.escape(this.watchLabel(user.watching)) : "Browsing"}</span></div>${this.statusPill(user)}</article>`;
  },

  watchLabel(item) {
    if (!item) return "";
    if (item.type === "tv" && item.season) return `${item.title} · S${item.season}E${item.episode || 1}`;
    return item.title;
  },

  when(stamp) {
    if (!stamp) return "Never";
    const delta = Date.now() - stamp;
    if (delta < 45000) return "Just now";
    const mins = Math.round(delta / 60000);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.round(mins / 60);
    if (hours < 36) return `${hours}h ago`;
    return new Date(stamp).toLocaleString();
  },

  async createKeys() {
    const note = document.getElementById("keyNote").value.trim();
    const count = this.keyCount;
    const res = await this.api("/api/admin/keys", { method: "POST", body: JSON.stringify({ note, count }) });
    if (!res.ok) return;
    const data = await res.json();
    document.getElementById("freshKeys").innerHTML = data.keys.map((key) => `<button type="button" class="keychip" data-copy="${key.code}">${key.code}</button>`).join("");
    document.getElementById("keyNote").value = "";
    this.refresh();
  },

  async copyUnused() {
    const codes = (this.data?.keys || []).filter((key) => !key.used_by && !key.revoked).map((key) => key.code);
    const button = document.getElementById("copyUnused");
    if (!codes.length) {
      button.textContent = "None unused";
    } else {
      await navigator.clipboard.writeText(codes.join("\n"));
      button.textContent = "Copied";
    }
    setTimeout(() => { button.textContent = "Copy unused"; }, 1200);
  },

  async setSiteLock(locked) {
    const message = document.getElementById("lockMessage").value.trim();
    await this.api("/api/admin/lock-site", { method: "POST", body: JSON.stringify({ locked, message }) });
    this.refresh();
  },

  async revoke(keyId) {
    await this.api("/api/admin/revoke", { method: "POST", body: JSON.stringify({ keyId }) });
    this.refresh();
  },

  async ban(userId, banned) {
    await this.api("/api/admin/ban", { method: "POST", body: JSON.stringify({ userId, banned }) });
    this.refresh();
  },

  async lockUser(userId, locked) {
    await this.api("/api/admin/lock-user", { method: "POST", body: JSON.stringify({ userId, locked }) });
    this.refresh();
  },

  async kick(userId) {
    await this.api("/api/admin/kick", { method: "POST", body: JSON.stringify({ userId }) });
    this.refresh();
  },

  async rename(userId) {
    const current = (this.data.users || []).find((user) => user.id === userId);
    const name = window.prompt("New name", current ? current.name : "");
    if (!name || !name.trim()) return;
    await this.api("/api/admin/rename", { method: "POST", body: JSON.stringify({ userId, name: name.trim() }) });
    this.refresh();
  },

  async clearHistory(userId, all) {
    await this.api("/api/admin/clear-history", { method: "POST", body: JSON.stringify(all ? { all: true } : { userId }) });
    this.refresh();
  },

  escape(value) {
    const node = document.createElement("span");
    node.textContent = value || "";
    return node.innerHTML;
  },
};

document.addEventListener("DOMContentLoaded", () => Admin.init());