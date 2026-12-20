import { describe, expect, it } from 'vitest';
import { readStyle, repoOf, telling } from '../src/app/addstyle.js';

describe('a link to a repository', () => {
  it('is read however it was copied', () => {
    for (const link of ['https://github.com/a-b/c.d', 'github.com/a-b/c.d.git', 'https://www.github.com/a-b/c.d/tree/main/src?x=1']) expect(repoOf(link)).toBe('a-b/c.d');
  });
  it('is only ever on github.com', () => {
    for (const link of ['https://example.com/a/b', 'https://github.com.evil.com/a/b', 'http://localhost/github.com/a/b', 'https://github.com/a', 'https://github.com/a/..']) expect(() => repoOf(link)).toThrow();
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

it('reads the files that say how it looks', () => {
  const chosen = telling(['package-lock.json', 'src/index.ts', 'src/theme/colors.ts', 'node_modules/a/style.css', 'logo.png']);
  expect(chosen[0]).toBe('src/theme/colors.ts');
  expect(chosen).not.toContain('node_modules/a/style.css');
  expect(chosen).not.toContain('package-lock.json');
});
