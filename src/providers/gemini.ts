import { GoogleGenAI } from '@google/genai';
import { env } from '../config.js';
import { log } from '../log.js';
import { MissingApiKeyError } from './errors.js';
import type { ModelRequest, ModelResponse } from './modelrequest.js';

export { MissingApiKeyError } from './errors.js';

const INT32_RANGE = 2_147_483_648;

/**
 * Our seeds are uint32 — mulberry32 wants the full range, and hashString()
 * returns one. Gemini's generation_config.seed is an int32 and rejects anything
 * above 2^31-1, so fold the top half down. Deterministic, and it leaves the seed
 * recorded in the beat sheet and the cache key untouched.
 */
export function toInt32Seed(seed: number): number {
  return Math.abs(Math.trunc(seed)) % INT32_RANGE;
}

let client: GoogleGenAI | undefined;
let clientKey: string | undefined;

function getClient(): GoogleGenAI {
  const apiKey = env.GEMINI_API_KEY;
  if (apiKey === undefined) throw new MissingApiKeyError('GEMINI_API_KEY');
  // The key can be changed from Settings while the app runs.
  if (client === undefined || clientKey !== apiKey) {
    client = new GoogleGenAI({ apiKey });
    clientKey = apiKey;
  }
  return client;
}

export async function askGemini(request: ModelRequest): Promise<ModelResponse> {
  const ai = getClient();

  log.debug(
    `gemini request model=${request.model} seed=${request.seed}->${toInt32Seed(request.seed)} temp=${request.temperature}`,
  );

  const response = await ai.models.generateContent({
    model: request.model,
    contents:
      request.images === undefined || request.images.length === 0
        ? request.prompt
        : [
            {
              role: 'user',
              parts: [
                ...request.images.map((image) => ({
                  inlineData: { mimeType: image.mime, data: image.bytes.toString('base64') },
                })),
                { text: request.prompt },
              ],
            },
          ],
    config: {
      systemInstruction: request.systemInstruction,
      temperature: request.temperature,
      seed: toInt32Seed(request.seed),
      maxOutputTokens: request.maxOutputTokens,
      responseMimeType: 'application/json',
      ...(request.responseSchema === undefined ? {} : { responseSchema: request.responseSchema }),
    },
  });

  const inputTokens = response.usageMetadata?.promptTokenCount ?? 0;
  const outputTokens =
    (response.usageMetadata?.candidatesTokenCount ?? 0) +
    (response.usageMetadata?.thoughtsTokenCount ?? 0);

  const text = response.text ?? '';
  return {
    text,
    model: response.modelVersion ?? request.model,
    inputTokens,
    outputTokens,
    ...(text.trim() === '' ? { problem: `Gemini returned no text (${response.candidates?.[0]?.finishReason ?? 'no reason given'})` } : {}),
  };
}
