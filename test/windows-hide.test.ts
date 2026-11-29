import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// On Windows every child process without windowsHide opens a console window for a moment.
// Hooks run armature on almost every tool call, so a missing flag shows up as a stream of flashing windows.
const root = path.resolve(import.meta.dirname, '..');
const CALL = /\b(execFileSync|execSync|execFile|spawnSync|spawn|exec|fork)\(/g;

const sources = (dir: string, ext: RegExp): string[] =>
  fs.readdirSync(path.join(root, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => ext.test(f))
    .map((f) => path.join(dir, f));

/** The text of a call from its name to the matching closing parenthesis. */
const callText = (src: string, start: number): string => {
  let depth = 0;
  for (let i = src.indexOf('(', start); i < src.length; i++) {
    if (src[i] === '(') depth++;
    else if (src[i] === ')' && --depth === 0) return src.slice(start, i + 1);
  }
  return src.slice(start);
};

describe('child processes on Windows', () => {
  it('every child process in src/ and scripts/ is started with windowsHide', () => {
    const missing: string[] = [];
    for (const file of [...sources('src', /\.ts$/), ...sources('scripts', /\.m?js$/)]) {
      const src = fs.readFileSync(path.join(root, file), 'utf8');
      if (!/node:child_process|['"]child_process['"]/.test(src)) continue;
      for (const m of src.matchAll(CALL)) {
        const before = src.slice(Math.max(0, m.index - 1), m.index);
        if (/[.\w]/.test(before)) continue; // a method such as regex.exec( or child.spawn(
        const call = callText(src, m.index);
        if (!call.includes('windowsHide: true')) {
          missing.push(`${file}:${src.slice(0, m.index).split('\n').length} ${call.split('\n')[0].slice(0, 80)}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});
