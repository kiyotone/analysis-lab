// The sky behind the lab: every note is a star, every project a galaxy with its features along the arms.
// Served as /static/sky.js and loaded once by LabFrame.tsx. It lives outside <body>, so it keeps running while Quartz
// swaps pages, and flies to whatever the page is about: <div id="lab-page" data-mode data-project data-feature data-note>.
// Data: /sky.json (projects, features, stages; gen-pages.mjs) and /static/contentIndex.json (addresses, links, text; Quartz).
// It also runs the search field, which lights the matching stars. Without WebGL 2 the pages work as plain pages.

const TAU = Math.PI * 2
const DAY = 864e5
const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
const lerp = (a, b, t) => a + (b - a) * t
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches
const root = document.documentElement
const STAGES = ["Framing", "Options", "Decided", "Done"]
const SHAPES = ["galaxies", "stages", "timeline", "brain", "planet"]

const cv = document.createElement("canvas")
cv.id = "sky"
cv.setAttribute("aria-hidden", "true") // everything in it is also in the page's lists
const labelBox = document.createElement("div")
labelBox.id = "sky-labels"
labelBox.setAttribute("aria-hidden", "true")
const ring = document.createElement("div")
ring.id = "sky-ring"
const gl = cv.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" })

// ---------------------------------------------------------------- random numbers that are the same every time
function rng(seed) {
  let a = typeof seed === "string" ? [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) : seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const gauss = (r) => (r() + r() + r() + r() - 2) * 1.73
const fib = (i, n) => {
  const y = 1 - (2 * (i + 0.5)) / n
  const r = Math.sqrt(1 - y * y)
  return [Math.cos(i * 2.39996) * r, y, Math.sin(i * 2.39996) * r]
}
const onSphere = (r) => {
  const d = [gauss(r), gauss(r), gauss(r)]
  const l = Math.hypot(...d) || 1
  return d.map((x) => x / l)
}

// ---------------------------------------------------------------- shaders
const VERTEX = `#version 300 es
precision highp float; precision highp int;
layout(location=0) in vec3 aFrom;
layout(location=1) in vec3 aTo;
layout(location=2) in vec3 aCol;
layout(location=3) in vec4 aSeed;
layout(location=4) in vec2 aMeta; // size, project
layout(location=5) in float aHi;
uniform mat4 uVP;
uniform float uT, uMorph, uFocus, uFocusAmt, uHiAmt, uPx, uDim, uMax, uRound, uDist, uGain;
uniform int uLine;
out vec3 vCol; out float vStar;
void main() {
  float size = aMeta.x, star = step(.03, size);
  // every particle leaves at its own time
  float d = clamp(uMorph * 1.6 - aSeed.x * .6, 0., 1.), e = d * d * d * (d * (d * 6. - 15.) + 10.);
  vec3 p = mix(aFrom, aTo, e);
  float s = sin(e * 3.14159);
  p += s * (.15 + .5 * aSeed.y) * vec3(sin(aSeed.z * 30. + uT * 1.3), cos(aSeed.w * 30. + uT), sin(aSeed.y * 30. - uT * 1.1));
  p += (1. - star) * .009 * vec3(sin(uT * .7 + aSeed.y * 60.), cos(uT * .6 + aSeed.z * 60.), sin(uT * .5 + aSeed.w * 60.));
  gl_Position = uVP * vec4(p, 1.);
  float px = size * uPx / max(gl_Position.w, .05) * (1. + aHi * uHiAmt * (uGain - 1.) * .7);
  float b = (.62 + .38 * sin(uT * (.6 + aSeed.w * 1.8) + aSeed.y * 50.)) * uDim * (1. + s * .5);
  float back = step(aMeta.y, -.5), mine = 1. - min(1., abs(aMeta.y - uFocus));
  b *= mix(1., mix(mix(.07, 1.25, mine), .5, back), uFocusAmt);
  b *= mix(1., mix(.13, uGain, aHi), uHiAmt);
  if (uLine == 0) { if (px < 1.3) { b *= px * px / 1.69; px = 1.3; } b *= smoothstep(.05, .5, gl_Position.w); }
  // brain and planet: the far side is dark
  b *= mix(1., .1 + .95 * smoothstep(-.35, .6, uDist - gl_Position.w), uRound * (1. - back));
  gl_PointSize = min(px, uMax);
  vCol = aCol * b; vStar = star;
}`
const FRAGMENT = `#version 300 es
precision highp float; precision highp int;
in vec3 vCol; in float vStar; out vec4 o; uniform int uLine;
void main() {
  if (uLine == 1) { o = vec4(vCol, 1.); return; }
  vec2 q = gl_PointCoord * 2. - 1.; float d = dot(q, q); if (d > 1.) discard;
  float g = vStar > .5 ? exp(-d * 30.) * 2.2 + exp(-d * 5.) * .3 * (1. - d) : exp(-d * 4.) * (1. - d);
  o = vec4(vCol * g + vStar * vCol.g * exp(-d * 60.) * 1.2, 1.);
}`
const SCREEN = `#version 300 es
out vec2 v; void main() { v = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(v * 2. - 1., 0., 1.); }`
const BLUR = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D uA; uniform vec2 uD;
void main() {
  vec3 c = texture(uA, v).rgb * .227;
  c += (texture(uA, v + uD * 1.385).rgb + texture(uA, v - uD * 1.385).rgb) * .316;
  c += (texture(uA, v + uD * 3.231).rgb + texture(uA, v - uD * 3.231).rgb) * .0702;
  o = vec4(c, 1.);
}`
const COMBINE = `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D uA, uB, uC;
void main() {
  vec3 c = texture(uA, v).rgb + texture(uB, v).rgb * 1.1 + texture(uC, v).rgb * 1.1;
  c += mix(vec3(.0085, .0095, .018), vec3(.002, .002, .004), smoothstep(.1, .8, length(v - .5)));
  c = pow(1. - exp(-c * 1.25), vec3(.8));
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453); // hides colour bands
  o = vec4(c + (n - .5) / 200., 1.);
}`

// ---------------------------------------------------------------- state
const S = {
  model: null, N: 0, M: 0, shapes: {}, shape: "", from: null, to: null, morph: 1, t: 0,
  mode: "home", focus: -1, lastFocus: -1, focusAmt: 0, lit: [], hiAmt: 0, hiOn: false,
  gain: 1, dim: 1, wantDim: 1, expo: 1, round: 0, quality: 1, portrait: false, turn: 0, drag: false,
  cam: { yaw: 0.1, pitch: 0.15, dist: 9, x: 0, y: 0, z: 0, ox: 0, oy: 0 },
  view: { yaw: 0, pitch: 0.1, zoom: 1 }, inset: { l: 0, r: 0, t: 0, b: 0 }, vp: new Float32Array(16), eye: [0, 0, 0],
}

// ---------------------------------------------------------------- the notes
async function load() {
  const get = async (url) => {
    const r = await fetch(url, { cache: "no-cache" })
    if (!r.ok) throw Error(`${url}: ${r.status}`)
    return r.text()
  }
  const texts = await Promise.all([get("/sky.json"), get("/static/contentIndex.json")])
  const stamp = texts.join("\n")
  if (stamp === load.stamp) return false
  load.stamp = stamp
  const [data, index] = texts.map((t) => JSON.parse(t))
  const bySlug = new Map(), byPath = new Map()
  for (const [slug, d] of Object.entries(index)) byPath.set(d.filePath, { slug, ...d })
  const css = getComputedStyle(root)
  const projects = data.projects.map((p, i) => ({
    ...p, id: i, notes: [], feats: [], url: "", color: css.getPropertyValue(`--line-${p.line}`).trim() || "#9aa3ba",
  }))
  const features = data.features.map((f, i) => ({ ...f, id: i, notes: [], k: projects[f.project].feats.length }))
  const notes = data.notes.map((n, id) => {
    const page = byPath.get(n.path)
    const note = {
      ...n, id, url: page ? "/" + page.slug.replace(/(^|\/)index$/, "$1") : "", text: (page?.content ?? "").replace(/\s+/g, " "),
    }
    if (page) bySlug.set(page.slug.replace(/\/index$/, ""), note)
    note.k = n.feature < 0 ? -1 : -2
    projects[n.project].notes.push(note)
    return note
  })
  features.forEach((f) => projects[f.project].feats.push(f))
  projects.forEach((p) => p.feats.forEach((f, k) => (f.k = k)))
  for (const n of notes) {
    if (n.kind === "project") projects[n.project].url = n.url
    if (n.feature >= 0) {
      const f = features[n.feature]
      n.k = f.k
      f.notes.push(n)
      if (n.kind === "feature") f.star = n
    }
  }
  // where a note sits along its arm: 0 near the centre, 1 at the tip
  features.forEach((f) => f.notes.forEach((n, j) => (n.along = (j + 0.6) / (f.notes.length + 0.4))))
  projects.forEach((p) => p.notes.filter((n) => n.k < 0).forEach((n, j, all) => (n.along = (j + 0.5) / all.length)))
  const links = [], seen = new Set()
  const join = (a, b) => {
    if (!a || !b || a === b) return
    const key = Math.min(a.id, b.id) + "-" + Math.max(a.id, b.id)
    if (!seen.has(key)) seen.add(key), links.push([a.id, b.id])
  }
  for (const n of notes) for (const to of byPath.get(n.path)?.links ?? []) join(n, bySlug.get(to.replace(/\/(index)?$/, "")))
  for (const f of features) for (const n of f.notes) join(f.star, n)
  for (const p of projects) {
    const intro = p.notes.find((n) => n.kind === "project")
    p.feats.forEach((f) => join(intro, f.star))
  }
  S.model = { projects, features, notes, links }
  return true
}

const STOP = new Set("a an and are as at be but by for from had has have how in is it of on or our so that the then this to was we were what when where which who why will with".split(" "))
function search(q) {
  const words = q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w, i, all) => w && (all.length === 1 || !STOP.has(w)))
  if (!words.length || !S.model) return []
  const hits = []
  for (const n of S.model.notes) {
    if (!n.url) continue
    const title = n.title.toLowerCase(), text = n.text.toLowerCase()
    const place = `${S.model.projects[n.project].name} ${S.model.features[n.feature]?.name ?? ""}`.toLowerCase()
    let score = 0, found = 0
    for (const w of words) {
      let s = 0
      if (title.includes(w)) s += title.split(/[^\p{L}\p{N}]+/u).some((t) => t.startsWith(w)) ? 8 : 4
      if (place.includes(w)) s += 2
      const count = text.split(w).length - 1
      if (count) s += 1 + Math.min(count, 4) * 0.4
      if (s) found++
      score += s
    }
    if (found === words.length) hits.push([score + (n.kind === "analysis" ? 0.5 : 0), n])
  }
  return hits.sort((a, b) => b[0] - a[0] || b[1].edited - a[1].edited).map((h) => h[1])
}

// ---------------------------------------------------------------- shapes: where every particle goes
// Each returns { a: positions, hw, hh: half size to fit on screen, proj/tags/ticks: label places }
function eachPoint(fn) {
  const a = new Float32Array(S.N * 3), r = rng(11)
  for (let i = 0; i < S.N; i++) {
    const n = S.noteOf[i]
    let p
    if (n < 0) {
      const d = fib((i * 7919) % 997, 997), R = 7 + r() * 9 // far background stars
      p = [d[0] * R, d[1] * R, d[2] * R]
    } else p = fn(S.model.notes[n], r, i < S.M, i)
    a.set(p.length > 3 ? p.slice(0, 3) : p, i * 3)
  }
  return a
}
const fold = (x, y, z) =>
  (Math.sin(5.2 * x + 2.1 * Math.sin(3.7 * z + 1.3 * y)) + Math.sin(6.1 * y + 2.3 * Math.sin(4.3 * x - z)) + Math.sin(6.8 * z + 1.9 * Math.sin(5.1 * y + x))) / 3

const MAKE = {
  galaxies() {
    const P = S.model.projects, tall = S.portrait
    const max = Math.max(...P.map((p) => p.notes.length), 1), k = Math.sqrt(6 / Math.max(P.length, 3)), wide = tall ? 0.42 : 1.75
    const C = P.map((p, i) => {
      const r = rng(p.name), d = P.length < 2 ? 0 : Math.sqrt((i + 0.5) / P.length), a = i * 2.4 + 0.6
      return {
        x: Math.cos(a) * d * 1.5 * wide, y: (Math.sin(a) * d * 1.5) / Math.sqrt(wide), z: (r() - 0.5) * 0.8,
        r: (0.42 + 0.32 * Math.sqrt(p.notes.length / max)) * k * (p.kind === "project" ? 1 : 0.72),
        tilt: 0.45 + r() * 0.75, roll: (r() - 0.5) * 1.5, dir: r() < 0.5 ? 1 : -1,
      }
    })
    for (let step = 0; step < 260; step++) // push overlapping galaxies apart, pull all to the middle
      for (const a of C) {
        a.x *= tall ? 0.986 : 0.996
        a.y *= tall ? 0.998 : 0.992
        for (const b of C) {
          if (a === b) continue
          const dx = a.x - b.x, dy = (a.y - b.y) * (tall ? 1.12 : 1.25), d = Math.hypot(dx, dy) + 1e-4, gap = (a.r + b.r) * 1.04 - d
          if (gap > 0) (a.x += (dx / d) * gap * 0.25), (a.y += (dy / d) * gap * 0.25)
        }
      }
    const mean = (key) => C.reduce((s, c) => s + c[key], 0) / (C.length || 1), mx = mean("x"), my = mean("y")
    C.forEach((c) => ((c.x -= mx), (c.y -= my)))
    const a = eachPoint((n, r, star) => {
      const c = C[n.project], arms = Math.max(P[n.project].feats.length, 2), arm = n.k < 0 ? (r() * arms) | 0 : n.k
      let R, A, h
      if (star) {
        R = n.kind === "project" ? 0.02 : n.k < 0 ? 0.16 + 0.8 * n.along : n.kind === "feature" ? 0.5 : 0.34 + 0.62 * n.along
        A = (arm / arms) * TAU + R * 2.6 + (r() - 0.5) * 0.3
        h = gauss(r) * 0.02
      } else if (r() < 0.34) {
        R = Math.abs(gauss(r)) * 0.17
        A = r() * TAU
        h = gauss(r) * 0.09 * Math.max(0, 1 - R * 1.6)
      } else {
        R = 0.06 + Math.pow(r(), 0.75) * 1.12
        A = (arm / arms) * TAU + R * 2.6 + gauss(r) * (0.34 - 0.1 * R)
        h = gauss(r) * 0.035
      }
      const x = Math.cos(A * c.dir) * R * c.r, z = Math.sin(A * c.dir) * R * c.r, y = h * c.r
      const y1 = y * Math.cos(c.tilt) + z * Math.sin(c.tilt), z1 = z * Math.cos(c.tilt) - y * Math.sin(c.tilt)
      return [c.x + x * Math.cos(c.roll) - y1 * Math.sin(c.roll), c.y + x * Math.sin(c.roll) + y1 * Math.cos(c.roll), c.z + z1]
    })
    const spread = C.map(() => [0, 0])
    for (let i = S.M; i < S.N; i += 5) {
      const n = S.noteOf[i]
      if (n < 0) continue
      const p = S.model.notes[n].project
      spread[p][0] += (a[i * 3 + 1] - C[p].y) ** 2
      spread[p][1]++
    }
    return {
      a, mid: C.map((c) => [c.x, c.y, c.z]), rad: C.map((c) => c.r),
      proj: C.map((c, i) => [c.x, c.y - 1.75 * Math.sqrt(spread[i][0] / Math.max(spread[i][1], 1)), c.z]),
      hw: Math.max(...C.map((c) => Math.abs(c.x) + c.r * 1.05), 1), hh: Math.max(...C.map((c) => Math.abs(c.y) + c.r * 0.95), 0.8),
    }
  },

  // the four stages as whirlpools in one river; every project is a current that runs through them
  stages() {
    const { projects: P, notes } = S.model, tall = S.portrait
    const at = [-1.8, -0.6, 0.6, 1.8].map((x) => (tall ? [0, -x * 0.92] : [x, 0]))
    const inside = STAGES.map((_, s) => notes.filter((n) => n.kind === "analysis" && n.stage === s))
    const most = Math.max(...inside.map((l) => l.length), 1), R = inside.map((l) => 0.24 + 0.36 * Math.sqrt(l.length / most))
    const seat = new Map()
    inside.forEach((l, s) => [...l].sort((a, b) => a.project - b.project || b.edited - a.edited).forEach((n, j) => {
      const q = Math.sqrt((j + 0.6) / l.length) * R[s] * 0.86, A = j * 2.39996
      seat.set(n.id, [at[s][0] + Math.cos(A) * q, at[s][1] + Math.sin(A) * q, (j % 5) * 0.02])
    }))
    const river = (u, p, r) => { // u: 0 before the first stage … 1 after the last
      const x = lerp(-2.7, 2.7, u), lane = P.length < 2 ? 0 : (p / (P.length - 1) - 0.5) * 2
      const open = 0.5 + 0.5 * Math.cos((x / 1.2) * TAU), y = lane * (0.1 + 0.3 * open) + 0.05 * Math.sin(x * 3 + p * 1.7)
      const z = 0.16 * Math.sin(x * 2.2 + p * 2.1)
      return tall ? [y + gauss(r) * 0.014, -x * 0.92, z] : [x, y + gauss(r) * 0.014, z]
    }
    const a = eachPoint((n, r, star) => {
      const s = seat.get(n.id)
      if (star) return s ?? river(n.kind === "feature" ? 0.05 + 0.02 * n.along : 0.02 + 0.03 * n.along, n.project, r)
      const w = r()
      if (s && w < 0.8) {
        const rim = R[n.stage] * 1.1
        if (w < 0.24) {
          const A = r() * TAU, q = rim + gauss(r) * 0.006
          return [at[n.stage][0] + Math.cos(A) * q, at[n.stage][1] + Math.sin(A) * q, gauss(r) * 0.01]
        }
        if (w < 0.54) return [s[0] + gauss(r) * 0.035, s[1] + gauss(r) * 0.035, s[2] + gauss(r) * 0.035]
        const q = R[n.stage] * (0.25 + 0.95 * Math.sqrt(r())), A = r() < 0.75 ? ((r() * 3) | 0) / 3 * TAU + (q / R[n.stage]) * 3.4 + gauss(r) * 0.3 : r() * TAU
        return [at[n.stage][0] + Math.cos(A) * q, at[n.stage][1] + Math.sin(A) * q, gauss(r) * 0.03]
      }
      return river(r(), n.project, r)
    })
    const under = (s) => (tall ? [at[s][0] + R[s] * 1.1 + 0.12, at[s][1], 0] : [at[s][0], at[s][1] - Math.max(R[s] * 1.1, 0.3) - 0.12, 0])
    return { a, ticks: STAGES.map((t, s) => ({ p: under(s), text: t, more: inside[s].length, big: true })), hw: tall ? 0.95 : 2.5, hh: tall ? 2.35 : 0.85 }
  },

  // from the oldest change (bottom) to the latest (top)
  timeline() {
    const N = S.model.notes, d = N.map((n) => n.edited).sort((x, y) => x - y), last = d.length - 1
    const lo = d[Math.floor(d.length * 0.02)], hi = Math.max(d[last], lo + DAY)
    const rank = new Map(d.map((x, i) => [x, i / Math.max(last, 1)])), at = (t) => clamp((t - lo) / (hi - lo), 0, 1)
    const T = N.map((n) => 0.7 * at(n.edited) + 0.3 * rank.get(n.edited))
    const pos = (t, out = 0) => {
      const A = t * TAU * 4.6 - 1.2, R = 0.42 + 0.62 * t + out
      return [Math.cos(A) * R, -1.05 + 2.1 * t, Math.sin(A) * R]
    }
    const a = eachPoint((n, r, star) => {
      if (star) return pos(T[n.id])
      const u = r(), t = u < 0.2 ? r() : clamp(T[n.id] + gauss(r) * (u < 0.7 ? 0.012 : 0.035), 0, 1), w = u < 0.2 ? 0.008 : u < 0.7 ? 0.035 : 0.075
      const p = pos(t, gauss(r) * w)
      p[1] += gauss(r) * w
      return p
    })
    const ticks = [{ p: pos(1, 0.3), text: "Latest" }], months = (hi - lo) / DAY / 30, c = new Date(lo)
    c.setDate(1)
    c.setHours(0, 0, 0, 0)
    for (c.setMonth(c.getMonth() + 1); c.getTime() < hi; c.setMonth(c.getMonth() + Math.max(1, Math.ceil(months / 8)))) {
      const t = c.getTime(), j = d.findIndex((x) => x >= t) / Math.max(last, 1)
      ticks.push({ p: pos(0.7 * at(t) + 0.3 * j, 0.3), text: c.toLocaleDateString("en-GB", { month: "long", year: months > 11 ? "numeric" : undefined }) })
    }
    return { a, ticks, hw: 1.35, hh: 1.2, slow: true }
  },

  brain() {
    const inMain = (x, y, z) => (x / 0.74) ** 2 + (y / (y < 0 ? 0.5 : 0.7)) ** 2 + (z / 1.02) ** 2 < 0.96
    return patches((r) => {
      const w = r(), d = onSphere(r)
      if (w < 0.74) { // the two halves, with grooves where the fold function is near zero
        let x = d[0] * 0.74
        const y = d[1] * (d[1] < 0 ? 0.5 : 0.7), z = d[2] * 1.02
        if (z > 0) x *= 1 - 0.2 * z * z
        if (Math.abs(x) < 0.035 && y > -0.1) return null
        const g = Math.abs(fold(x * 2.05, y * 2.3, z * 2.05))
        if (g < 0.16 + r() * 0.05) return null
        const s = 0.97 + Math.min(g, 0.5) * 0.16 - r() ** 3 * 0.05
        return [x * s + Math.sign(x) * 0.025, y * s + 0.08, z * s]
      }
      if (w < 0.87) { // temporal lobes
        const x = (r() < 0.5 ? -1 : 1) * 0.4 + d[0] * 0.27, y = -0.33 + d[1] * 0.2, z = 0.16 + d[2] * 0.56
        return inMain(x, y, z) || Math.abs(fold(x * 2.3, y * 2.6, z * 2.3 + 3)) < 0.16 ? null : [x, y + 0.08, z]
      }
      if (w < 0.965) { // cerebellum
        const x = d[0] * 0.46, y = -0.5 + d[1] * 0.23, z = -0.62 + d[2] * 0.32
        return inMain(x, y, z) || Math.sin(y * 88 + Math.abs(x) * 6) < -0.1 ? null : [x, y + 0.08, z]
      }
      const t = r(), A = r() * TAU, R = 0.12 - 0.045 * t // stem
      return [Math.cos(A) * R, -0.4 - t * 0.62, -0.3 - t * 0.2 + Math.sin(A) * R]
    }, 1.05, 0.98, 18)
  },

  planet() {
    const m = patches((r, seeds) => {
      const d = onSphere(r), w = fold(d[0], d[1], d[2]) * 0.28, v = fold(d[2] + 2, d[0], d[1]) * 0.28, q = [d[0] + w, d[1] + v, d[2] - w]
      let a = -9, b = -9, k = 0
      seeds.forEach((s, i) => {
        const c = q[0] * s[0] + q[1] * s[1] + q[2] * s[2]
        if (c > a) (b = a), (a = c), (k = i)
        else if (c > b) b = c
      })
      if (seeds.length > 1 && a - b < 0.075) return null // the sea between two countries
      const R = 1 + Math.max(0, fold(d[0] * 1.6, d[1] * 1.6, d[2] * 1.6 + 5)) * 0.07 - r() ** 4 * 0.04
      return [d[0] * R, d[1] * R, d[2] * R, k]
    }, 1.42, 1.12, 13)
    const r = rng(5)
    for (let i = S.M; i < S.N; i++)
      if (S.noteOf[i] >= 0 && r() < 0.05) {
        const A = r() * TAU, R = 1.32 + r() * 0.2 + (r() < 0.4 ? 0.06 : 0)
        m.a.set([Math.cos(A) * R, Math.sin(A) * R * 0.2 + gauss(r) * 0.004, Math.sin(A) * R * 0.98], i * 3)
      }
    return m
  },
}
// a closed surface split into regions; every project gets the same number of regions
function patches(sample, hw, hh, want) {
  const P = S.model.projects, r = rng(3), real = P.filter((p) => p.kind === "project"), quiet = P.filter((p) => p.kind !== "project")
  const owner = Array.from({ length: Math.max(1, Math.round((want - quiet.length) / Math.max(real.length, 1))) }, () => real).flat()
  owner.push(...quiet) // "Unsorted" and "About this lab": one each, at the bottom
  const K = owner.length, seeds = Array.from({ length: K }, (_, i) => fib(i, K)), sum = seeds.map(() => [0, 0, 0, 0, 0]), bucket = P.map(() => []), full = S.N * 1.7
  for (let i = 0, n = 0; n < full && i < full * 4; i++) {
    const p = sample(r, seeds)
    if (!p) continue
    n++
    let k = p[3]
    if (k === undefined) {
      let best = -9
      seeds.forEach((s, j) => {
        const c = p[0] * s[0] * 1.3 + p[1] * s[1] + p[2] * s[2]
        if (c > best) (best = c), (k = j)
      })
    }
    bucket[owner[k].id].push(p)
    const g = sum[k]
    g[0] += p[0]; g[1] += p[1]; g[2] += p[2]; g[3]++; g[4] += Math.hypot(p[0], p[1], p[2])
  }
  const next = P.map(() => 0)
  const a = eachPoint((n, r2, star) => {
    const b = bucket[n.project]
    if (!b.length) return [0, 0, 0]
    const p = b[next[n.project]++ % b.length], s = star ? 1.015 : 1 + (r2() - 0.5) * 0.006
    return [p[0] * s, p[1] * s, p[2] * s]
  })
  const tags = sum.map((g, k) => {
    const l = Math.hypot(g[0], g[1], g[2]) || 1, R = (g[4] / Math.max(g[3], 1)) * 1.05
    return { p: owner[k].id, at: [(g[0] / l) * R, (g[1] / l) * R, (g[2] / l) * R] }
  })
  return { a, tags, round: true, slow: true, hw, hh }
}
const shapeOf = (s) => (S.shapes[s] ??= MAKE[s]())

// ---------------------------------------------------------------- WebGL
let points, U, blur, combine, vao, lineVao, screenVao, half
const buf = {}, targets = []
const upload = (name, data, use = gl.STATIC_DRAW) => {
  gl.bindBuffer(gl.ARRAY_BUFFER, (buf[name] ??= gl.createBuffer()))
  gl.bufferData(gl.ARRAY_BUFFER, data, use)
}
function setupGl() {
  const compile = (type, source) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, source)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s))
    return s
  }
  const program = (v, f) => {
    const p = gl.createProgram()
    gl.attachShader(p, compile(gl.VERTEX_SHADER, v))
    gl.attachShader(p, compile(gl.FRAGMENT_SHADER, f))
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p))
    const u = {}
    for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--; ) {
      const { name } = gl.getActiveUniform(p, i)
      u[name] = gl.getUniformLocation(p, name)
    }
    return { p, u }
  }
  ;({ p: points, u: U } = program(VERTEX, FRAGMENT))
  blur = program(SCREEN, BLUR)
  combine = program(SCREEN, COMBINE)
  half = !!(gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float"))
  const layout = [["From", 3], ["To", 3], ["Col", 3], ["Seed", 4], ["Meta", 2], ["Hi", 1]]
  const bind = (prefix) => {
    const v = gl.createVertexArray()
    gl.bindVertexArray(v)
    layout.forEach(([name, size], i) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, (buf[prefix + name] = gl.createBuffer()))
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 0, 0)
    })
    gl.bindVertexArray(null)
    return v
  }
  vao = bind("p")
  lineVao = bind("l")
  screenVao = gl.createVertexArray()
}
function target(i, w, h) {
  let t = targets[i]
  if (t?.w === w && t.h === h) return t
  if (t) gl.deleteTexture(t.x), gl.deleteFramebuffer(t.f)
  t = targets[i] = { w, h, x: gl.createTexture(), f: gl.createFramebuffer() }
  gl.bindTexture(gl.TEXTURE_2D, t.x)
  gl.texImage2D(gl.TEXTURE_2D, 0, half ? gl.RGBA16F : gl.RGBA8, w, h, 0, gl.RGBA, half ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, t.f)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.x, 0)
  return t
}
// a value per note -> the same value at both ends of every link
const perLink = (size, of) => {
  const L = S.model.links, o = new Float32Array(L.length * 2 * size)
  L.forEach((ends, i) => ends.forEach((n, e) => { for (let j = 0; j < size; j++) o[(i * 2 + e) * size + j] = of(n, j) }))
  return o
}

// one star per note, then dust shared out between the projects
function fill() {
  const { projects: P, notes } = S.model, before = S.to, beforeN = S.N, r = rng(21)
  S.shapes = {}
  S.M = notes.length
  const dust = P.reduce((sum, p) => sum + (p.kind === "project" ? 24000 : 7000), 0)
  S.N = Math.min(dust, innerWidth < 700 ? 46000 : 86000) + S.M
  const { N, M } = S, weight = P.map((p) => Math.sqrt(p.notes.length) * (p.kind === "project" ? 1 : 0.45)), total = weight.reduce((a, b) => a + b, 0) || 1
  let c = 0
  const upTo = weight.map((x) => (c += x / total))
  const rgb = P.map((p) => [1, 3, 5].map((i) => Math.pow(parseInt(p.color.slice(i, i + 2), 16) / 255, 1.7)))
  S.noteOf = new Int32Array(N)
  S.hi = new Float32Array(N)
  const meta = new Float32Array(N * 2), seed = (S.seed = new Float32Array(N * 4)), col = new Float32Array(N * 3)
  for (let i = 0; i < N; i++) {
    let n, size
    if (i < M) {
      n = i
      size = { project: 0.088, feature: 0.07 }[notes[i].kind] ?? 0.046 + (Math.min(notes[i].text.length, 4000) / 4000) * 0.024
    } else if (r() < 0.02) {
      n = -1
      size = 0.018 + r() * 0.012
    } else {
      const z = r(), p = P[upTo.findIndex((x) => x >= z)] ?? P[0], u = r()
      n = p.notes[(p.notes.length * r()) | 0].id
      size = 0.0064 + 0.017 * Math.pow(u, 8) + 0.003 * r()
    }
    S.noteOf[i] = n
    const p = n < 0 ? -1 : notes[n].project, base = n < 0 ? [0.4, 0.45, 0.6] : rgb[p]
    const v = i < M ? 1.25 : 0.42 + r() * 0.55, white = i < M ? 0.22 : r() < 0.06 ? 0.5 : 0.04
    for (let j = 0; j < 3; j++) col[i * 3 + j] = lerp(base[j], 0.9, white) * v
    for (let j = 0; j < 4; j++) seed[i * 4 + j] = r()
    meta[i * 2] = size
    meta[i * 2 + 1] = p
  }
  S.shape ||= "galaxies"
  S.to = shapeOf(S.shape).a
  S.from = new Float32Array(N * 3)
  for (let i = 0; i < N * 3; i++) S.from[i] = before ? before[i % (beforeN * 3)] : S.to[i] * 0.02
  S.morph = calm ? 1 : 0
  upload("pCol", col); upload("pSeed", seed); upload("pMeta", meta)
  upload("lCol", perLink(3, (n, j) => col[n * 3 + j])); upload("lSeed", perLink(4, (n, j) => seed[n * 4 + j])); upload("lMeta", perLink(2, (n, j) => meta[n * 2 + j]))
  sendPositions()
  light([])
}
function sendPositions() {
  upload("pFrom", S.from); upload("pTo", S.to)
  upload("lFrom", perLink(3, (n, j) => S.from[n * 3 + j])); upload("lTo", perLink(3, (n, j) => S.to[n * 3 + j]))
}
function go(shape) {
  if (shape === S.shape) return
  const s = shapeOf(shape)
  if (S.morph < 1) { // changed while still flying: start from where the particles are now
    const now = new Float32Array(S.N * 3)
    for (let i = 0; i < S.N; i++) {
      const d = clamp(S.morph * 1.6 - S.seed[i * 4] * 0.6, 0, 1), e = d * d * d * (d * (d * 6 - 15) + 10)
      for (let j = i * 3; j < i * 3 + 3; j++) now[j] = lerp(S.from[j], S.to[j], e)
    }
    S.from = now
  } else S.from = S.to
  S.to = s.a
  S.shape = shape
  S.morph = calm ? 1 : 0
  resetView()
  sendPositions()
}
function resetView() {
  S.view = {
    yaw: { galaxies: 0, stages: 0, timeline: 0.4, brain: -1.15, planet: 0.3 }[S.shape],
    pitch: { galaxies: 0.1, stages: -0.12, timeline: 0.3, brain: 0.16, planet: 0.22 }[S.shape], zoom: 1,
  }
  S.turn = 0
  S.cam.yaw = ((((S.cam.yaw + Math.PI) % TAU) + TAU) % TAU) - Math.PI
}
function light(notes) {
  S.lit = notes
  S.hiOn = notes.length > 0
  const on = new Set(notes.map((n) => n.id))
  if (S.hiOn) for (let i = 0; i < S.N; i++) S.hi[i] = on.has(S.noteOf[i]) ? 1 : 0
  upload("pHi", S.hi, gl.DYNAMIC_DRAW)
  const L = S.model.links, h = new Float32Array(L.length * 2)
  L.forEach(([a, b], i) => { h[i * 2] = h[i * 2 + 1] = on.has(a) && on.has(b) ? 1 : 0 })
  upload("lHi", h, gl.DYNAMIC_DRAW)
}

// ---------------------------------------------------------------- camera and drawing
const TAN = Math.tan(0.36)
function camera(dt) {
  const { cam: c, view: v, inset: i } = S, s = shapeOf(S.shape), W = innerWidth, H = innerHeight
  const w = Math.max(W - i.l - i.r, 120), h = Math.max(H - i.t - i.b, 120)
  let { hw, hh } = s, to = [0, 0, 0]
  if (S.focus >= 0 && s.mid) {
    hw = hh = s.rad[S.focus] * 1.05
    to = s.mid[S.focus]
  }
  if (s.slow && !calm && !S.drag) S.turn += dt * 0.11
  const sway = calm || s.slow ? 0 : Math.sin(S.t * 0.16) * 0.13
  const dist = Math.max((hh * H) / (h * TAN), (hw * H) / (w * TAN)) * 1.06 * v.zoom + (s.round ? 0.6 : 0.2)
  const k = calm ? 1 : 1 - Math.exp(-dt * 3.6)
  let moved = 0
  const ease = (key, x) => { const d = (x - c[key]) * k; c[key] += d; moved += Math.abs(d) }
  ease("yaw", v.yaw + S.turn + sway); ease("pitch", v.pitch); ease("dist", dist)
  ease("x", to[0]); ease("y", to[1]); ease("z", to[2]); ease("ox", (i.l - i.r) / W); ease("oy", (i.b - i.t) / H)
  S.moving = moved > dt * 0.12
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch)
  const X = [cy, 0, -sy], Y = [-sy * sp, cp, -cy * sp], Z = [sy * cp, sp, cy * cp] // looking down -Z
  const eye = (S.eye = [c.x + Z[0] * c.dist, c.y + Z[1] * c.dist, c.z + Z[2] * c.dist]), dot = (u) => -(u[0] * eye[0] + u[1] * eye[1] + u[2] * eye[2])
  const f = 1 / TAN, near = 0.05, far = 60, m = S.vp
  for (let j = 0; j < 4; j++) {
    const x = j < 3 ? X[j] : dot(X), y = j < 3 ? Y[j] : dot(Y), z = j < 3 ? Z[j] : dot(Z)
    m[j * 4] = ((f * H) / W) * x - c.ox * z
    m[j * 4 + 1] = f * y - c.oy * z
    m[j * 4 + 2] = ((far + near) / (near - far)) * z + (j < 3 ? 0 : (2 * far * near) / (near - far))
    m[j * 4 + 3] = -z
  }
}
function draw(dt) {
  S.t += calm ? 0 : dt
  S.morph = Math.min(1, S.morph + dt / 1.9)
  const ease = (key, x, k) => { S[key] += (x - S[key]) * (calm ? 1 : 1 - Math.exp(-dt * k)) }
  if (S.focus >= 0) S.lastFocus = S.focus
  ease("focusAmt", S.focus >= 0 ? 1 : 0, 4); ease("hiAmt", S.hiOn ? 1 : 0, 6); ease("dim", S.wantDim, 4)
  ease("gain", S.litBy === "search" ? 2.1 : 1.05, 6) // found stars flare up, a feature's own only stay bright
  ease("expo", { timeline: 0.5 }[S.shape] ?? 1, 2.5); ease("round", shapeOf(S.shape).round ? 1 : 0, 3)
  camera(dt)
  const dpr = Math.min(devicePixelRatio || 1, 1.5) * (S.quality < 0.7 ? 0.75 : 1)
  const W = Math.max(2, Math.round(innerWidth * dpr)), H = Math.max(2, Math.round(innerHeight * dpr))
  if (cv.width !== W || cv.height !== H) (cv.width = W), (cv.height = H)
  const w1 = W >> 2 || 1, h1 = H >> 2 || 1, w2 = W >> 4 || 1, h2 = H >> 4 || 1
  const scene = target(0, W, H), b1 = target(1, w1, h1), b2 = target(2, w1, h1), c1 = target(3, w2, h2), c2 = target(4, w2, h2)
  gl.bindFramebuffer(gl.FRAMEBUFFER, scene.f)
  gl.viewport(0, 0, W, H)
  gl.clearColor(0, 0, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  gl.enable(gl.BLEND)
  gl.blendFunc(gl.ONE, gl.ONE)
  gl.useProgram(points)
  gl.uniformMatrix4fv(U.uVP, false, S.vp)
  const dim = S.dim * S.expo * 0.9
  const values = {
    uT: S.t, uMorph: S.morph, uFocus: S.lastFocus, uFocusAmt: S.focusAmt, uHiAmt: S.hiAmt, uPx: H / (2 * TAN), uMax: 90 * dpr,
    uGain: S.gain, uRound: S.round, uDist: S.cam.dist, uDim: dim / Math.sqrt(S.quality),
  }
  for (const [name, x] of Object.entries(values)) gl.uniform1f(U[name], x)
  gl.uniform1i(U.uLine, 0)
  gl.bindVertexArray(vao)
  gl.drawArrays(gl.POINTS, 0, S.M + Math.floor((S.N - S.M) * S.quality))
  gl.uniform1f(U.uDim, dim * (0.035 + S.focusAmt * 0.1 + S.hiAmt * 0.16))
  gl.uniform1i(U.uLine, 1)
  gl.bindVertexArray(lineVao)
  gl.drawArrays(gl.LINES, 0, S.model.links.length * 2)

  // glow: two blurred, smaller copies on top of the sharp picture
  gl.disable(gl.BLEND)
  gl.bindVertexArray(screenVao)
  const pass = (prog, to, w, h, from, dx, dy) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, to?.f ?? null)
    gl.viewport(0, 0, w, h)
    gl.useProgram(prog.p)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, from.x)
    gl.uniform1i(prog.u.uA, 0)
    if (prog.u.uD) gl.uniform2f(prog.u.uD, dx, dy)
    else [[b1, "uB"], [c1, "uC"]].forEach(([t, name], n) => {
      gl.activeTexture(gl.TEXTURE1 + n)
      gl.bindTexture(gl.TEXTURE_2D, t.x)
      gl.uniform1i(prog.u[name], n + 1)
    })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE0)
  }
  pass(blur, b1, w1, h1, scene, 1.2 / W, 1.2 / H); pass(blur, b2, w1, h1, b1, 1 / w1, 0); pass(blur, b1, w1, h1, b2, 0, 1 / h1)
  pass(blur, c1, w2, h2, b1, 1 / w1, 1 / h1); pass(blur, c2, w2, h2, c1, 1.3 / w2, 0); pass(blur, c1, w2, h2, c2, 0, 1.3 / h2)
  pass(combine, null, W, H, scene)
}
const placeOf = (id) => [S.to[id * 3], S.to[id * 3 + 1], S.to[id * 3 + 2]]
function onScreen(p) {
  const m = S.vp, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]
  const at = (r) => (m[r] * p[0] + m[r + 4] * p[1] + m[r + 8] * p[2] + m[r + 12]) / w
  return [(at(0) * 0.5 + 0.5) * innerWidth, (0.5 - at(1) * 0.5) * innerHeight, w]
}

// ---------------------------------------------------------------- names over the sky
let labels = [], beat = 0
const STATUS = ["planned", "building", "done"]
function relabel() {
  const { projects: P } = S.model, s = shapeOf(S.shape), L = [], F = S.focus
  const star = (n, cls, rank) => ({ cls, text: n.title, rank, url: n.url, at: () => placeOf(n.id), dy: 14, stage: n.kind === "analysis" ? n.stage : undefined, status: n.kind === "feature" ? S.model.features[n.feature].status : undefined })
  const beside = S.mode === "sky" || (S.mode !== "read" && wide()) || (S.mode === "focus" && innerWidth <= 800)
  if (!beside) {
    // the page covers the sky, names would only peek out from under it
  } else if (S.lit.length && S.litBy === "search") S.lit.slice(0, 16).forEach((n, i) => L.push(star(n, "lit", 9 - i * 0.1)))
  else if (F >= 0) {
    P[F].feats.forEach((f) => f.star && L.push(star(f.star, "feat", 8)))
    P[F].notes.filter((n) => n.kind !== "feature" && n.kind !== "project" && (!S.lit.length || S.lit.includes(n))).sort((a, b) => b.edited - a.edited).slice(0, 26).forEach((n, i) => L.push(star(n, "note", 5 - i * 0.05)))
  } else if (s.tags) s.tags.forEach((t, i) => L.push({ cls: "proj", text: P[t.p].name, rank: 7 - i * 0.01, one: t.p, url: P[t.p].url, at: () => t.at, dy: 0, round: true }))
  else if (s.proj) s.proj.forEach((at, i) => L.push({ cls: "proj", text: P[i].name, more: P[i].notes.filter((n) => n.kind === "analysis").length || "", rank: 7 - i * 0.1, url: P[i].url, at: () => at, dy: 8 }))
  if (beside && s.ticks && F < 0) s.ticks.forEach((t) => L.push({ cls: t.big ? "stage" : "tick", text: t.text, more: t.more, rank: 6, at: () => t.p, dy: 0 }))
  labelBox.textContent = ""
  labels = L.map((l) => {
    const el = document.createElement(l.url ? "a" : "span")
    el.className = `sky-${l.cls} off`
    if (l.url) (el.href = l.url), (el.tabIndex = -1)
    if (l.status !== undefined) el.append(Object.assign(document.createElement("i"), { className: `sky-status ${STATUS[l.status]}` }))
    el.append(l.text)
    if (l.more !== undefined && l.more !== "") el.append(Object.assign(document.createElement("small"), { textContent: l.more }))
    if (l.stage !== undefined && l.cls !== "proj") {
      const t = Object.assign(document.createElement("i"), { className: "sky-track" })
      t.style.setProperty("--stage", l.stage)
      el.append(t)
    }
    labelBox.append(el)
    return { ...l, el }
  })
  labels.forEach((l) => ((l.w = l.el.offsetWidth), (l.h = l.el.offsetHeight)))
  beat = 0
}
function placeLabels() {
  const i = S.inset, x0 = i.l + 4, x1 = innerWidth - i.r - 4, y0 = i.t - 2, y1 = innerHeight - Math.max(i.b - 8, 4)
  for (const l of labels) {
    const [x, y, w] = onScreen(l.at())
    l.x = x - l.w / 2
    l.y = y + l.dy - (l.dy ? 0 : l.h / 2)
    l.el.style.transform = `translate(${l.x.toFixed(1)}px, ${l.y.toFixed(1)}px)`
    l.ok = w > 0.1 && l.x > x0 && l.x + l.w < x1 && l.y > y0 && l.y + l.h < y1
    if (l.round && l.ok) {
      const p = l.at(), c = S.cam
      l.ok = (p[0] - c.x) * (S.eye[0] - c.x) + (p[1] - c.y) * (S.eye[1] - c.y) + (p[2] - c.z) * (S.eye[2] - c.z) > 0.3 * c.dist
    }
  }
  if (beat++ % 6) return
  const put = []
  for (const l of [...labels].sort((a, b) => b.rank - a.rank)) {
    const free = !put.some((q) => (l.one !== undefined && q.one === l.one) || (l.x < q.x + q.w + 4 && q.x < l.x + l.w + 4 && l.y < q.y + q.h - 2 && q.y < l.y + l.h - 2))
    const on = S.morph > 0.86 && l.ok && free
    if (on) put.push(l)
    l.el.classList.toggle("off", !on)
  }
}

// ---------------------------------------------------------------- the page decides what the sky shows
let page = {}
const wide = () => innerWidth > 1240
function insets() {
  const W = innerWidth, H = innerHeight, bar = 72, app = document.querySelector(".lab-app"), main = document.querySelector("#lab-main"), side = document.querySelector(".lab-side")
  const box = (el) => el?.getBoundingClientRect() ?? { left: 0, right: 0, width: 0 }
  if (!wide() || !app) S.inset = S.mode === "sky" ? { l: 0, r: 0, t: 126, b: H * 0.44 } : S.mode === "focus" && W <= 800 ? { l: 0, r: 0, t: 120, b: H * 0.5 } : { l: 0, r: 0, t: bar, b: 20 }
  else if (S.mode === "home" || S.mode === "sky") S.inset = { l: box(main).right, r: 0, t: bar, b: S.mode === "sky" ? 84 : 24 }
  else if (S.mode === "focus") S.inset = { l: box(side).right, r: W - box(main).left, t: bar, b: 24 }
  else S.inset = { l: box(side).right, r: 0, t: bar, b: 24 }
  S.wantDim = S.mode === "read" ? 0.2 : S.mode === "sky" || wide() ? 1 : S.mode === "focus" && W <= 800 ? 0.8 : 0.26
  const tall = W - S.inset.l - S.inset.r < (H - S.inset.t - S.inset.b) * 0.95
  if (tall !== S.portrait) {
    S.portrait = tall
    for (const k of ["galaxies", "stages"]) {
      delete S.shapes[k]
      if (S.shape === k) S.shape = "", go(k)
    }
  }
}
const saved = { get shape() { try { return localStorage.getItem("lab-sky") } catch { return null } }, set shape(s) { try { localStorage.setItem("lab-sky", s) } catch { /* private window */ } } }
function follow() {
  const el = document.getElementById("lab-page")
  if (!el || !S.model || !gl || S.halt) return
  page = { ...el.dataset }
  const { projects, features, notes } = S.model
  S.mode = page.mode
  root.dataset.sky = S.mode
  S.focus = projects.findIndex((p) => p.path === page.project)
  const shape = S.mode === "sky" ? (SHAPES.includes(saved.shape) ? saved.shape : "galaxies") : "galaxies"
  if (S.shape === shape) S.view.zoom = 1
  go(shape)
  insets()
  lightPage()
  document.querySelectorAll("[data-shape]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.shape === shape)))
  hover = -1
  relabel()
}
// what the page itself lights: a feature's notes, or the note being read
function lightPage() {
  const { features, notes } = S.model, f = features.find((x) => x.path === page.feature)
  S.litBy = "page"
  light(S.mode === "focus" && f ? f.notes : [])
  S.here = notes.findIndex((n) => n.path === page.note)
}
document.addEventListener("click", (e) => {
  const b = e.target.closest?.("[data-shape]")
  if (!b) return
  saved.shape = b.dataset.shape
  follow()
})
let shown = location.pathname
document.addEventListener("nav", () => {
  if (location.pathname !== shown) closeSearch(true)
  shown = location.pathname
  follow()
  if (Date.now() - checked > 15000) refresh() // the site may have been rebuilt since
})
addEventListener("resize", () => S.model && gl && !S.halt && (insets(), relabel()))

// ---------------------------------------------------------------- pointer: drag turns, wheel or pinch zooms, click opens
let hover = -1, moved = 0, pinch = 0
const fingers = new Map()
function starAt(x, y) {
  if (S.morph < 1 || S.mode === "read") return -1
  let best = -1, near = 18
  for (const n of S.model.notes) {
    if (!n.url || (S.focus >= 0 && n.project !== S.focus) || (S.hiOn && !S.hi[n.id])) continue
    const s = onScreen(placeOf(n.id)), d = Math.hypot(s[0] - x, s[1] - y)
    if (s[2] > 0.1 && d < near) (near = d), (best = n.id)
  }
  return best
}
function galaxyAt(x, y) {
  const s = shapeOf(S.shape)
  if (!s.mid || S.focus >= 0 || S.morph < 1) return -1
  return s.mid.findIndex((m, i) => {
    const p = onScreen(m)
    return Math.hypot(p[0] - x, p[1] - y) < (s.rad[i] * innerHeight) / (2 * TAN * p[2])
  })
}
const open = (url) => url && (window.spaNavigate ? window.spaNavigate(new URL(url, location.href)) : location.assign(url))
cv.addEventListener("pointerdown", (e) => {
  fingers.set(e.pointerId, [e.clientX, e.clientY])
  moved = pinch = 0
  if (e.pointerType === "mouse" || S.mode === "sky") cv.setPointerCapture(e.pointerId)
  S.drag = true
})
cv.addEventListener("pointermove", (e) => {
  const p = fingers.get(e.pointerId)
  if (!p) {
    hover = starAt(e.clientX, e.clientY)
    cv.style.cursor = hover >= 0 || galaxyAt(e.clientX, e.clientY) >= 0 ? "pointer" : ""
    return
  }
  const dx = e.clientX - p[0], dy = e.clientY - p[1]
  fingers.set(e.pointerId, [e.clientX, e.clientY])
  moved += Math.abs(dx) + Math.abs(dy)
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1])
    if (pinch) S.view.zoom = clamp((S.view.zoom * pinch) / d, 0.22, 2.2)
    pinch = d
  } else if (moved > 4) {
    S.view.yaw -= dx * 0.006
    S.view.pitch = clamp(S.view.pitch + dy * 0.005, -1.4, 1.4)
    hover = -1
  }
})
const release = (e) => {
  if (!fingers.delete(e.pointerId)) return
  S.drag = fingers.size > 0
  if (e.type !== "pointerup" || moved > 6) return
  const n = starAt(e.clientX, e.clientY), g = n < 0 ? galaxyAt(e.clientX, e.clientY) : -1
  open(n >= 0 ? S.model.notes[n].url : g >= 0 ? S.model.projects[g].url : "")
}
cv.addEventListener("pointerup", release)
cv.addEventListener("pointercancel", release)
cv.addEventListener("pointerleave", () => (hover = -1))
cv.addEventListener("wheel", (e) => {
  if (S.mode === "read") return
  e.preventDefault()
  S.view.zoom = clamp(S.view.zoom * Math.exp(e.deltaY * 0.0011), 0.22, 2.2)
}, { passive: false })

// ---------------------------------------------------------------- search
const field = () => document.getElementById("lab-q")
const list = () => document.getElementById("lab-results")
let hits = [], chosen = 0
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
function excerpt(n, q) {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), low = n.text.toLowerCase()
  const at = Math.min(...words.map((w) => low.indexOf(w, n.title.length)).filter((i) => i >= 0), n.text.length)
  if (at >= n.text.length) return ""
  const from = Math.max(n.text.startsWith(n.title) ? n.title.length + 1 : 0, low.lastIndexOf(" ", Math.max(0, at - 30)))
  return (from ? "…" : "") + n.text.slice(from, from + 110).replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").trim() + "…"
}
function runSearch() {
  const q = field().value.trim(), box = list()
  hits = q ? search(q) : []
  chosen = 0
  if (gl && !S.halt) {
    if (q) (S.litBy = "search"), light(hits)
    else lightPage()
    S.wantDim = S.mode === "read" && hits.length ? 0.45 : S.wantDim
    if (!q) insets()
    relabel()
  }
  box.hidden = !q
  field().setAttribute("aria-expanded", String(!!q))
  box.innerHTML = hits.length
    ? hits.slice(0, 8).map((n, i) => {
        const p = S.model.projects[n.project], f = S.model.features[n.feature]
        const place = n.kind === "project" ? "Project" : n.kind === "feature" ? `${p.name} · feature` : [p.name, f?.name, n.kind === "analysis" && STAGES[n.stage]].filter(Boolean).join(" · ")
        return `<li role="option" id="lab-hit-${i}" aria-selected="${i === 0}"><a href="${esc(n.url)}" tabindex="-1" style="--line:var(--line-${esc(p.line)})"><strong>${esc(n.title)}</strong><small>${esc(place)}</small><span>${esc(excerpt(n, q))}</span></a></li>`
      }).join("")
    : `<li class="lab-empty">No note has all of these words.</li>`
  choose(0)
}
function choose(i) {
  const items = [...list().querySelectorAll("[role=option]")]
  chosen = items.length ? (i + items.length) % items.length : 0
  items.forEach((el, n) => el.setAttribute("aria-selected", String(n === chosen)))
  items[chosen]?.scrollIntoView({ block: "nearest" })
  items.length ? field().setAttribute("aria-activedescendant", `lab-hit-${chosen}`) : field().removeAttribute("aria-activedescendant")
}
function closeSearch(clear) {
  const box = list()
  if (!box) return
  if (clear && field()) field().value = ""
  box.hidden = true
  field()?.setAttribute("aria-expanded", "false")
}
document.addEventListener("input", (e) => e.target.id === "lab-q" && S.model && runSearch())
document.addEventListener("focusin", (e) => { if (e.target.id === "lab-q" && e.target.value.trim() && S.model) runSearch() })
document.addEventListener("submit", (e) => { if (e.target.classList.contains("lab-search")) e.preventDefault(), open(hits[chosen]?.url) })
document.addEventListener("pointerdown", (e) => !e.target.closest?.(".lab-search") && closeSearch())
document.addEventListener("keydown", (e) => {
  const inField = e.target.id === "lab-q"
  if (inField) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") e.preventDefault(), choose(chosen + (e.key === "ArrowDown" ? 1 : -1))
    else if (e.key === "Escape") closeSearch(true), runSearch(), field().blur()
  } else if ((e.key === "/" && !e.target.closest?.("input, textarea, select, [contenteditable]") && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) {
    e.preventDefault()
    field()?.focus()
  }
})

// ---------------------------------------------------------------- the clock
let last = 0, due = 0, slow = 0, frames = 0
function tick(now) {
  if (!S.halt && !S.paused) requestAnimationFrame(tick)
  // full speed only while something flies; a quiet sky needs less, and behind a note hardly any
  const busy = S.morph < 1 || S.moving || S.drag || S.hiAmt % 1 > 0.02 && S.hiAmt < 0.98
  if (now < due) return
  due = now + (busy ? 0 : S.mode === "read" ? 90 : 30)
  const dt = Math.min(0.1, (now - last) / 1000 || 0.016)
  last = now
  if (busy && frames++ > 60) { // a slow machine gets fewer particles
    slow = lerp(slow, dt, 0.05)
    if (slow > 0.032 && S.quality > 0.35) (S.quality -= 0.15), (slow = 0.016)
  }
  draw(dt)
  placeLabels()
  const n = hover >= 0 ? hover : S.mode === "focus" || S.mode === "read" ? S.here : -1
  if (n >= 0 && S.morph > 0.95) {
    const s = onScreen(placeOf(n))
    ring.style.transform = `translate(${s[0].toFixed(1)}px, ${s[1].toFixed(1)}px)`
    ring.dataset.name = hover >= 0 ? S.model.notes[n].title : ""
  }
  ring.style.opacity = n >= 0 && S.morph > 0.95 && S.mode !== "read" ? 1 : 0
}

// ---------------------------------------------------------------- start
let checked = 0
async function refresh() {
  checked = Date.now()
  try {
    if (!(await load())) return
    if (!gl) return
    fill()
    follow()
  } catch (e) {
    console.warn("The sky has no data:", e)
  }
}
root.classList.add("lab-js")
if (gl)
  try {
    setupGl()
    root.append(cv, labelBox, ring)
    root.classList.add("lab-sky-on")
    cv.addEventListener("webglcontextlost", () => ((S.halt = true), root.classList.remove("lab-sky-on"), cv.remove(), labelBox.remove()))
  } catch (e) {
    console.warn("No sky on this device:", e)
    S.halt = true
  }
if (!gl || S.halt) root.classList.remove("lab-sky-on") // plain pages
await refresh()
window.labSkyTest?.({ S, camera, draw, placeLabels, shapeOf }) // a test sets this to draw single frames
if (gl && S.model && !S.halt) requestAnimationFrame(tick)
