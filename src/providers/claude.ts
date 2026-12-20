import Anthropic from '@anthropic-ai/sdk';
import { env } from '../config.js';
import { MissingApiKeyError } from './errors.js';
import { plainSchema, type ModelRequest, type ModelResponse } from './modelrequest.js';

/**
 * Claude, through Anthropic's own package.
 *
 * Thinking cannot be given a budget on these models, only an effort, and what
 * it thinks counts against the answer's own limit, so the limit is raised to
 * leave room for both. They take no temperature.
 */

const THINKING_ROOM = 6_000;
/** Past this an answer has to be streamed, and nothing here is that long. */
const MOST_TOKENS = 20_000;

let client: Anthropic | undefined;
let clientKey: string | undefined;

function getClient(): Anthropic {
  const apiKey = env.ANTHROPIC_API_KEY;
  if (apiKey === undefined) throw new MissingApiKeyError('ANTHROPIC_API_KEY');
  if (client === undefined || clientKey !== apiKey) {
    // The address is fixed: a key saved in Settings must not follow whatever else the shell is set up for.
    client = new Anthropic({
      apiKey, authToken: null, baseURL: 'https://api.anthropic.com', timeout: 180_000, maxRetries: 1,
      fetch: (url, init) => globalThis.fetch(url, init),
    });
    clientKey = apiKey;
  }
  return client;
}

type ImageType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

export async function askClaude(request: ModelRequest): Promise<ModelResponse> {
  const schema = request.responseSchema === undefined ? null : plainSchema(request.responseSchema);
  const response = await getClient().messages.create({
    model: request.model,
    max_tokens: Math.min(MOST_TOKENS, request.maxOutputTokens + THINKING_ROOM),
    system: request.systemInstruction,
    messages: [
      {
        role: 'user',
        content: [
          ...(request.images ?? []).map((image) => ({
            type: 'image' as const,
            source: { type: 'base64' as const, media_type: image.mime as ImageType, data: image.bytes.toString('base64') },
          })),
          { type: 'text' as const, text: request.prompt },
        ],
      },
    ],
    output_config: {
      effort: request.careful === true ? 'medium' : 'low',
      ...(schema === null ? {} : { format: { type: 'json_schema' as const, schema: schema.schema } }),
    },
  });

  // Counted whatever comes back: a refusal is billed too.
  const used = { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens };
  const text = response.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  if (response.stop_reason === 'refusal') return { ...used, text: '', model: response.model, problem: 'Claude declined to answer' };
  if (response.stop_reason === 'max_tokens') return { ...used, text: '', model: response.model, problem: 'Claude ran out of room to answer' };
  return { ...used, text: schema === null ? text : schema.unwrap(text), model: response.model };
}
