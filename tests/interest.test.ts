import { describe, expect, it } from 'vitest';
import { measure, strength } from '../src/interest.js';

const flat = (count: number, views: number): number[] => Array.from({ length: count }, () => views);

describe('interest in a subject', () => {
  it('is the last week against a usual one', () => {
    expect(measure([...flat(52, 100), ...flat(7, 300)])).toMatchObject({ week: 2100, usual: 700 });
    expect(measure([...flat(52, 100), ...flat(7, 300)])?.days).toHaveLength(30);
  });
  it('is not guessed from too little', () => {
    expect(measure(flat(10, 500))).toBeNull();
    expect(measure([])).toBeNull();
  });
  it('puts many readers first, and more than usual before the same as ever', () => {
    const steady = measure(flat(59, 1000)), rising = measure([...flat(52, 400), ...flat(7, 1000)]), small = measure(flat(59, 20));
    expect(strength(rising)).toBeGreaterThan(strength(steady));
    expect(strength(steady)).toBeGreaterThan(strength(small));
    expect(strength(small)).toBeGreaterThan(strength(null));
  });
});
