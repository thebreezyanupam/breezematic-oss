import type { KeyName } from '../keys.js';

/**
 * Asks the company whether a key works, before it is saved.
 *
 * Listing the models is free on all three and needs nothing but the key. No
 * answer at all is not a no: a key pasted on a bad connection is still saved.
 */
export async function turnedDown(name: KeyName, key: string): Promise<boolean> {
  const ask: Partial<Record<KeyName, [string, Record<string, string>]>> = {
    GEMINI_API_KEY: ['https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { 'x-goog-api-key': key }],
    ANTHROPIC_API_KEY: ['https://api.anthropic.com/v1/models?limit=1', { Authorization: `Bearer ${key}`, 'anthropic-version': '2026-10-21' }],
    OPENAI_API_KEY: ['https://api.openai.com/v1/models', { Authorization: `Bearer ${key}` }],
  };
  const [url, headers] = ask[name] ?? [];
  if (url === undefined) return false;
  try {
    const response = await fetch(url, { headers: headers!, signal: AbortSignal.timeout(8_000) });
    // Google answers a key it does not know with 400 rather than 401.
    return response.status === 401 || (name === 'GEMINI_API_KEY' && response.status === 400);
  } catch {
    return false;
  }
}
