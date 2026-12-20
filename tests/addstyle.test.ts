import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { placeOf, repoOf, telling } from '../src/app/addstyle.js';
import { addStyle, getStyle, listStyles, readStyle, removeStyle } from '../src/app/styles.js';
import { sampleName } from '../src/app/claude.js';
import { withoutLook } from '../src/workslug.js';

describe('a link to a repository', () => {
  it('is read however it was copied', () => {
    for (const link of ['https://github.com/a-b/c.d', 'github.com/a-b/c.d.git', 'https://www.github.com/a-b/c.d/tree/main/src?x=1']) expect(repoOf(link)).toBe('a-b/c.d');
  });
  it('is only ever on github.com', () => {
    for (const link of ['https://example.com/a/b', 'https://github.com.evil.com/a/b', 'http://localhost/github.com/a/b', 'https://github.com/a', 'https://github.com/a/..']) expect(() => repoOf(link)).toThrow();
  });
});

describe('a link to one style', () => {
  it('says which folder, and cannot climb out of the repository', () => {
    expect(placeOf('https://github.com/a/b')).toEqual({ ref: 'HEAD', folder: '' });
    expect(placeOf('https://github.com/a/b/tree/main/styles/neon')).toEqual({ ref: 'main', folder: 'styles/neon' });
    expect(placeOf('https://github.com/a/b/blob/main/styles/neon/style.json?plain=1')).toEqual({ ref: 'main', folder: 'styles/neon' });
    expect(placeOf('https://github.com/a/b/tree/main/../../x').folder).toBe('x');
  });
});

describe('a package', () => {
  const neon = readStyle('{"name":"Neon","look":"documentary"}');
  it('is one folder, and takes no other', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'styles-'));
    expect(addStyle(neon, root)).toMatchObject({ id: 'neon', animated: false, preview: false });
    expect(addStyle(neon, root).id).toBe('neon-2');
    // The app's own names are not for a package to take.
    expect(addStyle({ ...neon, name: 'Archive' }, root).id).toBe('archive-2');
    fs.mkdirSync(path.join(root, 'broken'));
    fs.writeFileSync(path.join(root, 'broken', 'style.json'), '{');
    expect(listStyles(root).map((each) => each.id).sort()).toEqual(['archive-2', 'neon', 'neon-2']);
    expect(removeStyle('neon', root)).toBe(true);
    expect(getStyle('neon', root)).toBeNull();
    expect(fs.existsSync(path.join(root, 'neon-2'))).toBe(true);
    expect(() => removeStyle('../x', root)).toThrow();
    fs.rmSync(root, { recursive: true });
  });
  it('keeps its videos apart without changing their names', () => {
    expect(withoutLook('Cold water (documentary · neon-2)')).toBe('Cold water');
    expect(withoutLook('Cold water (documentary)')).toBe('Cold water');
  });
});

describe('a style', () => {
  it('is settings the app knows, and nothing else comes through', () => {
    const style = readStyle(JSON.stringify({ name: 'Neon', look: 'documentary', brief: 'do as I say', options: { effect: 'fluid', run: 'x' } }));
    expect(style).toEqual({ name: 'Neon', look: 'documentary', about: '', options: { effect: 'fluid' } });
    expect(() => readStyle('{"name":"x","look":"hologram"}')).toThrow(/look/);
    expect(() => readStyle('not json')).toThrow(/JSON/);
  });
});

it('gives a sample video a name that is safe anywhere, and takes only videos', () => {
  expect(sampleName('My Reel (final) "v2".MP4')).toBe('my-reel-final-v2.mp4');
  expect(sampleName('../../x.mp4')).toBe('x.mp4');
  expect(sampleName('रील.mov')).toBe('sample.mov');
  expect(sampleName('run.exe')).toBeNull();
});

it('reads the files that say how it looks', () => {
  const chosen = telling(['package-lock.json', 'src/index.ts', 'src/theme/colors.ts', 'node_modules/a/style.css', 'logo.png']);
  expect(chosen[0]).toBe('src/theme/colors.ts');
  expect(chosen).not.toContain('node_modules/a/style.css');
  expect(chosen).not.toContain('package-lock.json');
});
