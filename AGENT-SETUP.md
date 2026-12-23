# Task: set up, rebuild or verify the Analysis Lab (for Claude)

You are Claude Code on server `dev1`. Use this runbook to rebuild the lab from scratch (after a disk loss, or on
a new server) or to check that an existing install is complete. Day-to-day work is described in `CLAUDE.md`;
this file covers only setup. Work through the steps in order, check each one, and report at the end.

## What the lab is
A personal, single-user lab. Claude writes notes, Mermaid diagrams and tasks into an Obsidian vault on the server.
Syncthing syncs the vault to the owner's laptop and Android phone, a Quartz website shows it in any browser, and
Grist holds data and decision matrices. One login (`lab-gate` behind Caddy) guards every web port. Everything is
reached over NetBird only.

| Container | Job | Published on `BIND_IP` |
|---|---|---|
| lab-caddy | front door: checks the login cookie, signs in to each app | 80, 8484, 8384, 9999 |
| lab-auth | the login (`gate/auth.py`) | – |
| lab-syncthing | vault sync | 22000 |
| lab-site-builder / lab-site | Quartz build of the vault + nginx | – |
| lab-grist | data, decision matrices (forward-auth from Caddy) | – |
| lab-dozzle | logs (forward-proxy auth from Caddy) | – |
| lab-connector | notes for Claude on other computers, `/mcp` on port 80, own keys (`lab key`) | – |

Files: `docker-compose.yml`, `gate/` (Caddyfile, auth.py), `site/` (Quartz Dockerfile, config, build loop, page generator, layout, styles and the sky),
`vault/` (git repo), `bin/lab`, `scripts/` (setup, backup, qa), `CLAUDE.md`, `README.md`.

## Hard rules
1. No browser or GUI automation. Use files, `bin/lab`, `curl` + `jq`, `docker exec`.
2. Never delete volumes or data (`docker compose down -v`, `docker volume rm/prune`, `docker system prune`, `rm -rf`).
3. Run `bash scripts/backup.sh` before changing `docker-compose.yml`, `gate/` or `site/` on a running lab.
4. Secrets live only in `.env`, `.agent.env` and `gate.env` (all mode 600, gitignored). Never print them, never read
   them back to check them, never write them into docs, the vault or memory. Generate them with commands whose output
   goes straight into the file.
5. If a step truly needs a GUI, stop and tell the owner exactly what to do.
6. Verify API details against the running instance or the app's docs; don't guess endpoints.
7. Keep it light: 4 cores, 3.8 GB RAM. No new services without the owner's OK.

## Steps

### 1. Prerequisites
- Docker with the compose plugin, `jq`, `git`, `curl`, `python3`, `openssl` (ask the owner for sudo if any are missing).
- NetBird connected: `ip -4 addr show wt0` shows the lab IP (currently `100.90.187.54`), and Docker starts after
  NetBird (`/etc/systemd/system/docker.service.d/after-vpn.conf` with `After=netbird.service`).
- On a running lab: `bash scripts/backup.sh` first.

### 2. Secrets
- `.env`: `bash scripts/setup.sh` writes it on first run (BIND_IP from `wt0`, OWNER_EMAIL, GRIST_SECRET). Never
  change `GRIST_SECRET` afterwards.
- `gate.env` (mode 600), keys:
  - `GATE_USER`: the login user (`kirtan`)
  - `GATE_PASSWORD_HASH`: `scrypt:16384:8:1:<salt_b64url>:<hash_b64url>` of the owner's password
  - `GATE_SECRET`: 64 hex chars (`openssl rand -hex 32`)
  - `GATE_TTL_HOURS`: `720`
  - `GATE_HOSTS`: `100.90.187.54,dev1.netbird.selfhosted`
  - `SYNCTHING_API_KEY`: read from the Syncthing container's `config.xml` after step 4
  - `LAB_PASSWORD`: the plain password, used only by `scripts/qa.sh`

  Values go in single quotes. Ask the owner for the password rather than choosing one.
- `.agent.env` (mode 600): `GRIST_URL=http://<BIND_IP>:8484` and `GRIST_API_KEY` (created in step 5).

### 3. Start
`docker compose up -d`, then `./bin/lab status`: all 8 containers running. The first start builds
`lab-site-builder` (Quartz, pinned by `QUARTZ_VERSION` in `site/Dockerfile`).

### 4. Syncthing
Configure it with `syncthing cli` inside the container. `bin/lab`'s `st` helper shows how to pass the in-container
API key without it leaving the container. Settings:
- Global discovery, local discovery, relays, NAT traversal and crash reporting off; usage reporting declined (`-1`).
- Listen on `tcp://0.0.0.0:22000` and `quic://0.0.0.0:22000`.
- One folder: id `vault`, label `Analysis Lab`, path `/var/syncthing/vault`, trashcan versioning (14 days).
- No default folder.
- Then write `SYNCTHING_API_KEY` into `gate.env` and run `docker compose up -d caddy`.

### 5. Grist
- A fresh Grist starts "out of service" until its boot step is done: sign in at `POST /boot/login` with the boot
  key from `docker logs lab-grist` and `adminEmail` = OWNER_EMAIL, then
  `PATCH /api/install/prefs {"envVars":{"GRIST_IN_SERVICE":"true"}}`.
- Create the API key with `POST /api/profile/apiKey` (send `X-Requested-With: XMLHttpRequest`) as the signed-in
  owner. Pipe it straight into `.agent.env`.
- Check: `./bin/lab grist docs` works.

### 6. Vault
- `vault/` is a git repo. On a rebuild, restore it from a backup or from a device copy. A new vault needs:
  - `Home.md`, `Tasks.md`, `Templates/Analysis.md`, `Analyses/`, `Attachments/`
  - `.stignore`: `.git`, `.obsidian/workspace*.json`, `.obsidian/cache`, `.trash`
  - `.gitignore`: `.stfolder/`, `.stversions/`, workspace files, `.trash/`, `*.sync-conflict-*`
  - `.stfolder/`
- Commit with `./bin/lab commit "<message>"`.
- Within about 10 s the website shows it at `http://<BIND_IP>/`.

### 7. Backups
- `scripts/backup.sh` must be scheduled nightly in cron:
  `30 2 * * * /home/dev/kirtan/analysis-lab/scripts/backup.sh >> /home/dev/kirtan/analysis-lab/backups/backup.log 2>&1`
- It archives the vault, `grist_data`, `syncthing_data`, the secret files, `gate/`, `site/`, `bin/`, `scripts/` and docs.
- Restore: untar a backup, put back `.env`, `.agent.env`, `gate.env`, `gate/` and `site/`, unpack the vault into
  `/data/analysis-lab/vault` and the two data tarballs into `/data/analysis-lab/grist` and `/data/analysis-lab/syncthing`
  (`./vault` and `./backups` are links into `/data/analysis-lab`), then `docker compose up -d` and `./bin/lab qa`.

### 8. QA
`./bin/lab qa` (about 60 checks). Fix every FAIL before reporting; a WARN needs a sentence in the report. It covers:
- containers, memory and disk
- exposed ports
- the login: redirects, forged and expired cookies, spoofed headers, open redirects, throttling, logout
- each app behind the login
- website rebuilds and Mermaid rendering
- vault state
- backups
- secret hygiene

### 9. Devices (needs the owner)
- On each device, the owner installs NetBird (connected), Obsidian, and Syncthing (Syncthing-Fork from F-Droid on
  Android).
- They add the server: device ID from `./bin/lab sync id`, address `tcp://<BIND_IP>:22000`.
- When a request shows in `./bin/lab sync`, run `./bin/lab sync accept`. The owner accepts the folder on the device
  and opens it as a vault in Obsidian.
- Plugins: Tasks (needed for `Tasks.md`); Excalidraw and Kanban are optional.

### 10. Report
Write a short summary covering:
- what you changed
- the QA result (pass/fail counts and any WARN)
- which devices are paired
- anything that needs the owner
- the URLs to check, e.g. `http://<BIND_IP>/` and `./bin/lab url "<note>"`

Don't include secrets.
