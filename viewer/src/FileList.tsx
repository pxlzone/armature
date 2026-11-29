// The files of one part, listed inside it on the map the way an editor's explorer lists them:
// a tree of folders that open and close, in a panel of fixed size that scrolls.
import { useId, useMemo, useState } from 'react';
import { IconChevronRight, IconFile, IconFlask, IconFolder, IconFolderOpen } from '@tabler/icons-react';
import type { GFile, LiveFile } from '../../src/types.ts';
import { PATH_H, ROW, defaultOpen, fileRows, fileTree } from './files.ts';
import { HEADER } from './view.ts';

const CHAR = 6.7;
const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, Math.max(1, max - 1))}…` : text);

export function FileList({ id, files, w, h, edited, now, scroll, openDiff, pick }: {
  id: string;
  files: GFile[];
  w: number;
  h: number;
  /** The files a session edited, by path. Each opens what changed in it. */
  edited: Map<string, LiveFile>;
  /** The file a working session is in. */
  now: string | null;
  /** How far the list is scrolled, in map units. The map's wheel handler moves it. */
  scroll: number;
  openDiff: (path: string) => void;
  /** A click on a file nobody edited selects the part. */
  pick: () => void;
}) {
  const clipId = useId();
  const editedSet = useMemo(() => new Set(edited.keys()), [edited]);
  const tree = useMemo(() => fileTree(files), [files]);
  const [open, setOpen] = useState(() => defaultOpen(tree, editedSet));
  const [hover, setHover] = useState<string | null>(null);
  const rows = fileRows(tree, open, editedSet);

  const top = HEADER + PATH_H;
  const room = h - top - 8;
  const max = Math.max(0, rows.length * ROW - room);
  const y = Math.min(scroll, max);
  const first = Math.floor(y / ROW);
  const shown = rows.slice(first, Math.ceil((y + room) / ROW));
  const rowW = w - 12 - (max > 0 ? 6 : 0);

  // Pointing at a file shows which of the others it imports, and which import it.
  const hot = hover ? files.find((f) => f.path === hover) : undefined;
  const imports = new Set(hot?.imports ?? []);
  const usedBy = new Set(hover ? files.filter((f) => f.imports?.includes(hover)).map((f) => f.path) : []);

  const toggle = (path: string): void => setOpen((prev) => {
    const next = new Set(prev);
    if (!next.delete(path)) next.add(path);
    return next;
  });

  return (
    <g className="flist">
      <text className="fl-path" x={14} y={HEADER + PATH_H / 2 + 1} dominantBaseline="central">
        <title>{tree.path || 'The root of the repo'}</title>
        {clip(tree.path ? `${tree.path}/` : './', Math.floor((w - 28) / 6.1))}
      </text>
      <path d={`M0 ${top} H${w}`} className="fl-rule" />
      <clipPath id={clipId}><rect x={0} y={top} width={w} height={room} /></clipPath>
      <g clipPath={`url(#${clipId})`} data-list={id} data-max={max} onPointerLeave={() => setHover(null)}>
        <rect x={0} y={top} width={w} height={room} fill="transparent" />
        <g transform={`translate(6 ${top - y})`}>
          {shown.map((r, i) => {
            const x = 8 + r.depth * 12;
            const f = r.file;
            const change = f ? edited.get(f.path) : undefined;
            const rel = f && hover !== f.path ? (imports.has(f.path) ? 'imports' : usedBy.has(f.path) ? 'used by' : '') : '';
            const right = r.dir ? String(r.dir.count)
              : change ? (change.added === undefined ? 'edited' : change.fresh ? `new +${change.added}` : '')
              : rel || (f?.lines !== undefined ? String(f.lines) : '');
            const diff = change && change.added !== undefined && !change.fresh;
            const rightW = diff ? `+${change.added} −${change.removed ?? 0}`.length * 6 : right.length * 6;
            const Icon = r.dir ? (r.open ? IconFolderOpen : IconFolder) : f?.test ? IconFlask : IconFile;
            const cls = `fl-row${r.dir ? ' dir' : ''}${r.edited ? ' edited' : ''}${rel ? ' rel' : ''}${f && f.path === hover ? ' hot' : ''}`;
            return (
              <g
                key={r.key}
                className={cls}
                transform={`translate(0 ${(first + i) * ROW})`}
                onPointerEnter={() => setHover(f ? f.path : null)}
                onClick={(e) => {
                  e.stopPropagation();
                  if (r.dir) toggle(r.dir.path);
                  else if (change) openDiff(change.path);
                  else pick();
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <title>{r.dir
                  ? `${r.dir.path}: ${r.dir.count} file${r.dir.count === 1 ? '' : 's'}`
                  : `${f!.path}${f!.lines !== undefined ? `, ${f!.lines} lines` : ''}${f!.symbols ? `, ${f!.symbols} symbols` : ''}${f!.imports?.length ? `, imports ${f!.imports.length} file${f!.imports.length === 1 ? '' : 's'} of this repo` : ''}${change ? '. Click to see what changed.' : ''}`}</title>
                <rect x={0} y={1} width={rowW} height={ROW - 2} rx={5} />
                {r.dir && <IconChevronRight x={x - 3} y={(ROW - 11) / 2} width={11} height={11} stroke={2.2} className="fl-chev" style={{ transform: r.open ? 'rotate(90deg)' : undefined, transformOrigin: `${x + 2.5}px ${ROW / 2}px` }} />}
                <Icon x={x + (r.dir ? 10 : 0)} y={(ROW - 14) / 2} width={14} height={14} stroke={1.7} className="fl-icon" />
                <text className="fl-name" x={x + (r.dir ? 29 : 19)} y={ROW / 2 + 0.5} dominantBaseline="central">
                  {clip(r.name, Math.floor((rowW - x - (r.dir ? 29 : 19) - rightW - 14) / CHAR))}
                </text>
                {f && f.path === now && <circle className="fl-now" cx={3} cy={ROW / 2} r={3} />}
                {diff
                  ? <text className="fl-size on" x={rowW - 7} y={ROW / 2 + 0.5} dominantBaseline="central" textAnchor="end"><tspan className="plus">+{change.added}</tspan> <tspan className="minus">−{change.removed ?? 0}</tspan></text>
                  : right && <text className={`fl-size${change || rel ? ' on' : ''}`} x={rowW - 7} y={ROW / 2 + 0.5} dominantBaseline="central" textAnchor="end">{right}</text>}
              </g>
            );
          })}
        </g>
      </g>
      {max > 0 && <rect className="fl-thumb" x={w - 8} y={top + 2 + (y / (rows.length * ROW)) * (room - 4)} width={4} height={Math.max(18, (room / (rows.length * ROW)) * (room - 4))} rx={2} />}
    </g>
  );
}
