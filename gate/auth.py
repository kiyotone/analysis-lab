"""lab-gate: the single login in front of every lab app.

Caddy calls GET /verify (forward_auth) for each request on every port. A valid session cookie
(HMAC-signed with GATE_SECRET) -> 200; otherwise browsers are redirected to the login page.
Cookies are scoped to the host, not the port, so one login covers :80, :8484, :8384 and :9999.
Python standard library only.

Env: GATE_USER, GATE_PASSWORD_HASH (scrypt:n:r:p:salt_b64:hash_b64), GATE_SECRET (hex),
     GATE_TTL_HOURS (default 720), GATE_HOSTS (comma list of hostnames allowed in redirects).
"""
import base64, hashlib, hmac, html, os, secrets, threading, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

USER = os.environ["GATE_USER"]
PW_HASH = os.environ["GATE_PASSWORD_HASH"]
SECRET = bytes.fromhex(os.environ["GATE_SECRET"])
TTL = int(float(os.environ.get("GATE_TTL_HOURS", "720")) * 3600)
HOSTS = {h.strip().lower() for h in os.environ.get("GATE_HOSTS", "").split(",") if h.strip()}
COOKIE = "lab_session"
MAX_FAILS, FAIL_WINDOW = 5, 300  # per client IP

if len(SECRET) < 32:
    raise SystemExit("GATE_SECRET must be at least 32 bytes (64 hex chars)")

_fails: dict[str, list[float]] = {}
_lock = threading.Lock()


def b64e(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64d(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def check_password(pw: str) -> bool:
    try:
        algo, n, r, p, salt, want = PW_HASH.split(":")
        assert algo == "scrypt"
        got = hashlib.scrypt(pw.encode(), salt=b64d(salt), n=int(n), r=int(r), p=int(p), dklen=len(b64d(want)))
        return hmac.compare_digest(got, b64d(want))
    except Exception:
        return False


def make_token(user: str) -> str:
    payload = b64e(f"{user}|{int(time.time()) + TTL}|{secrets.token_hex(8)}".encode())
    sig = b64e(hmac.new(SECRET, payload.encode(), hashlib.sha256).digest())
    return f"{payload}.{sig}"


def read_token(token: str) -> str | None:
    try:
        payload, sig = token.split(".", 1)
        good = b64e(hmac.new(SECRET, payload.encode(), hashlib.sha256).digest())
        if not hmac.compare_digest(sig, good):
            return None
        user, exp, _ = b64d(payload).decode().split("|")
        return user if int(exp) > time.time() and user == USER else None
    except Exception:
        return None


def rate_limited(ip: str) -> bool:
    now = time.time()
    with _lock:
        recent = [t for t in _fails.get(ip, []) if now - t < FAIL_WINDOW]
        _fails[ip] = recent
        return len(recent) >= MAX_FAILS


def note_fail(ip: str) -> None:
    with _lock:
        _fails.setdefault(ip, []).append(time.time())


def safe_redirect(rd: str) -> str:
    """Only allow redirects back to our own hosts (any port), never elsewhere."""
    try:
        u = urlsplit(rd)
        if u.scheme in ("http", "https") and (u.hostname or "").lower() in HOSTS:
            return rd
    except ValueError:
        pass
    return "/"


PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark">
<title>Analysis Lab · sign in</title>
<style>
 /* Same palette as the website (site/quartz.config.yaml), so the lab reads as one system. */
 :root{{--bg:#faf8f8;--card:#fff;--text:#2b2b2b;--label:#4e4e4e;--border:#727272;--accent:#284b63;--accent-hover:#1d3a4e;--on-accent:#fff;--error:#b91c1c;color-scheme:light dark}}
 @media (prefers-color-scheme:dark){{:root{{--bg:#161618;--card:#1f1f22;--text:#ebebec;--label:#d4d4d4;--border:#8a8a8a;--accent:#7b97aa;--accent-hover:#93adbf;--on-accent:#161618;--error:#f87171}}}}
 *{{box-sizing:border-box}}
 body{{font:16px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--text);display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem;caret-color:var(--accent)}}
 ::selection{{background:var(--accent);color:var(--on-accent)}}
 form{{background:var(--card);padding:2rem;border-radius:12px;box-shadow:0 1px 2px #0000000f,0 8px 24px -12px #00000029;width:min(21rem,100%)}}
 h1{{font-size:1.25rem;line-height:1.2;margin:0 0 1.25rem;letter-spacing:-.01em}}
 label{{display:block;font-size:.875rem;color:var(--label);margin:1rem 0 .35rem}}
 input{{width:100%;min-height:2.75rem;padding:.6rem .75rem;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--text);font:inherit}}
 input[aria-invalid=true]{{border-color:var(--error)}}
 button{{margin-top:1.5rem;width:100%;min-height:2.75rem;padding:.7rem;border:0;border-radius:8px;background:var(--accent);color:var(--on-accent);font:inherit;font-weight:600;cursor:pointer;transition:background-color .15s ease-out}}
 button:hover{{background:var(--accent-hover)}}
 button:disabled{{cursor:progress;opacity:.75}}
 input:focus-visible,button:focus-visible{{outline:2px solid var(--accent);outline-offset:2px}}
 .err{{color:var(--error);font-size:.9rem;margin:.75rem 0 0}}
 @media (prefers-reduced-motion:reduce){{button{{transition:none}}}}
</style></head><body>
<form method="post" action="/auth/login" id="f">
 <h1>Analysis Lab</h1>
 <label for="u">User</label><input id="u" name="user" autocomplete="username" value="{user}" required{invalid}>
 <label for="p">Password</label><input id="p" name="password" type="password" autocomplete="current-password" autofocus required{invalid}>
 <input type="hidden" name="rd" value="{rd}">
 {err}<button type="submit" id="b">Sign in</button>
</form>
<script>document.getElementById("f").addEventListener("submit",function(){{var b=document.getElementById("b");b.disabled=true;b.textContent="Signing in…"}});addEventListener("pageshow",function(){{var b=document.getElementById("b");b.disabled=false;b.textContent="Sign in"}});</script>
</body></html>"""


class Handler(BaseHTTPRequestHandler):
    server_version = "lab-gate"
    sys_version = ""

    def log_message(self, fmt, *args):  # one short line per request, no cookies/secrets
        if not self.path.startswith("/verify"):
            print(f"{self.client_ip()} {self.command} {self.path.split('?')[0]} {args[1] if len(args) > 1 else ''}", flush=True)

    def client_ip(self) -> str:
        return (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()

    def session_user(self) -> str | None:
        for part in (self.headers.get("Cookie") or "").split(";"):
            k, _, v = part.strip().partition("=")
            if k == COOKIE:
                return read_token(v)
        return None

    def send(self, code: int, body: str = "", headers: dict | None = None, ctype="text/plain; charset=utf-8"):
        data = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (headers or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def login_page(self, code=200, rd="/", err=""):
        e = f'<p class="err" id="err" role="alert">{html.escape(err)}</p>\n ' if err else ""
        invalid = ' aria-invalid="true" aria-describedby="err"' if err else ""
        self.send(code, PAGE.format(user=html.escape(USER), rd=html.escape(rd, quote=True), err=e, invalid=invalid),
                  {"X-Frame-Options": "DENY"}, "text/html; charset=utf-8")

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/verify":
            user = self.session_user()
            if user:
                return self.send(200, "ok", {"X-Auth-User": user})
            proto = self.headers.get("X-Forwarded-Proto", "http")
            fwd_host = self.headers.get("X-Forwarded-Host", "")
            host = (urlsplit(f"//{fwd_host}").hostname or "").lower()
            if host not in HOSTS:
                host = sorted(HOSTS)[0] if HOSTS else "localhost"
            rd = f"{proto}://{fwd_host}{self.headers.get('X-Forwarded-Uri', '/')}"
            accept = self.headers.get("Accept", "")
            if self.headers.get("X-Forwarded-Method", "GET") == "GET" and "text/html" in accept:
                return self.send(302, "", {"Location": f"{proto}://{host}/auth/login?" + urlencode({"rd": rd})})
            return self.send(401, "login required")
        if path == "/auth/login":
            rd = safe_redirect(parse_qs(urlsplit(self.path).query).get("rd", ["/"])[0])
            if self.session_user():
                return self.send(302, "", {"Location": rd})
            return self.login_page(rd=rd)
        if path == "/auth/logout":
            return self.send(302, "", {"Location": "/auth/login",
                                       "Set-Cookie": f"{COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"})
        if path == "/healthz":
            return self.send(200, "ok")
        self.send(404, "not found")

    def do_POST(self):
        if urlsplit(self.path).path != "/auth/login":
            return self.send(404, "not found")
        ip = self.client_ip()
        length = min(int(self.headers.get("Content-Length") or 0), 4096)
        form = parse_qs(self.rfile.read(length).decode(errors="replace"))
        rd = safe_redirect(form.get("rd", ["/"])[0])
        if rate_limited(ip):
            return self.login_page(429, rd, "Too many attempts. Try again in 5 minutes.")
        user, pw = form.get("user", [""])[0], form.get("password", [""])[0]
        if hmac.compare_digest(user.encode(), USER.encode()) & check_password(pw):
            with _lock:
                _fails.pop(ip, None)  # a good login clears earlier typos
            cookie = f"{COOKIE}={make_token(USER)}; Path=/; Max-Age={TTL}; HttpOnly; SameSite=Lax"
            return self.send(303, "", {"Location": rd, "Set-Cookie": cookie})
        note_fail(ip)
        time.sleep(1)
        self.login_page(401, rd, "Wrong user or password. Try again.")


if __name__ == "__main__":
    print(f"lab-gate listening on :9000 for user {USER}, hosts {sorted(HOSTS)}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
