import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashGate, outsideRepo, shellTargets, writeGate } from '../src/gate.js';

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armature-outside-'));
  const write = (rel: string, body: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  write('armature/system.yaml', 'name: Shop\nheadline: Sells things.\n');
  write('armature/nodes/api.yaml', 'kind: service\nrole: order API\ncode: [src/api/**]\n');
  write('src/api/server.ts', 'export const x = 1;\n');
  return root;
}

describe('files outside the repo', () => {
  it('counts a path on another drive as outside', () => {
    // What path.relative gives on Windows from a repo on G: to a file on C:.
    expect(outsideRepo('C:/Users/me/AppData/Local/Temp/scratch/Gen.java')).toBe(true);
    expect(outsideRepo('../elsewhere/x.ts')).toBe(true);
    expect(outsideRepo('')).toBe(true);
    expect(outsideRepo('src/reports/daily.ts')).toBe(false);
  });

  it('lets a new source file be written outside the repo', () => {
    const root = repo();
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'armature-scratch-'));
    expect(writeGate(root, { file_path: path.join(scratch, 'Gen.java'), content: 'class Gen {}' })).toBeNull();
    // Inside the repo the same file is still refused.
    expect(writeGate(root, { file_path: path.join(root, 'src/reports/Gen.java'), content: '' })?.decision).toBe('deny');
  });

  it('does not read a "cd" to a folder known only at run time as a folder of the repo', () => {
    const root = repo();
    const cmd = 'M="$TMPDIR/manual"; mkdir -p "$M"; cd "$M"\ncat > Gen.java <<\'EOF\'\nclass Gen {}\nEOF';
    expect(shellTargets(cmd, root)).toEqual([]);
    expect(bashGate(root, cmd, root)).toBeNull();
    // Absolute paths after such a "cd" still count, and a later "cd" to a known folder is followed again.
    const back = `cd "$M"; cd ${JSON.stringify(root)}; echo x > src/reports/daily.ts`;
    expect(bashGate(root, back, root)?.decision).toBe('deny');
    expect(shellTargets(`cd "$M"; echo x > ${JSON.stringify(path.join(root, 'src/reports/a.ts'))}`, root)).toEqual([path.join(root, 'src/reports/a.ts')]);
  });

  it('still refuses an unowned file written from the repo itself', () => {
    const root = repo();
    expect(bashGate(root, 'echo x > src/reports/daily.ts', root)?.decision).toBe('deny');
  });
});
