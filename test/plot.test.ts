// The plot: a site's stories joined into one map, with every way a reader can take.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/compile.js';
import { buildPlot } from '../src/plot.js';
import { beatPictures, readPicture } from '../src/server.js';
import type { Beat, Graph, Story } from '../src/types.js';
import { beatsLeaning, bestPerRow, buildPlotView, changeOnPlot, notStanding, standing, STANDING } from '../viewer/src/plotView.js';

const beat = (story: string, id: string, extra: Partial<Beat> = {}): Beat => ({ id, ref: `${story}/${id}`, story, renders: [], files: [], backs: [], backing: [], leads: [], why: [], ...extra });
const story = (id: string, beats: Array<[string, Partial<Beat>?]>, extra: Partial<Story> = {}): Story => ({
  id, title: `${id} page`, headline: '', beats: beats.map(([b, x]) => beat(id, b, x)), file: `armature/stories/${id}.yaml`, ...extra,
});

/** A small shop: home leads to pricing and to a case; pricing ends in checkout; the case leads back home. */
const SHOP: Story[] = [
  story('case', [['result'], ['back', { leads: ['home'] }]]),
  story('pricing', [['price', { claim: 'One price.', state: 'backed' }], ['refund', { claim: 'A refund.', state: 'unbacked' }], ['signup']], { goal: 'api#checkout' }),
  story('home', [['hero'], ['plans', { leads: ['pricing', 'pricing/refund'] }], ['skip', { next: 'cases' }], ['more'], ['cases', { leads: ['case'] }]], { entry: true, goal: 'api#checkout' }),
];
const codes = (problems: Array<{ code: string; ref?: string }>): string[] => problems.map((p) => `${p.code} ${p.ref}`).sort();

describe('the plot', () => {
  it('holds every beat of every story once, in the order of its file [req core.plot:every-beat-once]', () => {
    const { plot } = buildPlot(SHOP);
    const order = ['hero', 'plans', 'skip', 'more', 'cases'].map((b) => `home/${b}`);
    const walked = plot.ways.filter((w) => w.kind === 'follows' && w.from.startsWith('home/')).map((w) => [w.from, w.to]);
    expect(walked).toEqual([[order[0], order[1]], [order[1], order[2]], [order[3], order[4]]]);
    const all = SHOP.flatMap((s) => s.beats.map((b) => b.ref));
    expect(new Set(all).size).toBe(all.length);
    expect([...plot.stories].sort()).toEqual(['case', 'home', 'pricing']);
  });

  it('gives every way one of four kinds [req core.plot:ways-are-typed]', () => {
    const { plot } = buildPlot(SHOP, (t) => t);
    const of = (kind: string) => plot.ways.filter((w) => w.kind === kind).map((w) => `${w.from} > ${w.to}`);
    expect(of('next')).toEqual(['home/skip > home/cases']);
    expect(of('leads')).toEqual(['case/back > home', 'home/plans > pricing', 'home/plans > pricing/refund', 'home/cases > case']);
    expect(of('goal')).toEqual(['pricing/signup > api#checkout', 'home/cases > api#checkout']);
    // "next" takes the place of the following beat.
    expect(plot.ways.some((w) => w.from === 'home/skip' && w.kind === 'follows')).toBe(false);
    expect(new Set(plot.ways.map((w) => w.kind))).toEqual(new Set(['follows', 'next', 'leads', 'goal']));
  });

  it('puts stories in the order a reader reaches them, entries first, also through a loop [req core.plot:entries-first]', () => {
    expect(buildPlot(SHOP).plot.stories).toEqual(['home', 'pricing', 'case']);
    const loop = [story('a', [['x', { leads: ['b'] }]]), story('b', [['y', { leads: ['a'] }]])];
    expect(buildPlot(loop).plot.stories).toEqual(['a', 'b']);
  });

  it('says where the plot breaks, and never as an error [req core.plot:breaks-are-said]', () => {
    const broken = [...SHOP, story('lost', [['only']]), story('about', [['team']], { entry: true })];
    const { problems } = buildPlot(broken);
    expect(codes(problems)).toEqual(['dead-end-story about', 'dead-end-story lost', 'unreached-story lost'].sort());
    expect(problems.every((p) => p.level === 'warning' && p.group === 'incomplete')).toBe(true);
    // "case" has no goal, but its last beat leads on, so it is not a dead end.
    expect(codes(buildPlot(SHOP).problems)).toEqual([]);
  });

  it('adds nothing for a model with no stories, or one that never speaks of a plot [req core.plot:plot-is-optional]', () => {
    expect(buildPlot([])).toEqual({ plot: { stories: [], ways: [] }, problems: [] });
    const plain = [story('one', [['a'], ['b']]), story('two', [['c']])];
    expect(buildPlot(plain).problems).toEqual([]);
    expect(buildPlot(plain).plot.stories).toEqual(['one', 'two']);
  });
});

const graphOf = (stories: Story[]): Graph => {
  const { plot } = buildPlot(stories);
  return { stories, plot, nodes: [{ id: 'api' }], changes: [{ id: 'refunds', state: 'proposed' }], problems: [], system: { name: 'Shop', headline: '' } } as unknown as Graph;
};

describe('the Plot lens', () => {
  const all = new Set(SHOP.map((s) => s.id));

  it('draws each story as a group and each beat as a tile in the order of the file [req viewer.app:plot-draws-every-beat]', () => {
    const v = buildPlotView(graphOf(SHOP), all);
    expect(v.tiles.filter((t) => t.kind === 'story').map((t) => t.story!.id)).toEqual(['home', 'pricing', 'case']);
    const home = v.tiles.filter((t) => t.kind === 'beat' && t.story!.id === 'home');
    expect(home.map((t) => t.beat!.id)).toEqual(['hero', 'plans', 'skip', 'more', 'cases']);
    expect(home.map((t) => t.n)).toEqual([1, 2, 3, 4, 5]);
    for (let i = 1; i < home.length; i++) expect(home[i]!.y).toBeGreaterThan(home[i - 1]!.y);
    expect(v.tiles.filter((t) => t.kind === 'beat')).toHaveLength(10);
    expect(v.lines.filter((l) => l.kind === 'follows').map((l) => `${l.from}>${l.to}`)).toContain('home/hero>home/plans');
    expect(v.lines.find((l) => l.kind === 'next')).toMatchObject({ from: 'home/skip', to: 'home/cases' });
  });

  it('draws the ways to other pages and to the goal, and keeps them when a story is closed [req viewer.app:plot-crosses-pages]', () => {
    const open = buildPlotView(graphOf(SHOP), all);
    const ids = (v: typeof open, kind: string) => v.lines.filter((l) => l.kind === kind).map((l) => `${l.from}>${l.to}`).sort();
    expect(ids(open, 'leads')).toEqual(['case/back>s:home', 'home/cases>s:case', 'home/plans>pricing/refund', 'home/plans>s:pricing']);
    expect(ids(open, 'goal')).toEqual(['home/cases>g:api#checkout', 'pricing/signup>g:api#checkout']);
    // One goal tile, where both stories meet, tied to the node it belongs to.
    expect(open.tiles.filter((t) => t.kind === 'goal')).toMatchObject([{ goal: 'api#checkout', node: 'api' }]);

    const closed = buildPlotView(graphOf(SHOP), new Set());
    expect(closed.tiles.filter((t) => t.kind === 'beat')).toHaveLength(0);
    expect(ids(closed, 'leads')).toEqual(['s:case>s:home', 's:home>s:case', 's:home>s:pricing']);
    // Two ways from home into pricing are one line, which says so.
    expect(closed.lines.find((l) => l.id.startsWith('s:home>s:pricing'))!.count).toBe(2);
    expect(ids(closed, 'goal')).toEqual(['s:home>g:api#checkout', 's:pricing>g:api#checkout']);
    expect(ids(closed, 'follows')).toEqual([]);
  });

  it('says how each claim stands with a mark and a word, and draws planned beats as planned [req viewer.app:plot-shows-standing]', () => {
    const [price, refund, signup] = SHOP[1]!.beats;
    expect([price, refund, signup].map((b) => standing(b!))).toEqual(['backed', 'unbacked', 'none']);
    expect(standing(beat('x', 'y', { claim: 'Bare.' }))).toBe('unchecked');
    const words = Object.values(STANDING).map((s) => s.word);
    const marks = Object.values(STANDING).map((s) => s.mark);
    expect(new Set(words).size).toBe(4);
    expect(new Set(marks).size).toBe(4);
    expect(notStanding(SHOP[1]!)).toBe(1);
    const planned = [story('new', [['a'], ['b', { change: 'refunds' }]]), story('old', [['c', { modify: 'refunds' }]], { change: 'gone' })];
    const v = buildPlotView(graphOf(planned), new Set(['new', 'old']));
    const tile = (id: string) => v.tiles.find((t) => t.id === id)!;
    expect([tile('new/a').planned, tile('new/b').planned, tile('old/c').planned, tile('old/c').touched]).toEqual([false, true, false, true]);
  });

  it('keeps the picture near the shape of a screen', () => {
    expect(bestPerRow(Array(9).fill(108))).toBe(3);
    expect(bestPerRow([108])).toBe(1);
    expect(bestPerRow(Array(9).fill(1100))).toBeGreaterThan(5);
  });

  it('has nothing to draw, and no lens, for a model with no stories [req viewer.app:plot-is-optional]', async () => {
    const empty = buildPlotView(graphOf([]), new Set());
    expect(empty.tiles).toEqual([]);
    expect(empty.lines).toEqual([]);
    const { lensesFor } = await import('../viewer/src/App.js');
    expect(lensesFor(graphOf([])).map(([id]) => id)).not.toContain('plot');
    expect(lensesFor(graphOf(SHOP)).map(([id]) => id).slice(0, 2)).toEqual(['structure', 'plot']);
    // A link to the plot of a model with no stories opens the structure, never an empty map.
    const { lensFor } = await import('../viewer/src/App.js');
    expect(lensFor('plot', graphOf([]))).toBe('structure');
    expect(lensFor('plot', graphOf(SHOP))).toBe('plot');
    expect(lensFor('work', graphOf([]))).toBe('work');
    expect(lensFor('plot', null)).toBe('plot');
  });

  it('lists what backs a claim with the status of each, as a way to the architecture map [req viewer.app:plot-opens-backing]', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { BeatPanel } = await import('../viewer/src/Plot.js');
    const b = beat('pricing', 'refund', {
      claim: 'A refund the same day.', state: 'unbacked', why: ['flow refund is planned'], asks: 'What if it does not fit?',
      backs: ['billing', 'refund'],
      backing: [
        { text: 'billing', type: 'node', id: 'billing', node: 'billing', state: 'backed', why: [] },
        { text: 'refund', type: 'flow', id: 'refund', state: 'unbacked', why: ['flow refund is planned'] },
      ],
    });
    const opened: string[] = [];
    const html = renderToStaticMarkup(createElement(BeatPanel, { graph: graphOf(SHOP), beat: b, n: 2, story: SHOP[1]!, pick: () => {}, openNode: (id: string) => opened.push(id), openChange: () => {} }));
    expect(html).toContain('What backs the claim');
    expect(html).toMatch(/<button[^>]*title="Open on the architecture map"[^>]*>billing<\/button>/);
    expect(html).toContain('✓ node, backed');
    expect(html).toContain('✕ flow, unbacked');
    expect(html).toContain('flow refund is planned');
    // A flow has no place on the map to open, so it is text.
    expect(html).not.toMatch(/<button[^>]*>refund<\/button>/);
  });
});

describe('the two maps point at each other', () => {
  const backing = (id: string, node?: string) => ({ text: id, type: node ? ('interface' as const) : ('flow' as const), id, ...(node ? { node } : {}), state: 'backed' as const, why: [] });
  const stories: Story[] = [
    story('pricing', [
      ['price', { claim: 'One price.', state: 'backed', backing: [backing('billing.worker#charge', 'billing.worker')] }],
      ['refund', { claim: 'A refund.', state: 'unbacked', backing: [backing('refund'), backing('api#refund', 'api')], change: 'refunds' }],
      ['signup'],
    ]),
    story('home', [['hero', { claim: 'All a shop needs.', state: 'backed', backing: [backing('api', 'api')], modify: 'refunds' }], ['old', { retire: 'refunds' }]]),
    story('new', [['a'], ['b']], { change: 'refunds' }),
  ];
  const g = { ...graphOf(stories), changes: [{ id: 'refunds', state: 'approved', title: 'Refunds', expects: [{ beat: 'pricing/signup', text: 'More sign up.' }, { beat: 'gone/beat', text: 'x' }] }, { id: 'other', state: 'proposed', title: 'Other' }] } as unknown as Graph;

  it('lists the beats that lean on a node or on anything inside it [req viewer.app:nodes-list-their-beats]', async () => {
    expect(beatsLeaning(g, 'api').map((b) => b.ref)).toEqual(['pricing/refund', 'home/hero']);
    expect(beatsLeaning(g, 'billing').map((b) => b.ref)).toEqual(['pricing/price']);
    expect(beatsLeaning(g, 'bill')).toEqual([]);
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { LeaningBeats } = await import('../viewer/src/Panel.js');
    const html = renderToStaticMarkup(createElement(LeaningBeats, { graph: g, node: 'api', openBeat: () => {} }));
    expect(html).toContain('Pages that lean on it (2)');
    expect(html).toMatch(/<button[^>]*title="Open in the plot"[^>]*>pricing\/refund<\/button>/);
    expect(html).toContain('✕ unbacked');
    expect(html).toContain('All a shop needs.');
    expect(renderToStaticMarkup(createElement(LeaningBeats, { graph: g, node: 'web', openBeat: () => {} }))).toBe('');
  });

  it('says what a change does to the plot, and how to see it there [req viewer.app:a-change-shows-on-the-plot]', async () => {
    // Added, altered, retired and expected-of; a story the change adds brings its beats; a beat that is gone is left out.
    expect(changeOnPlot(g, 'refunds')).toEqual({ stories: ['new'], beats: ['pricing/refund', 'home/hero', 'home/old', 'new/a', 'new/b', 'pricing/signup'] });
    expect(changeOnPlot(g, 'other')).toEqual({ stories: [], beats: [] });
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { createElement } = await import('react');
    const { ChangeOnPlot } = await import('../viewer/src/Panel.js');
    const html = renderToStaticMarkup(createElement(ChangeOnPlot, { graph: g, change: 'refunds', show: () => {}, openBeat: () => {} }));
    expect(html).toContain('On the plot (6 beats)');
    expect(html).toContain('Show on the plot');
    expect(html).toMatch(/<button[^>]*>home\/old<\/button>/);
    expect(renderToStaticMarkup(createElement(ChangeOnPlot, { graph: g, change: 'other', show: () => {}, openBeat: () => {} }))).toBe('');
    expect(renderToStaticMarkup(createElement(ChangeOnPlot, { graph: g, change: null, show: () => {}, openBeat: () => {} }))).toBe('');
  });
});

describe('pictures of a beat', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armature-plot-'));
  const put = (rel: string, body = 'x'): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  put('armature/storyboard/home/hero-375.jpg', 'small');
  put('armature/storyboard/home/hero-1440-2.png');
  put('armature/storyboard/home/hero-1440-1.png');
  put('armature/storyboard/home/hero-notes.md');
  put('armature/storyboard/home/heroic-375.jpg');
  put('armature/storyboard/secret.jpg');
  put('secret/home/hero-375.jpg', 'outside');
  fs.symlinkSync(path.join(root, 'secret/home/hero-375.jpg'), path.join(root, 'armature/storyboard/home/hero-768.jpg'));

  it('lists a beat\'s pictures by width', () => {
    expect(beatPictures(root, 'armature/storyboard', 'home', 'hero').map((p) => p.name)).toEqual(['hero-375.jpg', 'hero-768.jpg', 'hero-1440-1.png', 'hero-1440-2.png']);
    expect(beatPictures(root, undefined, 'home', 'hero')).toEqual([]);
    expect(beatPictures(root, 'armature/storyboard', 'nowhere', 'hero')).toEqual([]);
  });

  it('reads a part number of any length, and a beat whose name ends in a number', () => {
    put('armature/storyboard/long/hero-390-9.png');
    put('armature/storyboard/long/hero-390-12.png');
    put('armature/storyboard/long/hero-2024-390-120.webp');
    expect(beatPictures(root, 'armature/storyboard', 'long', 'hero')).toEqual([{ name: 'hero-390-9.png', width: 390, n: 9 }, { name: 'hero-390-12.png', width: 390, n: 12 }]);
    expect(beatPictures(root, 'armature/storyboard', 'long', 'hero-2024')).toEqual([{ name: 'hero-2024-390-120.webp', width: 390, n: 120 }]);
    expect(readPicture(root, 'armature/storyboard', 'long', 'hero', 'hero-390-12.png')!.type).toBe('image/png');
  });

  it('serves a picture only from its folder and only as an image [req viewer.server:pictures-stay-in-their-folder]', () => {
    const dir = 'armature/storyboard';
    expect(readPicture(root, dir, 'home', 'hero', 'hero-375.jpg')).toMatchObject({ type: 'image/jpeg' });
    expect(readPicture(root, dir, 'home', 'hero', 'hero-1440-1.png')!.type).toBe('image/png');
    for (const [story, b, name] of [
      ['home', 'hero', '../secret.jpg'], ['home', 'hero', 'hero-notes.md'], ['home', 'hero', 'heroic-375.jpg'],
      ['..', 'hero', 'hero-375.jpg'], ['home/..', 'hero', 'hero-375.jpg'], ['home', 'hero', '../../../secret/home/hero-375.jpg'],
      ['home', '../hero', 'hero-375.jpg'],
    ] as const) expect(readPicture(root, dir, story, b, name), `${story} ${b} ${name}`).toBeNull();
    // A link that leaves the folder is not followed.
    expect(readPicture(root, dir, 'home', 'hero', 'hero-768.jpg')).toBeNull();
    expect(readPicture(root, undefined, 'home', 'hero', 'hero-375.jpg')).toBeNull();
    expect(readPicture(root, '../outside', 'home', 'hero', 'hero-375.jpg')).toBeNull();
  });

  it('reads the pictures folder from system.yaml, and refuses one outside the repo', () => {
    put('armature/system.yaml', 'name: Shop\nheadline: Sells things.\nstories:\n  pictures: armature/storyboard\n');
    expect(compile(root).system.pictures).toBe('armature/storyboard');
    put('armature/system.yaml', 'name: Shop\nheadline: Sells things.\nstories:\n  pictures: ../elsewhere\n');
    const g = compile(root);
    expect(g.system.pictures).toBeUndefined();
    expect(g.problems.some((p) => p.level === 'error' && p.message.includes('stories.pictures'))).toBe(true);
  });
});
