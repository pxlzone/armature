import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bashGate, fromMsys, shellTargets } from '../src/gate.js';

function repo(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armature-msys-'));
  const write = (rel: string, body: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  };
  write('armature/system.yaml', 'name: Shop\nheadline: Sells things.\n');
  write('armature/nodes/api.yaml', 'kind: service\nrole: order API\ncode: [src/api/**]\n');
  write('src/api/server.ts', 'export const x = 1;\n');
  return root;
}

/** The repo path as Git Bash writes it: "C:\Users\me\repo" → "/c/Users/me/repo". */
const msys = (p: string): string => p.replace(/^([A-Za-z]):[\\/]/, (_, d: string) => `/${d.toLowerCase()}/`).replace(/\\/g, '/');

describe('Git Bash drive paths', () => {
  it('reads /g/... and /cygdrive/g/... as the drive on Windows only', () => {
    expect(fromMsys('/g/work/repo', 'win32')).toBe('G:/work/repo');
    expect(fromMsys('/cygdrive/c/Users/me', 'win32')).toBe('C:/Users/me');
    expect(fromMsys('/g', 'win32')).toBe('G:/');
    // Not a drive: left alone.
    expect(fromMsys('/tmp/x', 'win32')).toBe('/tmp/x');
    expect(fromMsys('/gx/y', 'win32')).toBe('/gx/y');
    expect(fromMsys('src/a.ts', 'win32')).toBe('src/a.ts');
    // On Linux and macOS "/g/work" is a real folder.
    expect(fromMsys('/g/work/repo', 'linux')).toBe('/g/work/repo');
    expect(fromMsys('/g/work/repo', 'darwin')).toBe('/g/work/repo');
  });

  it.runIf(process.platform === 'win32')('gates a file written after "cd" into the repo by its Git Bash path', () => {
    const root = repo();
    const cmd = `cd "${msys(root)}"; echo 'class X {}' > src/reports/Stray.java`;
    expect(shellTargets(cmd, root).map((p) => path.relative(root, p).replace(/\\/g, '/'))).toEqual(['src/reports/Stray.java']);
    expect(bashGate(root, cmd, root)?.decision).toBe('deny');
    // A Git Bash path straight to the file is gated too, and one into the repo's own node passes.
    expect(bashGate(root, `echo x > "${msys(root)}/src/reports/b.ts"`, root)?.decision).toBe('deny');
    expect(bashGate(root, `cd "${msys(root)}"; echo x > src/api/orders.ts`, root)).toBeNull();
  });
});
