// The plot: a site's whole story. Every story, every beat in order, and the ways a reader can take:
// to the following beat, a jump inside the story, a way to another page, and the goal a story ends in.
// This module joins the stories the model holds into that one map and says where it breaks. It reads
// no file, and the viewer draws what it returns without deciding anything itself.
import type { Plot, PlotWay, Problem, Story } from './types.js';
import { warningGroup } from './types.js';

/** What a goal names, as the compiler resolves it: the canonical reference, or null when it names nothing. */
export type ResolveGoal = (text: string) => string | null;

/** The story a "leads" entry lands in: `story` or `story/beat`. */
const storyOf = (target: string): string => target.split('/')[0]!;

export function buildPlot(stories: Story[], resolveGoal: ResolveGoal = (t) => t): { plot: Plot; problems: Problem[] } {
  const problems: Problem[] = [];
  const ways: PlotWay[] = [];
  if (!stories.length) return { plot: { stories: [], ways }, problems };

  const reached = new Set<string>();
  for (const st of stories) {
    st.beats.forEach((b, i) => {
      // "next" replaces the following beat; with neither, the story's last beat has no way on inside it.
      if (b.next) ways.push({ from: b.ref, to: `${st.id}/${b.next}`, kind: 'next' });
      else if (i < st.beats.length - 1) ways.push({ from: b.ref, to: st.beats[i + 1]!.ref, kind: 'follows' });
      for (const target of b.leads ?? []) {
        ways.push({ from: b.ref, to: target, kind: 'leads' });
        reached.add(storyOf(target));
      }
    });
    const last = st.beats[st.beats.length - 1];
    if (last && st.goal) ways.push({ from: last.ref, to: resolveGoal(st.goal) ?? st.goal, kind: 'goal' });
  }

  // The order a reader can reach the stories in: entries first, then what they lead to, breadth
  // first, so a story reached only through a loop still gets one place. What nothing reaches comes last.
  const byId = new Map(stories.map((st) => [st.id, st]));
  const order: string[] = [];
  const placed = new Set<string>();
  const queue = stories.filter((st) => st.entry).map((st) => st.id);
  const place = (start: string[]): void => {
    const q = [...start];
    while (q.length) {
      const id = q.shift()!;
      if (placed.has(id) || !byId.has(id)) continue;
      placed.add(id);
      order.push(id);
      for (const b of byId.get(id)!.beats) for (const t of b.leads ?? []) q.push(storyOf(t));
    }
  };
  place(queue);
  for (const st of stories) place([st.id]);

  // The breaks are said only once the model speaks of a plot at all: a model whose stories name no
  // entry and no way to another page reads exactly as it did before the plot existed.
  const spoken = stories.some((st) => st.entry || st.beats.some((b) => (b.leads ?? []).length > 0));
  if (spoken) {
    const warn = (code: string, message: string, st: Story): void => {
      problems.push({ level: 'warning', code, message, ref: st.id, file: st.file, group: warningGroup(code) });
    };
    for (const st of stories) {
      if (!st.entry && !reached.has(st.id)) {
        warn('unreached-story', `No beat leads to story "${st.id}", and it is not marked as an entry. Add it to the "leads:" of the beat that sends a reader there, or write "entry: true" if readers arrive from outside.`, st);
      }
      const last = st.beats[st.beats.length - 1];
      if (!st.goal && last && !(last.leads ?? []).length) {
        warn('dead-end-story', `Story "${st.id}" ends with no way on: it has no "goal:", and its last beat "${last.ref}" leads nowhere.`, st);
      }
    }
  }
  return { plot: { stories: order, ways }, problems };
}
