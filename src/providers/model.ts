import { modelFor, modelProviders, type ModelProvider } from '../config.js';
import { priceOf } from '../cost.js';
import { log } from '../log.js';
import { recordSpend } from '../spend.js';
import { askClaude } from './claude.js';
import { MissingModelKeyError } from './errors.js';
import { askGemini } from './gemini.js';
import type { ModelRequest, ModelResponse } from './modelrequest.js';
import { askOpenAi } from './openai.js';

/**
 * The one door every question to a text model goes through.
 *
 * Any one of the three keys is enough. With several, the first answers and the
 * next takes over when it cannot: a free allowance that has run out, a key
 * that was revoked, a service having a bad minute. One model per question, not
 * a panel of them, because asking three is three times the price for the same
 * answer.
 */

export { MissingApiKeyError } from './errors.js';
export type { ModelRequest, ModelResponse } from './modelrequest.js';
export { toInt32Seed } from './gemini.js';

const ASK: Record<ModelProvider, (request: ModelRequest) => Promise<ModelResponse>> = { gemini: askGemini, claude: askClaude, openai: askOpenAi };
const NAMES: Record<ModelProvider, string> = { gemini: 'Gemini', claude: 'Claude', openai: 'OpenAI' };

/** A key that was turned down is left alone for a while, so a video of forty questions does not knock forty times. */
const REST_MS = 10 * 60_000;
const resting = new Map<ModelProvider, number>();

export function forgetRests(): void {
  resting.clear();
}

const statusOf = (error: unknown): number | undefined => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : undefined;
};

/** 2,140 reads as 2.1k. Token counts are estimates; the digits are noise. */
const round = (tokens: number): string => (tokens < 1000 ? String(tokens) : `${(tokens / 1000).toFixed(1)}k`);

export async function generate(request: ModelRequest): Promise<ModelResponse> {
  const providers = modelProviders();
  if (providers.length === 0) throw new MissingModelKeyError();
  const careful = request.careful === true;
  const awake = providers.filter((provider) => (resting.get(provider) ?? 0) < Date.now());
  const order = awake.length === 0 ? providers : awake;

  let first: unknown;
  for (const provider of order) {
    // The stage named the first choice's model; whoever else answers uses their own of the same standing.
    const model = provider === providers[0] ? request.model : modelFor(provider, careful ? 'writer' : 'script');
    try {
      log.debug(`model request ${provider}/${model} seed=${request.seed} images=${request.images?.length ?? 0}`);
      const answer = await ASK[provider]({ ...request, model, careful });
      /**
       * Recorded here rather than by the stages that call this, so a stage cannot
       * be added or changed without its cost being counted. A cached stage never
       * reaches this function, which is exactly right: it did not cost anything.
       */
      recordSpend({
        kind: 'script',
        model,
        detail: `${round(answer.inputTokens)} in / ${round(answer.outputTokens)} out`,
        usd: priceOf(model, answer.inputTokens, answer.outputTokens),
        purpose: request.purpose,
      });
      // Some models wrap JSON in a code fence however they are asked not to.
      const text = answer.text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, '$1');
      if (text === '') throw new Error(answer.problem ?? `${NAMES[provider]} returned no text`);
      return { ...answer, text };
    } catch (error) {
      first ??= error;
      const status = statusOf(error);
      if (status === 401 || status === 402 || status === 403 || status === 429) resting.set(provider, Date.now() + REST_MS);
      const next = order[order.indexOf(provider) + 1];
      if (next !== undefined) log.warn(`${NAMES[provider]} could not answer (${(error as Error).message.slice(0, 160)}); asking ${NAMES[next]}`);
    }
  }
  throw first;
}
