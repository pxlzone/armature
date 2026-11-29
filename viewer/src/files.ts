// A node's files as an explorer tree: folders that open and close, files under them, and the
// size of the panel that lists them on the map.
import type { GFile } from '../../src/types.ts';

/** Height of one row of the list. */
export const ROW = 22;
export const LIST_W = 300;
/** Rows the panel shows at once. More than that scrolls. */
export const LIST_ROWS = 12;
/** The strip under the title that names the folder all the files share. */
export const PATH_H = 24;
const LIST_PAD = 8;

export interface Dir {
  name: string;
  path: string;
  dirs: Dir[];
  files: GFile[];
  /** Files in it, at any depth. */
  count: number;
}

export interface FileRow {
  key: string;
  depth: number;
  name: string;
  dir?: Dir;
  file?: GFile;
  open: boolean;
  /** A session edited this file, or a file under this folder. */
  edited: boolean;
}

/** The folder every path shares, without a trailing slash. Empty when there is none. */
export function commonDir(paths: string[]): string {
  if (paths.length === 0) return '';
  let parts = paths[0].split('/').slice(0, -1);
  for (const p of paths) {
    const own = p.split('/').slice(0, -1);
    let i = 0;
    while (i < parts.length && i < own.length && parts[i] === own[i]) i++;
    parts = parts.slice(0, i);
  }
  return parts.join('/');
}

/** The files as a tree under the folder they share. A folder that holds only one folder is joined with it, as editors do. */
export function fileTree(files: GFile[]): Dir {
  const base = commonDir(files.map((f) => f.path));
  const root: Dir = { name: base, path: base, dirs: [], files: [], count: 0 };
  for (const f of files) {
    const rel = (base ? f.path.slice(base.length + 1) : f.path).split('/');
    let cur = root;
    cur.count++;
    for (const part of rel.slice(0, -1)) {
      const path = cur.path ? `${cur.path}/${part}` : part;
      let next = cur.dirs.find((d) => d.path === path);
      if (!next) cur.dirs.push((next = { name: part, path, dirs: [], files: [], count: 0 }));
      next.count++;
      cur = next;
    }
    cur.files.push(f);
  }
  const join = (d: Dir): Dir => {
    let cur = d;
    while (cur !== root && cur.dirs.length === 1 && cur.files.length === 0) cur = { ...cur.dirs[0], name: `${cur.name}/${cur.dirs[0].name}` };
    cur.dirs = cur.dirs.map(join).sort((a, b) => a.name.localeCompare(b.name));
    cur.files = [...cur.files].sort((a, b) => a.path.localeCompare(b.path));
    return cur;
  };
  return join(root);
}

const holds = (d: Dir, edited: Set<string>): boolean => d.files.some((f) => edited.has(f.path)) || d.dirs.some((x) => holds(x, edited));

/**
 * The rows of the list, top to bottom: folders before files, and whatever a session edited before
 * the rest, so it is in sight without scrolling.
 */
export function fileRows(tree: Dir, open: Set<string>, edited: Set<string>): FileRow[] {
  const out: FileRow[] = [];
  const walk = (d: Dir, depth: number): void => {
    const dirs = d.dirs.map((x) => ({ x, hit: holds(x, edited) })).sort((a, b) => Number(b.hit) - Number(a.hit));
    for (const { x, hit } of dirs) {
      const isOpen = open.has(x.path);
      out.push({ key: `d:${x.path}`, depth, name: x.name, dir: x, open: isOpen, edited: hit });
      if (isOpen) walk(x, depth + 1);
    }
    const files = [...d.files].sort((a, b) => Number(edited.has(b.path)) - Number(edited.has(a.path)));
    for (const f of files) out.push({ key: `f:${f.path}`, depth, name: f.path.split('/').pop() ?? f.path, file: f, open: false, edited: edited.has(f.path) });
  };
  walk(tree, 0);
  return out;
}

function allDirs(d: Dir): string[] {
  return d.dirs.flatMap((x) => [x.path, ...allDirs(x)]);
}

/** Which folders start open: all of them when everything fits without scrolling, else only those that hold an edited file. */
export function defaultOpen(tree: Dir, edited: Set<string>): Set<string> {
  const all = new Set(allDirs(tree));
  if (fileRows(tree, all, edited).length <= LIST_ROWS) return all;
  const out = new Set<string>();
  const walk = (d: Dir): void => {
    for (const x of d.dirs) if (holds(x, edited)) {
      out.add(x.path);
      walk(x);
    }
  };
  walk(tree);
  return out;
}

/** Height of the part of the panel that scrolls, for this many rows. */
export function listHeight(rows: number): number {
  return Math.min(LIST_ROWS, Math.max(1, rows)) * ROW;
}

/**
 * The size of the panel on the map: room for every row with all folders open, up to LIST_ROWS.
 * It does not change when folders open and close, so the map around it stays put; the list scrolls instead.
 */
export function listSize(files: GFile[], header: number): { w: number; h: number } {
  const tree = fileTree(files);
  const rows = fileRows(tree, new Set(allDirs(tree)), new Set()).length;
  return { w: LIST_W, h: header + PATH_H + listHeight(rows) + LIST_PAD };
}
