// Stories: a page told in order, as beats. Each beat holds the question a reader has there, the claim
// the page makes, and the parts of the model that back the claim. This module reads armature/stories/,
// resolves what each beat names and holds every claim against the status the compiler computed.
// Joining beats to changes, and putting stories on the graph, stay in the compiler.
import fs from 'node:fs';
import path from 'node:path';
import picomatch from 'picomatch';
import type { Resolved } from './refs.js';
import type { Backing, Beat, ChangeState, ClaimState, DocRefType, Problem, Story } from './types.js';
import { warningGroup } from './types.js';

/** One reason a backing does not stand, or could not be checked. `under` is the change that plans or builds it. */
export interface Cause {
  text: string;
  under?: string;
}

/** What the compiler says about one resolved reference. */
export interface Standing {
  state: ClaimState;
  causes: Cause[];
}

export interface StoryContext {
  /** The repo root, absolute. */
  root: string;
  /** The model folder, relative to the root. */
  dir: string;
  /** Every file in the repo, relative to the root. */
  files: string[];
  /** Parses and validates one story file, reporting what is wrong with it. Null when it cannot be read. */
  load: (abs: string) => any | null;
  /** Told every story id and story/beat once the files are read, before any name is resolved, so a goal may name them. */
  known: (stories: string[], beats: string[]) => void;
  /** The compiler's own resolver, so a name means the same thing here as everywhere else. */
  resolve: (text: string) => Resolved | null;
  /** The computed status of what a reference names. */
  standing: (r: Resolved) => Standing;
  /** The state of a change, or undefined when there is no such change. */
  changeState: (id: string) => ChangeState | undefined;
}

/** What a claim can stand on. A shape or a change is not something a page can promise. */
const BACKABLE: DocRefType[] = ['node', 'interface', 'link', 'requirement', 'flow'];
const RANK: Record<ClaimState, number> = { unbacked: 0, unchecked: 1, backed: 2 };
const SLUG = /^[a-z0-9][a-z0-9_-]*$/;

const toArr = <T>(v: T | T[] | undefined | null): T[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** The worst of several states: unbacked, then unchecked, then backed. */
export function worst(states: ClaimState[]): ClaimState {
  return states.reduce<ClaimState>((a, b) => (RANK[b] < RANK[a] ? b : a), 'backed');
}

/** A change is open for a story while a person may still act on it. */
const isOpen = (s: ChangeState | undefined): boolean => s === 'proposed' || s === 'approved';

export function collectStories(ctx: StoryContext): { stories: Story[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const err = (code: string, message: string, ref?: string, file?: string): void => {
    problems.push({ level: 'error', code, message, ref, file });
  };
  const warn = (code: string, message: string, ref?: string, file?: string, items?: string[]): void => {
    problems.push({ level: 'warning', code, message, ref, file, group: warningGroup(code), ...(items?.length ? { items } : {}) });
  };
  const dirAbs = path.join(ctx.root, ctx.dir, 'stories');
  let names: string[];
  try {
    names = fs.readdirSync(dirAbs).filter((f) => /\.ya?ml$/.test(f)).sort();
  } catch {
    return { stories: [], problems };
  }
  const checkChange = (id: string | undefined, ref: string, file: string): void => {
    if (id && ctx.changeState(id) === undefined) err('reference', `Change "${id}" does not exist.`, ref, file);
  };
  const fileMatch = (glob: string): string[] => {
    const clean = glob.replace(/^\.\//, '');
    if (!/[*?[{]/.test(clean)) return ctx.files.includes(clean) ? [clean] : [];
    const m = picomatch(clean, { dot: true });
    return ctx.files.filter((f) => m(f));
  };

  const stories: Story[] = [];
  /** What the compiler said about each backing, with the change behind each cause. */
  const standings = new Map<Backing, Standing>();
  // Read every file first: a goal may name a story or a beat that a later file holds.
  const read: Array<{ id: string; file: string; data: any }> = [];
  for (const name of names) {
    const file = `${ctx.dir}/stories/${name}`;
    const id = name.replace(/\.ya?ml$/, '');
    if (!SLUG.test(id)) err('id', `File name "${id}" is not a valid story id (lowercase letters, digits, dashes).`, id, file);
    const data = ctx.load(path.join(dirAbs, name));
    if (data) read.push({ id, file, data });
  }
  ctx.known(
    read.map((x) => x.id),
    read.flatMap((x) => toArr<any>(x.data.beats).filter((b) => b && typeof b === 'object' && typeof b.id === 'string').map((b) => `${x.id}/${b.id}`)),
  );
  const knownStories = new Set(read.map((x) => x.id));
  const knownBeats = new Set(read.flatMap((x) => toArr<any>(x.data.beats).filter((b) => b && typeof b === 'object' && typeof b.id === 'string').map((b) => `${x.id}/${b.id}`)));
  for (const { id, file, data } of read) {
    if (data.id && data.id !== id) err('id', `id "${data.id}" does not match file name "${id}".`, id, file);
    const story: Story = {
      id, title: str(data.title) ?? id.replace(/[-_]/g, ' '), headline: str(data.headline) ?? '', audience: str(data.audience), goal: str(data.goal),
      ...(data.entry === true ? { entry: true } : {}),
      beats: [], change: str(data.change), modify: str(data.modify), retire: str(data.retire), file,
    };
    checkChange(story.change, id, file);
    checkChange(story.modify, id, file);
    checkChange(story.retire, id, file);
    if (story.goal && !ctx.resolve(story.goal)) err('reference', `Story "${id}" goal "${story.goal}" names nothing in the model.`, id, file);

    const seen = new Set<string>();
    for (const raw of toArr<any>(data.beats)) {
      if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string') continue;
      const ref = `${id}/${raw.id}`;
      if (seen.has(raw.id)) {
        err('duplicate', `Story "${id}" has two beats with the id "${raw.id}".`, ref, file);
        continue;
      }
      seen.add(raw.id);
      const beat: Beat = {
        id: raw.id, ref, story: id, renders: toArr<string>(raw.renders).map(String), files: [],
        asks: str(raw.asks), claim: str(raw.claim), proof: str(raw.proof), backs: toArr<string>(raw.backs).map(String), backing: [],
        next: str(raw.next), leads: [...new Set(toArr<string>(raw.leads).map(String))], change: str(raw.change), modify: str(raw.modify), retire: str(raw.retire), why: [],
      };
      checkChange(beat.change, ref, file);
      checkChange(beat.modify, ref, file);
      checkChange(beat.retire, ref, file);
      // A beat the page does not have yet may name files that do not exist yet.
      const adding = beat.change ?? story.change;
      for (const r of beat.renders) {
        const hits = fileMatch(r);
        if (!hits.length && !isOpen(adding ? ctx.changeState(adding) : undefined)) err('reference', `Beat "${ref}" renders "${r}", which matches no file in the repo.`, ref, file);
        for (const h of hits) if (!beat.files.includes(h)) beat.files.push(h);
      }
      for (const text of beat.backs) {
        let r = ctx.resolve(text);
        // A bare name that is also a shape or a change means the node or the flow here.
        if (r && !BACKABLE.includes(r.type)) r = r.also.map((x) => ctx.resolve(x)).find((x) => x && BACKABLE.includes(x.type)) ?? r;
        if (!r) {
          err('reference', `Beat "${ref}" backs its claim with "${text}", which names nothing in the model.`, ref, file);
          continue;
        }
        if (!BACKABLE.includes(r.type)) {
          err('reference', `Beat "${ref}" backs its claim with ${r.type} "${r.id}". A claim stands on a node, an interface, a link, a requirement or a flow.`, ref, file);
          continue;
        }
        const s = ctx.standing(r);
        const backing: Backing = { text, type: r.type, id: r.id, ...(r.node ? { node: r.node } : {}), state: s.state, why: s.causes.map((c) => c.text) };
        standings.set(backing, s);
        beat.backing.push(backing);
      }
      story.beats.push(beat);
    }
    for (const b of story.beats) {
      if (b.next && !seen.has(b.next)) err('reference', `Beat "${b.ref}" leads to "${b.next}", which is not a beat of story "${id}".`, b.ref, file);
      // "leads" is a way to another page: a story, or a beat of another story.
      for (const t of b.leads) {
        if (t === id || t.startsWith(`${id}/`)) err('reference', `Beat "${b.ref}" leads to "${t}", which is its own story. Use "next:" for a jump inside a story.`, b.ref, file);
        else if (!knownStories.has(t) && !knownBeats.has(t)) err('reference', `Beat "${b.ref}" leads to "${t}", which is not a story or a beat. Write it as story or story/beat.`, b.ref, file);
      }
    }

    // Each claim against what backs it. A beat with no claim (a heading, a form) is never checked.
    for (const b of story.beats) {
      if (!b.claim) continue;
      if (!b.backs.length) {
        b.state = 'unchecked';
        b.why = ['it names nothing that backs it'];
        warn('bare-claim', `Beat "${b.ref}" claims "${b.claim}" and names nothing that backs it. Add "backs:" with the node, interface, link, requirement or flow that makes it true, or accept the warning in system.yaml with a reason.`, b.ref, file);
        continue;
      }
      // An entry that names nothing is an error already; the claim is not backed by it either.
      const states = b.backing.map((x) => x.state);
      if (b.backing.length < b.backs.length) states.push('unchecked');
      b.state = worst(states);
      b.why = b.backing.filter((x) => x.state !== 'backed').flatMap((x) => x.why);
      if (b.state !== 'unbacked') continue;
      // Held back only when the page and what backs it land together: the beat's own change, still
      // open, plans or builds every entry that does not stand.
      const own = [b.change ?? story.change, b.modify].filter((x): x is string => !!x && isOpen(ctx.changeState(x)));
      const causes = b.backing.filter((x) => x.state === 'unbacked').flatMap((x) => standings.get(x)?.causes ?? []);
      const excused = own.length > 0 && causes.length > 0 && causes.every((c) => c.under && own.includes(c.under));
      if (excused) continue;
      const lines = b.backing.filter((x) => x.state === 'unbacked').flatMap((x) => x.why);
      warn('unbacked-claim', `Beat "${b.ref}" claims "${b.claim}", but the system does not stand behind it yet: ${lines.slice(0, 4).join('; ')}${lines.length > 4 ? '; …' : ''}. Reword the claim, or build what backs it first.`, b.ref, file, lines);
    }
    stories.push(story);
  }
  return { stories, problems };
}

/** The line a person approves for a beat: its claim and what backs it, as written. */
export function beatLine(b: Pick<Beat, 'ref' | 'claim' | 'backs'>): string {
  return `beat ${b.ref}${b.claim ? `: "${b.claim}"` : ''}${b.backs.length ? ` backed by ${b.backs.join(', ')}` : ''}`;
}

/** The line a person approves for what a change expects of a beat. */
export function expectLine(e: { beat: string; text: string }): string {
  return `expect ${e.beat}: "${e.text}"`;
}
