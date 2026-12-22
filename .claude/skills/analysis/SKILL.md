---
name: analysis
description: Run or continue an analysis in the Analysis Lab, from question to report on the website. Use when the owner wants to analyse, compare, decide, design or map something (a system, an architecture, a flow, a purchase, a plan), create or list projects, change an existing analysis, rescore options, record a decision, or asks what is in progress or due.
argument-hint: "[project:] question"
---

# Analysis

The owner asks a question; you write one note; the website shows it as a report about 10 seconds later. They read it in
a browser and answer in chat. `CLAUDE.md` has the lab's rules and file conventions; this is how to do the work well.

Request, if given with the command: $ARGUMENTS

## Which job is it?
| They say | Do |
|---|---|
| "analyse / compare / should I / design X" | **New analysis**, steps 1–7 |
| "change / rescore / add an option" | **Change one**: find it with `./bin/lab notes <word>`, edit only that part, then steps 6–7 |
| "go with B", "decided" | **Decide**, below |
| "new project X" | `./bin/lab projects` first (it may exist), then `./bin/lab project new "X" "<one sentence>"`, commit |
| "what's going on / due?" | `./bin/lab tasks` and the `status:` lines in `vault/Analyses/`; answer in chat, write nothing |

## New analysis

**1. Project.** Run `./bin/lab projects` and use the exact existing name. No clear match: ask, offering the likely ones and
"new project".

**2. Understand.** Ask at most 3 questions, all at once, and only those whose answer would change the result (budget,
deadline, what must not break, what they have today). If they said to just go, don't ask: write your assumptions under
Open questions. Look at real things when you can (files, configs, versions on this server) instead of asking.

**3. Create it.** `./bin/lab new -p "<Project>" "<Title>"`. The title is the question in a few words ("Proxmox or plain
Debian"), not "Analysis of…". No `/` or `"` in it. Keep the template's headings and fill them in.

**4. Write the report.** In this order, using the shape below:
- **Context**: 2–4 sentences. What the problem is, why now, what happens if nothing changes.
- **Requirements** and **Constraints**: short bullets you can test an option against.
- **Current state**: one diagram of how it is today, then one sentence on where it hurts. Nothing exists yet? Say so.
- **Options**: 2–4 real ones, including "leave it as it is" when that is realistic. Each gets one diagram, pros, cons,
  and rough cost or effort. Never add a weak option to make another look good.
- **Scoring**: 3–5 criteria from the requirements, weights that add up to 1, scores 1–10 where 10 is always best
  (cheap = high). Below the table, one line for each score that could be argued with.
- **Decision**: your recommendation, starting with "Recommended:", the main reason, and what would change your mind.
- **Tasks**: leave empty until they decide, except for tests that would settle an open question.

**5. Be honest.** Look up prices, versions, limits and dates, and link the source next to them. Mark guesses as guesses.
If two totals are within 0.3, call it a tie and say what breaks it. Never adjust weights to get a winner.

**6. Check and save.**
- Compute the totals; don't do them in your head:
  `python3 -c "w=[.4,.35,.25]; print({n: round(sum(a*b for a,b in zip(w,s)),2) for n,s in {'A':[8,6,6],'B':[6,9,9]}.items()})"`
- Read the note once as someone who knows nothing about it, and cut what they don't need.
- `./bin/lab commit "<what changed>"`

**7. Report in chat**, short: the recommendation in one or two sentences, the main trade-off, what you need from them, and
the link from `./bin/lab url "Analyses/<Title>.md"`. Don't repeat the note. If the page looks wrong or doesn't appear:
`docker compose logs --tail 20 site-builder`.

## Decide
Only the owner decides. Until they do, the status is `options`, even when your recommendation is clear. Then:
1. Rewrite the first paragraph under Decision as the decision and its reason. The home page shows it as "Latest decision".
2. Frontmatter: `status: decided` and `decided: YYYY-MM-DD`.
3. Add 2–6 tasks, each one action with a date: `- [ ] Order the disk 📅 2027-01-05`. Ask if you don't know the dates.
4. When every task is ticked, ask whether to set `status: done`.

Status: `framing` (still collecting facts) → `options` (options written) → `decided` → `done`.

## The shape the website expects
Every `##` is a card. Every `###` under Options is an option card. The table's last column must be `Total`, and its option
names must match the start of the `###` headings: that is how the best option gets its "Leading" badge.

````markdown
---
project: "Home server"
status: options
created: 2026-12-22
---
# Proxmox or plain Debian

## Context
The spare laptop will run a private drive and a few small services. It has 8 GB of RAM and one disk.

## Requirements
- Rebuild from a backup within an hour

## Constraints
- One machine, no budget for a second

## Open questions
- [ ] Assumed: no Windows VM is needed

## Current state
```mermaid
flowchart LR
  A[Laptop] --> B[Cloud drive] --> C[Phone]
```
Everything depends on one paid account.

## Options
### A. Proxmox
```mermaid
flowchart TB
  P[Proxmox] --> V1[VM: drive]
  P --> V2[VM: services]
```
- **Pro:** snapshots before every change
- **Con:** uses about 1–2 GB of RAM itself (guess)

### B. Plain Debian
```mermaid
flowchart TB
  D[Debian] --> C1[Docker: drive]
  D --> C2[Docker: services]
```
- **Pro:** light and simple
- **Con:** no snapshots, so backups must work

## Scoring
| Option | Simple ×0.40 | Recovery ×0.35 | Light ×0.25 | Total |
|---|---:|---:|---:|---:|
| A. Proxmox | 5 | 9 | 5 | 6.40 |
| B. Plain Debian | 9 | 6 | 9 | 7.95 |

Recovery: A gets 9 because a snapshot restores in minutes.

## Decision
Recommended: plain Debian, because 8 GB of RAM is tight for VMs. A Windows VM would change that.

## Tasks
````

## Diagrams
- One idea per diagram and at most about 8 boxes. Split a bigger one into an overview and details.
- `flowchart LR` for up to 5 boxes in a row; longer than that use `TB`, or it scrolls sideways.
- Architecture: `flowchart` + `subgraph`. Who talks to whom over time: `sequenceDiagram`. Data: `erDiagram`.
  Life of one thing: `stateDiagram-v2`. Dates: `gantt`.
- Put words on arrows when it isn't obvious what flows. Line break in a box: `<br/>`.
- Don't set colours: the site has light and dark mode. To mark the one problem box, set fill and text together:
  `classDef bad fill:#fdecec,stroke:#d62828,color:#b42318`.

## Writing
Plain words, short sentences, no filler. The owner is a software engineer: explain the reasoning, not the basics. Whole
report readable in about 3 minutes; put long evidence in its own note with the same `project:` and link it.

## Don't
- Decide for them, or delete notes without being asked.
- Change `site/`, `gate/` or `docker-compose.yml` as part of an analysis.
- Put passwords, keys or patient data in a note: it syncs to every device.
