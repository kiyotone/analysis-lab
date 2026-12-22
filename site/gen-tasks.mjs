// Writes a web-friendly Tasks page (the vault's Tasks.md uses Obsidian Tasks-plugin queries Quartz can't run).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const root = process.argv[2];
const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    if (n.startsWith(".")) continue;
    const p = join(d, n);
    if (statSync(p).isDirectory()) walk(p);
    else if (n.endsWith(".md") && n !== "Tasks.md") files.push(p);
  }
})(root);
const open = [], done = [];
for (const f of files) {
  const note = relative(root, f).replace(/\.md$/, "");
  for (const line of readFileSync(f, "utf8").split("\n")) {
    const m = line.match(/^\s*- \[([ xX])\] (.*)$/);
    if (!m) continue;
    const due = (m[2].match(/📅\s?(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
    // the Due column carries the date; drop Tasks-plugin date/recurrence markers from the text
    const text = m[2].replace(/\s*(📅|✅|⏳|🛫|➕)\s?\d{4}-\d{2}-\d{2}/gu, "").replace(/\s*🔁\s?[^📅✅⏳🛫➕]*$/u, "").trim();
    const item = { due, text, note };
    (m[1] === " " ? open : done).push(item);
  }
}
const today = new Date().toISOString().slice(0, 10);
const row = (t) => `| ${t.due ? (t.due < today ? `**${t.due} (overdue)**` : t.due) : "none"} | ${t.text.replace(/\|/g, "\\|")} | [[${t.note}]] |`;
open.sort((a, b) => (a.due || "9999").localeCompare(b.due || "9999"));
let out = `---\ntitle: Tasks\n---\nOpen tasks across all notes (generated on every rebuild). Tick them off in Obsidian.\n\n`;
out += open.length ? `| Due | Task | Note |\n|---|---|---|\n${open.map(row).join("\n")}\n` : "No open tasks.\n";
out += `\n## Done (${done.length})\n\n`;
out += done.length ? `| Due | Task | Note |\n|---|---|---|\n${done.map(row).join("\n")}\n` : "Nothing done yet.\n";
process.stdout.write(out);
