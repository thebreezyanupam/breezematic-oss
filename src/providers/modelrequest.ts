/** One question to a text model, whichever company's it is. */
export type ModelRequest = {
  model: string;
  systemInstruction: string;
  prompt: string;
  temperature: number;
  seed: number;
  maxOutputTokens: number;
  /** In the dialect the stages were written in: `nullable`, `propertyOrdering`. */
  responseSchema?: Record<string, unknown>;
  /** Pictures shown to the model with the prompt, for a request that has to look. */
  images?: readonly { bytes: Buffer; mime: string }[];
  /** Writing that is worth more thought than sorting and labelling. */
  careful?: boolean;
  /** What the answer is for, in the spending record. */
  purpose?: string;
};

export type ModelResponse = {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Why there is no answer, when the model replied without one. */
  problem?: string;
};

/** Limits the two strict dialects refuse. They are said in words instead, and every stage checks its answer anyway. */
const LIMITS = ['minItems', 'maxItems', 'minimum', 'maximum', 'minLength', 'maxLength', 'pattern', 'format'] as const;

function convert(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const said: string[] = [];
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'nullable' || key === 'propertyOrdering' || key === 'required') continue;
    if ((LIMITS as readonly string[]).includes(key)) said.push(`${key} ${String(value)}`);
    else if (key === 'properties') {
      out['properties'] = Object.fromEntries(Object.entries(value as Record<string, Record<string, unknown>>).map(([name, each]) => [name, convert(each)]));
    } else if (key === 'items') out['items'] = convert(value as Record<string, unknown>);
    else out[key] = key === 'type' && typeof value === 'string' ? value.toLowerCase() : value;
  }
  if (said.length > 0) out['description'] = [schema['description'], said.join(', ')].filter(Boolean).join('. ');
  if (out['properties'] !== undefined) {
    out['required'] = Object.keys(out['properties'] as object);
    out['additionalProperties'] = false;
  }
  if (schema['nullable'] === true) {
    out['type'] = [out['type'], 'null'];
    if (Array.isArray(out['enum'])) out['enum'] = [...(out['enum'] as unknown[]), null];
  }
  return out;
}

/**
 * A stage's schema in standard JSON Schema, every field required and nothing
 * extra. The top has to be an object there, so a list is sent inside one and
 * taken out again.
 */
export function plainSchema(schema: Record<string, unknown>): { schema: Record<string, unknown>; unwrap: (text: string) => string } {
  const plain = convert(schema);
  if (plain['type'] === 'object') return { schema: plain, unwrap: (text) => text };
  return {
    schema: { type: 'object', properties: { answer: plain }, required: ['answer'], additionalProperties: false },
    unwrap: (text) => JSON.stringify((JSON.parse(text) as { answer: unknown }).answer),
  };
}
