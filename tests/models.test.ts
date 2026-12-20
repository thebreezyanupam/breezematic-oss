import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config.js';
import { recogniseKey } from '../src/keys.js';
import { forgetRests, generate } from '../src/providers/model.js';
import { plainSchema } from '../src/providers/modelrequest.js';

vi.mock('../src/spend.js', () => ({ recordSpend: () => undefined }));

const keys = env as { GEMINI_API_KEY?: string; ANTHROPIC_API_KEY?: string; OPENAI_API_KEY?: string };
const before = { ...keys };
const question = {
  model: 'unused', systemInstruction: 'Answer.', prompt: 'Colours?', temperature: 0, seed: 1, maxOutputTokens: 500,
  responseSchema: { type: 'ARRAY', maxItems: 3, items: { type: 'STRING', nullable: true } },
  images: [{ bytes: Buffer.from('x'), mime: 'image/jpeg' }],
};
type Call = { url: string; headers: Headers; body: Record<string, any> };
let calls: Call[] = [];
let answer: (call: Call) => Response;

const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const openAi = (text: string): Response => json({ model: 'o', status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 5, output_tokens: 2 } });
const claude = (text: string): Response => json({ id: 'm', type: 'message', role: 'assistant', model: 'c', stop_reason: 'end_turn', content: [{ type: 'text', text }], usage: { input_tokens: 5, output_tokens: 2 } });

beforeEach(() => {
  calls = [];
  forgetRests();
  delete keys.GEMINI_API_KEY;
  delete keys.ANTHROPIC_API_KEY;
  delete keys.OPENAI_API_KEY;
  vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit) => {
    const call = { url: String(url), headers: new Headers(init.headers), body: JSON.parse(String(init.body)) as Record<string, any> };
    calls.push(call);
    return answer(call);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(keys, before);
});

describe('a question to a model', () => {
  it('goes to OpenAI with only an OpenAI key, and gives the list back as a list', async () => {
    keys.OPENAI_API_KEY = 'sk-test';
    answer = () => openAi('{"answer":["red"]}');
    expect((await generate(question)).text).toBe('["red"]');
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/responses');
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer sk-test');
    expect(calls[0]!.body['text'].format).toMatchObject({ strict: true, schema: { type: 'object', required: ['answer'] } });
    expect(calls[0]!.body['input'][0].content[0].image_url).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('goes to Claude at Anthropic, whatever address the shell is set up for', async () => {
    keys.ANTHROPIC_API_KEY = 'sk-ant-test';
    answer = () => claude('{"answer":["blue"]}');
    expect((await generate(question)).text).toBe('["blue"]');
    expect(calls[0]!.url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/);
    expect(calls[0]!.headers.get('authorization')).toBe('Bearer sk-ant-test');
    expect(calls[0]!.body).not.toHaveProperty('temperature');
  });

  it('moves to the next key when one is turned down, and leaves the first alone afterwards', async () => {
    keys.ANTHROPIC_API_KEY = 'sk-ant-test';
    keys.OPENAI_API_KEY = 'sk-test';
    answer = (call) => (call.url.includes('anthropic') ? json({ type: 'error', error: { type: 'authentication_error', message: 'no' } }, 401) : openAi('{"answer":[]}'));
    expect((await generate(question)).text).toBe('[]');
    await generate(question);
    expect(calls.map((call) => new URL(call.url).host)).toEqual(['api.anthropic.com', 'api.openai.com', 'api.openai.com']);
    expect(calls[1]!.body['model']).toMatch(/^gpt/);
  });

  it('asks for a key when there is none', async () => {
    await expect(generate(question)).rejects.toThrow('No AI key is set');
  });
});

describe('plainSchema', () => {
  it('requires every field, allows nothing extra and says the limits in words', () => {
    const { schema } = plainSchema({ type: 'OBJECT', propertyOrdering: ['a'], required: [], properties: { a: { type: 'STRING', nullable: true, enum: ['x'] }, b: { type: 'INTEGER', minimum: 1 } } });
    expect(schema).toEqual({
      type: 'object', required: ['a', 'b'], additionalProperties: false,
      properties: { a: { type: ['string', 'null'], enum: ['x', null] }, b: { type: 'integer', description: 'minimum 1' } },
    });
  });
});

describe('recogniseKey', () => {
  it.each([
    [`AIza${'a'.repeat(35)}`, 'GEMINI_API_KEY'],
    [`sk-ant-api03-${'a'.repeat(40)}`, 'ANTHROPIC_API_KEY'],
    [`sk-proj-${'a'.repeat(40)}`, 'OPENAI_API_KEY'],
    [`0a1b2c3d-0a1b-0a1b-0a1b-0a1b2c3d4e5f:${'a1'.repeat(16)}`, 'FLUX_API_KEY'],
    [`sk-or-v1-${'a'.repeat(40)}`, null],
    ['hello', null],
  ])('%s', (key, name) => expect(recogniseKey(key)).toBe(name));
});
