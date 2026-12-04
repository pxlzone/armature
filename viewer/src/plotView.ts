// The plot as one screen shows it: every story a column, its beats down the column in the order of
// the file, the goals in a last column, and a line for every way a reader can take. The stories and
// the ways come from the compiler (graph.plot); this file only places them. No layout engine: a
// column per story reads as the page it is, and the same model always draws the same picture.
import type { Beat, ClaimState, Graph, PlotWay, Story } from '../../src/types.ts';

export const COL_W = 264;
export const COL_GAP = 96;
export const STORY_HEAD = 78;
export const BEAT_H = 66;
export const BEAT_GAP = 16;
export const PAD = 14;
export const GOAL_W = 190;
export const GOAL_H = 54;
export const ROW_GAP = 70;
const TOP = 40;
const LEFT = 60;

export type Standing = ClaimState | 'none';

export interface PlotTile {
  /** `s:<story>`, a beat's ref (story/beat), or `g:<reference>` for a goal. */
  id: string;
  kind: 'story' | 'beat' | 'goal';
  x: number;
  y: number;
  w: number;
  h: number;
  story?: Story;
  beat?: Beat;
  /** A beat's place in its story, from 1. */
  n?: number;
  /** For a story: whether its beats are drawn. */
  open?: boolean;
  /** For a goal: the reference it names, and the node it belongs to when the model has one. */
  goal?: string;
  node?: string;
  /** Drawn as planned: an open change adds it. */
  planned: boolean;
  /** An open change alters or retires it. */
  touched: boolean;
}

export interface PlotLine {
  id: string;
  from: string;
  to: string;
  kind: PlotWay['kind'];
  /** How many ways this line stands for, when beats inside a closed story are drawn as one. */
  count: number;
  d: string;
}

export interface PlotView {
  tiles: PlotTile[];
  lines: PlotLine[];
  width: number;
  height: number;
}

/** How a beat's claim stands, or "none" for a beat that makes no claim. */
export function standing(b: Beat): Standing {
  return b.claim ? b.state ?? 'unchecked' : 'none';
}

/** A mark and a word for each standing, so the state never rests on colour alone. */
export const STANDING: Record<Standing, { mark: string; word: string }> = {
  backed: { mark: '✓', word: 'backed' },
  unbacked: { mark: '✕', word: 'unbacked' },
  unchecked: { mark: '?', word: 'unchecked' },
  none: { mark: '–', word: 'no claim' },
};

/** How many of a story's claims do not stand: unbacked or unchecked. */
export function notStanding(st: Story): number {
  return st.beats.filter((b) => b.claim && b.state !== 'backed').length;
}

const openChange = (g: Graph, id: string | undefined): boolean => {
  const c = id ? g.changes.find((x) => x.id === id) : undefined;
  return !!c && (c.state === 'proposed' || c.state === 'approved');
};

/** Which tile stands for a beat, a story or a goal right now: a beat inside a closed story is its story. */
function tileOf(target: string, kind: PlotWay['kind'], open: Set<string>, stories: Map<string, Story>): string | null {
  if (kind === 'goal') return `g:${target}`;
  const [story, beat] = target.split('/');
  if (!stories.has(story!)) return null;
  return beat && open.has(story!) ? target : `s:${story}`;
}

/** A curve from the right or bottom of one tile to another, leaving and arriving level so lines read as ways. */
function curve(a: PlotTile, b: PlotTile, kind: PlotWay['kind']): string {
  if (kind === 'follows') {
    const x = a.x + a.w / 2;
    return `M${x} ${a.y + a.h} L${x} ${b.y}`;
  }
  if (kind === 'next') {
    // A jump inside a story bows out on the left of the column.
    const x = a.x;
    const bow = 34;
    return `M${x} ${a.y + a.h / 2} C${x - bow} ${a.y + a.h / 2}, ${x - bow} ${b.y + b.h / 2}, ${b.x} ${b.y + b.h / 2}`;
  }
  const forward = b.x >= a.x + a.w;
  const back = b.x + b.w <= a.x;
  const y1 = a.y + a.h / 2;
  const y2 = b.kind === 'story' ? b.y + Math.min(STORY_HEAD / 2, b.h / 2) : b.y + b.h / 2;
  if (!forward && !back) {
    // The same column in another row: leave and arrive on the right, bowing out.
    const x1 = a.x + a.w;
    const x2 = b.x + b.w;
    const bow = 46;
    return `M${x1} ${y1} C${x1 + bow} ${y1}, ${x2 + bow} ${y2}, ${x2} ${y2}`;
  }
  const x1 = forward ? a.x + a.w : a.x;
  const x2 = forward ? b.x : b.x + b.w;
  const pull = Math.max(40, Math.abs(x2 - x1) / 2);
  return `M${x1} ${y1} C${x1 + (forward ? pull : -pull)} ${y1}, ${x2 + (forward ? -pull : pull)} ${y2}, ${x2} ${y2}`;
}

/** The shape a screen's map area has, wider than tall. */
const SCREEN = 1.7;

/** How many stories to put in a row so that the picture's width over its height is nearest a screen's. */
export function bestPerRow(heights: number[]): number {
  let best = 1;
  let bestOff = Infinity;
  for (let n = 1; n <= heights.length; n++) {
    let h = 0;
    for (let i = 0; i < heights.length; i += n) h += Math.max(...heights.slice(i, i + n)) + ROW_GAP;
    const w = Math.min(n, heights.length) * (COL_W + COL_GAP);
    const off = Math.abs(Math.log(w / h / SCREEN));
    if (off < bestOff - 1e-9) {
      bestOff = off;
      best = n;
    }
  }
  return best;
}

/**
 * Places the plot. `open` holds the ids of the stories whose beats are drawn; a closed story is one
 * tile, and the ways of the beats inside it are drawn from the story itself.
 */
export function buildPlotView(g: Graph, open: Set<string>): PlotView {
  const byId = new Map((g.stories ?? []).map((st) => [st.id, st]));
  const order = (g.plot?.stories ?? []).filter((id) => byId.has(id));
  for (const st of g.stories ?? []) if (!order.includes(st.id)) order.push(st.id);
  const tiles = new Map<string, PlotTile>();
  // Stories fill rows, left to right in the order a reader reaches them, so a large site stays
  // readable; a row is as tall as its tallest story.
  const heightOf = (st: Story): number => (open.has(st.id) ? STORY_HEAD + PAD + st.beats.length * (BEAT_H + BEAT_GAP) - BEAT_GAP + PAD : STORY_HEAD + 30);
  // As many stories to a row as brings the whole picture closest to the shape of a screen.
  const perRow = bestPerRow(order.map((id) => heightOf(byId.get(id)!)));
  let y = TOP;
  let right = LEFT;
  for (let r = 0; r * perRow < order.length; r++) {
    const row = order.slice(r * perRow, (r + 1) * perRow).map((id) => byId.get(id)!);
    let x = LEFT;
    for (const st of row) {
      const isOpen = open.has(st.id);
      const added = openChange(g, st.change);
      tiles.set(`s:${st.id}`, { id: `s:${st.id}`, kind: 'story', x, y, w: COL_W, h: heightOf(st), story: st, open: isOpen, planned: added, touched: openChange(g, st.modify) || openChange(g, st.retire) });
      if (isOpen) {
        st.beats.forEach((b, i) => {
          tiles.set(b.ref, {
            id: b.ref, kind: 'beat', x: x + PAD, y: y + STORY_HEAD + PAD + i * (BEAT_H + BEAT_GAP), w: COL_W - PAD * 2, h: BEAT_H, story: st, beat: b, n: i + 1,
            planned: added || openChange(g, b.change), touched: openChange(g, b.modify) || openChange(g, b.retire),
          });
        });
      }
      x += COL_W + COL_GAP;
    }
    right = Math.max(right, x);
    y += Math.max(...row.map(heightOf)) + ROW_GAP;
  }
  let bottom = y - ROW_GAP;
  let x = right;

  // Goals: one tile for each thing stories end in, so every story that ends there meets at it.
  const goals = [...new Set((g.plot?.ways ?? []).filter((w) => w.kind === 'goal').map((w) => w.to))];
  goals.forEach((ref, i) => {
    const hash = ref.indexOf('#');
    const named = hash > 0 ? ref.slice(0, hash) : ref;
    const node = g.nodes.find((n) => n.id === named)?.id;
    tiles.set(`g:${ref}`, { id: `g:${ref}`, kind: 'goal', x, y: TOP + 12 + i * (GOAL_H + 26), w: GOAL_W, h: GOAL_H, goal: ref, ...(node ? { node } : {}), planned: false, touched: false });
    bottom = Math.max(bottom, TOP + 12 + i * (GOAL_H + 26) + GOAL_H);
  });
  if (goals.length) x += GOAL_W + COL_GAP;

  const lines = new Map<string, PlotLine>();
  for (const w of g.plot?.ways ?? []) {
    const from = tileOf(w.from, 'follows', open, byId);
    const to = tileOf(w.to, w.kind, open, byId);
    // A way between two beats of the same closed story is inside its one tile.
    if (!from || !to || from === to) continue;
    const a = tiles.get(from);
    const b = tiles.get(to);
    if (!a || !b) continue;
    const id = `${from}>${to}|${w.kind}`;
    const had = lines.get(id);
    if (had) had.count += 1;
    else lines.set(id, { id, from, to, kind: w.kind, count: 1, d: curve(a, b, w.kind) });
  }
  return { tiles: [...tiles.values()], lines: [...lines.values()], width: x - COL_GAP + LEFT, height: bottom + 60 };
}

/** The beats whose claims lean on a node, or on anything inside it: what a page may promise less of once it changes. */
export function beatsLeaning(g: Graph, node: string): Beat[] {
  return (g.stories ?? []).flatMap((st) => st.beats).filter((b) => b.backing.some((x) => x.node === node || (x.node ?? '').startsWith(`${node}.`)));
}

/** What a change does to the plot: the stories and beats it adds, alters, retires or expects something of. */
export function changeOnPlot(g: Graph, change: string): { stories: string[]; beats: string[] } {
  const stories: string[] = [];
  const beats = new Set<string>();
  for (const st of g.stories ?? []) {
    const whole = st.change === change || st.retire === change;
    if (whole || st.modify === change) stories.push(st.id);
    for (const b of st.beats) if (whole || b.change === change || b.modify === change || b.retire === change) beats.add(b.ref);
  }
  for (const e of g.changes.find((c) => c.id === change)?.expects ?? []) beats.add(e.beat);
  const known = new Set((g.stories ?? []).flatMap((st) => st.beats.map((b) => b.ref)));
  return { stories, beats: [...beats].filter((b) => known.has(b)) };
}

