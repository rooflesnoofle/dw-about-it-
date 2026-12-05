"""Local server for bbcflix: static files plus invite and admin APIs."""
import hashlib
import json
import secrets
import socket
import socketserver
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse

PORT = 8080
ROOT = Path(__file__).resolve().parent
DATA = ROOT / "data"
STORE = DATA / "store.json"
PASSFILE = DATA / "admin-password.txt"
LOCK = threading.RLock()
ONLINE_MS = 40_000
ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def now_ms():
    return int(time.time() * 1000)


def digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def blank_store():
    return {"admin_hash": "", "admin_token": "", "keys": [], "users": [], "activity": []}


def load_store():
    DATA.mkdir(exist_ok=True)
    if not STORE.exists():
        store = blank_store()
        password = "bbc-" + secrets.token_hex(3)
        store["admin_hash"] = digest(password)
        PASSFILE.write_text(password + "\n", encoding="utf-8")
        save_store(store)
        print(f"Admin password: {password}", flush=True)
        print("Admin panel:   http://localhost:8080/admin.html", flush=True)
        return store
    try:
        return json.loads(STORE.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return blank_store()


def save_store(store):
    DATA.mkdir(exist_ok=True)
    STORE.write_text(json.dumps(store, indent=2), encoding="utf-8")


def new_code():
    chunks = ["".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3)]
    return "BBC-" + "-".join(chunks)


def public_notice(store):
    raw = store.get("announcement") if isinstance(store.get("announcement"), dict) else {}
    tone = raw.get("tone") if raw.get("tone") in ("note", "alert") else "note"
    message = str(raw.get("message") or "").strip()[:180]
    return {
        "announcement": {
            "on": bool(raw.get("on")) and bool(message),
            "title": str(raw.get("title") or "").strip()[:48],
            "message": message,
            "tone": tone,
        },
        "gateMessage": str(store.get("gate_message") or "").strip()[:140],
    }


def public_user(user, store):
    key = next((item for item in store["keys"] if item["id"] == user.get("key_id")), None)
    last = user.get("last_seen") or 0
    return {
        "id": user["id"],
        "name": user["name"],
        "verified": True,
        "banned": bool(user.get("banned")),
        "locked": bool(user.get("locked")),
        "online": (not user.get("banned")) and (not user.get("locked")) and (now_ms() - last) < ONLINE_MS,
        "lastSeen": last,
        "joined": user.get("created"),
        "invite": key["code"] if key else "",
        "watching": user.get("watching"),
        "history": user.get("history") or [],
    }


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def end_headers(self):
        self.send_header("Connection", "close")
        super().end_headers()

    def handle(self):
        try:
            super().handle()
        finally:
            try:
                self.wfile.flush()
            except Exception:
                pass
            try:
                self.connection.shutdown(socket.SHUT_WR)
            except Exception:
                pass

    def do_GET(self):
        if urlparse(self.path).path.startswith("/api/"):
            self.handle_api()
            return
        super().do_GET()

    def do_POST(self):
        if urlparse(self.path).path.startswith("/api/"):
            self.handle_api()
            return
        self.send_json(404, {"error": "Not found"})

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > 200_000:
            return None
        raw = self.rfile.read(length) if length else b"{}"
        try:
            return json.loads(raw.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            return None

    def send_json(self, code, payload):
        data = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def bearer(self):
        header = self.headers.get("Authorization") or ""
        if header.startswith("Bearer "):
            return header[7:].strip()
        return ""

    def handle_api(self):
        path = urlparse(self.path).path.rstrip("/") or "/"
        body = self.read_json() if self.command == "POST" else {}
        if body is None:
            self.send_json(400, {"error": "Invalid JSON"})
            return
        with LOCK:
            store = load_store()
            if path == "/api/login" and self.command == "POST":
                self.api_login(store, body)
            elif path == "/api/session" and self.command == "GET":
                self.api_session(store)
            elif path == "/api/heartbeat" and self.command == "POST":
                self.api_heartbeat(store)
            elif path == "/api/watch" and self.command == "POST":
                self.api_watch(store, body)
            elif path == "/api/admin/login" and self.command == "POST":
                self.api_admin_login(store, body)
            elif path == "/api/admin/overview" and self.command == "GET":
                self.api_admin_overview(store)
            elif path == "/api/admin/keys" and self.command == "POST":
                self.api_admin_keys(store, body)
            elif path == "/api/admin/ban" and self.command == "POST":
                self.api_admin_ban(store, body)
            elif path == "/api/admin/revoke" and self.command == "POST":
                self.api_admin_revoke(store, body)
            elif path == "/api/admin/lock-site" and self.command == "POST":
                self.api_admin_lock_site(store, body)
            elif path == "/api/admin/lock-user" and self.command == "POST":
                self.api_admin_lock_user(store, body)
            elif path == "/api/admin/kick" and self.command == "POST":
                self.api_admin_kick(store, body)
            elif path == "/api/admin/rename" and self.command == "POST":
                self.api_admin_rename(store, body)
            elif path == "/api/admin/clear-history" and self.command == "POST":
                self.api_admin_clear_history(store, body)
            elif path == "/api/notice" and self.command == "GET":
                self.send_json(200, public_notice(store))
            elif path == "/api/admin/notice" and self.command == "POST":
                self.api_admin_notice(store, body)
            else:
                self.send_json(404, {"error": "Not found"})

    def member(self, store):
        token = self.bearer()
        return next((user for user in store["users"] if user.get("token") == token), None)

    def require_admin(self, store):
        token = self.bearer()
        if not token or token != store.get("admin_token"):
            self.send_json(401, {"error": "Admin login required"})
            return False
        return True

    def api_login(self, store, body):
        code = str(body.get("invite") or "").strip().upper()
        name = str(body.get("name") or "").strip()[:24]
        key = next((item for item in store["keys"] if item["code"] == code and not item.get("revoked")), None)
        if not key:
            self.send_json(401, {"error": "That invite key is not valid."})
            return
        if store.get("locked"):
            self.send_json(423, {"reason": "site", "error": store.get("lock_message") or "bbcflix is locked right now."})
            return
        user = next((item for item in store["users"] if item.get("key_id") == key["id"]), None)
        reason, message = self.block_reason(user)
        if reason:
            self.send_json(403, {"reason": reason, "error": message})
            return
        if not user:
            if not name:
                self.send_json(400, {"error": "Choose a name for this invite."})
                return
            user = {
                "id": secrets.token_hex(6),
                "name": name,
                "key_id": key["id"],
                "token": secrets.token_urlsafe(24),
                "created": now_ms(),
                "last_seen": now_ms(),
                "banned": False,
                "locked": False,
                "watching": None,
                "history": [],
            }
            key["used_by"] = user["id"]
            key["used_at"] = now_ms()
            store["users"].append(user)
        else:
            user["last_seen"] = now_ms()
        save_store(store)
        self.send_json(200, {"token": user["token"], "user": public_user(user, store)})

    def api_session(self, store):
        user = self.member(store)
        if not user:
            self.send_json(401, {"error": "Sign in required"})
            return
        if store.get("locked"):
            self.send_json(423, {"reason": "site", "error": store.get("lock_message") or "bbcflix is locked right now."})
            return
        reason, message = self.block_reason(user)
        if reason:
            self.send_json(403, {"reason": reason, "error": message})
            return
        user["last_seen"] = now_ms()
        save_store(store)
        self.send_json(200, {"user": public_user(user, store), "notice": public_notice(store)})

    def api_heartbeat(self, store):
        self.api_session(store)

    def api_watch(self, store, body):
        user = self.member(store)
        if not user:
            self.send_json(401, {"error": "Sign in required"})
            return
        if store.get("locked"):
            self.send_json(423, {"reason": "site", "error": store.get("lock_message") or "bbcflix is locked right now."})
            return
        reason, message = self.block_reason(user)
        if reason:
            self.send_json(403, {"reason": reason, "error": message})
            return
        title = str(body.get("title") or "Untitled")[:120]
        entry = {
            "title": title,
            "type": "tv" if body.get("type") == "tv" else "movie",
            "mediaId": str(body.get("mediaId") or "")[:40],
            "season": body.get("season"),
            "episode": body.get("episode"),
            "poster": str(body.get("poster") or "")[:200],
            "at": now_ms(),
            "userId": user["id"],
            "name": user["name"],
        }
        user["watching"] = entry
        user["last_seen"] = now_ms()
        history = user.setdefault("history", [])
        if not history or history[0].get("mediaId") != entry["mediaId"] or history[0].get("episode") != entry["episode"]:
            history.insert(0, entry)
            user["history"] = history[:40]
            store.setdefault("activity", []).insert(0, entry)
            store["activity"] = store["activity"][:200]
        save_store(store)
        self.send_json(200, {"ok": True})

    def api_admin_login(self, store, body):
        password = str(body.get("password") or "")
        if not store.get("admin_hash") or digest(password) != store["admin_hash"]:
            self.send_json(401, {"error": "Wrong admin password."})
            return
        store["admin_token"] = secrets.token_urlsafe(24)
        save_store(store)
        self.send_json(200, {"token": store["admin_token"]})

    def api_admin_overview(self, store):
        if not self.require_admin(store):
            return
        users = [public_user(user, store) for user in store["users"]]
        users.sort(key=lambda item: item["lastSeen"] or 0, reverse=True)
        self.send_json(200, {
            "users": users,
            "keys": store["keys"],
            "activity": store.get("activity") or [],
            "online": sum(1 for user in users if user["online"]),
            "locked": bool(store.get("locked")),
            "lockMessage": store.get("lock_message") or "",
            "notice": public_notice(store),
        })

    def api_admin_keys(self, store, body):
        if not self.require_admin(store):
            return
        count = max(1, min(20, int(body.get("count") or 1)))
        note = str(body.get("note") or "").strip()[:80]
        created = []
        existing = {item["code"] for item in store["keys"]}
        for _ in range(count):
            code = new_code()
            while code in existing:
                code = new_code()
            existing.add(code)
            item = {
                "id": secrets.token_hex(4),
                "code": code,
                "note": note,
                "created": now_ms(),
                "used_by": None,
                "used_at": None,
                "revoked": False,
            }
            store["keys"].insert(0, item)
            created.append(item)
        save_store(store)
        self.send_json(200, {"keys": created})

    def api_admin_ban(self, store, body):
        if not self.require_admin(store):
            return
        user = next((item for item in store["users"] if item["id"] == body.get("userId")), None)
        if not user:
            self.send_json(404, {"error": "No such member"})
            return
        user["banned"] = bool(body.get("banned", True))
        save_store(store)
        self.send_json(200, {"user": public_user(user, store)})

    def api_admin_revoke(self, store, body):
        if not self.require_admin(store):
            return
        key = next((item for item in store["keys"] if item["id"] == body.get("keyId")), None)
        if not key:
            self.send_json(404, {"error": "No such key"})
            return
        key["revoked"] = True
        save_store(store)
        self.send_json(200, {"ok": True})

    def block_reason(self, user):
        if not user:
            return None, None
        if user.get("banned"):
            return "banned", "This invite has been banned."
        if user.get("locked"):
            return "locked", "This account is locked."
        return None, None

    def find_user(self, store, body):
        return next((item for item in store["users"] if item["id"] == body.get("userId")), None)

    def api_admin_notice(self, store, body):
        if not self.require_admin(store):
            return
        if "announcement" in body:
            raw = body.get("announcement") or {}
            tone = raw.get("tone") if raw.get("tone") in ("note", "alert") else "note"
            store["announcement"] = {
                "on": bool(raw.get("on")),
                "title": str(raw.get("title") or "").strip()[:48],
                "message": str(raw.get("message") or "").strip()[:180],
                "tone": tone,
            }
        if "gateMessage" in body:
            store["gate_message"] = str(body.get("gateMessage") or "").strip()[:140]
        save_store(store)
        self.send_json(200, public_notice(store))

    def api_admin_lock_site(self, store, body):
        if not self.require_admin(store):
            return
        store["locked"] = bool(body.get("locked"))
        store["lock_message"] = str(body.get("message") or "").strip()[:160]
        save_store(store)
        self.send_json(200, {"locked": store["locked"], "lockMessage": store["lock_message"]})

    def api_admin_lock_user(self, store, body):
        if not self.require_admin(store):
            return
        user = self.find_user(store, body)
        if not user:
            self.send_json(404, {"error": "No such member"})
            return
        user["locked"] = bool(body.get("locked", True))
        save_store(store)
        self.send_json(200, {"user": public_user(user, store)})

    def api_admin_kick(self, store, body):
        if not self.require_admin(store):
            return
        user = self.find_user(store, body)
        if not user:
            self.send_json(404, {"error": "No such member"})
            return
        user["token"] = secrets.token_urlsafe(24)
        user["watching"] = None
        save_store(store)
        self.send_json(200, {"ok": True})

    def api_admin_rename(self, store, body):
        if not self.require_admin(store):
            return
        user = self.find_user(store, body)
        name = str(body.get("name") or "").strip()[:24]
        if not user or not name:
            self.send_json(400, {"error": "Name required"})
            return
        user["name"] = name
        for item in user.get("history") or []:
            item["name"] = name
        if user.get("watching"):
            user["watching"]["name"] = name
        for item in store.get("activity") or []:
            if item.get("userId") == user["id"]:
                item["name"] = name
        save_store(store)
        self.send_json(200, {"user": public_user(user, store)})

    def api_admin_clear_history(self, store, body):
        if not self.require_admin(store):
            return
        if body.get("all"):
            store["activity"] = []
            for user in store["users"]:
                user["history"] = []
                user["watching"] = None
        else:
            user = self.find_user(store, body)
            if not user:
                self.send_json(404, {"error": "No such member"})
                return
            user["history"] = []
            user["watching"] = None
            store["activity"] = [item for item in store.get("activity", []) if item.get("userId") != user["id"]]
        save_store(store)
        self.send_json(200, {"ok": True})


class ThreadingServer(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def serve(family, host):
    class Server(ThreadingServer):
        address_family = family

        def server_bind(self):
            if self.address_family == socket.AF_INET6:
                self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
            super().server_bind()

    handler = partial(Handler, directory=str(ROOT))
    httpd = Server((host, PORT), handler)
    label = "[::1]" if family == socket.AF_INET6 else host
    print(f"bbcflix  http://{label}:{PORT}", flush=True)
    httpd.serve_forever()


if __name__ == "__main__":
    load_store()
    print("Site   http://localhost:8080", flush=True)
    print("Admin  http://localhost:8080/admin.html", flush=True)
    threading.Thread(target=serve, args=(socket.AF_INET6, "::1"), daemon=True).start()
    serve(socket.AF_INET, "127.0.0.1")
