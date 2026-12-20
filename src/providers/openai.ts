import { env } from '../config.js';
import { MissingApiKeyError } from './errors.js';
import { plainSchema, type ModelRequest, type ModelResponse } from './modelrequest.js';

/** OpenAI, over its Responses API. Nothing sent is kept on their side for later retrieval. */

const URL = 'https://api.openai.com/v1/responses';
const TIMEOUT_MS = 180_000;
const THINKING_ROOM = 6_000;

type Answer = {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: { type: string; content?: { type: string; text?: string; refusal?: string }[] }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string } | null;
};

export async function askOpenAi(request: ModelRequest): Promise<ModelResponse> {
  const key = env.OPENAI_API_KEY;
  if (key === undefined) throw new MissingApiKeyError('OPENAI_API_KEY');
  const schema = request.responseSchema === undefined ? null : plainSchema(request.responseSchema);
  const response = await fetch(URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      model: request.model,
      store: false,
      instructions: request.systemInstruction,
      input: [
        {
          role: 'user',
          content: [
            ...(request.images ?? []).map((image) => ({ type: 'input_image', image_url: `data:${image.mime};base64,${image.bytes.toString('base64')}` })),
            { type: 'input_text', text: request.prompt },
          ],
        },
      ],
      max_output_tokens: request.maxOutputTokens + THINKING_ROOM,
      reasoning: { effort: request.careful === true ? 'medium' : 'low' },
      ...(schema === null ? {} : { text: { format: { type: 'json_schema', name: 'answer', strict: true, schema: schema.schema } } }),
    }),
  });
  const body = (await response.json().catch(() => ({}))) as Answer;
  if (!response.ok) {
    const error = new Error(`OpenAI responded ${response.status}: ${body.error?.message ?? 'no reason given'}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  const parts = (body.output ?? []).flatMap((item) => (item.type === 'message' ? (item.content ?? []) : []));
  const used = { inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0, model: body.model ?? request.model };
  if (parts.some((part) => part.type === 'refusal')) return { ...used, text: '', problem: 'OpenAI declined to answer' };
  if (body.status === 'incomplete') return { ...used, text: '', problem: `OpenAI stopped early (${body.incomplete_details?.reason ?? 'no reason given'})` };
  const text = parts.flatMap((part) => (part.type === 'output_text' && part.text !== undefined ? [part.text] : [])).join('');
  return { ...used, text: schema === null ? text : schema.unwrap(text) };
}
