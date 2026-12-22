# Analysis Lab: operating guide for Claude

Personal, single-user lab on server `dev1` (Docker Compose project `analysis-lab`). **Claude does the work through
files and APIs; the human reads (and sometimes edits) in Obsidian on laptop + Android.** No browser/GUI automation.

## Pieces
| What | Where | Use |
|---|---|---|
| Vault (Obsidian notes) | `vault/` (git repo, synced by Syncthing) | one note per analysis, Mermaid diagrams, tasks |
| Website | http://100.90.187.54 | read-only view of the vault (Quartz, "transit map" look), rebuilt ~10 s after any change |
| Grist | http://100.90.187.54:8484 | datasets, decision matrices with formulas |
| Syncthing | http://100.90.187.54:8384 | sync status, device pairing (`lab sync`) |
| Dozzle | http://100.90.187.54:9999 | container logs |

**One login** (user `kirtan`) guards every web port: Caddy (`gate/Caddyfile`) checks the `lab-gate` session cookie
(`gate/auth.py`), then signs in to each app with its own key/header. Only Caddy and Syncthing's sync port 22000 are
published, on `100.90.187.54` only. Secrets: `gate.env` (never open it). Claude doesn't use the web login:
`bin/lab` reaches Grist with its API key and Syncthing via `docker exec`.
`./bin/lab help` lists the commands; use it instead of raw curl (it reads `.agent.env` itself; never open that file).

## Hard rules
1. No browser/GUI automation. Use files, `bin/lab`, `curl` + `jq`.
2. Never run `docker compose down -v`, `docker volume rm/prune`, `docker system prune`, or delete data.
3. Run `bash scripts/backup.sh` before changing `docker-compose.yml`.
4. Secrets only in `.agent.env` / `.env` / `gate.env`. Never print or copy a key; never write one here or in the vault.
5. If something truly needs a GUI, stop and tell the human exactly where to click.
6. Verify API details against the running instance or official docs. Server: 4 cores / 3.8 GB, keep it light.
7. After any change to compose, `gate/` or `site/`, run `lab qa` and fix every FAIL before finishing.

## Vault conventions (Obsidian-flavoured Markdown)
- Analyses in `vault/Analyses/<Title>.md`, created with `lab new "<Title>"` (from `Templates/Analysis.md`).
  Frontmatter: `status` (framing|options|decided|done), `created`, `decided` (date, add it with the decision),
  `grist` (doc URL). The website draws each analysis as a line and puts its big stop at `status`.
- Projects: every analysis belongs to one if it can. `lab projects` lists them; use the existing name, don't invent a
  near-duplicate. `lab new -p "<Project>" "<Title>"` starts an analysis in a project, `lab project set "<Project>" <note>`
  moves one (it writes `project: "<Project>"` in the frontmatter; notes outside `Analyses/` can have it too), and
  `lab project new "<Project>" "<one-sentence description>"` creates `Projects/<Project>.md`, shown on its page.
  If it isn't clear which project the work belongs to, ask.
- The website reads the note's shape: one card per `##` section; each `###` under `## Options` becomes an option card;
  a score table whose last column is `Total` gets its best row marked, and the option of the same name says "Leading".
  The first paragraph under `## Decision` is the home page's "Latest decision", so make it say the decision.
- Link notes with `[[Note title]]`; add each new analysis to the list in `Home.md`.
- Diagrams: ```` ```mermaid ```` blocks: `flowchart`, `sequenceDiagram`, `erDiagram`, C4 as `flowchart` + `subgraph`.
  Data models as `erDiagram`; processes as `stateDiagram-v2`/`sequenceDiagram`. The site ignores Mermaid `animate`:
  a workflow that must move is a hand-written animated SVG in `Attachments/` (site palette, dark mode,
  `prefers-reduced-motion`), embedded with `![[name.svg]]`. Examples: `vault/Lab/Diagram cookbook.md`.
- Tasks: `- [ ] text 📅 YYYY-MM-DD` inside the analysis note (Obsidian Tasks plugin format); `Tasks.md` aggregates.
  Mark done as `- [x] text 📅 … ✅ YYYY-MM-DD`. `lab tasks` lists open ones.
- Images/files in `vault/Attachments/`. Never touch `.obsidian/`, `.stfolder`, `.stversions`, `.git` internals.
- **After every change: `lab commit "<what changed>"`.** Files named `*.sync-conflict-*` mean the human and
  Claude edited at once: merge by hand, delete the conflict copy, commit.
- Finish every task by listing the notes changed as website URLs (`lab url "Analyses/<Title>.md"`) and any Grist URLs.
- The website's home, `/projects/`, `/analyses/`, `/tasks`, `/diagrams` and `/lab/` pages are generated (`site/gen-pages.mjs`, drawn by
  `site/LabFrame.tsx`, styled in `site/custom.scss`); the vault's `Home.md` and `Tasks.md` are for Obsidian only. Don't
  create a `Diagrams.md` at the top of the vault: the website replaces it.
- After changing anything in `site/`: `docker compose build site-builder && docker compose up -d --force-recreate
  site-builder site`, then `lab qa` and `docker builder prune -f` (small disk).

## Token thrift
- Edit notes in place with small edits; don't rewrite whole files. Read only the section you need.
- Fetch only needed fields from APIs; prefer `lab grist sql` over downloading whole tables.
- Prefer Mermaid over images; no draw.io XML.

## Analysis workflow
1. **Frame**: `lab new -p "<Project>" "<Title>"`, fill Context, Requirements, Constraints, Open questions.
2. **Current state**: Mermaid diagram(s).
3. **Options**: one Mermaid diagram + pros/cons per option.
4. **Score**: Grist doc named like the note: `Matrix` table (Option + one column per criterion), a formula column
   for the weighted total (`lab grist add-column ... 'round($Cost*0.5 + $Speed*0.3 + $Risk*0.2, 2)' Numeric`).
   Put the URL in frontmatter `grist:` and a summary table in the note.
5. **Decision**: fill the Decision section, set `status: decided` and `decided: YYYY-MM-DD`.
6. **Tasks**: `- [ ]` items with due dates in the note. Then `lab commit`.
