// The Plot lens: a site's whole story as a map of its own. Every story is a column, every beat a
// tile in the order of its file, and every way a reader can take is a line. It draws what the
// compiler put in graph.plot and decides nothing itself.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Beat, Graph, Story } from '../../src/types.ts';
import { buildPlotView, changeOnPlot, COL_W, notStanding, PAD, standing, STANDING, STORY_HEAD, type PlotLine, type PlotTile } from './plotView.ts';

interface Props {
  graph: Graph;
  /** Opens a node on the architecture map. */
  openNode: (id: string) => void;
  /** Opens a change in the Work lens. */
  openChange: (id: string) => void;
  /** A beat (story/beat) or a story to open on arrival, from another lens. */
  pickOnOpen?: string | null;
  /** A change picked in the Work lens: its stories and beats are lit. */
  changeId?: string | null;
  clearChange?: () => void;
  /** Called when something on the plot is picked, so what covers its panel can step aside. */
  onPick?: () => void;
}

interface Picture {
  name: string;
  width: number;
  n: number;
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Breaks a sentence into at most `lines` lines of about `max` characters, ending the last with an ellipsis. */
export function wrap(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!cur) cur = word;
    else if (`${cur} ${word}`.length <= max) cur = `${cur} ${word}`;
    else {
      out.push(cur);
      cur = word;
    }
  }
  if (cur) out.push(cur);
  if (out.length <= lines) return out.map((l) => clip(l, max));
  return [...out.slice(0, lines - 1), clip(`${out[lines - 1]} ${out.slice(lines).join(' ')}`, max)].map((l) => clip(l, max));
}

export function PlotMap({ graph, openNode, openChange, pickOnOpen, changeId, clearChange, onPick }: Props) {
  const stories = graph.stories ?? [];
  // A small site opens whole; a large one starts as its stories, and Expand all shows every beat.
  const [open, setOpen] = useState<Set<string>>(() => new Set(stories.length <= 3 ? stories.map((s) => s.id) : []));
  const [sel, setSel] = useState<string | null>(null);
  const [tf, setTf] = useState({ x: 0, y: 0, k: 1 });
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  // What a picked change touches: lit while nothing else is selected, with its stories open.
  const touched = useMemo(() => (changeId ? changeOnPlot(graph, changeId) : null), [graph, changeId]);
  const touchedIds = useMemo(() => new Set(touched ? [...touched.beats, ...touched.stories.map((s) => `s:${s}`)] : []), [touched]);
  // Keyed on what the change touches, not on the graph: a reload of the same model must not drop
  // what the reader picked or reopen what they closed.
  const touchedKey = touched ? touched.beats.join(' ') : null;
  useEffect(() => {
    if (!touched) return;
    setSel(null);
    setOpen((prev) => new Set([...prev, ...touched.beats.map((b) => b.split('/')[0]!)]));
  }, [changeId, touchedKey]);
  useEffect(() => {
    if (sel) onPick?.();
  }, [sel]);
  // Arriving from another lens with a beat or a story in hand.
  useEffect(() => {
    if (!pickOnOpen) return;
    const [story, beat] = pickOnOpen.split('/');
    if (beat) setOpen((prev) => new Set([...prev, story!]));
    setSel(beat ? pickOnOpen : `s:${story}`);
  }, [pickOnOpen]);

  const view = useMemo(() => buildPlotView(graph, open), [graph, open]);
  const byId = useMemo(() => new Map(view.tiles.map((t) => [t.id, t])), [view]);

  const fit = (): void => {
    const el = svgRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const k = Math.min(1, r.width / view.width, r.height / view.height);
    setTf({ k, x: Math.max(0, (r.width - view.width * k) / 2), y: Math.max(0, (r.height - view.height * k) / 2) });
  };
  // Fit when the picture changes shape, not on every selection.
  useEffect(fit, [view.width, view.height]);

  const zoomBy = (factor: number, cx?: number, cy?: number): void => {
    const r = svgRef.current?.getBoundingClientRect();
    const px = cx ?? (r ? r.width / 2 : 0);
    const py = cy ?? (r ? r.height / 2 : 0);
    setTf((t) => {
      const k = Math.min(2.5, Math.max(0.08, t.k * factor));
      return { k, x: px - ((px - t.x) / t.k) * k, y: py - ((py - t.y) / t.k) * k };
    });
  };

  // The wheel listener must be non-passive, or the browser zooms the whole page on pinch and a
  // sideways swipe goes back a page.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent): void => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) zoomBy(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
      else setTf((t) => ({ ...t, x: t.x - e.deltaX, y: t.y - e.deltaY }));
    };
    const stop = (e: Event): void => e.preventDefault();
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', stop);
    el.addEventListener('gesturechange', stop);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', stop);
      el.removeEventListener('gesturechange', stop);
    };
  }, []);

  /** A click on a tile, unless it is the end of a drag that moved the map. */
  const onTile = (act: () => void) => (e: React.MouseEvent): void => {
    e.stopPropagation();
    if (dragging) return;
    onPick?.();
    act();
  };

  const toggle = (id: string): void => {
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  /** Selects a beat, a story or a goal, opening the story a beat lives in. */
  const pick = (target: string): void => {
    const [story, beat] = target.split('/');
    if (beat) {
      setOpen((prev) => new Set([...prev, story!]));
      setSel(target);
    } else setSel(`s:${target}`);
  };

  const selected = sel ? byId.get(sel) ?? null : null;
  const lit = new Set<string>();
  if (sel) {
    lit.add(sel);
    for (const l of view.lines) {
      if (l.from === sel) lit.add(l.to);
      if (l.to === sel) lit.add(l.from);
    }
    // A picked story keeps its own beats in view.
    if (selected?.kind === 'story') for (const b of selected.story!.beats) lit.add(b.ref);
  }
  // With a change picked and nothing selected, what the change touches stands out and the rest steps back.
  const byChange = !sel && touchedIds.size > 0;
  const dimmed = (id: string): boolean => (sel ? !lit.has(id) : byChange ? !touchedIds.has(id) : false);
  const allOpen = stories.length > 0 && stories.every((s) => open.has(s.id));
  const beats = stories.reduce((n, s) => n + s.beats.length, 0);

  const renderStory = (t: PlotTile) => {
    const st = t.story!;
    const bad = notStanding(st);
    const cls = `plot-story${t.planned ? ' planned' : ''}${sel === t.id ? ' sel' : ''}${byChange && touchedIds.has(t.id) ? ' by-change' : ''}${sel && !lit.has(t.id) && !(selected?.story?.id === st.id) ? ' dim' : ''}`;
    return (
      <g key={t.id} className={cls} transform={`translate(${t.x} ${t.y})`} onClick={onTile(() => setSel(t.id))} onDoubleClick={(e) => { e.stopPropagation(); toggle(st.id); }}>
        <rect className="plot-col" width={t.w} height={t.h} rx={14} />
        <text className="plot-title" x={PAD} y={24}>{clip(st.title, 26)}</text>
        {st.entry && (
          <g transform={`translate(${t.w - 58} 10)`}>
            <rect className="plot-entry" width={46} height={18} rx={9} />
            <text className="plot-entry-text" x={23} y={13} textAnchor="middle">entry</text>
          </g>
        )}
        {wrap(st.headline, 40, 2).map((line, i) => (
          <text key={i} className="plot-sub" x={PAD} y={42 + i * 14}>{line}</text>
        ))}
        {!t.open && (
          <text className="plot-count" x={PAD} y={STORY_HEAD + 14}>
            {st.beats.length} beat{st.beats.length === 1 ? '' : 's'}{bad ? ` · ${bad} claim${bad === 1 ? '' : 's'} not standing` : ''}
          </text>
        )}
        <g className="plot-toggle" transform={`translate(${t.w - 26} ${t.open ? 34 : STORY_HEAD + 2})`} onClick={onTile(() => toggle(st.id))} role="button" aria-label={t.open ? `Close ${st.title}` : `Open ${st.title}`}>
          <rect width={18} height={18} rx={5} />
          <text x={9} y={13.5} textAnchor="middle">{t.open ? '−' : '+'}</text>
        </g>
      </g>
    );
  };

  const renderBeat = (t: PlotTile) => {
    const b = t.beat!;
    const s = standing(b);
    const cls = `plot-beat ${s}${t.planned ? ' planned' : ''}${t.touched ? ' touched' : ''}${sel === t.id ? ' sel' : ''}${byChange && touchedIds.has(t.id) ? ' by-change' : ''}${dimmed(t.id) ? ' dim' : ''}`;
    return (
      <g key={t.id} className={cls} transform={`translate(${t.x} ${t.y})`} onClick={onTile(() => setSel(t.id))}>
        <title>{`${b.ref}: ${STANDING[s].word}`}</title>
        <rect className="plot-tile" width={t.w} height={t.h} rx={10} />
        <circle className="plot-num" cx={18} cy={18} r={10} />
        <text className="plot-num-text" x={18} y={22} textAnchor="middle">{t.n}</text>
        <text className="plot-id" x={36} y={22}>{clip(b.id, 16)}</text>
        <text className="plot-state" x={t.w - 10} y={22} textAnchor="end">{STANDING[s].mark} {STANDING[s].word}</text>
        {wrap(b.asks ?? b.claim ?? '', 36, 2).map((line, i) => (
          <text key={i} className="plot-ask" x={12} y={42 + i * 14}>{line}</text>
        ))}
      </g>
    );
  };

  const renderLine = (l: PlotLine) => (
    <path key={l.id} className={`plot-line ${l.kind}${sel && (l.from === sel || l.to === sel) ? ' lit' : sel ? ' dim' : ''}`} d={l.d} markerEnd="url(#plot-arr)">
      <title>{l.kind === 'follows' ? 'then' : l.kind === 'next' ? 'jumps to' : l.kind === 'leads' ? `leads to another page${l.count > 1 ? ` (${l.count} ways)` : ''}` : 'ends in'}</title>
    </path>
  );

  const renderGoal = (t: PlotTile) => (
    <g key={t.id} className={`plot-goal${sel === t.id ? ' sel' : ''}${sel && !lit.has(t.id) ? ' dim' : ''}`} transform={`translate(${t.x} ${t.y})`} onClick={onTile(() => setSel(t.id))}>
      <rect className="plot-tile" width={t.w} height={t.h} rx={27} />
      <text className="plot-goal-label" x={t.w / 2} y={22} textAnchor="middle">goal</text>
      <text className="plot-id" x={t.w / 2} y={40} textAnchor="middle">{clip(t.goal ?? '', 24)}</text>
    </g>
  );

  return (
    <>
      <div className="canvas plot-canvas">
        <svg
          ref={svgRef}
          tabIndex={0}
          className={dragging ? 'drag' : ''}
          role="img"
          aria-label={`The plot of ${graph.system.name}: ${stories.length} stories and ${beats} beats. Drag or scroll to pan, hold Control and scroll to zoom.`}
          onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, moved: false }; }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (!d.moved && Math.hypot(dx, dy) < 4) return;
            d.moved = true;
            d.x = e.clientX;
            d.y = e.clientY;
            setDragging(true);
            setTf((t) => ({ ...t, x: t.x + dx, y: t.y + dy }));
          }}
          onPointerUp={() => { drag.current = null; setTimeout(() => setDragging(false), 0); }}
          onPointerLeave={() => { drag.current = null; setDragging(false); }}
          onClick={() => { if (!dragging) setSel(null); }}
        >
          <defs>
            <marker id="plot-arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
              <path d="M1.5 1 L9 5 L1.5 9" fill="none" stroke="context-stroke" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </marker>
          </defs>
          <g style={{ transform: `translate(${tf.x}px, ${tf.y}px) scale(${tf.k})` }}>
            {/* Ways to another page and to a goal pass behind the stories they do not belong to. */}
            {view.lines.filter((l) => l.kind === 'leads' || l.kind === 'goal').map(renderLine)}
            {view.tiles.filter((t) => t.kind === 'story').map(renderStory)}
            {view.lines.filter((l) => l.kind === 'follows' || l.kind === 'next').map(renderLine)}
            {view.tiles.filter((t) => t.kind === 'beat').map(renderBeat)}
            {view.tiles.filter((t) => t.kind === 'goal').map(renderGoal)}
          </g>
        </svg>
        {changeId && touched && (
          <div className="plot-change">
            <span>{graph.changes.find((c) => c.id === changeId)?.title ?? changeId}: {touched.beats.length} beat{touched.beats.length === 1 ? '' : 's'}{touched.stories.length ? `, ${touched.stories.length} ${touched.stories.length === 1 ? 'story' : 'stories'}` : ''}</span>
            <button className="chip" onClick={() => openChange(changeId)}>Open the change</button>
            <button className="chip" onClick={clearChange} aria-label="Stop showing this change">✕</button>
          </div>
        )}
        <div className="hint">Scroll or drag to pan · Ctrl/⌘ + scroll to zoom · double-click a story to open it</div>
        <div className="zoomctl">
          <button onClick={() => zoomBy(1.25)} aria-label="Zoom in">+</button>
          <span className="zoomval">{Math.round(tf.k * 100)}%</span>
          <button onClick={() => zoomBy(0.8)} aria-label="Zoom out">−</button>
          <button onClick={fit}>Fit</button>
          <button onClick={() => setOpen(allOpen ? new Set() : new Set(stories.map((s) => s.id)))}>{allOpen ? 'Collapse all' : 'Expand all'}</button>
        </div>
        <div className="legend">
          <span><b>✓</b> backed</span>
          <span><b>✕</b> unbacked</span>
          <span><b>?</b> unchecked</span>
          <span><b>–</b> no claim</span>
          <span><i className="lg planned" />Planned</span>
          <span><b>—</b> then&nbsp;&nbsp;<b>- -</b> to another page&nbsp;&nbsp;<b>···</b> to the goal</span>
        </div>
      </div>
      <aside className="panel plot-panel">
        {selected?.kind === 'beat' && <BeatPanel graph={graph} beat={selected.beat!} n={selected.n!} story={selected.story!} pick={pick} openNode={openNode} openChange={openChange} />}
        {selected?.kind === 'story' && <StoryPanel graph={graph} story={selected.story!} open={!!selected.open} toggle={() => toggle(selected.story!.id)} pick={pick} openNode={openNode} openChange={openChange} />}
        {selected?.kind === 'goal' && <GoalPanel graph={graph} goal={selected.goal!} node={selected.node} pick={pick} openNode={openNode} />}
        {!selected && (
          <>
            <h2>The plot</h2>
            <p>{graph.system.headline}</p>
            <p className="muted small">What the site tells, from the first beat to the goal: {stories.length} {stories.length === 1 ? 'story' : 'stories'}, {beats} beats. A story is a page; a beat is one step of it. Pick one to read it.</p>
            <h3>Stories, in the order a reader reaches them</h3>
            <ul className="plot-list">
              {(graph.plot?.stories ?? stories.map((s) => s.id)).map((id) => {
                const st = stories.find((s) => s.id === id);
                if (!st) return null;
                const bad = notStanding(st);
                return (
                  <li key={id}>
                    <button className="linkish" onClick={() => setSel(`s:${id}`)}>{st.title}</button>
                    <span className="muted small"> {st.beats.length} beats{bad ? `, ${bad} not standing` : ''}{st.entry ? ', entry' : ''}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </aside>
    </>
  );
}

function Changes({ graph, tags, beat, openChange }: { graph: Graph; tags: { change?: string; modify?: string; retire?: string }; beat?: string; openChange: (id: string) => void }) {
  const rows: Array<{ id: string; how: string }> = [];
  if (tags.change) rows.push({ id: tags.change, how: 'added by' });
  if (tags.modify) rows.push({ id: tags.modify, how: 'altered by' });
  if (tags.retire) rows.push({ id: tags.retire, how: 'retired by' });
  const expects = beat ? graph.changes.flatMap((c) => (c.expects ?? []).filter((e) => e.beat === beat).map((e) => ({ id: c.id, text: e.text }))) : [];
  for (const e of expects) if (!rows.some((r) => r.id === e.id)) rows.push({ id: e.id, how: 'named by' });
  if (!rows.length) return null;
  return (
    <>
      <h3>Changes</h3>
      {rows.map((r) => {
        const c = graph.changes.find((x) => x.id === r.id);
        return (
          <div key={`${r.how}${r.id}`} className="plot-row">
            <span className="muted small">{r.how} </span>
            <button className="linkish" onClick={() => openChange(r.id)}>{c?.title ?? r.id}</button>
            {c && <span className={`pill ${c.state}`}>{c.state}</span>}
            {expects.filter((e) => e.id === r.id).map((e, i) => <p key={i} className="small">Expects: {e.text}</p>)}
          </div>
        );
      })}
    </>
  );
}

function Leads({ targets, pick }: { targets: string[]; pick: (t: string) => void }) {
  if (!targets.length) return null;
  return (
    <>
      <h3>Leads to</h3>
      <ul className="plot-list">
        {targets.map((t) => <li key={t}><button className="linkish" onClick={() => pick(t)}>{t}</button></li>)}
      </ul>
    </>
  );
}

export function BeatPanel({ graph, beat, n, story, pick, openNode, openChange }: { graph: Graph; beat: Beat; n: number; story: Story; pick: (t: string) => void; openNode: (id: string) => void; openChange: (id: string) => void }) {
  const s = standing(beat);
  const from = (graph.plot?.ways ?? []).filter((w) => w.kind === 'leads' && (w.to === beat.ref)).map((w) => w.from);
  return (
    <>
      <h2>{beat.ref}</h2>
      <p className="muted small">Beat {n} of {story.beats.length} in <button className="linkish" onClick={() => pick(story.id)}>{story.title}</button></p>
      <p><span className={`pill plot-pill ${s}`}>{STANDING[s].mark} {STANDING[s].word}</span></p>
      {beat.why.length > 0 && s !== 'backed' && <ul className="plot-list small">{beat.why.map((w, i) => <li key={i}>{w}</li>)}</ul>}
      {beat.asks && (<><h3>The reader asks</h3><p>{beat.asks}</p></>)}
      {beat.claim ? (<><h3>The page claims</h3><p>{beat.claim}</p></>) : <p className="muted small">This beat makes no claim, so nothing is checked.</p>}
      {beat.proof && (<><h3>What it shows as proof</h3><p>{beat.proof}</p></>)}
      {beat.claim && (
        <>
          <h3>What backs the claim</h3>
          {beat.backing.length === 0 && <p className="muted small">Nothing is named, so nothing can say whether the system stands behind it.</p>}
          <ul className="plot-list">
            {beat.backing.map((x) => (
              <li key={x.text}>
                {x.node ? <button className="linkish" onClick={() => openNode(x.node!)} title="Open on the architecture map">{x.id}</button> : <span>{x.id}</span>}
                <span className={`pill plot-pill ${x.state}`}>{STANDING[x.state].mark} {x.type}, {STANDING[x.state].word}</span>
                {x.why.map((w, i) => <p key={i} className="muted small">{w}</p>)}
              </li>
            ))}
          </ul>
        </>
      )}
      <Leads targets={[...(beat.next ? [`${beat.story}/${beat.next}`] : []), ...(beat.leads ?? [])]} pick={pick} />
      {from.length > 0 && (
        <>
          <h3>Reached from</h3>
          <ul className="plot-list">{from.map((f) => <li key={f}><button className="linkish" onClick={() => pick(f)}>{f}</button></li>)}</ul>
        </>
      )}
      <Changes graph={graph} tags={{ change: beat.change ?? story.change, modify: beat.modify, retire: beat.retire ?? story.retire }} beat={beat.ref} openChange={openChange} />
      {beat.files.length > 0 && (
        <>
          <h3>Drawn by</h3>
          <ul className="plot-list small mono">{beat.files.slice(0, 12).map((f) => <li key={f}>{f}</li>)}{beat.files.length > 12 && <li className="muted">and {beat.files.length - 12} more</li>}</ul>
        </>
      )}
      <Pictures story={story.id} beat={beat.id} key={beat.ref} />
    </>
  );
}

/** Pictures of a beat, when the model names a folder and it holds some. Nothing is shown otherwise. */
function Pictures({ story, beat }: { story: string; beat: string }) {
  const [list, setList] = useState<Picture[]>([]);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const q = `story=${encodeURIComponent(story)}&beat=${encodeURIComponent(beat)}`;
    fetch(`/picture?${q}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((found: Picture[]) => {
        if (!alive || !Array.isArray(found)) return;
        setList(found);
        setWidth(found.length ? found[0]!.width : null);
      })
      .catch(() => { /* a static export has no pictures */ });
    return () => { alive = false; };
  }, [story, beat]);
  if (!list.length || width === null) return null;
  const widths = [...new Set(list.map((p) => p.width))];
  return (
    <>
      <h3>As drawn</h3>
      {widths.length > 1 && (
        <div className="plot-widths">
          {widths.map((w) => <button key={w} className={`chip${w === width ? ' on' : ''}`} onClick={() => setWidth(w)}>{w}px</button>)}
        </div>
      )}
      {list.filter((p) => p.width === width).map((p) => (
        <img key={p.name} className="plot-picture" alt={`${story}/${beat} at ${p.width} pixels${p.n > 1 ? `, part ${p.n}` : ''}`} src={`/picture?story=${encodeURIComponent(story)}&beat=${encodeURIComponent(beat)}&name=${encodeURIComponent(p.name)}`} />
      ))}
    </>
  );
}

function StoryPanel({ graph, story, open, toggle, pick, openNode, openChange }: { graph: Graph; story: Story; open: boolean; toggle: () => void; pick: (t: string) => void; openNode: (id: string) => void; openChange: (id: string) => void }) {
  const findings = graph.problems.filter((p) => p.ref === story.id || p.ref?.startsWith(`${story.id}/`));
  const from = [...new Set((graph.plot?.ways ?? []).filter((w) => w.kind === 'leads' && w.to.split('/')[0] === story.id).map((w) => w.from))];
  const goalNode = story.goal ? graph.nodes.find((n) => n.id === story.goal!.split('#')[0])?.id : undefined;
  return (
    <>
      <h2>{story.title}</h2>
      {story.headline && <p>{story.headline}</p>}
      <p className="muted small">{story.file}</p>
      <p><button className="chip" onClick={toggle}>{open ? 'Close the story' : `Show its ${story.beats.length} beats`}</button></p>
      {story.audience && (<><h3>For</h3><p>{story.audience}</p></>)}
      <h3>How a reader gets here</h3>
      {story.entry && <p>From outside: this story is an entry.</p>}
      {from.length > 0 && <ul className="plot-list">{from.map((f) => <li key={f}><button className="linkish" onClick={() => pick(f)}>{f}</button></li>)}</ul>}
      {!story.entry && !from.length && <p className="muted small">No beat leads here, and the story is not marked as an entry.</p>}
      <h3>Where it ends</h3>
      {story.goal ? <p>{goalNode ? <button className="linkish" onClick={() => openNode(goalNode)} title="Open on the architecture map">{story.goal}</button> : story.goal}</p> : <p className="muted small">It names no goal.</p>}
      <Changes graph={graph} tags={story} openChange={openChange} />
      <h3>Beats</h3>
      <ol className="plot-list">
        {story.beats.map((b) => {
          const s = standing(b);
          return (
            <li key={b.ref}>
              <button className="linkish" onClick={() => pick(b.ref)}>{b.id}</button>
              <span className={`pill plot-pill ${s}`}>{STANDING[s].mark} {STANDING[s].word}</span>
              {b.asks && <p className="muted small">{b.asks}</p>}
            </li>
          );
        })}
      </ol>
      {findings.length > 0 && (
        <>
          <h3>Findings ({findings.length})</h3>
          <ul className="plot-list small">{findings.map((p, i) => <li key={i}><b className={p.level}>{p.code}</b> {p.message}</li>)}</ul>
        </>
      )}
    </>
  );
}

function GoalPanel({ graph, goal, node, pick, openNode }: { graph: Graph; goal: string; node?: string; pick: (t: string) => void; openNode: (id: string) => void }) {
  const ends = (graph.plot?.ways ?? []).filter((w) => w.kind === 'goal' && w.to === goal).map((w) => w.from.split('/')[0]!);
  return (
    <>
      <h2>{goal}</h2>
      <p className="muted small">A goal: what a story leads its reader to. It is part of the system, not of the plot.</p>
      {node && <p><button className="chip" onClick={() => openNode(node)}>Open on the architecture map</button></p>}
      <h3>Stories that end here</h3>
      <ul className="plot-list">{ends.map((s) => <li key={s}><button className="linkish" onClick={() => pick(s)}>{graph.stories.find((x) => x.id === s)?.title ?? s}</button></li>)}</ul>
    </>
  );
}

export { COL_W };
