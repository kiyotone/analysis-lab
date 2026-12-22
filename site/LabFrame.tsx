// The lab's page layout ("transit map"). site/Dockerfile copies this over Quartz's
// quartz/components/frames/DefaultFrame.tsx, so every page uses it. Colours and sizes: custom.scss.
// Data comes from gen-pages.mjs through the JSON file named in LAB_DATA.
import { readFileSync } from "node:fs"
import type { ComponentChildren } from "preact"
import { PageFrame, PageFrameProps } from "./types"

type Task = { text: string; done: boolean; note: string; due: string; doneOn: string }
type Project = { path: string; name: string; about: string; written: boolean }
type Analysis = {
  path: string
  title: string
  project: string
  created: string
  decided: string
  decision: string
  stage: number
  grist: string
  open: number
  overdue: number
  line: number
}
type LabData = {
  today: string
  analyses: Analysis[]
  projects: Project[]
  projectOf: Record<string, string>
  titles: Record<string, string>
  open: Task[]
  done: Task[]
  latest: Analysis | null
}

const STAGES = ["Framing", "Options", "Decided", "Done"]
const NAV = [
  { href: "/", label: "Home", match: /^index$/ },
  { href: "/projects/", label: "Projects", match: /^projects\// },
  { href: "/analyses/", label: "Analyses", match: /^analyses\// },
  { href: "/tasks", label: "Plans & tasks", match: /^tasks$/ },
  { href: "/diagrams", label: "Diagrams", match: /^diagrams$/ },
  { href: "/lab/", label: "Lab notes", match: /^lab\// },
]

let cache: LabData | undefined
const lab = (): LabData =>
  (cache ??= JSON.parse(readFileSync(process.env.LAB_DATA ?? "/tmp/work/lab.json", "utf8")))

// ---------------------------------------------------------------- dates
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
const dayNumber = (iso: string) => Date.parse(iso + "T00:00:00Z") / 864e5
const longDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
// the year only matters when the date is far from today
const shortDate = (iso: string) =>
  Math.abs(dayNumber(iso) - dayNumber(lab().today)) > 180 ? longDate(iso) : longDate(iso).slice(0, -5)
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const lineColor = (a?: Analysis) => `--line: var(--line-${a ? a.line : "none"})`

const projectName = (path: string) => lab().projects.find((p) => p.path === path)?.name ?? ""

// ---------------------------------------------------------------- hast helpers
type Hast = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, any>
  children?: Hast[]
}
const el = (tagName: string, className: string, children: Hast[]): Hast => ({
  type: "element",
  tagName,
  properties: { className: [className] },
  children,
})
const textOf = (n: Hast): string => n.value ?? (n.children ?? []).map(textOf).join("")
const find = (n: Hast, test: (n: Hast) => boolean): Hast[] =>
  (n.children ?? []).flatMap((c) => (test(c) ? [c] : find(c, test)))
const isTag = (tag: string) => (n: Hast) => n.tagName === tag
const addClass = (n: Hast, name: string) => {
  const p = (n.properties ??= {})
  p.className = [...[p.className ?? []].flat(), name]
}
// a heading block is <hN> or Obsidian's wrapper <div class="el-hN"><hN>
const headingLevel = (n: Hast): number => {
  const h = /^h[1-6]$/.test(n.tagName ?? "") ? n : n.children?.find((c) => /^h[1-6]$/.test(c.tagName ?? ""))
  return h && (h === n || n.tagName === "div") ? Number(h.tagName![1]) : 0
}

function groupByHeading(nodes: Hast[], level: number, wrap: (group: Hast[], headed: boolean) => Hast[]) {
  const out: Hast[] = []
  let group: Hast[] = []
  let headed = false
  const flush = () => {
    if (group.some((n) => n.type === "element")) out.push(...wrap(group, headed))
    group = []
  }
  for (const n of nodes) {
    if (headingLevel(n) === level) {
      flush()
      headed = true
    }
    group.push(n)
  }
  flush()
  return out
}

// Score tables (last column "Total"): mark the best row; returns the winner's name.
function markLeader(table: Hast): string {
  const head = find(table, isTag("th"))
  if (!/total/i.test(textOf(head[head.length - 1] ?? { type: "text", value: "" }))) return ""
  let best = -Infinity
  let leaders: Hast[] = []
  for (const row of find(table, isTag("tr"))) {
    const cells = find(row, isTag("td"))
    const score = cells.length ? parseFloat(textOf(cells[cells.length - 1])) : NaN
    if (score > best) [best, leaders] = [score, [row]]
    else if (score === best) leaders.push(row)
  }
  if (leaders.length !== 1) return "" // a tie has no leader
  addClass(leaders[0], "lab-lead")
  return textOf(find(leaders[0], isTag("td"))[0]).trim()
}

// "text 📅 2026-12-19" -> date column + text + "Overdue"
function formatTask(li: Hast, today: string) {
  let due = ""
  const strip = (n: Hast) => {
    for (const c of n.children ?? []) {
      if (c.tagName === "ul" || c.tagName === "ol") continue
      if (c.value !== undefined) {
        due ||= c.value.match(/📅\uFE0F?\s*(\d{4}-\d{2}-\d{2})/u)?.[1] ?? ""
        c.value = c.value.replace(/\s*(📅|✅|⏳|🛫|➕)\uFE0F?\s*\d{4}-\d{2}-\d{2}/gu, "")
      } else strip(c)
    }
  }
  strip(li)
  const box = find(li, isTag("input"))[0]
  if (!due || !box) return
  const late = !box.properties?.checked && due < today
  const when = el("span", late ? "lab-when lab-late" : "lab-when", [
    { type: "text", value: shortDate(due) + (late ? " · overdue" : "") },
  ])
  const nested = (li.children ?? []).findIndex((c) => c.tagName === "ul" || c.tagName === "ol")
  li.children!.splice(nested < 0 ? li.children!.length : nested, 0, { type: "text", value: " " }, when)
}

const startsWithTitle = (root: Hast) => {
  const first = root.children?.find((n) => n.type === "element")
  return first !== undefined && headingLevel(first) === 1
}

// Note body -> one card per "##" section, options as sub-cards. Works on a copy: Quartz reuses the tree.
function cards(tree: any, today: string): any {
  const root = structuredClone(tree) as Hast
  const nodes = root.children ?? []
  if (startsWithTitle(root)) nodes.splice(nodes.findIndex((n) => n.type === "element"), 1) // it is in the masthead
  find(root, (n) => n.tagName === "li" && n.properties?.dataTask !== undefined).forEach((li) => {
    formatTask(li, today)
    find(li, (n) => n.tagName === "li" && n.properties?.dataTask !== undefined).forEach((s) => formatTask(s, today))
  })
  const leader = find(root, isTag("table")).map(markLeader).find(Boolean)?.toLowerCase()
  root.children = groupByHeading(nodes, 2, (group, headed) => {
    if (headed && /^options$/i.test(textOf(group[0]).trim())) {
      const parts = groupByHeading(group.slice(1), 3, (g, isOption) => {
        if (!isOption) return g
        const card = el("div", "lab-option", g)
        const name = textOf(g[0]).trim().toLowerCase()
        if (leader && (name.startsWith(leader) || leader.startsWith(name))) addClass(card, "lab-leading")
        return [card]
      })
      const isOption = (n: Hast) => [n.properties?.className ?? []].flat().includes("lab-option")
      group = [group[0], ...parts.filter((n) => !isOption(n)), el("div", "lab-options", parts.filter(isOption))]
    }
    if (headed && !group.slice(1).some((n) => n.type === "element"))
      group.push(el("p", "lab-empty", [{ type: "text", value: "Nothing here yet." }]))
    return [el("section", "lab-card", group)]
  })
  return root
}

// ---------------------------------------------------------------- pieces
const Card = ({ title, id, more, children }: { title: string; id: string; more?: any; children: ComponentChildren }) => (
  <section class="lab-card" aria-labelledby={id}>
    <div class="lab-card-head">
      <h2 id={id}>{title}</h2>
      {more}
    </div>
    {children}
  </section>
)

type MapProps = { items: Analysis[]; url: (p: string) => string; detail?: boolean; withProject?: boolean }
const TransitMap = ({ items, url, detail, withProject }: MapProps) => (
  <div class="lab-map">
    <div class="lab-map-head" aria-hidden="true">
      {STAGES.map((s) => (
        <span>{s}</span>
      ))}
    </div>
    <ul>
      {items.map((a) => (
        <li class={a.stage === 3 ? "lab-row lab-arrived" : "lab-row"} style={`${lineColor(a)}; --stage: ${a.stage}`}>
          <div class="lab-row-name">
            <a href={url(a.path)}>{a.title}</a>
            <span class="lab-sr">, stage: {STAGES[a.stage]}</span>
            {withProject && a.project && <small>{projectName(a.project)}</small>}
            {detail && (
              <small>
                {[a.created && `Started ${shortDate(a.created)}`, a.open && plural(a.open, "open task")]
                  .filter(Boolean)
                  .join(" · ")}
                {a.overdue > 0 && <b class="lab-late"> · {a.overdue} overdue</b>}
              </small>
            )}
          </div>
          <div class="lab-track" aria-hidden="true">
            <i class="lab-ridden" />
            <i class="lab-ahead" />
            <i class="lab-stop" />
          </div>
        </li>
      ))}
    </ul>
  </div>
)

const TaskList = ({ items, url }: { items: Task[]; url: (p: string) => string }) => {
  const { today, analyses, titles } = lab()
  return (
    <ul class="lab-tasks">
      {items.map((t) => {
        const late = !t.done && t.due !== "" && t.due < today
        const date = t.done ? t.doneOn || t.due : t.due
        return (
          <li class={late ? "lab-overdue" : undefined} style={lineColor(analyses.find((a) => a.path === t.note))}>
            <span class="lab-when">
              {date ? <time datetime={date}>{shortDate(date)}</time> : "No date"}
              {late && <small>Overdue</small>}
            </span>
            <span class="lab-dot" aria-hidden="true" />
            <span>
              {t.text}
              <a href={url(t.note)}>{titles[t.note]}</a>
            </span>
          </li>
        )
      })}
    </ul>
  )
}

const Home = ({ url }: { url: (p: string) => string }) => {
  const { analyses, open, latest } = lab()
  const items = [...analyses.filter((a) => a.stage < 3), ...analyses.filter((a) => a.stage === 3).slice(0, 3)]
  const dated = open.filter((t) => t.due)
  return (
    <>
      <Card
        title="In progress"
        id="in-progress"
        more={<p>Each analysis is a line. The big stop is where it is now.</p>}
      >
        {items.length ? (
          <TransitMap items={items} url={url} withProject />
        ) : (
          <p class="lab-empty">No analyses yet. Ask Claude to start one.</p>
        )}
      </Card>
      <div class="lab-split">
        <Card title="Due" id="due" more={<a href="/tasks">All plans &amp; tasks ({open.length})</a>}>
          {dated.length ? <TaskList items={dated.slice(0, 8)} url={url} /> : <p class="lab-empty">Nothing has a due date.</p>}
        </Card>
        {latest && (
          <section class="lab-decision" aria-labelledby="latest">
            <h2 id="latest">Latest decision</h2>
            <p>
              <b>{latest.title}.</b> {latest.decision}
            </p>
            <a href={url(latest.path)}>Read the note</a>
          </section>
        )}
      </div>
    </>
  )
}

const Tasks = ({ url }: { url: (p: string) => string }) => {
  const { today, open, done } = lab()
  const inDays = (t: Task) => (t.due ? dayNumber(t.due) - dayNumber(today) : Infinity)
  const groups: [string, Task[]][] = [
    ["Overdue", open.filter((t) => inDays(t) < 0)],
    ["Next 7 days", open.filter((t) => inDays(t) >= 0 && inDays(t) <= 7)],
    ["Later", open.filter((t) => inDays(t) > 7 && t.due)],
    ["No date", open.filter((t) => !t.due)],
  ]
  return (
    <>
      {open.length === 0 && <p class="lab-card lab-empty">No open tasks.</p>}
      {groups
        .filter(([, items]) => items.length)
        .map(([title, items]) => (
          <Card title={title} id={title.toLowerCase().replace(/ /g, "-")}>
            <TaskList items={items} url={url} />
          </Card>
        ))}
      {done.length > 0 && (
        <details class="lab-card">
          <summary>Done ({done.length})</summary>
          <TaskList items={done} url={url} />
        </details>
      )}
    </>
  )
}

// one card per project, then the analyses that have none
const Analyses = ({ url }: { url: (p: string) => string }) => {
  const { analyses, projects } = lab()
  const groups = projects
    .map((p) => ({ title: p.name, path: p.path, items: analyses.filter((a) => a.project === p.path) }))
    .concat({ title: projects.length ? "No project" : "All analyses", path: "", items: analyses.filter((a) => !a.project) })
    .filter((g) => g.items.length)
  if (!groups.length) return <p class="lab-card lab-empty">No analyses yet. Ask Claude to start one.</p>
  return (
    <>
      {groups.map((g, n) => (
        <Card title={g.title} id={`group-${n}`} more={g.path && <a href={url(g.path)}>Open project</a>}>
          <TransitMap items={g.items} url={url} detail />
        </Card>
      ))}
    </>
  )
}

const Projects = ({ url }: { url: (p: string) => string }) => {
  const { analyses, projects, projectOf, open, today } = lab()
  if (!projects.length)
    return <p class="lab-card lab-empty">No projects yet. Ask Claude to create one, or to put an analysis in a project.</p>
  return (
    <ul class="lab-projects">
      {projects.map((p) => {
        const items = analyses.filter((a) => a.project === p.path)
        const active = items.filter((a) => a.stage < 3).length
        const tasks = open.filter((t) => t.note === p.path || projectOf[t.note] === p.path)
        const late = tasks.filter((t) => t.due && t.due < today).length
        return (
          <li class="lab-card">
            <h2>
              <a href={url(p.path)}>{p.name}</a>
            </h2>
            {p.about && <p>{p.about}</p>}
            <p class="lab-counts">
              {items.length ? `${items.length === 1 ? "1 analysis" : `${items.length} analyses`}, ${active} in progress` : "No analyses yet"}
              {tasks.length > 0 && ` · ${plural(tasks.length, "open task")}`}
              {late > 0 && <b class="lab-late"> · {late} overdue</b>}
            </p>
            {items.length > 0 && (
              <ul>
                {items.slice(0, 5).map((a) => (
                  <li style={lineColor(a)}>
                    <span class="lab-dot" aria-hidden="true" />
                    <a href={url(a.path)}>{a.title}</a>
                    <small>{STAGES[a.stage]}</small>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ul>
  )
}

const ProjectPage = ({ project, url }: { project: Project; url: (p: string) => string }) => {
  const { analyses, projectOf, open, titles } = lab()
  const items = analyses.filter((a) => a.project === project.path)
  const tasks = open.filter((t) => t.note === project.path || projectOf[t.note] === project.path)
  const notes = Object.keys(projectOf).filter((p) => projectOf[p] === project.path && !p.startsWith("Analyses/"))
  return (
    <>
      <Card title="Analyses" id="analyses">
        {items.length ? (
          <TransitMap items={items} url={url} detail />
        ) : (
          <p class="lab-empty">No analyses in this project yet.</p>
        )}
      </Card>
      {tasks.length > 0 && (
        <Card title="Tasks" id="tasks">
          <TaskList items={tasks} url={url} />
        </Card>
      )}
      {notes.length > 0 && (
        <Card title="Notes" id="notes">
          <ul class="lab-links">
            {notes.map((p) => (
              <li>
                <a href={url(p)}>{titles[p]}</a>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}

const LabNotes = ({ url }: { url: (p: string) => string }) => {
  const paths = Object.keys(lab().titles).filter((p) => !/^(Analyses|Projects)\//.test(p) && p !== "Lab/index.md")
  const list = (items: string[]) => (
    <ul class="lab-links">
      {items.map((p) => (
        <li>
          <a href={url(p)}>{lab().titles[p]}</a>
        </li>
      ))}
    </ul>
  )
  const about = paths.filter((p) => p.startsWith("Lab/"))
  const other = paths.filter((p) => !p.startsWith("Lab/"))
  return (
    <>
      {about.length > 0 && (
        <Card title="About the lab" id="about">
          {list(about)}
        </Card>
      )}
      {other.length > 0 && (
        <Card title="Other notes" id="other">
          {list(other)}
        </Card>
      )}
    </>
  )
}

const StageLine = ({ stage }: { stage: number }) => (
  <ol class="lab-stages" aria-label="Stage">
    {STAGES.map((s, n) => (
      <li class={n < stage ? "passed" : n > stage ? "ahead" : "now"} aria-current={n === stage ? "step" : undefined}>
        <i aria-hidden="true" />
        {n === stage ? `${s} · now` : s}
      </li>
    ))}
  </ol>
)

// ---------------------------------------------------------------- the page
export const DefaultFrame: PageFrame = {
  name: "default",
  render({ componentData, header, beforeBody, pageBody: Content, afterBody, left, right }: PageFrameProps) {
    const { fileData, allFiles, cfg } = componentData
    const data = lab()
    const slug = (fileData.slug ?? "") as string
    const slugs = new Map(allFiles.map((f) => [f.relativePath as string, f.slug as string]))
    const url = (path: string) => "/" + (slugs.get(path) ?? "").replace(/(^|\/)index$/, "$1")
    const path = (fileData.relativePath ?? "") as string
    const analysis = data.analyses.find((a) => a.path === path)
    const project = data.projects.find((p) => p.path === path)
    const title = project?.name ?? data.titles[path] ?? fileData.frontmatter?.title ?? "Analysis Lab"
    const host = (cfg.baseUrl ?? "").split("/")[0]

    const generated: Record<string, any> = {
      index: <Home url={url} />,
      tasks: <Tasks url={url} />,
      "analyses/index": <Analyses url={url} />,
      "projects/index": <Projects url={url} />,
      "lab/index": <LabNotes url={url} />,
    }
    const own = project ? (
      <>
        {project.written && <Content {...componentData} tree={cards(componentData.tree, data.today)} />}
        <ProjectPage project={project} url={url} />
      </>
    ) : (
      generated[slug]
    )
    const isNote = !own && slug !== "404" && !slug.startsWith("tags/")
    const body = isNote ? { ...componentData, tree: cards(componentData.tree, data.today) } : componentData

    return (
      <>
        <a class="lab-skip" href="#lab-main" data-router-ignore>
          Skip to content
        </a>
        <header class="lab-bar">
          <a class="lab-brand" href="/">
            <span aria-hidden="true" />
            Analysis Lab
          </a>
          <nav aria-label="Main">
            {NAV.map((n) => (
              <a href={n.href} aria-current={n.match.test(slug) ? "page" : undefined}>
                {n.label}
              </a>
            ))}
          </nav>
          <div class="lab-tools">
            {header.map((C) => (
              <C {...componentData} />
            ))}
          </div>
        </header>

        {slug === "index" ? (
          <h1 class="lab-sr">Analysis Lab</h1>
        ) : (
          <div class="lab-masthead" style={lineColor(analysis)}>
            <div class="popover-hint">
              {analysis && (
                <p class="lab-crumb">
                  <a href="/analyses/">Analyses</a>
                  {analysis.project && (
                    <>
                      {" · "}
                      <a href={url(analysis.project)}>{projectName(analysis.project)}</a>
                    </>
                  )}
                  {analysis.created && ` · started ${longDate(analysis.created)}`}
                  {analysis.open > 0 && ` · ${plural(analysis.open, "open task")}`}
                  {analysis.grist && (
                    <>
                      {" · "}
                      <a href={analysis.grist}>Scores in Grist</a>
                    </>
                  )}
                </p>
              )}
              {project && (
                <p class="lab-crumb">
                  <a href="/projects/">Projects</a>
                </p>
              )}
              <h1 class={analysis ? "lab-title lab-lined" : "lab-title"}>{title}</h1>
              {analysis && <StageLine stage={analysis.stage} />}
              {beforeBody.map((C) => (
                <C {...componentData} />
              ))}
            </div>
          </div>
        )}

        <div class={isNote ? "lab-page lab-with-aside" : "lab-page"}>
          {isNote && (
            <aside class={startsWithTitle(componentData.tree as Hast) ? "lab-aside lab-titled" : "lab-aside"}>
              {[...left, ...right].map((C) => (
                <C {...componentData} />
              ))}
            </aside>
          )}
          <main class="center" id="lab-main">
            {own ?? <Content {...body} />}
            {isNote && afterBody.map((C) => <C {...componentData} />)}
          </main>
        </div>

        <footer class="lab-foot">
          <a href={`http://${host}:8384/`}>Sync status</a>
          <a href={`http://${host}:9999/`}>Logs</a>
          <a href="/auth/logout" data-router-ignore data-no-prefetch>
            Sign out
          </a>
          <span>Built with Quartz</span>
        </footer>
      </>
    )
  },
}
