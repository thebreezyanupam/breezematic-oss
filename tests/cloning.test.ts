import { describe, expect, it } from 'vitest';
import { passagesOf, withoutStalls } from '../src/providers/chatterbox-local.js';
import { fitForRuntime } from '../src/providers/onnxpatch.js';

describe('reading in a copied voice', () => {
  it('keeps every word, in passages short enough to read well', () => {
    const script = `${'The tank had leaked from the day it was built. '.repeat(12)}${'and on it went, '.repeat(40)}end.`;
    const passages = passagesOf(script, 280);
    expect(passages.every((passage) => passage.length <= 280)).toBe(true);
    expect(passages.join(' ').split(/\s+/)).toEqual(script.split(/\s+/));
  });

  it('shortens a long silence and leaves speech and short pauses alone', () => {
    const tone = (seconds: number) => Float32Array.from({ length: seconds * 24_000 }, (_, i) => Math.sin(i / 5) * 0.4);
    const join = (gap: number) => Float32Array.from([...tone(1), ...new Float32Array(gap * 24_000), ...tone(1)]);
    expect(withoutStalls(join(6)).length / 24_000).toBeCloseTo(2.55, 1);
    expect(withoutStalls(join(0.4)).length).toBe(join(0.4).length);
  });
});

describe('fitting a model to the runtime', () => {
  const field = (number: number, body: number[]) => [(number << 3) | 2, body.length, ...body];
  const text = (number: number, value: string) => field(number, [...Buffer.from(value)]);
  const bits = (value: number) => field(5, [...text(1, 'bits'), 3 << 3, value]);
  const model = (op: string, value: number) => Buffer.from(field(7, [
    ...field(1, [...text(1, 'table'), ...text(1, 'ids'), ...text(1, 'scale'), ...text(1, 'zero'), ...text(4, op), ...bits(value)]),
    ...field(5, [1 << 3, 10, 1 << 3, 4, 2 << 3, 2, ...text(8, 'table'), ...field(9, [1, 2, 3])]),
  ]));

  it('relabels a four-bit table stored as bytes', () => {
    expect(fitForRuntime(model('GatherBlockQuantized', 4))).toEqual(Buffer.from(field(7, [
      ...field(1, [...text(1, 'table'), ...text(1, 'ids'), ...text(1, 'scale'), ...text(1, 'zero'), ...text(4, 'GatherBlockQuantized')]),
      ...field(5, [1 << 3, 10, 1 << 3, 8, 2 << 3, 21, ...text(8, 'table'), ...field(9, [1, 2, 3])]),
    ])));
  });

  it('touches nothing else', () => {
    for (const same of [model('GatherBlockQuantized', 8), model('MatMulNBits', 4)]) expect(fitForRuntime(same)).toEqual(same);
  });
});
