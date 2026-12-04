// Plain-text answers for agents and terminals. Everything here reads a compiled graph.
import { mustHold } from './security.js';
import picomatch from 'picomatch';
import type { Backing, Beat, Change, DocInfo, DocRef, Edge, Flow, GNode, Graph, Interface, Problem, Requirement, Shape, Status, Story, Todo } from './types.js';
import { GROUP_TITLE, warningGroup } from './types.js';
import { newPlanPath } from './paths.js';
import { refIndexOf, resolveRef } from './refs.js';

const STATUS_MARK: Record<Status, string> = {
  retiring: 'retiring', failing: 'FAILING', stale: 'STALE', planned: 'planned', building: 'building', verified: 'verified', built: 'built',
};

function index(g: Graph) {
  return {
    nodes: new Map(g.nodes.map((n) => [n.id, n])),
    shapes: new Map(g.shapes.map((s) => [s.id, s])),
    flows: new Map(g.flows.map((f) => [f.id, f])),
    changes: new Map(g.changes.map((c) => [c.id, c])),
    edges: new Map(g.edges.map((e) => [e.id, e])),
  };
}

function arrow(e: Edge): string {
  const shapes = e.shapes.length ? e.shapes.join(', ') : '(no shape)';
  const back = e.returns.length ? ` => ${e.returns.join(', ')}` : '';
  const via = e.via ? ` via ${e.via}` : '';
  const st = e.status !== 'built' ? ` [${e.status}]` : '';
  const path = e.verb === 'reads' ? `${e.iface ?? e.from} -> ${e.to}` : `${e.from} -> ${e.iface ?? e.to}`;
  return `${path}: ${shapes}${back} (${e.verb}${via})${st}${marks(e)}${e.ref ? ` {${e.ref}}` : ''}`;
}

/** What else is known about an interface or a link: a change that alters it, and whether the code shows it. */
function marks(x: { modify?: string; evidence: string; status: Status }): string {
  const mod = x.modify ? ` [changing: ${x.modify}]` : '';
  return x.evidence === 'unseen' && x.status === 'built' ? `${mod} [not seen in code]` : mod;
}

function ifaceLine(i: Interface): string {
  const via = i.via ? ` via ${i.via}` : '';
  const route = i.route ? ` ${i.route}` : i.queue ? ` queue ${i.queue}` : '';
  const takes = i.takes.length ? ` takes ${i.takes.join(', ')}` : '';
  const gives = i.gives.length ? ` gives ${i.gives.join(', ')}` : '';
  const st = i.status !== 'built' ? ` [${i.status}]` : '';
  const sec = `${i.auth ? ` auth ${i.auth}` : ''}${i.only?.length ? ` only ${i.only.join(', ')}` : ''}`;
  return `${i.ref}${via}${route}${takes}${gives}${sec}${st}${marks(i)}`;
}

function shapeBlock(s: Shape): string[] {
  const flags = [s.stale ? 'STALE' : '', s.source ? (s.bound ? 'bound' : 'unconfirmed') : 'draft'].filter(Boolean).join(', ');
  const lines = [`shape ${s.id} (${flags})${s.source ? `  source: ${s.source}` : ''}`];
  for (const f of s.fields) lines.push(`  ${f.name}: ${f.type}${f.tags.length ? ` @${f.tags.join(' @')}` : ''}`);
  if (s.fields.length === 0) lines.push('  (no fields listed yet)');
  return lines;
}

function reqLine(q: Requirement): string {
  const state = q.outdated ? 'unverified: the passing report is older than the code' : q.confirmed && q.state === 'verified' ? `verified: read by ${q.confirmed.by || 'a person'} on ${q.confirmed.at}, no test` : q.state;
  return `[${state}] ${q.ref}${q.kind ? ` (${q.kind})` : ''}: ${q.text}${q.change ? ` (change ${q.change})` : ''}${q.covers.length ? ` (covers ${q.covers.join(', ')})` : ''}`;
}

/** Requirements that say they cover an interface, a link, a shape or a flow. */
function covering(g: Graph, id: string): Requirement[] {
  return g.nodes.flatMap((n) => n.requirements).filter((q) => q.covers.includes(id));
}

function changeLine(c: Change): string {
  const p = c.progress;
  const parts = [];
  if (p.total) parts.push(`${p.built}/${p.total} nodes have code`);
  if (p.reqTotal) parts.push(`${p.reqVerified}/${p.reqTotal} requirements verified`);
  if (c.waits.length && c.state !== 'done' && c.state !== 'dropped') parts.push(`waits for ${c.waits.join(', ')}`);
  if (c.state === 'approved' && c.approval && (c.approval.added.length || c.approval.removed.length)) parts.push('changed since it was approved');
  return `${c.id} [${c.state}] ${c.title}${parts.length ? ` (${parts.join(', ')})` : ''}`;
}

const ownerCache = new WeakMap<Graph, { code: Array<{ n: GNode; m: (f: string) => boolean }>; tests: Array<{ n: GNode; m: (f: string) => boolean }>; hit: Map<string, GNode | null> }>();

/** The most specific node whose code (or, failing that, tests) globs match a file. Compiled once per graph. */
export function ownerOf(g: Graph, file: string): GNode | null {
  let c = ownerCache.get(g);
  if (!c) {
    const code = g.nodes.filter((n) => n.code.length).map((n) => {
      const pos = n.code.filter((x) => !x.startsWith('!'));
      const neg = n.code.filter((x) => x.startsWith('!')).map((x) => x.slice(1));
      return { n, m: picomatch(pos, { dot: true, ignore: neg }) as (f: string) => boolean };
    }).sort((a, b) => b.n.depth - a.n.depth);
    const tests = g.nodes.filter((n) => n.tests.length).map((n) => ({ n, m: picomatch(n.tests, { dot: true }) as (f: string) => boolean })).sort((a, b) => b.n.depth - a.n.depth);
    c = { code, tests, hit: new Map() };
    ownerCache.set(g, c);
  }
  if (c.hit.has(file)) return c.hit.get(file)!;
  const found = c.code.find((x) => x.m(file))?.n ?? c.tests.find((x) => x.m(file))?.n ?? null;
  c.hit.set(file, found);
  return found;
}

export function orient(g: Graph): string {
  const full = orientText(g, false);
  return full.length <= 9000 ? full : orientText(g, true);
}

function orientText(g: Graph, compact: boolean): string {
  const ix = index(g);
  const out: string[] = [];
  out.push(`# ${g.system.name}: architecture model`);
  out.push(g.system.headline);
  out.push('');
  out.push(`${g.nodes.length} nodes, ${g.edges.length} links, ${g.shapes.length} shapes, ${g.flows.length} flows.${g.system.branch ? ` Branch ${g.system.branch}.` : ''} The model lives in ${g.system.dir}/ and is the map of this repo; keep it true when you change code.`);
  out.push(coverageLine(g));
  const platforms = g.nodes.filter((n) => n.kind === 'platform');
  if (platforms.length) out.push(`Runs on: ${platforms.map((n) => `${n.name} (${n.id})`).join(', ')}.`);
  out.push('');
  out.push('## Nodes');
  const line = (n: GNode, indent: string): void => {
    const st = n.status === 'built' ? '' : ` [${STATUS_MARK[n.status]}]`;
    out.push(`${indent}- ${n.id} (${n.kind})${st}: ${n.role}`);
  };
  const tops = g.nodes.filter((n) => !n.parent);
  const externals = tops.filter((n) => n.kind === 'external' || n.kind === 'actor');
  for (const n of tops.filter((x) => !externals.includes(x))) {
    line(n, '');
    const kids = n.children.map((c) => ix.nodes.get(c)!);
    if (kids.length <= 8 && !compact) for (const k of kids) line(k, '  ');
    else if (kids.length === 0) continue;
    else out.push(`  - ${kids.length} nodes inside: ${kids.map((k) => k.id.split('.').pop()).join(', ')}`);
  }
  if (externals.length) {
    out.push(`- outside the system: ${externals.map((n) => `${n.id}${n.status === 'planned' ? ' [planned]' : ''} (${n.role})`).join('; ')}`);
  }
  if (g.flows.length) {
    out.push('');
    out.push('## Flows');
    const shownFlows = compact ? g.flows.slice(0, 10) : g.flows;
    for (const f of shownFlows) out.push(`- ${f.id}: ${f.headline}`);
    if (shownFlows.length < g.flows.length) out.push(`- and ${g.flows.length - shownFlows.length} more: ${g.flows.slice(shownFlows.length).map((f) => f.id).join(', ')}`);
  }
  // Stories are optional: the heading is there only when the model has some.
  const stories = g.stories ?? [];
  if (stories.length) {
    out.push('');
    out.push('## Stories (pages, and what they claim)');
    for (const st of stories.slice(0, compact ? 8 : stories.length)) out.push(`- ${st.id}: ${st.headline || st.title}${storyCounts(st)}`);
    if (compact && stories.length > 8) out.push(`- and ${stories.length - 8} more: ${stories.slice(8).map((st) => st.id).join(', ')}`);
  }
  const openChanges = g.changes.filter((c) => c.state === 'proposed' || c.state === 'approved');
  if (openChanges.length) {
    out.push('');
    out.push('## Open changes (implement only approved ones)');
    for (const c of openChanges) out.push(`- ${changeLine(c)}`);
  }
  const bad = g.nodes.filter((n) => (n.status === 'failing' || n.status === 'stale') && n.children.length === 0);
  const errors = g.problems.filter((p) => p.level === 'error');
  const looseDead = g.nodes.filter((n) => n.dead.length && !n.unused);
  const wrong = g.problems.filter((p) => p.level === 'warning' && (p.group ?? warningGroup(p.code)) === 'wrong');
  if (bad.length || errors.length || wrong.length || looseDead.length) {
    out.push('');
    out.push('## Needs attention');
    for (const n of bad) out.push(`- ${n.id} is ${n.status}: ${n.statusWhy}`);
    if (errors.length) out.push(`- armature check reports ${errors.length} error${errors.length === 1 ? '' : 's'}.`);
    if (wrong.length) out.push(`- ${wrong.length} warning${wrong.length === 1 ? '' : 's'} where the model disagrees with the code ("armature check --only wrong"). Trust the code over the model there.`);
    if (looseDead.length) out.push(`- ${looseDead.reduce((a, n) => a + n.dead.length, 0)} code files no entry point reaches ("armature islands"). Do not build on them.`);
  }
  out.push('');
  out.push('## Planning and documents');
  out.push(`- Plan new work in the model before writing code: a change in ${g.system.dir}/changes/<id>.yaml (state: proposed) with its planned elements, and its plan in ${newPlanPath(g.system.docs, g.system.dir)}. The armature-design skill has the steps. In plan mode, the plan you present needs a "Model change" section that lists them.`);
  out.push('- Only a person approves a change. Do not write code for a change that is still proposed, and do not create source files that no node owns.');
  out.push(`- Documents are Markdown with a header (kind, about, change) and [[references]] to nodes, node#interfaces, Shapes, flows and changes. New ones go under ${g.system.docs}/. The armature-docs skill has the format.`);
  out.push('');
  // The MCP tools and the skills describe every command, so the digest names only the three that set the order of work.
  out.push('## Digging deeper');
  out.push(`- ${g.code ? '`armature context "<task>"` first, ' : ''}\`armature impact <ref>\` before you change something, and \`armature check\` after editing anything under ${g.system.dir}/. \`armature help\` lists the rest.`);
  return out.join('\n');
}

/** How much of the repo the model places, and the commit it describes. */
export function coverageLine(g: Graph): string {
  const c = g.coverage;
  if (!c || !c.files) return '';
  const placed = c.owned + c.tech + (c.docs ?? 0) + c.builtin + c.ignored;
  const pct = Math.floor((placed / c.files) * 1000) / 10;
  const snap = g.snapshot?.commit ? ` Snapshot of ${g.snapshot.commit}${g.snapshot.dirty ? ' with uncommitted changes' : ''}.` : '';
  return `Coverage: ${pct}% of ${c.files} files placed (${c.owned} in nodes, ${c.tech} tool files, ${c.docs ?? 0} documents, ${c.ignored} ignored, ${c.builtin} lockfiles and generated); ${c.unowned} unplaced.${snap}`;
}

/** Dead code: files no entry point reaches, by node, and whether the model already says so. */
export function islands(g: Graph, ref?: string): string {
  const scope = ref ? g.nodes.find((n) => n.id === ref || n.id.endsWith(`.${ref}`)) : null;
  if (ref && !scope) return `No node "${ref}".`;
  const inScope = (id: string | null): boolean => !scope || (!!id && (id === scope.id || id.startsWith(`${scope.id}.`)));
  const list = g.dead.filter((d) => inScope(d.node));
  if (!list.length) return scope ? `No dead code under ${scope.id}.` : 'No dead code: every code file is reached from an entry point.';
  const byNode = new Map<string, typeof list>();
  for (const d of list) byNode.set(d.node ?? '(no node)', [...(byNode.get(d.node ?? '(no node)') ?? []), d]);
  const out = [`${list.length} code file${list.length === 1 ? '' : 's'} (${list.reduce((a, d) => a + d.lines, 0)} lines) that no entry point reaches:`];
  for (const [id, files] of [...byNode].sort((a, b) => b[1].length - a[1].length)) {
    const n = g.nodes.find((x) => x.id === id);
    const marked = n && (n.unused || g.nodes.some((x) => x.unused && id.startsWith(`${x.id}.`)));
    out.push('', `${id}${marked ? ' (marked unused)' : ''}`);
    for (const d of files) out.push(`  ${d.path} (${d.lines} lines)`);
  }
  out.push('', 'Entry points: package scripts and bins, Cargo targets, container commands, HTML script tags, Temporal workflowsPath, framework conventions, tests, and `entry:` in the model.');
  out.push('A file started by hand belongs in `entry:` on its node. Dead code you keep goes in a node with `unused: true` (drawn grey, no links); otherwise delete it.');
  return out.join('\n');
}

/** Technologies from armature/tech.yaml, by category, or one technology with who uses it. */
export function techText(g: Graph, id?: string): string {
  if (!g.tech.length) return `No ${g.system.dir}/tech.yaml yet. List the frameworks, databases, runtimes and tools there; node \`tech:\` entries then refer to them.`;
  if (id) {
    const t = g.tech.find((x) => x.id === id);
    if (!t) return `No technology "${id}" in tech.yaml.`;
    const lines = [`${t.name} (${t.id}, ${t.category})${t.version ? ` ${t.version}` : ''}${t.url ? ` ${t.url}` : ''}`];
    if (t.note) lines.push(t.note);
    lines.push(t.usedBy.length ? `Used by: ${t.usedBy.join(', ')}` : 'No node names it.');
    if (t.files.length) lines.push(`Owns ${t.fileCount} files: ${t.files.join(', ')}`);
    const runs = g.nodes.filter((n) => n.kind === 'platform' && n.tech.includes(t.id));
    if (runs.length) lines.push(`Runs as: ${runs.map((n) => n.id).join(', ')}`);
    return lines.join('\n');
  }
  const cats = new Map<string, typeof g.tech>();
  for (const t of g.tech) cats.set(t.category, [...(cats.get(t.category) ?? []), t]);
  const out: string[] = [];
  for (const [c, list] of cats) out.push(`${c}: ${list.map((t) => `${t.name}${t.usedBy.length ? ` (${t.usedBy.length})` : ''}`).join(', ')}`);
  return out.join('\n');
}

/** The tags nodes carry, each with how many nodes, or the nodes that carry one tag. */
export function tagsText(g: Graph, tag?: string): string {
  const by = new Map<string, GNode[]>();
  for (const n of g.nodes) for (const t of n.tags) by.set(t, [...(by.get(t) ?? []), n]);
  if (!by.size) return 'No node carries a tag yet. Add "tags: [legacy, critical]" to a node file to label it.';
  if (tag) {
    const want = tag.replace(/^#/, '');
    const list = by.get(want);
    if (!list) return `No node is tagged "${want}". Tags in use: ${[...by.keys()].sort().join(', ')}.`;
    return [`${want}: ${list.length} node${list.length === 1 ? '' : 's'}`, ...list.map((n) => `  ${n.id} (${n.kind}): ${n.role}`)].join('\n');
  }
  return [...by].sort(([a], [b]) => a.localeCompare(b)).map(([t, list]) => `${t} (${list.length}): ${list.map((n) => n.id).join(', ')}`).join('\n');
}

function nodeCard(g: Graph, n: GNode, depth: number): string[] {
  const ix = index(g);
  const out: string[] = [];
  out.push(`node ${n.id} (${n.kind}) [${STATUS_MARK[n.status]}]: ${n.role}`);
  out.push(`  status: ${n.statusWhy}`);
  if (n.description) out.push(`  about: ${n.description}`);
  if (n.tech.length) out.push(`  tech: ${n.tech.join(', ')}`);
  if (n.tags.length) out.push(`  tags: ${n.tags.join(', ')}`);
  if (n.code.length) out.push(`  code: ${n.code.join(', ')} (${n.files} files)`);
  if (n.tests.length) out.push(`  tests: ${n.tests.join(', ')} (${n.testFiles} files)`);
  if (n.testSummary) out.push(`  last test run: ${n.testSummary.passed} passed, ${n.testSummary.failed} failed, ${n.testSummary.skipped} skipped`);
  if (n.coverage !== null) out.push(`  coverage: ${n.coverage}%`);
  if (n.change) out.push(`  change: ${n.change}`);
  if (n.modify) out.push(`  being altered by change: ${n.modify}`);
  const sec = [n.client ? 'client (runs on the user\'s device)' : '', n.protect ? 'protected (edits need an approved change)' : '', n.secrets.length ? `secrets: ${n.secrets.join(', ')}` : ''].filter(Boolean);
  if (sec.length) out.push(`  security: ${sec.join('; ')}`);
  if (n.never.length) out.push(`  never touches: ${n.never.map((b) => `${b.node}${b.why ? ` (${b.why})` : ''}${b.from !== n.id ? ` (from ${b.from})` : ''}`).join('; ')}`);
  if (n.unused) out.push('  unused: dead code kept for reference; nothing reaches it and it takes part in no flow.');
  if (n.deployment.length) out.push(`  runs as: ${n.deployment.map((d) => `${d.service} [${d.env}]${d.image ? ` ${d.image}` : ''}`).join(', ')}`);
  if (n.dead.length) out.push(`  dead code: ${n.dead.map((d) => `${d.path} (${d.lines})`).join(', ')}`);
  out.push(`  model file: ${n.source}`);
  if (n.interfaces.length) {
    out.push('  interfaces:');
    for (const i of n.interfaces) out.push(`    ${ifaceLine(i)}`);
  }
  const incoming = g.edges.filter((e) => e.to === n.id);
  const outgoing = g.edges.filter((e) => e.from === n.id);
  if (incoming.length) {
    out.push('  data in:');
    for (const e of incoming) out.push(`    ${arrow(e)}`);
  }
  if (outgoing.length) {
    out.push('  data out:');
    for (const e of outgoing) out.push(`    ${arrow(e)}`);
  }
  if (n.rules.length) {
    out.push('  rules:');
    for (const r of n.rules) out.push(`    - ${r.text}${r.from !== n.id ? ` (from ${r.from})` : ''}`);
  }
  if (n.requirements.length) {
    out.push('  requirements:');
    for (const q of n.requirements) out.push(`    ${reqLine(q)}`);
  }
  if (n.todos.length) {
    out.push('  todos:');
    for (const t of n.todos) out.push(`    - ${todoLine(t)}`);
  }
  if (n.codeMap) {
    out.push(`  code map: ${n.codeMap.files} files, ${n.codeMap.lines} lines, ${n.codeMap.exported} exported symbols. Most central:`);
    for (const f of n.codeMap.top.slice(0, 4)) out.push(`    ${f.path} (${f.lines} lines)${f.symbols.length ? `: ${f.symbols.slice(0, 5).map((x) => x.name).join(', ')}` : ''}`);
    const deps = g.codeDeps.filter((d) => d.from === n.id);
    if (deps.length) out.push(`  code imports: ${deps.map((d) => `${d.to} (${d.count}${d.kind === 'undeclared' ? ', undeclared' : ''})`).join(', ')}`);
  }
  if (n.activity) {
    const v = n.activity;
    out.push(`  activity: ${v.commits} commits, ${v.prsOpen} open and ${v.prsMerged} merged PRs, ${v.authors} author${v.authors === 1 ? '' : 's'}`);
    for (const it of v.recent.slice(0, 5)) out.push(`    ${it.date.slice(0, 10)} ${it.id} ${it.type}${it.scope ? `(${it.scope})` : ''}: ${it.title}`);
  }
  if (n.prs.length) {
    out.push('  open pull requests:');
    for (const p of n.prs) out.push(`    #${p.number} ${p.title}`);
  }
  const inFlows = g.flows.filter((f) => f.steps.some((s) => s.from === n.id || s.to === n.id));
  if (inFlows.length) out.push(`  flows: ${inFlows.map((f) => f.id).join(', ')}`);
  if (n.children.length) {
    if (depth > 1) {
      for (const c of n.children) out.push('', ...nodeCard(g, ix.nodes.get(c)!, depth - 1));
    } else {
      out.push('  children:');
      for (const c of n.children) {
        const k = ix.nodes.get(c)!;
        out.push(`    ${k.id} (${k.kind}) [${STATUS_MARK[k.status]}]: ${k.role}`);
      }
    }
  }
  return out;
}

function resolveNodeRef(g: Graph, ref: string): GNode | null {
  const exact = g.nodes.find((n) => n.id === ref);
  if (exact) return exact;
  const hits = g.nodes.filter((n) => n.id.endsWith(`.${ref}`));
  return hits.length === 1 ? hits[0] : null;
}

export function show(g: Graph, ref: string, depth = 1): string {
  const ix = index(g);
  const r = resolveRef(refIndexOf(g), ref);
  if (!r) return /[#:~]/.test(ref) ? `Nothing named "${ref}".` : `Nothing named "${ref}". Try "armature orient" for the list of nodes, flows and changes.`;
  // A bare name can be a node, a shape, a flow and a change at once. Say so, and how to reach the others.
  const also = r.also.length ? `\n\n"${ref}" also names: ${r.also.join(', ')}. Use that form to see it.` : '';
  const covered = (id: string, out: string[]): void => {
    const reqs = covering(g, id);
    if (!reqs.length) return;
    out.push('  requirements that cover it:');
    for (const q of reqs) out.push(`    ${reqLine(q)}`);
  };
  if (r.type === 'interface') {
    const i = ix.nodes.get(r.node as string)!.interfaces.find((x) => x.ref === r.id)!;
    const out = [`interface ${ifaceLine(i)}`];
    if (i.dlq) out.push(`  dead letters go to: ${i.dlq}`);
    if (i.note) out.push(`  note: ${i.note}`);
    if (i.evidence !== 'seen' && i.status === 'built') out.push(i.evidence === 'unseen' ? '  in code: not found, though the node registers others of this kind.' : '  in code: not checked (nothing the code index reads registers it).');
    const users = g.edges.filter((e) => e.iface === i.ref);
    out.push(users.length ? '  used by:' : '  used by: nothing declared');
    for (const e of users) out.push(`    ${arrow(e)}`);
    covered(i.ref, out);
    for (const s of [...i.takes, ...i.gives]) {
      const sh = ix.shapes.get(s);
      if (sh) out.push('', ...shapeBlock(sh));
    }
    return out.join('\n');
  }
  if (r.type === 'link') {
    const e = g.edges.find((x) => x.ref === r.id)!;
    const out = [`link ${arrow(e)}`];
    if (e.note) out.push(`  note: ${e.note}`);
    const flows = g.flows.filter((f) => f.steps.some((s) => s.edge === e.id));
    if (flows.length) out.push(`  flows: ${flows.map((f) => f.id).join(', ')}`);
    covered(r.id, out);
    for (const s of [...e.shapes, ...e.returns]) {
      const sh = ix.shapes.get(s);
      if (sh) out.push('', ...shapeBlock(sh));
    }
    return out.join('\n');
  }
  if (r.type === 'requirement') {
    const q = ix.nodes.get(r.node as string)!.requirements.find((x) => x.ref === r.id)!;
    const out = [`requirement ${reqLine(q)}`];
    out.push(`  tag a test with: [req ${q.ref}]`);
    for (const e of q.evidence) out.push(`  ${e}`);
    return out.join('\n');
  }
  if (r.type === 'shape') {
    const shape = ix.shapes.get(r.id)!;
    const out = shapeBlock(shape);
    if (shape.modify) out.push(`  being altered by change: ${shape.modify} (fields tagged @planned are not in the code yet)`);
    const edges = g.edges.filter((e) => e.shapes.includes(r.id) || e.returns.includes(r.id));
    if (edges.length) {
      out.push('  travels on:');
      for (const e of edges) out.push(`    ${arrow(e)}`);
    }
    covered(r.id, out);
    return out.join('\n') + also;
  }
  if (r.type === 'flow') return showFlow(g, ix.flows.get(r.id)!) + also;
  if (r.type === 'change') return showChange(g, ix.changes.get(r.id)!) + also;
  if (r.type === 'story') return showStory(g.stories.find((st) => st.id === r.id)!) + also;
  if (r.type === 'beat') return beatBlock(beatOf(g, r.id)!, true).join('\n');
  return nodeCard(g, ix.nodes.get(r.id)!, depth).join('\n') + also;
}

function showFlow(g: Graph, f: Flow): string {
  const ix = index(g);
  const out = [`flow ${f.id}: ${f.headline}`];
  if (f.trigger) out.push(`  trigger: ${f.trigger}`);
  if (f.change) out.push(`  change: ${f.change}`);
  f.steps.forEach((s, i) => {
    const e = s.edge ? ix.edges.get(s.edge) : undefined;
    // A reply travels against its link: it is the answer to the call.
    const line = !e ? `${s.text} (no matching link)` : s.reply ? `${s.from} -> ${s.to}: ${e.returns.join(', ') || '(no shape)'} (the answer to ${e.from} calling ${e.iface ?? e.to})` : arrow(e);
    out.push(`  ${i + 1}. ${line}${s.note ? `  -- ${s.note}` : ''}`);
  });
  const reqs = covering(g, f.id);
  if (reqs.length) {
    out.push('  requirements that cover it:');
    for (const q of reqs) out.push(`    ${reqLine(q)}`);
  }
  return out.join('\n');
}

const STATE_MARK = { backed: 'backed', unbacked: 'UNBACKED', unchecked: 'unchecked' } as const;

function beatOf(g: Graph, ref: string): Beat | undefined {
  return (g.stories ?? []).flatMap((st) => st.beats).find((b) => b.ref === ref);
}

/** How many of a story's claims stand: " (4 beats, 1 unbacked, 1 unchecked)". */
function storyCounts(st: Story): string {
  const claims = st.beats.filter((b) => b.state);
  const un = claims.filter((b) => b.state === 'unbacked').length;
  const uc = claims.filter((b) => b.state === 'unchecked').length;
  return ` (${st.beats.length} beat${st.beats.length === 1 ? '' : 's'}${un ? `, ${un} unbacked` : ''}${uc ? `, ${uc} unchecked` : ''})`;
}

function backingLine(x: Backing): string {
  return `${x.type} ${x.id} [${STATE_MARK[x.state]}]${x.why.length ? `: ${x.why.join('; ')}` : ''}`;
}

/** One beat: its question, its claim and the state of the claim, and what backs it. */
function beatBlock(b: Beat, full: boolean): string[] {
  const head = `${full ? 'beat ' : ''}${b.ref}${b.state ? ` [${STATE_MARK[b.state]}]` : ''}`;
  const out = [head];
  const pad = '  ';
  if (b.asks) out.push(`${pad}asks: ${b.asks}`);
  if (b.claim) out.push(`${pad}claim: ${b.claim}`);
  else out.push(`${pad}no claim: nothing to check`);
  if (b.proof) out.push(`${pad}proof: ${b.proof}`);
  if (b.backing.length) {
    out.push(`${pad}backed by:`);
    for (const x of b.backing) out.push(`${pad}  ${backingLine(x)}`);
  } else if (b.claim) out.push(`${pad}backed by: nothing named, so the claim is unchecked`);
  if (b.renders.length) out.push(`${pad}renders: ${b.renders.join(', ')}${b.files.length && b.files.join(', ') !== b.renders.join(', ') ? ` (${b.files.length} file${b.files.length === 1 ? '' : 's'})` : ''}`);
  if (b.next) out.push(`${pad}next: ${b.story}/${b.next}`);
  if (b.leads?.length) out.push(`${pad}leads to: ${b.leads.join(', ')}`);
  if (b.change) out.push(`${pad}change: ${b.change}`);
  if (b.modify) out.push(`${pad}being altered by change: ${b.modify}`);
  if (b.retire) out.push(`${pad}being retired by change: ${b.retire}`);
  return out;
}

function showStory(st: Story): string {
  const out = [`story ${st.id}: ${st.title}${storyCounts(st)}`];
  if (st.headline) out.push(`  headline: ${st.headline}`);
  if (st.audience) out.push(`  audience: ${st.audience}`);
  if (st.entry) out.push('  entry: readers arrive here from outside');
  if (st.goal) out.push(`  goal: ${st.goal}`);
  if (st.change) out.push(`  change: ${st.change}`);
  if (st.modify) out.push(`  being altered by change: ${st.modify}`);
  if (st.retire) out.push(`  being retired by change: ${st.retire}`);
  out.push(`  file: ${st.file}`);
  st.beats.forEach((b, i) => {
    const [first, ...rest] = beatBlock(b, false);
    out.push(`  ${i + 1}. ${first}`, ...rest.map((l) => `     ${l.trimStart()}`));
  });
  return out.join('\n');
}

/** What "armature stories" prints: every story with the state of each beat's claim. */
export function storiesText(g: Graph): string {
  const stories = g.stories ?? [];
  if (!stories.length) return `No stories. A story is a page told in order: one file per page in ${g.system.dir}/stories/, with its beats, each beat's claim and what backs it.`;
  const out: string[] = [];
  for (const st of stories) {
    out.push(`${st.id}: ${st.title}${storyCounts(st)}`);
    for (const b of st.beats) {
      const claim = b.claim ? `: ${b.claim}` : ' (no claim)';
      out.push(`  [${b.state ? STATE_MARK[b.state] : '-'}] ${b.ref}${claim}`);
      for (const w of b.state && b.state !== 'backed' ? b.why : []) out.push(`      ${w}`);
    }
  }
  return out.join('\n');
}

/**
 * What "armature stories --json" prints: the manifest a page's build reads. Every story, its beats in
 * order with the files each renders and where it leads, whether a story is an entry, and the commit.
 * Nothing else from the model.
 */
export function storiesJson(g: Graph): string {
  const manifest = {
    commit: g.snapshot?.commit ?? null,
    stories: (g.stories ?? []).map((st) => ({ id: st.id, title: st.title, file: st.file, entry: st.entry === true, beats: st.beats.map((b) => ({ id: b.id, ref: b.ref, files: b.files, leads: b.leads ?? [] })) })),
  };
  return JSON.stringify(manifest, null, 2);
}

/** The beats that lean on what is being changed, for impact. */
function beatsLeaning(g: Graph, out: string[], hit: (b: Backing) => boolean): void {
  const beats = (g.stories ?? []).flatMap((st) => st.beats).filter((b) => b.backing.some(hit));
  if (!beats.length) return;
  out.push('  beats whose claims it backs (the page may promise less once this changes):');
  for (const b of beats) out.push(`    ${b.ref}${b.state ? ` [${STATE_MARK[b.state]}]` : ''}: ${b.claim}`);
}

function showChange(g: Graph, c: Change): string {
  const ix = index(g);
  const out = [`change ${changeLine(c)}`];
  if (c.why) out.push(`  why: ${c.why}`);
  if (c.doc) out.push(`  doc: ${c.doc}`);
  if (c.issue) out.push(`  issue: #${c.issue}`);
  if (c.after.length) out.push(`  after: ${c.after.map((a) => `${a}${c.waits.includes(a) ? ' (not done yet)' : ''}`).join(', ')}`);
  if (c.approval) {
    const drift = c.approval.added.length || c.approval.removed.length;
    out.push(`  approved by ${c.approval.by || 'unknown'} on ${c.approval.at.slice(0, 10)}${drift && c.state === 'approved' ? `. Since then: ${[...c.approval.added.map((e) => `added ${e.replace(/^\w+ /, '')}`), ...c.approval.removed.map((e) => `removed ${e.replace(/^\w+ /, '')}`)].join('; ')}. It needs approving again.` : ''}`);
  }
  if (c.doneWhen.length) {
    out.push('  done when:');
    for (const d of c.doneWhen) out.push(`    - ${d}`);
  }
  if (c.nodes.length) {
    out.push('  nodes:');
    for (const id of c.nodes) {
      const n = ix.nodes.get(id)!;
      out.push(`    ${n.id} [${STATUS_MARK[n.status]}]: ${n.role}`);
    }
  }
  if (c.interfaces.length) out.push(`  interfaces: ${c.interfaces.join(', ')}`);
  if (c.edges.length) {
    out.push('  links:');
    for (const id of c.edges) out.push(`    ${arrow(ix.edges.get(id)!)}`);
  }
  if (c.shapes.length) out.push(`  shapes: ${c.shapes.join(', ')}`);
  if (c.flows.length) out.push(`  flows: ${c.flows.join(', ')}`);
  if (c.stories?.length) out.push(`  stories: ${c.stories.join(', ')}`);
  if (c.beats?.length) {
    out.push('  beats:');
    for (const ref of c.beats) {
      const b = beatOf(g, ref);
      if (b) out.push(`    ${b.ref}${b.state ? ` [${STATE_MARK[b.state]}]` : ''}${b.claim ? `: ${b.claim}` : ''}`);
    }
  }
  if (c.expects?.length) {
    out.push('  expects:');
    for (const e of c.expects) out.push(`    ${e.beat}: ${e.text}`);
  }
  if (c.requirements.length) {
    out.push('  requirements:');
    for (const r of c.requirements) {
      const [nid, slug] = r.split(':');
      const q = ix.nodes.get(nid)?.requirements.find((x) => x.id === slug);
      if (q) out.push(`    ${reqLine(q)}`);
    }
  }
  const others = c.elements.filter((e) => !e.startsWith('add '));
  if (others.length) {
    out.push('  alters and retires:');
    for (const e of others) out.push(`    ${e}`);
  }
  if (c.state === 'proposed') out.push(`  This change is proposed. A person must approve it before it is implemented: "armature approve ${c.id}".`);
  return out.join('\n');
}

export function where(g: Graph, file: string): string {
  const n = ownerOf(g, file);
  if (!n) return `No node owns "${file}". If it is real source code, add it to a node's code globs (or to a new node) under ${g.system.dir}/nodes/.`;
  return [`"${file}" belongs to:`, '', ...nodeCard(g, n, 1)].join('\n');
}

export function impact(g: Graph, ref: string, depth = 3): string {
  const ix = index(g);
  const out: string[] = [];
  const r = resolveRef(refIndexOf(g), ref);
  if (!r) return `Nothing named "${ref}".`;
  const covered = (id: string): void => {
    const reqs = covering(g, id);
    if (!reqs.length) return;
    out.push('  requirements that cover it:');
    for (const q of reqs) out.push(`    ${reqLine(q)}`);
  };
  if (r.type === 'shape') {
    const id = r.id;
    out.push(`Changing shape ${id} touches:`);
    const edges = g.edges.filter((e) => e.shapes.includes(id) || e.returns.includes(id));
    const ifaces = g.nodes.flatMap((n) => n.interfaces).filter((i) => i.takes.includes(id) || i.gives.includes(id));
    // Shapes that embed it, and shapes that embed those: a change travels with all of them.
    const via = new Map<string, string>();
    for (let grew = true; grew; ) {
      grew = false;
      for (const s of g.shapes) {
        if (s.id === id || via.has(s.id)) continue;
        const holder = [id, ...via.keys()].find((k) => s.fields.some((f) => new RegExp(`\\b${k}\\b`).test(f.type)));
        if (holder) {
          via.set(s.id, holder);
          grew = true;
        }
      }
    }
    for (const i of ifaces) out.push(`  interface ${ifaceLine(i)}`);
    for (const e of edges) out.push(`  link ${arrow(e)}`);
    const nodes = new Set([...edges.flatMap((e) => [e.from, e.to]), ...ifaces.map((i) => i.node)]);
    for (const [s, holder] of via) {
      out.push(`  shape ${s} embeds it${holder === id ? '' : ` through ${holder}`}`);
      for (const i of g.nodes.flatMap((n) => n.interfaces).filter((x) => x.takes.includes(s) || x.gives.includes(s))) {
        out.push(`    interface ${ifaceLine(i)}`);
        nodes.add(i.node);
      }
      for (const e of g.edges.filter((x) => x.shapes.includes(s) || x.returns.includes(s))) {
        out.push(`    link ${arrow(e)}`);
        nodes.add(e.from).add(e.to);
      }
    }
    if (nodes.size) out.push(`  nodes whose code reads or writes it: ${[...nodes].join(', ')}`);
    covered(id);
    docsNaming(g, out, (x) => x.type === 'shape' && x.id === id);
    if (out.length === 1) out.push('  nothing declared.');
    return out.join('\n');
  }
  if (r.type === 'interface') {
    const i = ix.nodes.get(r.node as string)!.interfaces.find((x) => x.ref === r.id)!;
    out.push(`Changing interface ${i.ref} touches:`);
    const users = g.edges.filter((e) => e.iface === i.ref);
    for (const e of users) out.push(`  link ${arrow(e)}`);
    const flows = g.flows.filter((f) => f.steps.some((s) => s.edge && users.some((e) => e.id === s.edge)));
    if (flows.length) out.push(`  flows: ${flows.map((f) => f.id).join(', ')}`);
    if (i.auth || i.only?.length) out.push(`  Must hold: ${[i.auth ? `auth ${i.auth}` : '', i.only?.length ? `only ${i.only.join(', ')} may ${i.holds ? 'write' : 'use'} it` : ''].filter(Boolean).join('; ')}`);
    covered(i.ref);
    const linkRefs = new Set(users.map((e) => e.ref).filter(Boolean));
    beatsLeaning(g, out, (x) => (x.type === 'interface' && x.id === i.ref) || (x.type === 'link' && linkRefs.has(x.id)) || (x.type === 'flow' && flows.some((f) => f.id === x.id)));
    docsNaming(g, out, (x) => x.type === 'interface' && x.id === i.ref);
    if (out.length === 1) out.push('  nothing declared.');
    return out.join('\n');
  }
  if (r.type === 'link') {
    const e = g.edges.find((x) => x.ref === r.id)!;
    out.push(`Changing link ${r.id} touches:`);
    out.push(`  ${arrow(e)}`);
    const flows = g.flows.filter((f) => f.steps.some((s) => s.edge === e.id));
    if (flows.length) out.push(`  flows: ${flows.map((f) => f.id).join(', ')}`);
    covered(r.id);
    beatsLeaning(g, out, (x) => (x.type === 'link' && x.id === r.id) || (x.type === 'flow' && flows.some((f) => f.id === x.id)));
    docsNaming(g, out, (x) => x.type === 'link' && x.id === r.id);
    return out.join('\n');
  }
  if (r.type !== 'node') {
    // A flow, a change or a requirement: nothing in the model hangs off it, but documents may name it.
    out.push(`Changing ${r.type} ${r.id} touches:`);
    if (r.type === 'flow') covered(r.id);
    if (r.type === 'flow' || r.type === 'requirement') beatsLeaning(g, out, (x) => x.type === r.type && x.id === r.id);
    if (r.type === 'story' || r.type === 'beat') {
      const beats = r.type === 'story' ? g.stories.find((st) => st.id === r.id)!.beats : [beatOf(g, r.id)!];
      const files = [...new Set(beats.flatMap((b) => b.files))];
      if (files.length) out.push(`  files that draw it: ${files.join(', ')}`);
      const expecting = g.changes.filter((c) => c.expects?.some((e) => beats.some((b) => b.ref === e.beat)));
      if (expecting.length) out.push(`  changes that expect something of it: ${expecting.map((c) => `${c.id} [${c.state}]`).join(', ')}`);
    }
    docsNaming(g, out, (x) => x.type === r.type && x.id === r.id);
    if (out.length === 1) out.push('  nothing declared.');
    return out.join('\n');
  }
  const n = ix.nodes.get(r.id)!;
  const inside = (id: string): boolean => id === n.id || id.startsWith(`${n.id}.`);
  const incoming = g.edges.filter((e) => inside(e.to) && !inside(e.from));
  const outgoing = g.edges.filter((e) => inside(e.from) && !inside(e.to));
  out.push(`Changing node ${n.id} touches:`);
  if (incoming.length) {
    out.push('  nodes that send it data:');
    for (const e of incoming) out.push(`    ${arrow(e)}`);
  }
  if (outgoing.length) {
    out.push('  nodes it sends data to:');
    for (const e of outgoing) out.push(`    ${arrow(e)}`);
  }
  // Beyond its neighbours: where its data goes on to, and where the data it gets comes from.
  const reach = (forward: boolean): string[] => {
    const dist = new Map<string, number>();
    let frontier = new Set(g.nodes.filter((x) => inside(x.id)).map((x) => x.id));
    for (let d = 1; d <= depth && frontier.size; d++) {
      const next = new Set<string>();
      for (const e of g.edges) {
        const [a, b] = forward ? [e.from, e.to] : [e.to, e.from];
        if (!frontier.has(a) || inside(b) || dist.has(b)) continue;
        dist.set(b, d);
        next.add(b);
      }
      frontier = next;
    }
    return [...dist].filter(([, d]) => d > 1).sort((x, y) => x[1] - y[1] || x[0].localeCompare(y[0])).map(([id, d]) => `${id} (${d} links away)`);
  };
  const down = reach(true);
  const up = reach(false);
  if (down.length) out.push(`  its data goes on to: ${down.join(', ')}`);
  if (up.length) out.push(`  the data it gets comes from: ${up.join(', ')}`);
  const flows = g.flows.filter((f) => f.steps.some((s) => inside(s.from) || inside(s.to)));
  if (flows.length) out.push(`  flows: ${flows.map((f) => f.id).join(', ')}`);
  const reqs = g.nodes.filter((x) => inside(x.id)).flatMap((x) => x.requirements);
  if (reqs.length) {
    out.push('  requirements that must keep holding:');
    for (const q of reqs) out.push(`    ${reqLine(q)}`);
  }
  // A beat leans on the node through anything inside it, or through a flow that passes it.
  beatsLeaning(g, out, (x) => (!!x.node && inside(x.node)) || (x.type === 'flow' && flows.some((f) => f.id === x.id)));
  const hold = mustHold(g, g.nodes.filter((x) => inside(x.id)).map((x) => x.id));
  if (hold.length) out.push('  Must hold (check, approval and the gate refuse work that breaks a boundary, an auth, an allow-list or the data policy):', ...hold.map((l) => `  ${l}`));
  docsNaming(g, out, (x) => !!x.node && inside(x.node));
  if (out.length === 1) out.push('  nothing declared.');
  return out.join('\n');
}

/** Documents whose header or [[references]] name an element: they need a look when it changes. */
function docsNaming(g: Graph, out: string[], hit: (r: DocRef) => boolean): void {
  const docs = g.docs.filter((d) => d.refs.some(hit));
  if (!docs.length) return;
  out.push('  documents that name it (update them in the same change):');
  for (const d of docs.slice(0, 12)) out.push(`    ${d.path}${d.kind ? ` (${d.kind})` : ''}: ${d.title}`);
  if (docs.length > 12) out.push(`    … ${docs.length - 12} more`);
}

export function status(g: Graph): string {
  const leaves = g.nodes.filter((n) => n.children.length === 0);
  const counts = new Map<Status, number>();
  for (const n of leaves) counts.set(n.status, (counts.get(n.status) ?? 0) + 1);
  const out = [`${g.system.name}: ${leaves.length} leaf nodes`];
  for (const s of ['verified', 'built', 'building', 'planned', 'stale', 'failing', 'retiring'] as Status[]) {
    const c = counts.get(s);
    if (c) out.push(`  ${s.padEnd(9)} ${c}  ${leaves.filter((n) => n.status === s).map((n) => n.id).join(', ')}`);
  }
  const reqs = g.nodes.flatMap((n) => n.requirements);
  if (reqs.length) {
    out.push(`requirements: ${reqs.filter((q) => q.state === 'verified').length} verified, ${reqs.filter((q) => q.state === 'failing').length} failing, ${reqs.filter((q) => q.state === 'unverified').length} unverified`);
  }
  if (reqs.length && g.system.reports.junit === 0) {
    out.push('reports: no JUnit test report found, so no requirement can be verified yet. Run the tests with a JUnit reporter into armature/.cache/reports/ (or set "reports:" in armature/system.yaml), then run this again.');
  } else out.push(`reports: ${g.system.reports.junit} JUnit, ${g.system.reports.lcov} lcov${g.system.reports.at ? ` (newest test report written ${g.system.reports.at.slice(0, 16).replace('T', ' ')} UTC; a pass counts only while the report is newer than the code)` : ''}`);
  if (g.changes.length) {
    out.push('changes:');
    for (const c of g.changes) out.push(`  ${changeLine(c)}`);
  }
  const all = g.nodes.flatMap((n) => n.todos);
  if (all.length) {
    const debt = all.filter((t) => t.kind === 'debt').length;
    out.push(`todos: ${all.length} (${debt} debt). Run "armature todos" for the list.`);
  }
  return out.join('\n');
}

/** Commit and pull-request activity per node, busiest first. */
export function activity(g: Graph): string {
  const a = g.activity;
  if (!a) return 'No activity data. This needs a git repository.';
  const out = [`Last ${a.days} days: ${a.commits} commits (${a.conventional} follow Conventional Commits)${a.prsLoaded ? `, ${a.prs} pull requests` : '; pull requests not loaded (add --github)'}.`];
  const types = Object.entries(a.byType).sort((x, y) => y[1] - x[1]).map(([t, c]) => `${t} ${c}`).join(', ');
  if (types) out.push(`By type: ${types}.`);
  // Busiest first, with each parent followed by its own children.
  const rows: GNode[] = [];
  const walk = (parent: string | null): void => {
    for (const n of g.nodes.filter((x) => x.parent === parent && x.activity).sort((x, y) => total(y) - total(x))) {
      rows.push(n);
      walk(n.id);
    }
  };
  walk(null);
  out.push('Per node (parents include their children):');
  for (const n of rows.slice(0, 60)) {
    const v = n.activity!;
    const prs = v.prsOpen + v.prsMerged + v.prsClosed;
    const top = Object.entries(v.byType).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([t, c]) => `${t} ${c}`).join(', ');
    out.push(`  ${'  '.repeat(n.depth)}${n.id}: ${v.commits} commits${prs ? `, ${prs} PRs (${v.prsOpen} open)` : ''}, ${v.authors} author${v.authors === 1 ? '' : 's'} [${top}]`);
  }
  if (a.unmatchedScopes.length) out.push(`Scopes that match no node: ${a.unmatchedScopes.map((u) => `${u.scope} (${u.count})`).join(', ')}. Add "scopes:" to a node to claim one.`);
  if (a.unmapped) out.push(`${a.unmapped} items touched no modelled file and carried no known scope.`);
  return out.join('\n');
}

function total(n: GNode): number {
  const v = n.activity;
  return v ? v.commits + v.prsOpen + v.prsMerged + v.prsClosed : 0;
}

/** One document on one line: path, kind, title and its status (computed for plans). */
function docLine(d: DocInfo, tag = ''): string {
  const st = d.state ?? (d.status ? `status: ${d.status}` : '');
  return `${d.path}: ${d.title}${d.kind ? ` (${d.kind})` : ''}${st ? ` (${st})` : ''}${d.supersededBy ? ` (superseded by ${d.supersededBy})` : ''}${tag}`;
}

/** Plans and documents about a node and what is inside it, about a shape, flow or change, or the whole library. */
export function docsText(g: Graph, ref?: string, opts: { loose?: boolean } = {}): string {
  const rank = { declared: 3, inside: 2, mentions: 1 } as const;
  if (opts.loose) {
    const loose = g.docs.filter((d) => d.loose);
    if (!loose.length) return 'Every document is tied to the model.';
    const out = [`${loose.length} document${loose.length === 1 ? ' is' : 's are'} not tied to the model. Give each a header (kind, about), or list it under a node's "docs:". The nodes each one mentions most are a starting point for "about":`];
    for (const d of loose.slice(0, 200)) {
      const hint = d.links.slice(0, 4).map((l) => l.node).join(', ');
      out.push(`  ${d.path}: ${d.title}${hint ? `  -> mentions ${hint}` : ''}`);
    }
    if (loose.length > 200) out.push(`  … ${loose.length - 200} more`);
    return out.join('\n');
  }
  let scope: GNode | null = null;
  if (ref) {
    scope = g.nodes.find((n) => n.id === ref) ?? null;
    if (!scope && !ref.includes('#') && !ref.includes(':')) {
      const hits = g.nodes.filter((n) => n.id.endsWith(`.${ref}`));
      scope = hits.length === 1 ? hits[0] : null;
    }
    const r = scope ? null : resolveRef(refIndexOf(g), ref);
    if (r?.type === 'node') scope = g.nodes.find((n) => n.id === r.id) ?? null;
    if (!scope) {
      // Not a node: a shape, interface, link, requirement, flow or change that documents name.
      if (!r) return `Nothing named "${ref}".`;
      const change = r.type === 'change' ? g.changes.find((c) => c.id === r.id) : undefined;
      const named = g.docs.filter((d) => d.refs.some((x) => x.type === r.type && x.id === r.id) || (change && d.changes.includes(change.id)));
      const out = [`Documents that name ${r.id}:`];
      if (change) out.push(`  change ${change.id} [${change.state}] ${change.title}`);
      for (const d of named) out.push(`  ${docLine(d)}`);
      if (!named.length) out.push('  none.');
      return out.join('\n');
    }
  }
  const byPath = new Map(g.docs.map((d) => [d.path, d]));
  const best = new Map<string, { how: keyof typeof rank; count: number; via: string }>();
  for (const n of g.nodes) {
    if (scope && !(n.id === scope.id || n.id.startsWith(`${scope.id}.`))) continue;
    for (const l of n.docs) {
      const prev = best.get(l.path);
      if (!prev || rank[l.how] > rank[prev.how]) best.set(l.path, { how: l.how, count: (prev?.count ?? 0) + l.count, via: n.id });
      else prev.count += l.count;
    }
  }
  const list = scope ? [...best].map(([p, v]) => ({ d: byPath.get(p)!, ...v })) : g.docs.map((d) => ({ d, how: 'mentions' as const, count: d.links.length, via: '' }));
  list.sort((a, b) => rank[b.how] - rank[a.how] || b.count - a.count || a.d.path.localeCompare(b.d.path));
  const inside = (id: string): boolean => !scope || id === scope.id || id.startsWith(`${scope.id}.`);
  const plans = g.changes.filter((c) => c.nodes.some(inside) || c.interfaces.some((r) => inside(r.split('#')[0])) || c.requirements.some((r) => inside(r.split(':')[0])));
  const tied = g.docs.filter((d) => d.model).length;
  const out: string[] = [scope ? `Plans and documents for ${scope.id}:` : `${g.docs.length} documents in the repo, ${tied} with a header that ties them to the model.`];
  if (plans.length) {
    out.push('plans:');
    for (const c of plans) out.push(`  ${c.id} [${c.state}] ${c.title}${c.doc ? `  -> ${c.doc}` : ''}`);
  }
  out.push('documents (read the files directly):');
  for (const x of list.slice(0, scope ? 40 : 300)) {
    const tag = scope ? ` [${x.how === 'declared' ? 'named in the model' : x.how === 'inside' ? 'inside its code' : `mentions it ${x.count}x`}${x.via && x.via !== scope.id ? `, ${x.via}` : ''}]` : x.d.links.length ? ` [${x.d.links.slice(0, 3).map((l) => l.node).join(', ')}${x.d.links.length > 3 ? ', …' : ''}]` : '';
    out.push(`  ${docLine(x.d, tag)}`);
  }
  if (list.length > (scope ? 40 : 300)) out.push(`  … ${list.length - (scope ? 40 : 300)} more`);
  const looseCount = scope ? 0 : g.docs.filter((d) => d.loose).length;
  if (looseCount) out.push(`${looseCount} not tied to the model: "armature docs --loose".`);
  return out.join('\n');
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 } as const;

function todoLine(t: Todo): string {
  const meta = [t.kind, t.priority !== 'medium' ? t.priority : '', t.owner ? `@${t.owner}` : '', t.issue ? `#${t.issue}` : ''].filter(Boolean).join(', ');
  return `[${meta}] ${t.text}`;
}

/** Every todo in the model, most urgent first. `kind` narrows to one kind, for example "debt". */
export function todos(g: Graph, kind?: string): string {
  const all = g.nodes.flatMap((n) => n.todos).filter((t) => !kind || t.kind === kind);
  if (all.length === 0) return kind ? `No ${kind} todos.` : 'No todos.';
  all.sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.node.localeCompare(b.node));
  const out = [`${all.length} todo${all.length === 1 ? '' : 's'}${kind ? ` of kind ${kind}` : ''}, most urgent first:`];
  for (const t of all) out.push(`  ${t.node}: ${todoLine(t)}`);
  return out.join('\n');
}

/** Errors first, then warnings in two groups: where the model is wrong, then where it is incomplete. */
export function formatProblems(problems: Problem[], accepted = 0): string {
  const errors = problems.filter((p) => p.level === 'error');
  const warnings = problems.filter((p) => p.level === 'warning');
  const wrong = warnings.filter((p) => (p.group ?? warningGroup(p.code)) === 'wrong');
  const incomplete = warnings.filter((p) => (p.group ?? warningGroup(p.code)) === 'incomplete');
  const out: string[] = [];
  const fmt = (p: Problem): string => `  ${p.level === 'error' ? 'error  ' : 'warning'} [${p.code}] ${p.message}${p.file ? `  (${p.file})` : ''}`;
  if (errors.length) {
    out.push(`Errors: the model is broken (${errors.length})`);
    for (const p of errors) out.push(fmt(p));
  }
  for (const [list, group] of [[wrong, 'wrong'], [incomplete, 'incomplete']] as const) {
    if (!list.length) continue;
    if (out.length) out.push('');
    out.push(`${GROUP_TITLE[group]} (${list.length})`);
    for (const p of list) out.push(fmt(p));
  }
  if (out.length) out.push('');
  out.push(`${errors.length} error${errors.length === 1 ? '' : 's'}, ${warnings.length} warning${warnings.length === 1 ? '' : 's'}: ${wrong.length} wrong, ${incomplete.length} incomplete.${accepted ? ` ${accepted} more accepted in system.yaml.` : ''}`);
  return out.join('\n');
}

/** How data gets from one node to another along the declared links, in the direction the data moves. */
export function pathText(g: Graph, from: string, to: string): string {
  const a = resolveNodeRef(g, from);
  const b = resolveNodeRef(g, to);
  if (!a || !b) return `Nothing named "${!a ? from : to}".`;
  const within = (id: string, anc: string): boolean => id === anc || id.startsWith(`${anc}.`);
  type Hop = { e: Edge; from: string; to: string; reply: boolean };
  // A call that gives something back also moves data from the target to the caller.
  const hops: Hop[] = g.edges.flatMap((e) => [
    { e, from: e.from, to: e.to, reply: false },
    ...(e.verb === 'calls' && e.returns.length ? [{ e, from: e.to, to: e.from, reply: true }] : []),
  ]);
  const search = (src: GNode, dst: GNode): Hop[] | null => {
    const prev = new Map<string, Hop>();
    const seen = new Set(g.nodes.filter((n) => within(n.id, src.id)).map((n) => n.id));
    let frontier = new Set(seen);
    while (frontier.size) {
      const next = new Set<string>();
      for (const h of hops) {
        if (!frontier.has(h.from) || seen.has(h.to)) continue;
        seen.add(h.to);
        prev.set(h.to, h);
        next.add(h.to);
        if (!within(h.to, dst.id)) continue;
        const path: Hop[] = [];
        for (let cur: string | undefined = h.to; cur && prev.has(cur); cur = prev.get(cur)!.from) path.unshift(prev.get(cur)!);
        return path;
      }
      frontier = next;
    }
    return null;
  };
  const lines = (path: Hop[]): string[] =>
    path.map((h, i) => `  ${i + 1}. ${h.reply ? `${h.from} -> ${h.to}: ${h.e.returns.join(', ')} (the answer to ${h.e.from} calling ${h.e.iface ?? h.e.to})` : arrow(h.e)}`);
  const there = search(a, b);
  if (there) return [`Data gets from ${a.id} to ${b.id} in ${there.length} step${there.length === 1 ? '' : 's'}:`, ...lines(there)].join('\n');
  const back = search(b, a);
  if (back) return [`No declared link carries data from ${a.id} to ${b.id}. The other way, ${b.id} reaches ${a.id} in ${back.length} step${back.length === 1 ? '' : 's'}:`, ...lines(back)].join('\n');
  return `No declared links connect ${a.id} and ${b.id}, in either direction.`;
}

/** Where a shape, or every field carrying a tag such as @pii, is held and where it goes. */
export function traceText(g: Graph, what: string): string {
  const tag = what.startsWith('@') ? what.slice(1) : null;
  const out: string[] = [];
  let start: string[];
  if (tag) {
    const fields = g.shapes.flatMap((s) => s.fields.filter((f) => f.tags.includes(tag)).map((f) => `${s.id}.${f.name}`));
    if (!fields.length) return `No field is tagged @${tag}.`;
    start = [...new Set(fields.map((f) => f.split('.')[0]))];
    out.push(`@${tag} marks ${fields.length} field${fields.length === 1 ? '' : 's'}: ${fields.join(', ')}`);
  } else {
    const r = resolveRef(refIndexOf(g), what.startsWith('shape:') ? what : `shape:${what}`);
    if (!r) return `No shape "${what}". Give a Shape, or a tag such as @pii.`;
    start = [r.id];
    out.push(`Tracing shape ${r.id}:`);
  }
  // The shapes that carry it: the ones named, and every shape that embeds one of them.
  const carriers = new Map<string, string>(start.map((s) => [s, '']));
  for (let grew = true; grew; ) {
    grew = false;
    for (const s of g.shapes) {
      if (carriers.has(s.id)) continue;
      const holder = [...carriers.keys()].find((k) => s.fields.some((f) => new RegExp(`\\b${k}\\b`).test(f.type)));
      if (holder) {
        carriers.set(s.id, holder);
        grew = true;
      }
    }
  }
  const embedded = [...carriers].filter(([, holder]) => holder);
  if (embedded.length) out.push(`also carried inside: ${embedded.map(([s, holder]) => `${s} (embeds ${holder})`).join(', ')}`);
  const has = (list: string[]): boolean => list.some((x) => carriers.has(x));
  const nodes = new Map(g.nodes.map((n) => [n.id, n]));
  const held = g.nodes.flatMap((n) => n.interfaces).filter((i) => i.holds && has(i.takes));
  if (held.length) out.push('held in:', ...held.map((i) => `  ${i.ref}${i.status !== 'built' ? ` [${i.status}]` : ''}`));
  // Who ends up with the data: the far end of a link, and the caller when it comes back as an answer.
  // A call can do both, and each direction is its own move.
  const moves: Array<{ to: string; line: string }> = [];
  for (const e of g.edges) {
    if (has(e.shapes)) moves.push({ to: e.to, line: arrow(e) });
    if (has(e.returns)) moves.push({ to: e.from, line: `${arrow(e)}  (comes back to ${e.from})` });
  }
  const outside = moves.filter((m) => nodes.get(m.to)?.kind === 'external');
  if (outside.length) out.push('leaves the system to:', ...outside.map((m) => `  ${m.to}: ${m.line}`));
  const rest = moves.filter((m) => !outside.includes(m));
  if (rest.length) out.push('moves on:', ...rest.map((m) => `  ${m.line}`));
  const accepted = g.nodes.flatMap((n) => n.interfaces).filter((i) => !i.holds && (has(i.takes) || has(i.gives)));
  if (accepted.length) out.push(`passes through interfaces: ${accepted.map((i) => i.ref).join(', ')}`);
  if (!held.length && !moves.length && !accepted.length) out.push('It is not held anywhere and no link or interface carries it.');
  else if (!outside.length) out.push('No declared link carries it to an outside system.');
  return out.join('\n');
}
