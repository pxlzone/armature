// Stories: a page told in order, each beat's claim held against the status of what backs it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { approveChange } from '../src/approve.js';
import { compile } from '../src/compile.js';
import { diffModel, diffText } from '../src/diff.js';
import { readApprovals } from '../src/paths.js';
import { rename } from '../src/rename.js';
import { impact, show, storiesJson, storiesText } from '../src/render.js';
import type { Graph } from '../src/types.js';

let root: string;
const write = (rel: string, body: string): void => {
  fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  fs.writeFileSync(path.join(root, rel), body);
};
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');
const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=T', ...args], { cwd: root, stdio: 'ignore' });
const codes = (g: Graph, level: 'error' | 'warning'): string[] => g.problems.filter((p) => p.level === level).map((p) => p.code);
const errors = (g: Graph): string[] => g.problems.filter((p) => p.level === 'error').map((p) => `${p.code}: ${p.message}`);
const unbacked = (g: Graph): string[] => g.problems.filter((p) => p.code === 'unbacked-claim').map((p) => p.ref ?? '');

const STORY = [
  'title: Pricing page',
  'headline: A buyer learns the price, then that a refund is one click.',
  'audience: A buyer comparing plans',
  'goal: api#checkout',
  'beats:',
  '  - id: price',
  '    renders: web/pricing/plans.tsx',
  '    asks: What does it cost me?',
  '    claim: One price per seat, charged monthly.',
  '    backs: [billing]',
  '  - id: refund',
  '    renders: web/pricing/refund.tsx',
  '    asks: What if it does not fit?',
  '    claim: A refund from the admin page, the same day.',
  '    backs: [refund]',
  '  - id: signup',
  '    renders: [web/pricing/*.tsx]',
  '    asks: How do I start?',
  '',
].join('\n');

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'armature-story-'));
  write('armature/system.yaml', 'name: Shop\nheadline: Takes orders and charges cards.\nactors:\n  - id: buyer\n    role: places orders\n    calls: [api#checkout]\n');
  write('armature/nodes/web.yaml', 'kind: app\nrole: the public site\ncode: [web/**]\n');
  write('armature/nodes/api.yaml', 'kind: service\nrole: order API\ncode: [src/api/**]\naccepts:\n  - id: checkout\n    via: http\n    route: POST /checkout\n    takes: Order\ncalls: [billing#charge]\n');
  write('armature/nodes/billing.yaml', 'kind: worker\nrole: charges the card\ncode: [src/billing/**]\naccepts:\n  - id: charge\n    via: pgmq\n    takes: Order\n  - id: refund\n    via: pgmq\n    takes: Order\n    change: refunds\n');
  write('armature/nodes/admin.yaml', 'kind: app\nrole: the admin page\ncode: [src/admin/**]\nchange: refunds\ncalls: [billing#refund]\n');
  write('armature/shapes/order.yaml', 'Order:\n  fields:\n    id: uuid\n');
  write('armature/flows/refund.yaml', 'headline: An admin refunds an order.\nchange: refunds\nsteps:\n  - admin -> billing#refund\n');
  write('armature/changes/refunds.yaml', 'title: Refunds from the admin page\nstate: proposed\n');
  write('armature/changes/other.yaml', 'title: Something else\nstate: proposed\n');
  write('armature/nodes/mail.yaml', 'kind: worker\nrole: sends mail\ncode: [src/mail/**]\nchange: other\n');
  write('src/api/server.ts', 'export const x = 1;\n');
  write('src/billing/charge.ts', 'export const y = 1;\n');
  write('web/pricing/plans.tsx', 'export const Plans = 1;\n');
  write('web/pricing/refund.tsx', 'export const Refund = 1;\n');
});

describe('stories', () => {
  it('adds nothing to a model with no stories [req core.stories:stories-are-optional]', () => {
    const before = compile(root);
    expect(before.stories).toEqual([]);
    for (const c of before.changes) for (const key of ['stories', 'beats', 'expects']) expect(Object.keys(c)).not.toContain(key);
    fs.mkdirSync(path.join(root, 'armature/stories'));
    const after = compile(root);
    expect(after.problems).toEqual(before.problems);
    expect(after.stories).toEqual([]);
  });

  it('reports a claim backed by a planned flow, and stops once it is built [req core.stories:unbacked-claims-are-said]', () => {
    write('armature/stories/pricing.yaml', STORY);
    let g = compile(root);
    expect(errors(g)).toEqual([]);
    const st = g.stories[0];
    expect(st.beats.map((b) => [b.ref, b.state])).toEqual([['pricing/price', 'backed'], ['pricing/refund', 'unbacked'], ['pricing/signup', undefined]]);
    const w = g.problems.find((p) => p.code === 'unbacked-claim')!;
    expect(w.ref).toBe('pricing/refund');
    expect(w.message).toContain('flow refund is planned by change "refunds"');

    // Built: the change is done and the admin page has code. No index reads it, so the claim is unchecked, never backed.
    write('src/admin/page.ts', 'export const z = 1;\n');
    write('armature/changes/refunds.yaml', 'title: Refunds from the admin page\nstate: done\n');
    g = compile(root);
    expect(unbacked(g)).toEqual([]);
    expect(g.stories[0].beats[1].state).toBe('unchecked');
  });

  it('warns in the incomplete group, and errors only on a broken story file [req core.stories:a-claim-never-fails-a-build]', () => {
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [billing]\n', ''));
    let g = compile(root);
    expect(errors(g)).toEqual([]);
    const story = g.problems.filter((p) => p.code === 'unbacked-claim' || p.code === 'bare-claim');
    expect(story.map((p) => p.code).sort()).toEqual(['bare-claim', 'unbacked-claim']);
    expect(story.every((p) => p.group === 'incomplete')).toBe(true);

    write('armature/stories/pricing.yaml', STORY.replace('backs: [billing]', 'backs: [nothing-here, Order]').replace('web/pricing/plans.tsx', 'web/gone.tsx'));
    g = compile(root);
    const errs = errors(g).join('\n');
    expect(errs).toContain('"nothing-here", which names nothing');
    expect(errs).toContain('shape "Order"');
    expect(errs).toContain('renders "web/gone.tsx", which matches no file');
    write('armature/stories/pricing.yaml', `${STORY}  - id: price\n`);
    expect(codes(compile(root), 'error')).toContain('duplicate');
  });

  it('excuses an unbacked claim only for backing its own open change builds [req core.stories:same-change-is-the-only-excuse]', () => {
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [refund]\n', '    backs: [refund]\n    change: refunds\n'));
    expect(unbacked(compile(root))).toEqual([]);
    // Another change's tag excuses nothing.
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [refund]\n', '    backs: [refund]\n    modify: other\n'));
    expect(unbacked(compile(root))).toEqual(['pricing/refund']);
    // Retiring is always reported, even under the beat's own change.
    write('armature/nodes/billing.yaml', read('armature/nodes/billing.yaml').replace('code: [src/billing/**]', 'code: [src/billing/**]\nretire: refunds'));
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [billing]\n', '    backs: [billing]\n    change: refunds\n'));
    const g = compile(root);
    expect(unbacked(g)).toContain('pricing/price');
    expect(g.problems.find((p) => p.ref === 'pricing/price')!.message).toContain('billing is being retired by change "refunds"');
  });

  it('orders beats by the file, and a "next" must name a beat [req core.stories:beats-need-no-links]', () => {
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [billing]\n', '    backs: [billing]\n    next: signup\n'));
    let g = compile(root);
    expect(errors(g)).toEqual([]);
    expect(g.stories[0].beats.map((b) => b.id)).toEqual(['price', 'refund', 'signup']);
    expect(g.edges.some((e) => e.from === 'web' || e.to === 'web')).toBe(false);
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [billing]\n', '    backs: [billing]\n    next: nowhere\n'));
    g = compile(root);
    expect(errors(g).join('\n')).toContain('leads to "nowhere", which is not a beat');
  });

  it('puts a beat and its claim in the change a person approves [req core.stories:beats-join-changes]', () => {
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [refund]\n', '    backs: [refund]\n    change: refunds\n'));
    let g = compile(root);
    const c = g.changes.find((x) => x.id === 'refunds')!;
    expect(c.beats).toEqual(['pricing/refund']);
    expect(c.elements).toContain('add beat pricing/refund: "A refund from the admin page, the same day." backed by refund');
    expect(approveChange(root, 'refunds', 'Pat')).toContain('add beat pricing/refund');
    expect(codes(compile(root), 'warning')).not.toContain('scope-changed');
    write('armature/stories/pricing.yaml', read('armature/stories/pricing.yaml').replace('the same day', 'within a week'));
    g = compile(root);
    expect(codes(g, 'warning')).toContain('scope-changed');
  });

  it('records what a change expects of a beat with the approval [req core.stories:expectations-are-approved]', () => {
    write('armature/stories/pricing.yaml', STORY);
    write('armature/changes/refunds.yaml', 'title: Refunds from the admin page\nstate: proposed\nexpects:\n  - beat: pricing/refund\n    text: Fewer readers leave the page at the refund question.\n');
    let g = compile(root);
    expect(errors(g)).toEqual([]);
    expect(g.changes.find((x) => x.id === 'refunds')!.elements).toContain('add expect pricing/refund: "Fewer readers leave the page at the refund question."');
    approveChange(root, 'refunds', 'Pat');
    write('armature/changes/refunds.yaml', read('armature/changes/refunds.yaml').replace('Fewer readers', 'Most readers'));
    expect(codes(compile(root), 'warning')).toContain('scope-changed');
    write('armature/changes/refunds.yaml', 'title: Refunds\nstate: proposed\nexpects:\n  - beat: pricing/none\n    text: Something.\n');
    g = compile(root);
    expect(errors(g).join('\n')).toContain('"pricing/none", which is not a beat');
  });

  it('lists in impact the beats that lean on a flow, an interface or a node [req core.stories:impact-reaches-claims]', () => {
    write('armature/stories/pricing.yaml', STORY);
    const g = compile(root);
    expect(impact(g, 'flow:refund')).toContain('pricing/refund [UNBACKED]: A refund from the admin page, the same day.');
    expect(impact(g, 'billing#refund')).toContain('pricing/refund');
    expect(impact(g, 'billing')).toContain('pricing/price [backed]');
    expect(impact(g, 'api')).not.toContain('beats whose claims');
    expect(show(g, 'pricing/refund')).toContain('flow refund [UNBACKED]: flow refund is planned by change "refunds"');
    expect(show(g, 'story:pricing')).toContain('1. pricing/price [backed]');
    expect(storiesText(g)).toContain('[UNBACKED] pricing/refund');
  });

  it('shows a reworded claim and a dropped backing in the diff [req core.stories:diff-shows-changed-claims]', () => {
    write('armature/stories/pricing.yaml', STORY);
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'feat: pricing story');
    write('armature/stories/pricing.yaml', STORY.replace('the same day', 'within a week').replace('    backs: [billing]\n', '').concat('  - id: faq\n    renders: web/pricing/plans.tsx\n'));
    const d = diffModel(root, 'HEAD');
    if (typeof d === 'string') throw new Error(d);
    const text = diffText(d);
    expect(text).toContain('~ beat pricing/refund\n    claim: was A refund from the admin page, the same day.; now A refund from the admin page, within a week.');
    expect(text).toContain('~ beat pricing/price\n    - backs: billing');
    expect(text).toContain('+ beat pricing/faq (no claim)');
  });

  it('rewrites stories when what they name is renamed [req core.stories:rename-reaches-stories]', () => {
    write('armature/stories/pricing.yaml', STORY.replace('    backs: [refund]\n', '    backs: [refund]\n    change: refunds\n'));
    write('armature/changes/refunds.yaml', 'title: Refunds from the admin page\nstate: proposed\nexpects:\n  - beat: pricing/refund\n    text: Fewer readers leave.\n');
    write('armature/docs/guides/pricing.md', '---\nkind: guide\nabout: [story:pricing]\n---\n# Pricing\n\nSee [[pricing/refund]].\n');
    approveChange(root, 'refunds', 'Pat');

    expect(rename(root, 'flow:refund', 'refund-card')).toContain('Renamed flow refund to refund-card.');
    expect(read('armature/stories/pricing.yaml')).toContain('backs: [refund-card]');
    expect(readApprovals(root).refunds.elements).toContain('add beat pricing/refund: "A refund from the admin page, the same day." backed by refund-card');

    expect(rename(root, 'pricing/refund', 'money-back')).toContain('Renamed beat pricing/refund to pricing/money-back.');
    expect(read('armature/changes/refunds.yaml')).toContain('beat: pricing/money-back');
    expect(read('armature/docs/guides/pricing.md')).toContain('[[pricing/money-back]]');

    expect(rename(root, 'story:pricing', 'plans')).toContain('Renamed story pricing to plans.');
    expect(fs.existsSync(path.join(root, 'armature/stories/plans.yaml'))).toBe(true);
    expect(read('armature/changes/refunds.yaml')).toContain('beat: plans/money-back');
    expect(read('armature/docs/guides/pricing.md')).toContain('[[plans/money-back]]');
    expect(read('armature/docs/guides/pricing.md')).toContain('story:plans');
    const g = compile(root);
    expect(errors(g)).toEqual([]);
    expect(codes(g, 'warning')).not.toContain('scope-changed');
  });

  it('leaves bracketed paths in documents alone, and still reports a beat that is not there', () => {
    write('armature/stories/pricing.yaml', STORY);
    write('armature/docs/guides/pricing.md', '---\nkind: guide\nabout: [story:pricing]\n---\n# Pricing\n\nThe server is [[src/api/server.ts]]. See [[pricing/refund]] and [[pricing/nope]].\n');
    const g = compile(root);
    const broken = g.problems.filter((p) => p.code === 'doc-reference').map((p) => p.message).join('\n');
    expect(broken).toContain('[[pricing/nope]]');
    expect(broken).not.toContain('server.ts');
    expect(broken).not.toContain('[[pricing/refund]]');
  });

  it('lets a finished change keep what it expected of a beat that is gone since', () => {
    write('armature/stories/pricing.yaml', STORY);
    write('armature/changes/other.yaml', 'title: Something else\nstate: done\nexpects:\n  - beat: pricing/gone\n    text: Something.\n');
    expect(errors(compile(root)).filter((e) => e.includes('pricing/gone'))).toEqual([]);
    write('armature/changes/other.yaml', 'title: Something else\nstate: approved\nexpects:\n  - beat: pricing/gone\n    text: Something.\n');
    expect(errors(compile(root)).join('\n')).toContain('"pricing/gone", which is not a beat');
  });

  it('never calls a flow backed while one of its steps matches no declared link', () => {
    write('armature/flows/order.yaml', 'headline: A buyer orders.\nsteps:\n  - api -> billing#charge\n  - web -> api#checkout\n');
    write('armature/stories/pricing.yaml', STORY.replace('backs: [billing]', 'backs: [order]'));
    const b = compile(root).stories[0].beats[0];
    expect(b.state).not.toBe('backed');
    expect(b.why.join('\n')).toContain('matches no declared link');
  });

  it('rewrites the backing in the approval record when the claim itself says "backed by"', () => {
    write('armature/stories/pricing.yaml', STORY.replace('A refund from the admin page, the same day.', 'A refund backed by the admin page.').replace('    backs: [refund]\n', '    backs: [refund]\n    change: refunds\n'));
    approveChange(root, 'refunds', 'Pat');
    rename(root, 'flow:refund', 'refund-card');
    expect(readApprovals(root).refunds.elements).toContain('add beat pricing/refund: "A refund backed by the admin page." backed by refund-card');
    expect(codes(compile(root), 'warning')).not.toContain('scope-changed');
  });

  it('lets a goal name another story or a beat, whichever file comes first', () => {
    write('armature/stories/pricing.yaml', STORY.replace('goal: api#checkout', 'goal: story:start'));
    write('armature/stories/start.yaml', 'title: Start page\ngoal: pricing/refund\nbeats:\n  - id: hello\n    asks: Where am I?\n');
    expect(errors(compile(root))).toEqual([]);
    write('armature/stories/start.yaml', 'title: Start page\ngoal: pricing/nope\nbeats:\n  - id: hello\n    asks: Where am I?\n');
    expect(errors(compile(root)).join('\n')).toContain('goal "pricing/nope" names nothing');
  });

  it('prints a manifest of stories, beats in order and their files [req core.stories:manifest-lists-beats-and-files]', () => {
    write('armature/stories/pricing.yaml', STORY);
    const m = JSON.parse(storiesJson(compile(root)));
    expect(Object.keys(m).sort()).toEqual(['commit', 'stories']);
    expect(m.stories).toEqual([{
      id: 'pricing', title: 'Pricing page', file: 'armature/stories/pricing.yaml', entry: false,
      beats: [
        { id: 'price', ref: 'pricing/price', files: ['web/pricing/plans.tsx'], leads: [] },
        { id: 'refund', ref: 'pricing/refund', files: ['web/pricing/refund.tsx'], leads: [] },
        { id: 'signup', ref: 'pricing/signup', files: ['web/pricing/plans.tsx', 'web/pricing/refund.tsx'], leads: [] },
      ],
    }]);
  });

  const HOME = [
    'title: Home page',
    'headline: A buyer learns what the shop sells and goes to the price.',
    'entry: true',
    'beats:',
    '  - id: hero',
    '    renders: web/pricing/plans.tsx',
    '    asks: What is this?',
    '  - id: plans',
    '    renders: web/pricing/plans.tsx',
    '    asks: Is there a plan for me?',
    '    leads: [pricing, pricing/refund]',
    '',
  ].join('\n');

  it('resolves where a beat leads, and refuses a way that names nothing or its own story [req core.stories:leads-resolve]', () => {
    write('armature/stories/pricing.yaml', STORY);
    write('armature/stories/home.yaml', HOME);
    const g = compile(root);
    expect(errors(g)).toEqual([]);
    expect(g.stories.find((s) => s.id === 'home')!.beats[1]!.leads).toEqual(['pricing', 'pricing/refund']);
    expect(g.stories.find((s) => s.id === 'home')!.entry).toBe(true);
    // A way written twice is one way.
    write('armature/stories/home.yaml', HOME.replace('[pricing, pricing/refund]', '[pricing, pricing/refund, pricing]'));
    const twice = compile(root);
    expect(twice.stories.find((s) => s.id === 'home')!.beats[1]!.leads).toEqual(['pricing', 'pricing/refund']);
    expect(twice.plot.ways.filter((w) => w.from === 'home/plans' && w.to === 'pricing')).toHaveLength(1);
    write('armature/stories/home.yaml', HOME.replace('[pricing, pricing/refund]', '[nowhere, pricing/gone, home/hero, home]'));
    const bad = errors(compile(root)).join('\n');
    expect(bad).toContain('leads to "nowhere", which is not a story or a beat');
    expect(bad).toContain('leads to "pricing/gone", which is not a story or a beat');
    expect(bad).toContain('leads to "home/hero", which is its own story');
    expect(bad).toContain('leads to "home", which is its own story');
  });

  it('lists in the manifest where each beat leads and which story is an entry [req core.stories:manifest-lists-ways]', () => {
    write('armature/stories/pricing.yaml', STORY);
    write('armature/stories/home.yaml', HOME);
    const m = JSON.parse(storiesJson(compile(root)));
    const home = m.stories.find((s: { id: string }) => s.id === 'home');
    expect(home.entry).toBe(true);
    expect(home.beats.map((b: { leads: string[] }) => b.leads)).toEqual([[], ['pricing', 'pricing/refund']]);
    expect(Object.keys(home).sort()).toEqual(['beats', 'entry', 'file', 'id', 'title']);
    expect(Object.keys(home.beats[0]).sort()).toEqual(['files', 'id', 'leads', 'ref']);
  });

  it('shows and diffs where a beat leads', () => {
    write('armature/stories/pricing.yaml', STORY);
    write('armature/stories/home.yaml', HOME);
    expect(show(compile(root), 'home/plans')).toContain('leads to: pricing, pricing/refund');
    expect(show(compile(root), 'story:home')).toContain('entry: readers arrive here from outside');
  });
});
