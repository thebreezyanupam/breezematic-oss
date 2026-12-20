import sharp from 'sharp';
import { env } from '../config.js';
import { log } from '../log.js';
import { keepRaw } from '../engines.js';
import { MissingApiKeyError } from './errors.js';
import type { FluxRequest, FluxResult } from './flux.js';

/**
 * Generated pictures for free: FLUX.1 [schnell] on Cloudflare Workers AI.
 *
 * Same model family as the paid path (fal), different host. Cloudflare's free
 * plan includes 10,000 "neurons" a day, and one 1024x1024 schnell picture at
 * six steps costs about 77 of them -- roughly 130 pictures a day at no cost,
 * no card needed, no watermark. FLUX.1 schnell is Apache-2.0, so the pictures
 * are the user's to use.
 *
 * The model draws a square and takes no size, so the picture is cover-cropped
 * to the frame asked for and resized to it. A vertical frame keeps the middle
 * 56% of the square, which is where the prompt's subject is.
 *
 * Beyond the daily allowance a free account is refused rather than billed, so
 * a 429 here is "come back tomorrow", and the run renders on with stock.
 */

export const CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const STEPS = 6;
const TIMEOUT_MS = 90_000;
const RETRY_DELAYS_MS = [2_000, 6_000];

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** An account ID is 32 letters and digits. Anything else saved as one is another secret, pasted in the wrong box. */
export const isAccountId = (value: string | undefined): value is string => value !== undefined && /^[0-9a-f]{32}$/i.test(value);

export function isConfigured(): boolean {
  return isAccountId(env.CLOUDFLARE_ACCOUNT_ID) && env.CLOUDFLARE_API_TOKEN !== undefined;
}

export function assertConfigured(): void {
  if (env.CLOUDFLARE_ACCOUNT_ID === undefined) throw new MissingApiKeyError('CLOUDFLARE_ACCOUNT_ID');
  if (!isAccountId(env.CLOUDFLARE_ACCOUNT_ID)) throw new Error('The Cloudflare account ID saved in Settings is not an account ID. Copy the 32-character one from the Workers AI page');
  if (env.CLOUDFLARE_API_TOKEN === undefined) throw new MissingApiKeyError('CLOUDFLARE_API_TOKEN');
}

/** The free allowance is one a day, and the day is UTC's. */
export const nextAllowance = (now = new Date()): Date => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
let emptyUntil = 0;
let emptyAnswer = '';
/** Why nothing can be drawn right now, or null. Known only once the service has said so. */
export function usedUp(now = Date.now()): string | null {
  if (now >= emptyUntil) return null;
  keepRaw(emptyAnswer);
  const at = new Date(emptyUntil).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return `Cloudflare's free drawing for today is used up. It starts again at ${at}. Until then, choose another way to get pictures under the script box, or try again later.`;
}

export async function generateImage(request: FluxRequest): Promise<FluxResult> {
  assertConfigured();
  const empty = usedUp();
  if (empty !== null) throw new Error(empty);
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/ai/run/${CLOUDFLARE_IMAGE_MODEL}`;
  // The prompt limit is 2,048 characters; the prompt writer stays well under it.
  // No seed: the service stopped taking one, and refuses the whole request over it.
  const body = JSON.stringify({ prompt: request.prompt.slice(0, 2048), steps: STEPS });

  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}`, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      const text = (await response.text().catch(() => '')).slice(0, 300);
      const answer = `Cloudflare Workers AI answered ${response.status}: ${text.replaceAll(env.CLOUDFLARE_ACCOUNT_ID!, 'your account')}`;
      keepRaw(answer);
      // The day's allowance, which no amount of waiting in this run brings back.
      if (response.status === 429 && /"code":\s*4006|daily free allocation/.test(text)) {
        emptyUntil = nextAllowance().getTime();
        emptyAnswer = answer;
        throw new Error(usedUp()!);
      }
      const wait = RETRY_DELAYS_MS[attempt];
      if ((response.status === 429 || response.status >= 500) && wait !== undefined) {
        log.debug(`cloudflare: ${response.status}, waiting ${wait}ms`);
        await sleep(wait);
        continue;
      }
      if (response.status === 429) throw new Error('Cloudflare is busy and asked the app to slow down. Wait a few minutes, then try again.');
      if (response.status === 401 || response.status === 403) throw new Error('Cloudflare did not accept your token. In Cloudflare, make a new one with the Workers AI template, then save it in Settings.');
      throw new Error('Cloudflare could not draw the pictures. Try again in a few minutes, or choose another way to get pictures.');
    }
    const json = (await response.json()) as { result?: { image?: string }; success?: boolean; errors?: { message?: string }[] };
    const b64 = json.result?.image;
    if (typeof b64 !== 'string' || b64 === '') {
      throw new Error(`Cloudflare returned no image${json.errors?.[0]?.message ? `: ${json.errors[0].message}` : ''}`);
    }
    const square = Buffer.from(b64, 'base64');
    const bytes = await sharp(square)
      .resize(request.width, request.height, { fit: 'cover', position: 'attention', kernel: 'lanczos3' })
      .jpeg({ quality: 90, mozjpeg: true })
      .toBuffer();
    return { bytes, contentType: 'image/jpeg', model: CLOUDFLARE_IMAGE_MODEL, seed: request.seed };
  }
}
