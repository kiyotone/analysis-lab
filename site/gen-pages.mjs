// Runs before every Quartz build. Reads the notes in <content dir> and writes
//   <data file>   JSON the page frame (LabFrame.tsx) draws from: analyses, stages, projects, tasks, latest decision
//   index.md, Tasks.md, Analyses/index.md, Projects/index.md, Lab/index.md   empty pages the frame fills in
//   Projects/<name>.md   a page for every project that is named in a note but has no note of its own
//   Diagrams.md   every Mermaid diagram and SVG in the vault, grouped by note
// Usage: node gen-pages.mjs <content dir> <data file>     LAB_TODAY=YYYY-MM-DD sets "today"
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

const [root, dataFile] = process.argv.slice(2);
const today = process.env.LAB_TODAY || new Date().toISOString().slice(0, 10);
const STAGES = ["framing", "options", "decided", "done"];
const LINES = 8; // line colours --line-0 … --line-7 in custom.scss
const GENERATED = new Set(["index.md", "Tasks.md", "Diagrams.md", "Analyses/index.md", "Projects/index.md"]);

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
    path, title: title || meta.title || basename(path, ".md"), meta, tasks, diagrams,
    decision: firstPara(decision, 320), intro: firstPara(intro, 200), empty: !seenText && !heading,
  };
}

const notes = files.map(readNote);
const byAge = (a, b) => a.created.localeCompare(b.created) || a.path.localeCompare(b.path);

// Projects: notes in Projects/, plus every name used in a "project:" line. Names match whatever their case or
// punctuation; "[[Name]]" and "[[Projects/Name|Name]]" work too.
const projectKey = (name) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
const projects = new Map();
for (const n of notes.filter((n) => n.path.startsWith("Projects/"))) {
  const name = n.title;
  const project = { path: n.path, name, about: n.intro, written: !n.empty };
  for (const key of [projectKey(basename(n.path, ".md")), projectKey(name)]) if (!projects.has(key)) projects.set(key, project);
}
const stubs = [];
const projectOf = {};
for (const n of notes) {
  const name = (n.meta.project || "").replace(/^\[\[(.*)\]\]$/, "$1").split("|").pop().split("/").pop().trim();
  const key = projectKey(name);
  if (!key || n.path.startsWith("Projects/")) continue;
  if (!projects.has(key)) {
    const project = { path: `Projects/${key === "index" ? "index-project" : key}.md`, name, about: "", written: false };
    projects.set(key, project);
    stubs.push(project);
  }
  projectOf[n.path] = projects.get(key).path;
}

const analyses = notes
  .filter((n) => n.path.startsWith("Analyses/"))
  .map((n) => ({
    path: n.path, title: n.title, project: projectOf[n.path] ?? "", created: day(n.meta.created), decided: day(n.meta.decided), decision: n.decision,
    stage: Math.max(0, STAGES.indexOf((n.meta.status || "").toLowerCase())),
    grist: /^https?:\/\//.test(n.meta.grist || "") ? n.meta.grist : "",
    open: n.tasks.filter((t) => !t.done).length,
    overdue: n.tasks.filter((t) => !t.done && t.due && t.due < today).length,
  }))
  .sort(byAge)
  .map((a, n) => ({ ...a, line: n % LINES })); // oldest first, so a new analysis never recolours the others

const all = notes.flatMap((n) => n.tasks);
const data = {
  today,
  analyses: analyses.reverse(),
  projects: [...new Set(projects.values())].sort((a, b) => a.name.localeCompare(b.name)),
  projectOf,
  titles: Object.fromEntries(notes.map((n) => [n.path, n.path === "Home.md" ? "Home note (Obsidian)" : n.title])),
  open: all.filter((t) => !t.done).sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999")),
  done: all.filter((t) => t.done).sort((a, b) => (b.doneOn || b.due).localeCompare(a.doneOn || a.due)),
  latest:
    analyses
      .filter((a) => a.stage >= 2 && a.decision)
      .sort((a, b) => (b.decided || b.created).localeCompare(a.decided || a.created))[0] ?? null,
};
writeFileSync(dataFile, JSON.stringify(data));

const page = (path, title, body = "") => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), `---\ntitle: ${JSON.stringify(title)}\n---\n${body}`);
};
page("index.md", "Analysis Lab");
page("Tasks.md", "Plans & tasks");
page("Analyses/index.md", "Analyses");
page("Projects/index.md", "Projects");
for (const p of stubs) page(p.path, p.name);
if (!existsSync(join(root, "Lab/index.md"))) page("Lab/index.md", "Lab notes");

const rank = new Map(data.analyses.map((a, n) => [a.path, n]));
const drawn = notes
  .filter((n) => n.diagrams.length)
  .sort((a, b) => (rank.get(a.path) ?? 1e6) - (rank.get(b.path) ?? 1e6) || a.path.localeCompare(b.path));
const fenceFor = (code) => "`".repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((m) => m[0].length + 1)));
page(
  "Diagrams.md",
  "Diagrams",
  drawn
    .map((n) => {
      const link = `[[${n.path.replace(/\.md$/, "")}|Open the note]]`;
      const items = n.diagrams.map((d) => {
        const f = d.code === undefined ? "" : fenceFor(d.code);
        const body = d.svg ? `![[${d.svg}]]` : `${f}mermaid\n${d.code}\n${f}`;
        return `${d.heading ? `### ${d.heading}\n\n` : ""}${body}`;
      });
      return `## ${n.title}\n\n${link}\n\n${items.join("\n\n")}`;
    })
    .join("\n\n") || "No diagrams yet. They appear here as soon as a note has a Mermaid block.",
);
