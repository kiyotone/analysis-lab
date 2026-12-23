# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
One person, the owner (user `kirtan`), a solo developer. The lab is personal and non-commercial. They read mostly on a
laptop, sometimes on an Android phone. Claude writes almost everything; the owner reads, and sometimes edits in Obsidian.

## Product Purpose
One organized place to see all the analyses Claude does for the owner: notes, diagrams, decision scores, plans and
tasks. Success means the owner opens one address, sees at once what is in progress and what is due, and reaches any
note, diagram or decision in a click or two. It must not feel like a stack of separate apps.

## Positioning
A personal decision lab. Every piece of work is an *analysis* that moves through fixed stages
(framing → options → decided → done) and carries its own diagrams, scored options and dated tasks. The site shows
that lifecycle; it is not a generic wiki or notes app.

## Operating Context
- The owner asks Claude Code on server `dev1`; Claude writes Markdown into an Obsidian vault (git repo).
- The website is built from the vault automatically (about 10 seconds after a change), behind one login, reachable
  only over NetBird at http://100.90.187.54.
- The owner sometimes edits in Obsidian on a laptop or phone; Syncthing syncs the vault.
- Diagrams are Mermaid (flowchart, sequence, ER, state, gantt) drawn by Pele, the same renderer Obsidian uses.
  Animated workflows are SVG files in `Attachments/`.

## Capabilities and Constraints
- Content: analysis notes with frontmatter `status` (framing|options|decided|done), `created`; sections Context,
  Requirements, Constraints, Open questions, Current state, Options, Scoring, Decision, Tasks.
- Tasks: Obsidian Tasks lines `- [ ] text 📅 YYYY-MM-DD`; done as `- [x] … ✅ YYYY-MM-DD`.
- Decision scores live inside the notes as tables. Grist is to be retired (owner decision, 2026-12-21).
- Home (owner decision): 1. most recent work with its stage, 2. what's due, overdue first.
- Look (owner decision, 2026-12-22): an application, not a website. Two tabs only, Home and Projects; everything else is
  inside a project (intro, plan, diagrams, features, analyses, notes). Three levels at most: project, feature, analysis. Colour means project; the small line shows an analysis's stage.
- Look (owner decision, 2026-12-23): the app sits in a night sky, after his "Orrery notes" prototype. Every note is a
  star, every project a galaxy with its features along the arms. Projects shows nearly all of the sky (Galaxies, Stages,
  Timeline, Brain, Planet), a project flies to its galaxy, a note keeps the sky as a faint backdrop so reading comes first.
  One dark look, no light mode. Search lights the matching stars.
- Generator today: Quartz 5.5 static site; nginx; Caddy login gate. Server: 4 cores / 3.8 GB, keep it light.
- Claude on the owner's other computers writes through the lab connector with a per-device key (owner decision, 2026-12-22).
- No browser automation on the server; visual checks rely on the owner looking.

## Evidence on Hand
Real content so far: `vault/Analyses/Lab smoke test.md`, `vault/Lab/Architecture.md`, `vault/Lab/How to use the lab.md`,
`vault/Lab/Diagram cookbook.md`. No other real analyses yet; mockups use clearly labelled sample analyses.

## Product Principles
1. One place. Everything the owner looks at is on one site, under one login, with one navigation.
2. Status first. Show where each analysis is in its lifecycle, and what is due, before anything else.
3. Diagrams are first-class content: large, readable and in the reading flow, never squeezed thumbnails.
4. Plain files underneath. Everything stays Markdown the owner can open and edit in Obsidian.
5. Quiet and light: no extra services, no clutter, nothing to install to read.

## Accessibility & Inclusion
WCAG 2.2 AA contrast; respect reduced motion (the sky stands still). The sky is decoration: everything in it is also in
the page's lists, and the pages work without WebGL.
