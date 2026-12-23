# Analysis Lab (solo)

A personal analysis setup on `dev1`: Claude writes notes, diagrams and tasks into an **Obsidian vault**
on the server, **Syncthing** keeps that vault in sync with your laptop and Android phone, a small **website**
shows the same notes in any browser, and **Grist** holds data and decision matrices. Everything is reached over
**NetBird** only, behind **one login** (user `kirtan`).

```
 dev1 (Debian 13, NetBird IP 100.90.187.54)                 your devices (NetBird peers)
 ~/kirtan/analysis-lab/vault/   ◄──── Syncthing ────►   Obsidian on laptop + Android
   Claude edits .md files,         (direct over NetBird,     (notes, Mermaid, tasks, Excalidraw)
   git commit per change            no relays, no cloud)
 ── one login (lab-gate cookie, checked by Caddy on every request) ──
 :80    Website    the vault as a read-only site (any browser; rebuilt ~10 s after a change)
 :8484  Grist      data tables, decision matrices (formulas, filters, charts)
 :8384  Syncthing  sync status and device pairing
 :9999  Dozzle     container logs
```

Eight small containers, about 330 MB of RAM. Health and security are checked by `./bin/lab qa` (about 60 tests).

```mermaid
flowchart LR
  B[Browser on a NetBird device] -->|:80 :8484 :8384 :9999| C[Caddy]
  C -->|verify cookie| A[lab-gate login]
  C -->|page| S[nginx: website]
  C -->|X-Lab-User-Email| G[Grist]
  C -->|X-API-Key| Y[Syncthing UI]
  C -->|Remote-User| D[Dozzle]
  Q[site-builder: Quartz] -->|rebuild on change| S
  V[(vault/ git)] --> Q
  Y --- V
  P[Obsidian: laptop, Android] <-->|:22000 sync| Y
  CL[Claude: bin/lab] -->|Grist API key| C
  CL -->|edits + git| V
```

## 1. What each piece does

| Piece | Job |
|---|---|
| **Vault** (`vault/`) | Plain Markdown, one note per analysis, Mermaid diagrams, `- [ ]` tasks. A git repo, so every change Claude makes is a commit you can diff or undo. |
| **Obsidian** (your devices) | Reads and edits the vault. Free for personal use. |
| **Syncthing** | Two-way sync of the vault between the server and your devices, peer to peer over NetBird. |
| **Website** (http://100.90.187.54) | Read-only view of the vault from any browser. It works like an app with two tabs: Home (most recent work, what is due) and Projects. Inside a project, a side menu leads to its Intro, Plan, Diagrams, Features, Analyses and Notes. Behind the pages is a sky: every note is a star, every project a galaxy; Projects can also show it by stage, by date, as a brain or as a planet. Search (press `/`) lights the matching stars. Phone layout. Built by Quartz 5.5 (`site/`), served by nginx. |
| **Login** (lab-gate + Caddy, `gate/`) | One sign-in page for everything. The session cookie (signed with a secret key, valid 30 days) covers every port; Caddy then signs you in to each app with that app's own key or header, so you never see app logins. |
| **Grist** | Spreadsheet plus database for anything numeric. |
| **Connector** (`connector/`) | Lets Claude on your other computers read and write notes with a lab key. See section 8. |
| **Dozzle** | Logs of the containers in the browser. |
| **`bin/lab`** | Small CLI Claude uses (`./bin/lab help`). See section 6. |

## 2. Connect your devices (one time)

The server's Syncthing device ID: run `./bin/lab sync id` (or open http://100.90.187.54:8384 after signing in).

**Android**
1. Install **Obsidian** (Play Store) and **Syncthing-Fork** (F-Droid, `com.github.catfriend1.syncthingfork`;
   the original Syncthing Android app is discontinued). Make sure the NetBird app is connected.
2. In Syncthing-Fork: Devices → **+** → paste the server's device ID, name `dev1`, and under
   Addresses enter `tcp://100.90.187.54:22000`. Save.
3. Ask Claude to run `lab sync accept` (or accept the device in the server's web UI). The server then offers
   the folder **Analysis Lab**: accept it and pick a folder such as `Documents/AnalysisLab`.
4. In Obsidian: Open folder as vault → that folder.

**Laptop**: same idea: install Syncthing from syncthing.net and Obsidian from obsidian.md, add the server device
with address `tcp://100.90.187.54:22000`, have the server accept, accept the folder, open it in Obsidian.

**Obsidian plugins** (Settings → Community plugins → Browse), on each device:
- **Tasks**: makes `Tasks.md` show open tasks across all notes, sorted by due date.
- **Excalidraw** (optional): hand drawings saved as files in the vault.
- **Kanban** (optional): boards made of Markdown.
Mermaid diagrams need no plugin.

## 3. Start / install

```bash
cd ~/kirtan/analysis-lab
bash scripts/setup.sh      # first time only: writes .env (detects the NetBird IP on wt0)
docker compose up -d
./bin/lab status
```
Docker waits for NetBird at boot (`/etc/systemd/system/docker.service.d/after-vpn.conf`), because the
ports bind to the NetBird IP. If that IP ever changes, update `BIND_IP` in `.env` and `docker compose up -d`.

## 4. How an analysis flows

1. **Frame**: Claude creates `Analyses/<Title>.md` (context, requirements, constraints, open questions).
2. **Current state and options**: Mermaid diagrams in the note.
3. **Score**: a table in the note with weighted criteria and a total per option.
4. **Decision**: written in the note (`status: decided`).
5. **Tasks**: `- [ ] … 📅 date` items in the note, visible in `Tasks.md`. Tick them off in Obsidian.

## 5. Day-to-day

| Task | Command |
|---|---|
| Status | `./bin/lab status` (or `docker compose ps`) |
| Full health / security check | `./bin/lab qa` (`--quick` skips the backup and rebuild tests) |
| Sign out | http://100.90.187.54/auth/logout |
| Change the password | generate a new `GATE_PASSWORD_HASH` (scrypt, see `gate/auth.py`), update `LAB_PASSWORD`, `docker compose up -d` |
| Log out every browser | put a new random `GATE_SECRET` (64 hex chars) in `gate.env`, `docker compose up -d auth` |
| Sync status / pair a device | `./bin/lab sync`, `./bin/lab sync accept` |
| Open tasks | `./bin/lab tasks` |
| Projects | `./bin/lab projects` (list), `./bin/lab project new "<name>" "<about>"`, `./bin/lab project set "<project>" "<note path>"` |
| Features of a project | `./bin/lab feature new "<project>" "<feature>" "<about>"`, `… feature set …`, `… feature status "<project>" "<feature>" building` |
| History of notes | `git -C vault log --oneline`, `git -C vault diff HEAD~1` |
| Logs | Dozzle at :9999, or `docker compose logs -f grist` |
| Website build log | `docker compose logs --tail 5 site-builder` |
| Change the website's look | edit `site/custom.scss` (colours, sizes), `site/LabFrame.tsx` (layout) or `site/sky.js` (the sky and search), then `docker compose up -d --build site-builder` |
| Update Quartz | bump `QUARTZ_VERSION` in `site/Dockerfile`, then `docker compose up -d --build site-builder`. `LabFrame.tsx` replaces Quartz's `DefaultFrame.tsx`, so check the site afterwards |
| Update apps | `bash scripts/backup.sh && docker compose pull && docker compose up -d && docker image prune -f` |
| Backup now | `bash scripts/backup.sh` |

**Backups.** `scripts/backup.sh` archives the vault (with git history), Grist, the Syncthing config, the login
(`gate.env`, `gate/`) and the site config into `backups/` and keeps 7. It runs nightly at 02:30 from cron.
Copy backups off the server too.
The copies on your devices are a sync, not a backup: a deletion syncs everywhere. (Syncthing keeps deleted or
replaced files for 14 days in `vault/.stversions`.)

**Restore**: untar a backup, put back `.env`, `.agent.env`, `gate.env`, `gate/` and `site/`, unpack the vault into
`/data/analysis-lab/vault` and the two data tarballs into `/data/analysis-lab/grist` and `/data/analysis-lab/syncthing`
(`./vault` and `./backups` are links into `/data/analysis-lab`), then `docker compose up -d` and `./bin/lab qa`.

## 6. Claude operation

Claude Code runs the lab headless: it edits notes in `vault/` directly and uses Grist through its API.
- **`.claude/skills/analysis/`**: how Claude runs an analysis (`/analysis <question>`): steps, report layout, quality rules. Edit it to change how reports are written.
- **`CLAUDE.md`**: the operating guide future Claude sessions load (rules, vault conventions, workflow).
- **`bin/lab`**: helper CLI: `notes`, `new`, `projects`, `project`, `tasks`, `commit`, `sync`, `grist …`, `url`, `status`, `qa`. Run `./bin/lab help`.
- **`.agent.env`** (mode 600, gitignored): the Grist API key and base URLs.
- **`.claude/settings.json`**: pre-approves `bin/lab`, vault edits, read-only git, `jq`, `docker compose ps/logs`,
  curl to the lab ports, `scripts/qa.sh`; blocks volume deletion, `rm -rf`, `docker compose config` and reading
  `.env` / `.agent.env` / `gate.env`.

## 7. Security

- Only Caddy (web) and Syncthing's sync port are published, and only on the NetBird IP, so the LAN and the
  internet can't reach anything (Docker publishes ports around `ufw`, so binding to the IP is what matters).
  Grist, Syncthing's UI, Dozzle and the website sit on Docker's internal network. Traffic is WireGuard-encrypted by NetBird.
- **One login for every web port.** `lab-gate` (`gate/auth.py`, Python standard library only, runs as `nobody`)
  checks the password against an scrypt hash and issues an HttpOnly cookie signed with HMAC-SHA256 (`GATE_SECRET`).
  Caddy asks it to verify the cookie on every request; after 5 wrong passwords an IP is locked out for 5 minutes.
  Behind the login Caddy authenticates to each app itself: an email header for Grist (forward-auth), the
  Syncthing API key, and a `Remote-User` header for Dozzle. Clients can't set those headers: Caddy overwrites them.
- Scripts reach Grist with its API key (`Authorization: Bearer …` on `/api/*`), which skips the browser login; the
  identity header is stripped on that path, so an invalid key gets nothing.
- The sign-in is plain HTTP inside NetBird's encrypted tunnel; don't expose these ports anywhere else.
- Syncthing sync (:22000) is protected by its own device IDs + TLS; new devices must be accepted (`lab sync accept`).
- Syncthing has global discovery, relays, NAT traversal, LAN broadcasts and usage/crash reporting turned off:
  it only syncs directly between your devices over NetBird.
- Keep `.env`, `.agent.env` and `gate.env` private (mode 600).
- The website's maths support loads KaTeX from the jsDelivr CDN, so your browser contacts it; the diagram renderer
  (Pele), the sky, the font (Geist) and everything else are served from the server.

## 8. Claude on your other computers (lab keys)

Claude Code on any computer that is on NetBird can use the lab with a **lab key**: no SSH, no copy of the notes, and no
second Claude. A key lets it list, read, create and edit notes in `Analyses/`, `Projects/` and `Lab/`. It can't delete
notes, run commands on the server or see passwords.

1. On dev1: `./bin/lab key new <device>` (for example `work-laptop`). It prints one command with the key in it, once.
2. On that computer: connect NetBird and run the command. Claude Code then has the lab in every folder.
3. Say what you want: "In my analysis lab, create a project Inventory app and analyse SQLite or Postgres."

One key per device. Lost one? `./bin/lab key revoke <device>` stops it at once. `./bin/lab key` lists devices. Every change
is a commit in the vault that names the device: `git -C vault log --format='%an %s'`.

How it works: `connector/server.py` is an MCP server behind Caddy at `http://100.90.187.54/mcp`. It keeps only SHA-256
hashes of the keys (`keys/keys.txt`, gitignored). The Claude phone app and claude.ai can't use it: they connect from
Anthropic's servers, which aren't on your NetBird network.
