// Runs before every Quartz build. Reads the notes in <content dir> and writes
//   <data file>   JSON the app frame (LabFrame.tsx) draws from: projects, analyses, tasks
//   sky.json                                      what sky.js draws: every note with its project, feature and stage
//   index.md, Tasks.md, Projects/index.md         empty pages the frame fills in: Home, all tasks, Projects
//   Projects/<project>.md                         for projects that have no note of their own
//   Projects/<project>/<feature>.md               for features that have no note of their own
//   …/plan.md and …/diagrams.md                   the tasks and diagrams of each project and feature
// Every note ends up in a project: "project:" in its frontmatter, else "Unsorted" (analyses) or "About this lab".
// A feature is a part of a project: a note directly in Projects/<project>/, or a name used in a "feature:" line.
// Usage: node gen-pages.mjs <content dir> <data file>     LAB_TODAY=YYYY-MM-DD sets "today"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const [root, dataFile] = process.argv.slice(2);
const today = process.env.LAB_TODAY || new Date().toISOString().slice(0, 10);
const STAGES = ["framing", "options", "decided", "done"];
const LINES = 8; // line colours --line-0 … --line-7 in custom.scss
const GENERATED = new Set(["index.md", "Tasks.md", "Projects/index.md"]);
const UTC_OFFSET_MIN = Number(process.env.LAB_UTC_OFFSET_MIN || 345); // Nepal

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (name.endsWith(".md") && !GENERATED.has(relative(root, path))) files.push(path);
  }
})(root);

// Markdown inline syntax -> plain text
const plain = (s) =>
  s
    .replace(/!\[\[[^\]]*\]\]/g, "")
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, (_, target) => target.split("/").pop().replace("#", ": "))
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|==|`)/g, "")
    .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();

const day = (v) => (String(v ?? "").match(/\d{4}-\d{2}-\d{2}/) || [""])[0];
const shorten = (s, max) => (s.length <= max ? s : s.slice(0, s.lastIndexOf(" ", max)) + "…");

function readNote(file) {
  const path = relative(root, file);
  const lines = readFileSync(file, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
  const meta = {};
  let i = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, n) => n > 0 && l.trim() === "---");
    if (end > 0) {
      for (const l of lines.slice(1, end)) {
        const m = l.match(/^(\w+):\s*(.*?)\s*$/);
        if (!m) continue;
        const quoted = m[2].match(/^(["'])(.*)\1$/);
        meta[m[1]] = quoted ? quoted[2] : m[2].replace(/(^|\s+)#.*$/, "");
      }
      i = end + 1;
    }
  }
  let title = "", heading = "", section = "", fence = null, seenText = false;
  const tasks = [], diagrams = [], decision = [], intro = [];
  for (; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (close && close[1][0] === fence.mark[0] && close[1].length >= fence.mark.length) {
        if (fence.info === "mermaid") diagrams.push({ heading, code: fence.body.join("\n") });
        fence = null;
      } else fence.body.push(line);
      continue;
    }
    const open = line.match(/^\s{0,3}(`{3,}|~{3,})\s*([\w-]*)/);
    if (open) { fence = { mark: open[1], info: open[2].toLowerCase(), body: [] }; continue; }
    const h = line.match(/^(#{1,6})\s+(.*?)\s*#*$/);
    if (h) {
      const text = plain(h[2]);
      if (h[1].length === 1 && !title && !seenText) { title = text; continue; }
      heading = text;
      if (h[1].length <= 2) section = text.toLowerCase();
      continue;
    }
    if (line.trim()) seenText = true;
    for (const m of line.matchAll(/!\[\[([^\]|]+\.svg)(?:\|[^\]]*)?\]\]/gi)) diagrams.push({ heading, svg: m[1] });
    const t = line.match(/^\s*[-*+] \[([ xX])\] (.*)$/);
    if (t) {
      const text = t[2]
        .replace(/\s*(📅|✅|⏳|🛫|➕)\uFE0F?\s*\d{4}-\d{2}-\d{2}/gu, "")
        .replace(/\s*🔁\s*[^📅✅⏳🛫➕]*$/u, "");
      tasks.push({
        text: plain(text), done: t[1] !== " ", note: path,
        due: (t[2].match(/📅\uFE0F?\s*(\d{4}-\d{2}-\d{2})/u) || [])[1] || "",
        doneOn: (t[2].match(/✅\uFE0F?\s*(\d{4}-\d{2}-\d{2})/u) || [])[1] || "",
      });
    } else if (section === "decision") decision.push(line);
    else if (!heading) intro.push(line);
  }
  // first paragraph as plain text, without HTML/Obsidian comments, quote and list marks
  const firstPara = (text, max) => {
    const para = text.join("\n").replace(/<!--[\s\S]*?-->|%%[\s\S]*?%%/g, "").trim().split(/\n\s*\n/)[0];
    return shorten(plain(para.replace(/^\s*(>\s*(\[![^\]]*\][-+]?)?|[-*+]\s+|\d+[.)]\s+)/gm, "")), max);
  };
  return {
    path, edited: statSync(file).mtimeMs, title: title || meta.title || basename(path, ".md"), meta, tasks, diagrams,
    decision: firstPara(decision, 320), intro: firstPara(intro, 200), empty: !seenText && !heading,
  };
}

const notes = files.map(readNote);

// Projects: the notes directly in Projects/, plus every name used in a "project:" line. Names match whatever their
// case or punctuation; "[[Name]]" and "[[Projects/Name|Name]]" work too.
const projectKey = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
const isProject = (path) => /^Projects\/[^/]+$/.test(path);
const projects = new Map();
const stubs = [];
for (const n of notes.filter((n) => isProject(n.path))) {
  const project = { path: n.path, name: n.title, about: n.intro, written: !n.empty, kind: "project", created: day(n.meta.created) };
  for (const key of [projectKey(basename(n.path, ".md")), projectKey(n.title)]) if (!projects.has(key)) projects.set(key, project);
}
function projectFor(name, about = "", kind = "project") {
  const key = projectKey(name);
  if (!projects.has(key)) {
    const project = { path: `Projects/${key === "index" ? "index-project" : key}.md`, name, about, written: false, kind, created: "" };
    projects.set(key, project);
    stubs.push(project);
  }
  return projects.get(key);
}
const projectOf = {};
for (const n of notes) {
  if (isProject(n.path)) continue;
  const name = (n.meta.project || "").replace(/^\[\[(.*)\]\]$/, "$1").split("|").pop().split("/").pop().trim();
  const folder = n.path.match(/^Projects\/([^/]+)\//)?.[1] ?? "";
  const project =
    projectKey(name) ? projectFor(name)
    : folder ? projectFor(folder)
    : n.path.startsWith("Analyses/") ? projectFor("Unsorted", "Analyses that are not in a project yet.", "unsorted")
    : projectFor("About this lab", "How the lab works, and loose notes.", "lab");
  projectOf[n.path] = project.path;
}
// Features, per project
const FEATURE_STATUS = ["planned", "building", "done"];
const RESERVED = new Set(["plan", "diagrams", "index"]); // names of the generated pages
const features = new Map(); // "<project path>|<feature key>" -> feature
const featureOf = {};
const addFeature = (projectPath, key, feature) => {
  const f = { status: 0, about: "", written: false, project: projectPath, ...feature };
  features.set(`${projectPath}|${key}`, f);
  return f;
};
const isFeature = (path) => /^Projects\/[^/]+\/[^/]+$/.test(path) && !RESERVED.has(projectKey(basename(path, ".md")));
for (const n of notes.filter((n) => isFeature(n.path))) {
  const status = (n.meta.status || "").toLowerCase();
  addFeature(projectOf[n.path], projectKey(basename(n.path, ".md")), {
    path: n.path, name: n.title, about: n.intro, written: !n.empty,
    status: Math.max(0, FEATURE_STATUS.indexOf(status === "in progress" ? "building" : status)),
  });
}
for (const n of notes) {
  if (isFeature(n.path) || !n.meta.project && !n.path.startsWith("Projects/")) continue; // no project, no feature
  const name = (n.meta.feature || "").replace(/^\[\[(.*)\]\]$/, "$1").split("|").pop().split("/").pop().trim();
  const key = projectKey(name);
  if (!key || key === "general") continue;
  let feature = features.get(`${projectOf[n.path]}|${key}`);
  if (!feature) {
    const file = RESERVED.has(key) ? `${key}-feature` : key;
    feature = addFeature(projectOf[n.path], key, { path: projectOf[n.path].replace(/\.md$/, `/${file}.md`), name });
    stubs.push(feature);
  }
  featureOf[n.path] = feature.path;
}

// Colours go by age, so a new project never recolours the others
const byAge = (a, b) => (a.created || "9999").localeCompare(b.created || "9999") || a.name.localeCompare(b.name);
const list = [...new Set(projects.values())].sort(byAge);
let line = 0;
for (const p of list) p.line = p.kind === "project" ? line++ % LINES : "none";

const analyses = notes
  .filter((n) => n.path.startsWith("Analyses/"))
  .map((n) => ({
    path: n.path, title: n.title, project: projectOf[n.path], feature: featureOf[n.path] ?? "", created: day(n.meta.created), decided: day(n.meta.decided),
    decision: n.decision, edited: n.edited, editedDay: new Date(n.edited + UTC_OFFSET_MIN * 6e4).toISOString().slice(0, 10),
    stage: Math.max(0, STAGES.indexOf((n.meta.status || "").toLowerCase())),
    grist: /^https?:\/\//.test(n.meta.grist || "") ? n.meta.grist : "",
  }))
  .sort((a, b) => b.edited - a.edited || a.path.localeCompare(b.path)); // most recent first

const all = notes.flatMap((n) => n.tasks);
const kinds = ["project", "unsorted", "lab"];
const baseOf = (p) => p.path.replace(/\.md$/, "");
const inProject = (p) => notes.filter((n) => n.path === p.path || projectOf[n.path] === p.path);
const inFeature = (f) => notes.filter((n) => n.path === f.path || featureOf[n.path] === f.path);
const data = {
  today,
  projects: list
    .map((p) => ({ ...p, base: baseOf(p), diagrams: inProject(p).reduce((sum, n) => sum + n.diagrams.length, 0) }))
    .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || a.name.localeCompare(b.name)),
  features: [...features.values()]
    .map((f) => ({ ...f, base: baseOf(f), diagrams: inFeature(f).reduce((sum, n) => sum + n.diagrams.length, 0) }))
    .sort((a, b) => a.name.localeCompare(b.name)),
  analyses,
  projectOf,
  featureOf,
  titles: Object.fromEntries(notes.map((n) => [n.path, n.path === "Home.md" ? "Home note (Obsidian)" : n.title])),
  open: all.filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")),
  done: all.filter((t) => t.done).sort((a, b) => (b.doneOn || b.due).localeCompare(a.doneOn || a.due)),
};
writeFileSync(dataFile, JSON.stringify(data));

// The sky: one star per note, also for projects and features that have no note of their own (stubs)
const stageOf = Object.fromEntries(analyses.map((a) => [a.path, a.stage]));
const projectNo = new Map(data.projects.map((p, n) => [p.path, n]));
const featureNo = new Map(data.features.map((f, n) => [f.path, n]));
const star = (path, title, edited) => {
  const f = data.features[featureNo.get(path) ?? featureNo.get(featureOf[path])];
  return {
    path, title, edited: Math.round(edited),
    kind: projectNo.has(path) ? "project" : featureNo.has(path) ? "feature" : path in stageOf ? "analysis" : "note",
    project: projectNo.get(f?.project ?? projectOf[path] ?? path), feature: f ? featureNo.get(f.path) : -1, stage: stageOf[path] ?? 0,
  };
};
const newest = Math.max(0, ...notes.map((n) => n.edited));
writeFileSync(join(root, "sky.json"), JSON.stringify({
  projects: data.projects.map(({ path, name, kind, line }) => ({ path, name, kind, line })),
  features: data.features.map((f) => ({ path: f.path, name: f.name, status: f.status, project: projectNo.get(f.project) })),
  notes: [...notes.filter((n) => n.path !== "Home.md").map((n) => star(n.path, n.title, n.edited)), ...stubs.map((p) => star(p.path, p.name, newest))],
}));

const page = (path, title, body = "") => {
  if (existsSync(join(root, path)) && !GENERATED.has(path)) return; // a real note keeps its place
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), `---\ntitle: ${JSON.stringify(title)}\n---\n${body}`);
};
page("index.md", "Home");
page("Tasks.md", "All tasks");
page("Projects/index.md", "Projects");
for (const p of stubs) page(p.path, p.name);

const fenceFor = (code) => "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
const diagramsOf = (n) => {
  const items = n.diagrams.map((d) => {
    const f = d.code === undefined ? "" : fenceFor(d.code);
    const body = d.svg ? `![[${d.svg}]]` : `${f}mermaid\n${d.code}\n${f}`;
    return `${d.heading ? `### ${d.heading}\n\n` : ""}${body}`;
  });
  return `## ${n.title}\n\n[[${n.path.replace(/\.md$/, "")}|Open the note]]\n\n${items.join("\n\n")}`;
};
const recent = new Map(analyses.map((a, n) => [a.path, n]));
const rank = (n) => recent.get(n.path) ?? 1e6;
for (const p of [...list, ...features.values()]) {
  const drawn = (p.project ? inFeature(p) : inProject(p)).filter((n) => n.diagrams.length).sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path));
  page(`${baseOf(p)}/plan.md`, `${p.name}: plan`);
  page(`${baseOf(p)}/diagrams.md`, `${p.name}: diagrams`, drawn.map(diagramsOf).join("\n\n"));
}
