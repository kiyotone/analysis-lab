// The lab's app frame. site/Dockerfile copies this over Quartz's quartz/components/frames/DefaultFrame.tsx, so every
// page uses it: a bar with two tabs (Home, Projects), and inside a project a side menu that stays while you move
// between its intro, plan, diagrams, features, analyses and notes. Colours and sizes: custom.scss.
// Behind it all is the sky (sky.js), which reads from #lab-page what the page is about. The page's mode decides how much
// of the sky shows: "home" and "focus" (a project or feature, its plan) beside the page, "sky" (Projects) nearly all of
// it, "read" (notes, diagrams) only a faint backdrop.
// Data comes from gen-pages.mjs through the JSON file named in LAB_DATA.
import { readFileSync } from "node:fs"
import type { ComponentChildren } from "preact"
import { PageFrame, PageFrameProps } from "./types"

type Task = { text: string; done: boolean; note: string; due: string; doneOn: string }
type Project = {
  path: string
  base: string
  name: string
  about: string
  written: boolean
  kind: "project" | "unsorted" | "lab"
  line: number | "none"
  diagrams: number
}
// a part of a project, with the same three views: intro, plan, diagrams
type Feature = {
  path: string
  base: string
  name: string
  about: string
  written: boolean
  project: string
  status: 0 | 1 | 2
  diagrams: number
}
type Analysis = {
  path: string
  title: string
  project: string
  feature: string
  created: string
  decided: string
  decision: string
  editedDay: string
  stage: number
  grist: string
}
type LabData = {
  today: string
  projects: Project[]
  analyses: Analysis[]
  projectOf: Record<string, string>
  featureOf: Record<string, string>
  features: Feature[]
  titles: Record<string, string>
  open: Task[]
  done: Task[]
}
type Url = (path: string) => string
type Mode = "home" | "sky" | "focus" | "read"

const SHAPES = ["Galaxies", "Stages", "Timeline", "Brain", "Planet"]
// before the first paint: the app layout needs the sky; sky.js takes the class away if WebGL fails after all
const START = `document.documentElement.classList.add("lab-js",...(window.WebGL2RenderingContext?["lab-sky-on"]:[]));document.documentElement.setAttribute("saved-theme","dark")`

const STAGES = ["Framing", "Options", "Decided", "Done"]
const STATUS = ["Planned", "Building", "Done"]

let cache: LabData | undefined
const lab = (): LabData =>
  (cache ??= JSON.parse(readFileSync(process.env.LAB_DATA ?? "/tmp/work/lab.json", "utf8")))
const projectAt = (path: string) => lab().projects.find((p) => p.path === path)
const projectOfNote = (path: string) => projectAt(path) ?? projectAt(lab().projectOf[path] ?? "")
const featureAt = (path: string) => lab().features.find((f) => f.path === path)
const color = (p?: Project) => `--line: var(--line-${p?.line ?? "none"})`

// ---------------------------------------------------------------- dates
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")
const dayNumber = (iso: string) => Date.parse(iso + "T00:00:00Z") / 864e5
const daysFromToday = (iso: string) => dayNumber(iso) - dayNumber(lab().today)
const longDate = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}
// the year only matters when the date is far from today
const shortDate = (iso: string) => (Math.abs(daysFromToday(iso)) > 180 ? longDate(iso) : longDate(iso).slice(0, -5))
const ago = (iso: string) => {
  const days = -daysFromToday(iso)
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? `${days} days ago` : shortDate(iso)
}
const plural = (n: number, word: string, many = word + "s") => `${n} ${n === 1 ? word : many}`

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

// a list item with its own checkbox, also inside the <p> that lists with blank lines get
const isTask = (n: Hast) =>
  n.tagName === "li" &&
  (n.children ?? []).some((c) => isTag("input")(c) || (c.tagName === "p" && (c.children ?? []).some(isTag("input"))))

const startsWithTitle = (root: Hast) => {
  const first = root.children?.find((n) => n.type === "element")
  return first !== undefined && headingLevel(first) === 1
}

// Note body -> one card per "##" section, options as sub-cards. Works on a copy: Quartz reuses the tree.
function cards(tree: any, today: string): any {
  const root = structuredClone(tree) as Hast
  const nodes = root.children ?? []
  if (startsWithTitle(root)) nodes.splice(nodes.findIndex((n) => n.type === "element"), 1) // it is in the masthead
  find(root, isTask).forEach((li) => {
    formatTask(li, today)
    find(li, isTask).forEach((s) => formatTask(s, today))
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

// four stops; the line is solid up to the current one
const Track = ({ stage }: { stage: number }) => (
  <span class="lab-track" style={`--stage: ${stage}`} aria-hidden="true">
    <i class="lab-ridden" />
    <i class="lab-stop" />
  </span>
)

type ListProps = { items: Analysis[]; url: Url; withProject?: boolean; withFeature?: boolean }
const AnalysisList = ({ items, url, withProject, withFeature }: ListProps) => (
  <ul class="lab-list">
    {items.map((a) => {
      const project = projectAt(a.project)
      return (
        <li style={color(project)}>
          <a class="lab-item" href={url(a.path)}>
            <span class="lab-item-name">
              {a.title}
              {withProject && <small>{[project?.name, featureAt(a.feature)?.name].filter(Boolean).join(" · ")}</small>}
              {withFeature && a.feature && <small>{featureAt(a.feature)?.name}</small>}
            </span>
            <span class="lab-item-stage">
              <Track stage={a.stage} />
              {STAGES[a.stage]}
            </span>
            <time datetime={a.editedDay}>{ago(a.editedDay)}</time>
          </a>
        </li>
      )
    })}
  </ul>
)

const TaskList = ({ items, url }: { items: Task[]; url: Url }) => {
  const { today, titles } = lab()
  return (
    <ul class="lab-tasks">
      {items.map((t) => {
        const late = !t.done && t.due !== "" && t.due < today
        const date = t.done ? t.doneOn || t.due : t.due
        return (
          <li class={late ? "lab-overdue" : undefined} style={color(projectOfNote(t.note))}>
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

// how far a feature is: an empty, half or full circle
const Status = ({ status, label }: { status: number; label?: boolean }) => (
  <span class="lab-status">
    <i class={`lab-status-${status}`} aria-hidden="true" />
    <span class={label ? undefined : "lab-sr"}>{STATUS[status]}</span>
  </span>
)

type PlanProps = { open: Task[]; done: Task[]; url: Url; features?: Feature[] }
const Plan = ({ open, done, url, features = [] }: PlanProps) => {
  const inDays = (t: Task) => (t.due ? daysFromToday(t.due) : Infinity)
  const featureOfTask = (t: Task) => featureAt(t.note)?.path ?? lab().featureOf[t.note] ?? ""
  const byFeature: [string, Task[]][] = [
    ...features.map((f): [string, Task[]] => [f.name, open.filter((t) => featureOfTask(t) === f.path)]),
    ["General", open.filter((t) => !featureOfTask(t))],
  ]
  const byDate: [string, Task[]][] = [
    ["Overdue", open.filter((t) => inDays(t) < 0)],
    ["Next 7 days", open.filter((t) => inDays(t) >= 0 && inDays(t) <= 7)],
    ["Later", open.filter((t) => inDays(t) > 7 && t.due)],
    ["No date", open.filter((t) => !t.due)],
  ]
  const groups = features.length ? byFeature : byDate
  return (
    <>
      {open.length === 0 && <p class="lab-card lab-empty">No open tasks.</p>}
      {groups
        .filter(([, items]) => items.length)
        .map(([title, items], n) => (
          <Card title={title} id={`tasks-${n}`}>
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

// ---------------------------------------------------------------- the two tabs
const Home = ({ url }: { url: Url }) => {
  const { analyses, open } = lab()
  const dated = open.filter((t) => t.due)
  return (
    <div class="lab-home">
      <Card title="Most recent" id="recent">
        {analyses.length ? (
          <AnalysisList items={analyses.slice(0, 8)} url={url} withProject />
        ) : (
          <p class="lab-empty">Nothing yet. Tell Claude: “In my lab, create a project and analyse …”</p>
        )}
      </Card>
      <Card title="Due" id="due" more={open.length > 0 && <a href="/tasks">All tasks ({open.length})</a>}>
        {dated.length ? <TaskList items={dated.slice(0, 6)} url={url} /> : <p class="lab-empty">Nothing has a due date.</p>}
      </Card>
    </div>
  )
}

const Projects = ({ url }: { url: Url }) => {
  const { analyses, projects, projectOf, features, open, today } = lab()
  if (!projects.some((p) => p.kind === "project") && !analyses.length)
    return <p class="lab-card lab-empty">No projects yet. Tell Claude: “In my lab, create a project …”</p>
  return (
    <ul class="lab-tiles">
      {projects.map((p) => {
        const items = analyses.filter((a) => a.project === p.path)
        const parts = features.filter((f) => f.project === p.path)
        const late = open.filter((t) => (t.note === p.path || projectOf[t.note] === p.path) && t.due && t.due < today).length
        const notes = Object.values(projectOf).filter((path) => path === p.path).length
        return (
          <li style={color(p)}>
            <a class={p.kind === "project" ? "lab-tile" : "lab-tile lab-tile-quiet"} href={url(p.path)}>
              <strong>{p.name}</strong>
              {p.about && <span>{p.about}</span>}
              <small>
                {items.length ? plural(items.length, "analysis", "analyses") : notes ? plural(notes, "note") : "Empty"}
                {parts.length > 0 && ` · ${parts.filter((f) => f.status === 2).length} of ${plural(parts.length, "feature")} done`}
                {late > 0 && <b class="lab-late">{late} overdue</b>}
              </small>
            </a>
          </li>
        )
      })}
    </ul>
  )
}

// ---------------------------------------------------------------- inside a project
const partsOf = (p: Project | Feature) => {
  const { analyses, projectOf, featureOf, features, open, done, titles } = lab()
  const isFeature = "project" in p
  const owner = isFeature ? featureOf : projectOf
  const mine = (path: string) => path === p.path || owner[path] === p.path
  return {
    features: isFeature ? [] : features.filter((f) => f.project === p.path),
    analyses: analyses.filter((a) => (isFeature ? a.feature : a.project) === p.path),
    open: open.filter((t) => mine(t.note)),
    done: done.filter((t) => mine(t.note)),
    notes: Object.keys(owner).filter((path) => owner[path] === p.path && !path.startsWith("Analyses/") && !featureAt(path)),
    titles,
  }
}

// the page's three views, for a project (in the side menu) and for a feature (above its content)
const viewsOf = (p: Project | Feature): { to: string; label: string; count?: number }[] => [
  { to: p.path, label: "Intro" },
  { to: `${p.base}/plan.md`, label: "Plan", count: partsOf(p).open.length },
  { to: `${p.base}/diagrams.md`, label: "Diagrams", count: p.diagrams },
]

type SideProps = { project: Project; feature?: Feature; path: string; url: Url }
const Side = ({ project, feature, path, url }: SideProps) => {
  const { analyses, features, notes, titles } = partsOf(project)
  const general = analyses.filter((a) => !a.feature)
  type ItemProps = { to: string; children: ComponentChildren; count?: number; current?: boolean; below?: any }
  const Item = ({ to, children, count, current, below }: ItemProps) => (
    <li>
      <a href={url(to)} aria-current={current || to === path ? "page" : undefined}>
        <span>{children}</span>
        {count ? <small>{count}</small> : null}
      </a>
      {below}
    </li>
  )
  return (
    <nav class="lab-side" aria-label={project.name}>
      <a class="lab-side-name" href={url(project.path)}>
        {project.name}
      </a>
      <ul class="lab-side-main">
        {viewsOf(project).map((v) => (
          <Item to={v.to} count={v.count}>
            {v.label}
          </Item>
        ))}
      </ul>
      {features.length > 0 && (
        <>
          <h2>Features</h2>
          <ul>
            {features.map((f) => {
              const inside = analyses.filter((a) => a.feature === f.path)
              const open = f.path === feature?.path
              return (
                <Item
                  to={f.path}
                  current={open && !inside.some((a) => a.path === path)}
                  below={
                    open &&
                    inside.length > 0 && (
                      <ul>
                        {inside.map((a) => (
                          <Item to={a.path}>{a.title}</Item>
                        ))}
                      </ul>
                    )
                  }
                >
                  <Status status={f.status} />
                  {f.name}
                </Item>
              )
            })}
          </ul>
        </>
      )}
      {general.length > 0 && (
        <>
          <h2>{features.length ? "General" : "Analyses"}</h2>
          <ul>
            {general.map((a) => (
              <Item to={a.path}>{a.title}</Item>
            ))}
          </ul>
        </>
      )}
      {notes.length > 0 && (
        <>
          <h2>Notes</h2>
          <ul>
            {notes.map((n) => (
              <Item to={n}>{titles[n]}</Item>
            ))}
          </ul>
        </>
      )}
    </nav>
  )
}

const FeatureList = ({ features, url }: { features: Feature[]; url: Url }) => {
  const done = features.filter((f) => f.status === 2).length
  return (
    <Card title="Features" id="features" more={<p>{`${done} of ${features.length} done`}</p>}>
      <ul class="lab-features">
        {features.map((f) => {
          const { analyses, open } = partsOf(f)
          const facts = [
            analyses.length && plural(analyses.length, "analysis", "analyses"),
            open.length && plural(open.length, "open task"),
          ]
          return (
            <li>
              <a href={url(f.path)}>
                <Status status={f.status} label />
                <span>
                  <strong>{f.name}</strong>
                  {f.about && <span>{f.about}</span>}
                </span>
                <small>{facts.filter(Boolean).join(" · ")}</small>
              </a>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

const Overview = ({ of: project, url, intro }: { of: Project | Feature; url: Url; intro: any }) => {
  const { analyses, features, open, notes, titles } = partsOf(project)
  const isFeature = "project" in project
  const where = isFeature ? `${projectAt(project.project)?.name}, feature ${project.name}` : project.name
  const decided = analyses.filter((a) => a.stage >= 2 && a.decision)
  return (
    <>
      {intro}
      {!project.written && project.about && <p class="lab-lead-text">{project.about}</p>}
      {!project.written && !project.about && (
        <p class="lab-card lab-empty">
          No intro yet. Tell Claude: “In my lab, write an intro for {where}: what it is, its goal and its state.”
        </p>
      )}
      {features.length > 0 && <FeatureList features={features} url={url} />}
      {(analyses.length > 0 || isFeature || project.kind === "project") && (
        <Card title="Analyses" id="analyses">
          {analyses.length ? (
            <AnalysisList items={analyses} url={url} withFeature={!isFeature} />
          ) : (
            <p class="lab-empty">
              None yet. Tell Claude: “In my lab, under {where}, analyse …”
            </p>
          )}
        </Card>
      )}
      {open.length > 0 && (
        <Card title="Next up" id="next" more={<a href={url(`${project.base}/plan.md`)}>Full plan ({open.length})</a>}>
          <TaskList items={open.slice(0, 5)} url={url} />
        </Card>
      )}
      {decided.length > 0 && (
        <Card title="Decisions" id="decisions">
          <ul class="lab-decisions">
            {decided.map((a) => (
              <li>
                <a href={url(a.path)}>{a.title}</a>
                {a.decided && <time datetime={a.decided}>{shortDate(a.decided)}</time>}
                <p>{a.decision}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {notes.length > 0 && (
        <Card title="Notes" id="notes">
          <ul class="lab-links">
            {notes.map((n) => (
              <li>
                <a href={url(n)}>{titles[n]}</a>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  )
}

// ---------------------------------------------------------------- the page
// sky.js fills in the results and lights the matching stars
const Search = () => (
  <form class="lab-search" role="search">
    <input
      id="lab-q"
      type="search"
      placeholder="Search notes"
      aria-label="Search notes"
      autocomplete="off"
      spellcheck={false}
      role="combobox"
      aria-expanded="false"
      aria-controls="lab-results"
      aria-autocomplete="list"
    />
    <kbd aria-hidden="true">/</kbd>
    <ul id="lab-results" role="listbox" aria-label="Notes found" hidden />
  </form>
)

const Shapes = () => (
  <div class="lab-shapes" role="group" aria-label="Shape of the sky">
    {SHAPES.map((name, n) => (
      <button type="button" data-shape={name.toLowerCase()} aria-pressed={n === 0 ? "true" : "false"}>
        {name}
      </button>
    ))}
  </div>
)

const Tabs = ({ slug }: { slug: string }) => {
  const home = slug === "index" || slug === "tasks"
  return (
    <nav class="lab-tabs" aria-label="Main">
      <a href="/" aria-current={home ? "page" : undefined}>
        Home
      </a>
      <a href="/projects/" aria-current={home || slug === "404" ? undefined : "page"}>
        Projects
      </a>
    </nav>
  )
}

export const DefaultFrame: PageFrame = {
  name: "default",
  render({ componentData, header, beforeBody, pageBody: Content, afterBody, left, right }: PageFrameProps) {
    const { fileData, allFiles, cfg } = componentData
    const data = lab()
    const slug = (fileData.slug ?? "") as string
    const path = (fileData.relativePath ?? "") as string
    const slugs = new Map(allFiles.map((f) => [f.relativePath as string, f.slug as string]))
    const url: Url = (to) => "/" + (slugs.get(to) ?? "").replace(/(^|\/)index$/, "$1")
    const host = (cfg.baseUrl ?? "").split("/")[0]

    // a project or feature whose plan or diagrams page this is
    const view = [...data.projects, ...data.features].find(
      (p) => path === `${p.base}/plan.md` || path === `${p.base}/diagrams.md`,
    )
    const feature =
      view && "project" in view ? view : view ? undefined : (featureAt(path) ?? featureAt(data.featureOf[path] ?? ""))
    const project = feature ? projectAt(feature.project) : ((view as Project | undefined) ?? projectOfNote(path))
    const scope = view ?? (feature?.path === path ? feature : project?.path === path ? project : undefined)
    const analysis = data.analyses.find((a) => a.path === path)
    const isPlan = view !== undefined && path === `${view.base}/plan.md` && !data.titles[path]
    const isDiagrams = view !== undefined && !isPlan && !data.titles[path]
    const isOverview = scope !== undefined && scope.path === path
    const isNote = project !== undefined && !isOverview && !isPlan
    const featurePage = feature !== undefined && scope === feature
    const title = featurePage || isOverview
      ? scope!.name
      : isPlan
        ? "Plan"
        : isDiagrams
          ? "Diagrams"
          : (data.titles[path] ?? fileData.frontmatter?.title ?? "Analysis Lab")
    const body = (
      <Content {...componentData} tree={slug === "404" ? componentData.tree : cards(componentData.tree, data.today)} />
    )

    const isProjects = slug === "projects/index" || slug === "analyses/index"
    const mode: Mode = isProjects ? "sky" : isOverview || isPlan ? "focus" : project ? "read" : "home"

    let content: any = body
    if (slug === "index") content = <Home url={url} />
    else if (slug === "tasks") content = <Plan open={data.open} done={data.done} url={url} />
    else if (isProjects) content = <Projects url={url} />
    else if (isOverview) content = <Overview of={scope!} url={url} intro={scope!.written && body} />
    else if (isPlan) content = <Plan {...partsOf(scope!)} url={url} />
    else if (isDiagrams && !scope!.diagrams)
      content = <p class="lab-card lab-empty">No diagrams yet. They appear here as soon as a note has one.</p>

    return (
      <>
        <script dangerouslySetInnerHTML={{ __html: START }} />
        <div id="lab-page" data-mode={mode} data-project={project?.path} data-feature={feature?.path} data-note={path} hidden />
        <a class="lab-skip" href="#lab-main" data-router-ignore>
          Skip to content
        </a>
        <header class="lab-bar">
          <a class="lab-brand" href="/">
            <span aria-hidden="true" />
            Analysis Lab
          </a>
          <Tabs slug={slug} />
          <div class="lab-tools">
            <Search />
            {header.map((C) => (
              <C {...componentData} />
            ))}
            <details class="lab-menu">
              <summary aria-label="Menu">
                <span aria-hidden="true" />
              </summary>
              <div>
                <a href={`http://${host}:8384/`}>Sync status</a>
                <a href={`http://${host}:9999/`}>Logs</a>
                <a href="/auth/logout" data-router-ignore data-no-prefetch>
                  Sign out
                </a>
              </div>
            </details>
          </div>
        </header>

        <div class={`lab-app lab-${mode}${project ? " lab-in-project" : ""}`} style={color(project)}>
          {project && <Side project={project} feature={feature} path={path} url={url} />}
          <main class="center" id="lab-main">
            <div class="lab-head popover-hint">
              {featurePage && project && (
                <p class="lab-crumb">
                  <a href={url(project.path)}>{project.name}</a>
                  {" · feature"}
                </p>
              )}
              {analysis && project && (
                <p class="lab-crumb">
                  <a href={url(project.path)}>{project.name}</a>
                  {feature && (
                    <>
                      {" · "}
                      <a href={url(feature.path)}>{feature.name}</a>
                    </>
                  )}
                  {analysis.created && ` · started ${shortDate(analysis.created)}`}
                  {analysis.grist && (
                    <>
                      {" · "}
                      <a href={analysis.grist}>Scores in Grist</a>
                    </>
                  )}
                </p>
              )}
              <h1 class={slug === "index" ? "lab-sr" : isOverview && !feature ? "lab-title-again" : undefined}>
                {slug === "index" ? "Home" : title}
              </h1>
              {featurePage && (
                <nav class="lab-views" aria-label={feature.name}>
                  <Status status={feature.status} label />
                  {viewsOf(feature).map((v) => (
                    <a href={url(v.to)} aria-current={v.to === path ? "page" : undefined}>
                      {v.label}
                      {v.count ? <small>{v.count}</small> : null}
                    </a>
                  ))}
                </nav>
              )}
              {analysis && <StageLine stage={analysis.stage} />}
              {(isNote || isOverview) && beforeBody.map((C) => <C {...componentData} />)}
            </div>
            {content}
            {isNote && afterBody.map((C) => <C {...componentData} />)}
          </main>
          {isNote && (
            <aside class={startsWithTitle(componentData.tree as Hast) ? "lab-aside lab-titled" : "lab-aside"}>
              {[...left, ...right].map((C) => (
                <C {...componentData} />
              ))}
            </aside>
          )}
          {mode === "sky" && <Shapes />}
        </div>
        <script type="module" src="/static/sky.js" />
      </>
    )
  },
}
