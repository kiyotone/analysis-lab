"""Lab connector: an MCP server (Streamable HTTP, stateless JSON) over the vault. Python standard library + git.

A request needs `Authorization: Bearer <lab key>`. Keys are made with `lab key new <device>`; /keys/keys.txt holds only
their SHA-256, one "<device> <hash>" per line, and is read on every request, so revoking works at once.
What a key can do: list, read, create and edit Markdown notes. It can't delete, run commands or see anything else.
"""
import hashlib, hmac, json, os, re, subprocess, sys, tempfile, threading, time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

VAULT = Path(os.environ.get("VAULT", "/vault")).resolve()
KEYS = Path(os.environ.get("KEYS", "/keys/keys.txt"))
GUIDE = Path(os.environ.get("GUIDE", "/guide/SKILL.md"))
SITE = os.environ.get("SITE_URL", "http://localhost").rstrip("/")
PORT = int(os.environ.get("PORT", "9100"))
UTC_OFFSET = timedelta(minutes=int(os.environ.get("LAB_UTC_OFFSET_MIN", "345")))  # Nepal
PROTOCOLS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")
FOLDERS = ("Analyses", "Projects", "Lab")
STAGES = ("framing", "options", "decided", "done")
MAX_BODY, MAX_NOTE = 2_000_000, 500_000
lock = threading.Lock()


class ToolError(Exception):
    """A problem Claude can fix; its text goes back as the tool's result."""


# ---------------------------------------------------------------- keys
def device_for(header):
    m = re.fullmatch(r"Bearer (lab_[A-Za-z0-9_-]{20,100})", header or "")
    if not m:
        return None
    digest, found = hashlib.sha256(m[1].encode()).hexdigest(), None
    try:
        lines = KEYS.read_text().splitlines()
    except OSError:
        return None
    for line in lines:
        name, _, known = line.partition(" ")
        if known and hmac.compare_digest(known.strip(), digest):
            found = name
    return found


# ---------------------------------------------------------------- notes
def note_path(path):
    """Vault path of a note; refuses anything but Analyses/, Projects/ and Lab/ Markdown files."""
    path = str(path).strip().removeprefix("vault/")
    if not path.endswith(".md"):
        path += ".md"
    parts = path.split("/")
    if parts[0] not in FOLDERS or len(parts) < 2:
        raise ToolError(f"Notes live in {', '.join(f + '/' for f in FOLDERS)}. Example: Analyses/Proxmox or plain Debian.md")
    for part in parts:
        # characters Windows and Android can't store, and hidden files
        if not part or part.startswith(".") or part != part.strip() or re.search(r'[\\:*?"<>|\x00-\x1f]', part) or len(part.encode()) > 200:
            raise ToolError(f"Bad name '{part}': no \\ : * ? \" < > | and no leading dot. The note's # title may use them.")
    full = VAULT.joinpath(*parts)
    if not full.resolve().is_relative_to(VAULT):
        raise ToolError("That path leaves the vault.")
    return full, "/".join(parts)


def version(text):
    return hashlib.sha256(text.encode()).hexdigest()[:12]


def read(full, rel):
    try:
        return full.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise ToolError(f"No note '{rel}'. Use lab_overview to see what exists.") from None


def meta_of(text):
    m = re.match(r"\ufeff?---\r?\n(.*?)\r?\n---", text, re.S)
    out = {}
    for line in (m[1].splitlines() if m else []):
        k = re.match(r"(\w+):\s*(.*?)\s*$", line)
        if k:
            out[k[1]] = re.sub(r"\[\[|\]\]", "", k[2].strip("\"'")).split("|")[-1].split("/")[-1]
    return out


def unfenced(text):
    out, fence = [], None
    for line in text.splitlines():
        m = re.match(r"\s{0,3}(`{3,}|~{3,})(.*)", line)
        if m and not fence:
            fence = m[1]
        elif m and m[1][0] == fence[0] and len(m[1]) >= len(fence) and not m[2].strip():
            fence = None
        elif not fence:
            out.append(line)
    return out


def tasks_of(text):
    for line in unfenced(text):
        m = re.match(r"\s*[-*+] \[ \] (.*)", line)
        if m:
            due = re.search(r"📅\ufe0f?\s*(\d{4}-\d{2}-\d{2})", m[1])
            yield (due[1] if due else ""), re.sub(r"\s*📅\ufe0f?\s*\d{4}-\d{2}-\d{2}", "", m[1]).strip()


def url_of(rel):
    slug = re.sub(r'[?#%"]', "", rel[:-3].lower().replace("&", "-and-").replace(" ", "-"))
    return f"{SITE}/{slug}"


def key_of(name):
    return re.sub(r"[\W_]+", "-", name.lower()).strip("-")


def notes():
    for folder in FOLDERS:
        for full in sorted((VAULT / folder).rglob("*.md")):
            rel = full.relative_to(VAULT).as_posix()
            if any(p.startswith(".") for p in rel.split("/")) or ".sync-conflict-" in rel:
                continue
            try:
                yield rel, full.read_text(encoding="utf-8")
            except (OSError, UnicodeDecodeError):
                continue


def place_of(rel, meta):
    """(project, feature) of a note: from its path inside Projects/, else from its frontmatter."""
    parts = rel[:-3].split("/")
    if parts[0] != "Projects":
        return meta.get("project", ""), meta.get("feature", "")
    return parts[1], parts[2] if len(parts) > 2 else ""


def project_names(items):
    names = {key_of(rel[9:-3]): rel[9:-3] for rel, _ in items if rel.startswith("Projects/") and rel.count("/") == 1}
    for rel, text in items:
        name = place_of(rel, meta_of(text))[0]
        if name:
            names.setdefault(key_of(name), name)
    return names


def git(*args):
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": "/tmp", "GIT_CONFIG_COUNT": "1",
           "GIT_CONFIG_KEY_0": "safe.directory", "GIT_CONFIG_VALUE_0": "*"}
    return subprocess.run(["git", "-C", str(VAULT), *args], env=env, capture_output=True, text=True, timeout=30)


def save(full, rel, text, device, what):
    if len(text.encode()) > MAX_NOTE:
        raise ToolError("The note is over 500 KB. Split it.")
    text = text.replace("\r\n", "\n").rstrip("\n") + "\n"
    full.parent.mkdir(parents=True, exist_ok=True)
    # Written beside .git, which Syncthing skips, then moved into place: nobody ever sees half a note.
    fd, tmp = tempfile.mkstemp(dir=VAULT / ".git", prefix="lab-")
    with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    os.chmod(tmp, 0o664)
    os.replace(tmp, full)
    who = f"Lab connector ({device})"
    for _ in range(10):  # git on the server may hold the lock for a moment
        done = git("add", "--", rel)
        if done.returncode == 0:
            done = git("-c", f"user.name={who}", "-c", "user.email=connector@lab", "commit", "-q", "-m",
                       f"{what or 'Update ' + rel}"[:200], "--", rel)
        if done.returncode == 0 or "nothing to commit" in done.stdout or "no changes added" in done.stdout:
            break
        time.sleep(0.3)
    else:
        print(f"commit failed for {rel}: {done.stderr.strip()[:300]}", file=sys.stderr)
    return f"Saved {rel} (version {version(text)}).\nReport, live in about 10 seconds: {url_of(rel)}{advice(rel, text)}"


def advice(rel, text):
    if not rel.startswith("Analyses/"):
        return ""
    m, tips = meta_of(text), []
    if m.get("status", "").lower() not in STAGES:
        tips.append("frontmatter needs status: " + " | ".join(STAGES))
    if not re.match(r"\d{4}-\d{2}-\d{2}", m.get("created", "")):
        tips.append("frontmatter needs created: YYYY-MM-DD")
    if not m.get("project"):
        tips.append("no project: line, so it shows under 'Unsorted'")
    elif key_of(m["project"]) not in {key_of(r[9:-3]) for r, _ in notes() if r.startswith("Projects/") and r.count("/") == 1}:
        tips.append(f"project '{m['project']}' has no Projects/{m['project']}.md with a description yet")
    if m.get("feature") and not m.get("project"):
        tips.append("feature: needs a project: line too")
    if m.get("status", "").lower() == "decided" and not m.get("decided"):
        tips.append("decided notes need decided: YYYY-MM-DD")
    return "\nTo fix: " + "; ".join(tips) + "." if tips else ""


# ---------------------------------------------------------------- tools
def lab_guide(device):
    return f"""You are writing in the owner's Analysis Lab through the lab connector. Today is {(datetime.now(timezone.utc) + UTC_OFFSET).date()}.
There is no shell on the server here. Where the guide below says:
- `lab projects`, `lab notes`, `lab tasks`  -> use lab_overview
- `lab new`  -> lab_write_note with path "Analyses/<Title>.md" and the whole note, frontmatter included
- `lab project new`  -> lab_write_note with path "Projects/<Name>.md": "# <Name>", one sentence on what it is,
  then "## Goal" and "## State" with a few short points. This note is the project's Intro page: offer to write it when it
  is missing, and update State when a decision changes it
- features (parts of a project that are planned and finished separately)  -> a feature is the note
  "Projects/<Project>/<Feature>.md" with frontmatter `status: planned|building|done`, "# <Feature>", one sentence and
  "## Goal". An analysis belongs to one with a `feature: "<Feature>"` line next to `project:`. Use features only when the
  owner does, and keep their status up to date
- edit a note  -> lab_read_note, then lab_edit_note
- `lab commit`, `lab url`, `docker ...`  -> nothing; saving commits by itself and returns the link
Files and code to analyse are on the owner's own computer: read them with your normal tools.

{GUIDE.read_text(encoding="utf-8")}"""


def lab_overview(device, project=""):
    items = list(notes())
    names, want = project_names(items), key_of(project)
    if want and want not in names:
        raise ToolError(f"No project '{project}'. Projects: {', '.join(sorted(names.values())) or 'none yet'}")
    out, todo = ["Projects: " + (", ".join(sorted(names.values())) or "none yet"), "", "Notes (path | status | project | feature):"], []
    for rel, text in items:
        m = meta_of(text)
        name, feature = place_of(rel, m)
        own = key_of(name)
        if want and own != want:
            continue
        if feature or not rel.startswith("Projects/"):
            out.append(f"- {rel} | {m.get('status') or '-'} | {names.get(own, '-')} | {feature or '-'}")
        todo += [(due, t, rel) for due, t in tasks_of(text)]
    today = str((datetime.now(timezone.utc) + UTC_OFFSET).date())
    out += ["", f"Open tasks (today is {today}):"]
    out += [f"- {(due + (' OVERDUE' if due < today else '')) if due else 'no date'} | {t} | {rel}"
            for due, t, rel in sorted(todo, key=lambda x: x[0] or "9999")] or ["- none"]
    return "\n".join(out)


def lab_read_note(device, path):
    full, rel = note_path(path)
    text = read(full, rel)
    return f"{rel} (version {version(text)})\n{url_of(rel)}\n\n{text}"


def lab_write_note(device, path, content, version_read="", summary=""):
    full, rel = note_path(path)
    with lock:
        if full.exists():
            now = version(read(full, rel))
            if not version_read:
                raise ToolError(f"'{rel}' already exists. Read it and use lab_edit_note, or pass version_read to replace it all.")
            if version_read != now:
                raise ToolError(f"'{rel}' changed since you read it (now version {now}). Read it again and redo your change.")
        else:
            same = [p.name for p in full.parent.glob("*.md") if p.name.lower() == full.name.lower()] if full.parent.exists() else []
            if same:
                raise ToolError(f"'{same[0]}' already exists with other capitals. Use that name.")
        return save(full, rel, content, device, summary)


def lab_edit_note(device, path, old_text, new_text, summary=""):
    full, rel = note_path(path)
    with lock:
        text = read(full, rel)
        n = text.count(old_text) if old_text else 0
        if n != 1:
            raise ToolError(f"old_text must be in the note exactly once, but it is there {n} times. Copy a longer, exact passage.")
        return save(full, rel, text.replace(old_text, new_text), device, summary)


def text_arg(what):
    return {"type": "string", "description": what}


PATH = text_arg('e.g. "Analyses/Proxmox or plain Debian.md", "Projects/Home server.md" or, for a feature, '
                '"Projects/Home server/Backups.md"')
SUMMARY = text_arg("What changed, in a few words, for the history")
TOOLS = {
    "lab_guide": (lab_guide, "How to write a good analysis in this lab: steps, note layout, scoring, diagrams. "
                  "Call this first, once per session, before writing or changing an analysis.", {}, [], True),
    "lab_overview": (lab_overview, "The lab's projects and features, notes with their status, and open or overdue tasks.",
                     {"project": text_arg("Only this project")}, [], True),
    "lab_read_note": (lab_read_note, "Read one note.", {"path": PATH}, ["path"], True),
    "lab_write_note": (lab_write_note, "Create a note (analysis or project), or replace a whole one. It is published on the "
                       "owner's lab website at once. To change part of a note use lab_edit_note.",
                       {"path": PATH, "content": text_arg("The complete Markdown, with frontmatter"),
                        "version_read": text_arg("Only to replace an existing note: the version lab_read_note gave"),
                        "summary": SUMMARY}, ["path", "content"], False),
    "lab_edit_note": (lab_edit_note, "Replace one passage in a note.",
                      {"path": PATH, "old_text": text_arg("Exact text that is in the note once"),
                       "new_text": text_arg("What replaces it"), "summary": SUMMARY}, ["path", "old_text", "new_text"], False),
}


def call(name, args, device):
    if name not in TOOLS:
        raise KeyError(name)
    fn, _, props, required, _ = TOOLS[name]
    if not isinstance(args, dict) or any(not isinstance(v, str) for v in args.values()):
        raise ToolError("Every argument must be text.")
    unknown, missing = set(args) - set(props), [r for r in required if r not in args]
    if unknown or missing:
        raise ToolError(f"Unknown arguments: {sorted(unknown)}. Missing: {missing}.")
    return fn(device, **args)


def answer(msg, device):
    method, params = msg.get("method"), msg.get("params") or {}
    if method == "initialize":
        asked = params.get("protocolVersion")
        return {"protocolVersion": asked if asked in PROTOCOLS else PROTOCOLS[0], "capabilities": {"tools": {}},
                "serverInfo": {"name": "analysis-lab", "version": "1.0.0"},
                "instructions": "The owner's Analysis Lab: projects, analyses with diagrams and scored options, decisions and tasks, "
                                "shown as reports on their private website. When they say 'my lab' or 'analysis lab', use these "
                                "tools. Call lab_guide before writing. The owner decides; you recommend."}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": [{"name": n, "description": d,
                           "inputSchema": {"type": "object", "properties": p, "required": r, "additionalProperties": False},
                           "annotations": {"readOnlyHint": ro, "destructiveHint": False, "openWorldHint": False}}
                          for n, (_, d, p, r, ro) in TOOLS.items()]}
    if method == "tools/call":
        try:
            text, bad = call(params.get("name"), params.get("arguments") or {}, device), False
        except ToolError as e:
            text, bad = str(e), True
        return {"content": [{"type": "text", "text": text}], "isError": bad}
    raise LookupError(method)


# ---------------------------------------------------------------- HTTP
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version, sys_version = "lab", ""
    timeout = 60

    def reply(self, code, body=None):
        data = b"" if body is None else json.dumps(body, ensure_ascii=False).encode()
        self.send_response(code)
        if data:
            self.send_header("Content-Type", "application/json")
        if code == 405:
            self.send_header("Allow", "POST")
        self.send_header("Content-Length", str(len(data)))
        if code >= 400:
            self.send_header("Connection", "close")
            self.close_connection = True
        self.end_headers()
        self.wfile.write(data)

    def rpc_error(self, http, code, message, id_=None):
        self.reply(http, {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}})

    def do_GET(self):
        if self.path == "/healthz":
            return self.reply(200, {"ok": True})
        self.reply(405)

    do_DELETE = do_GET

    def do_POST(self):
        if self.path.split("?")[0] != "/mcp":
            return self.reply(404)
        if self.headers.get("Origin"):  # only browsers send it, and no web page has business here
            return self.reply(403)
        device = device_for(self.headers.get("Authorization"))
        if not device:
            return self.rpc_error(401, -32001, "Missing, wrong or revoked lab key. Make one on the server: lab key new <device>")
        try:
            size = int(self.headers["Content-Length"])
        except (TypeError, ValueError):
            return self.reply(411)
        if not 0 < size <= MAX_BODY:
            return self.reply(413)
        try:
            msg = json.loads(self.rfile.read(size))
        except ValueError:
            return self.rpc_error(400, -32700, "Not JSON")
        if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0":
            return self.rpc_error(400, -32600, "Send one JSON-RPC 2.0 message")
        if "id" not in msg or "method" not in msg:  # a notification or a response: nothing to answer
            return self.reply(202)
        try:
            result = answer(msg, device)
        except (LookupError, AttributeError) as e:
            return self.rpc_error(200, -32601, f"Unknown: {e}", msg["id"])
        except Exception as e:
            print(f"error in {msg.get('method')}: {type(e).__name__}: {e}", file=sys.stderr)
            return self.rpc_error(200, -32603, "The lab connector failed; see `docker compose logs connector` on dev1", msg["id"])
        if msg["method"] == "tools/call":
            print(f"{device}: {msg['params'].get('name')} {(msg['params'].get('arguments') or {}).get('path', '')}")
        self.reply(200, {"jsonrpc": "2.0", "id": msg["id"], "result": result})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    print(f"lab connector on :{PORT}, vault {VAULT}")
    ThreadingHTTPServer(("", PORT), Handler).serve_forever()
