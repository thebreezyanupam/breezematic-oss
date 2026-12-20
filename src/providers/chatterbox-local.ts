import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { InferenceSession, Tensor } from 'onnxruntime-node';
import type { PreTrainedTokenizer } from '@huggingface/transformers';
import { ROOT } from '../config.js';
import { ffmpeg } from '../ffmpeg.js';
import { log } from '../log.js';
import { fitForRuntime } from './onnxpatch.js';

/**
 * Voice cloning on this computer, for nothing.
 *
 * Chatterbox Turbo is Resemble AI's, MIT-licensed, and published as ONNX by
 * the people who made it, so it runs on the same runtime Kokoro does: no
 * Python, no key, and the recording of somebody's voice never leaves the
 * machine. It reads English only.
 *
 * Four models make one reading. The encoder hears the recording once, the
 * language model writes speech tokens one at a time, and the decoder turns
 * those into sound. The fetched files are checked against the checksums of
 * the revision this was written for.
 */

const REPO = 'ResembleAI/chatterbox-turbo-ONNX';
const REVISION = 'd21799bd0354adb85e348b8a0442a8405110a2cf';
const DIR = path.join(ROOT, 'assets', 'models', REPO);

/** [file, bytes, sha256]. The small text files have no published checksum, only a size. */
const FILES: readonly (readonly [string, number, string?])[] = [
  ['tokenizer_config.json', 414],
  ['tokenizer.json', 3_562_272],
  ['config.json', 1_188],
  ['onnx/embed_tokens_q4.onnx', 2_844, 'fd6ba1d22902e8f539d3dd6d7c1c44b98ebb4c84ebbb5e47fcb826ddcf667561'],
  ['onnx/embed_tokens_q4.onnx_data', 37_286_384, 'f54a51e234b509b64c3a03bb79e1149fba7e2eba6c2d9c222f18883379e1f5d8'],
  ['onnx/language_model_q4.onnx', 274_572, 'b39d03d3f8b943b9e60c6fce3fb41191dbc1df4589f913291db1e214eef669b1'],
  ['onnx/language_model_q4.onnx_data', 204_456_572, '2c029dc0acf48752473d8c74c72b5ceaaad76b9886fe106eaf2022142d5b5d5e'],
  ['onnx/speech_encoder_q4.onnx', 1_200_346, '37956c20b67bed85a0da4bc83509d67b5969a1b257d1c546516a5236a17ad71e'],
  ['onnx/speech_encoder_q4.onnx_data', 229_560_112, '58956db217c6443e49c91bdd54d7cf76b4a243f225c748b7bf746459fc27bc7d'],
  ['onnx/conditional_decoder_q4.onnx', 2_179_022, 'dccb7a6cea3472dc7f7d070eeb70ade18e6327fb4ec61a3d62cf211bfed90ea2'],
  ['onnx/conditional_decoder_q4.onnx_data', 246_397_384, 'b5c5317e0b79a1a19dd3d5e2b2091ea06b15716716ab801a54eaeb906c6971ec'],
];

export const MODEL = `chatterbox-turbo-onnx@${REVISION.slice(0, 8)}`;
export const DOWNLOAD_BYTES = FILES.reduce((sum, [, bytes]) => sum + bytes, 0);

/* ----------------------------------------------------------- the download */

const have = ([name, bytes]: (typeof FILES)[number]): boolean => {
  const file = path.join(DIR, name);
  return fs.existsSync(file) && fs.statSync(file).size === bytes;
};

/** A file only gets its real name once it is whole and checked, so a size is enough here. */
export const isInstalled = (): boolean => FILES.every(have);

export type Install = { state: 'running' | 'failed'; done: number; total: number; error: string | null };
let install: Install | null = null;
export const installState = (): Install | null => install;

async function fetchFile([name, bytes, sha256]: (typeof FILES)[number], progress: (bytes: number) => void): Promise<void> {
  const file = path.join(DIR, name);
  const part = `${file}.part`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const response = await fetch(`https://huggingface.co/${REPO}/resolve/${REVISION}/${name}`);
  if (!response.ok || response.body === null) throw new Error(`the download was refused (${response.status})`);
  const hash = crypto.createHash('sha256');
  const body = Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]);
  body.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    progress(chunk.length);
  });
  await pipeline(body, fs.createWriteStream(part));
  const whole = fs.statSync(part).size === bytes && (sha256 === undefined || hash.digest('hex') === sha256);
  if (!whole) {
    fs.rmSync(part, { force: true });
    throw new Error('a file arrived damaged; try again');
  }
  fs.renameSync(part, file);
}

/** Starts the one-time download, or joins the one already going. Files already here are kept. */
export function startInstall(): Install {
  if (install?.state === 'running') return install;
  const missing = FILES.filter((file) => !have(file));
  const job: Install = { state: 'running', done: DOWNLOAD_BYTES - missing.reduce((sum, [, bytes]) => sum + bytes, 0), total: DOWNLOAD_BYTES, error: null };
  install = job;
  void (async () => {
    try {
      for (const file of missing) await fetchFile(file, (count) => { job.done += count; });
      install = null;
      log.info('voice cloning: ready');
    } catch (error) {
      job.state = 'failed';
      job.error = (error as Error).message;
      log.warn(`voice cloning: the download stopped (${job.error})`);
    }
  })();
  return job;
}

/* ------------------------------------------------------------ the reading */

const SAMPLE_RATE = 24_000;
const START = 6_561;
const STOP = 6_562;
const SILENCE = 4_299;
const HEADS = 16;
const HEAD_DIM = 64;
const REPETITION_PENALTY = 1.2;
const MAX_TOKENS = 1_024;
/** Past about this much text at once it starts to skip and repeat words. */
const CHARS = 280;

type Ort = typeof import('onnxruntime-node');
type Engine = {
  ort: Ort;
  tokenizer: PreTrainedTokenizer;
  encoder: InferenceSession;
  embed: InferenceSession;
  language: InferenceSession;
  decoder: InferenceSession;
};

let engine: Promise<Engine> | null = null;

async function load(): Promise<Engine> {
  const [ort, { AutoTokenizer, env }] = await Promise.all([import('onnxruntime-node'), import('@huggingface/transformers')]);
  env.allowLocalModels = true;
  const open = (name: string): Promise<InferenceSession> => {
    const file = path.join(DIR, 'onnx', `${name}_q4.onnx`);
    // Beside the original, because the weights are found by the folder the model is in.
    const fitted = file.replace(/\.onnx$/, '.fitted.onnx');
    if (!fs.existsSync(fitted)) {
      fs.writeFileSync(`${fitted}.part`, fitForRuntime(fs.readFileSync(file)));
      fs.renameSync(`${fitted}.part`, fitted);
    }
    return ort.InferenceSession.create(fitted);
  };
  const [tokenizer, encoder, embed, language, decoder] = await Promise.all([
    AutoTokenizer.from_pretrained(DIR, { local_files_only: true }),
    open('speech_encoder'), open('embed_tokens'), open('language_model'), open('conditional_decoder'),
  ]);
  return { ort, tokenizer, encoder, embed, language, decoder };
}

async function samplesOf(clip: string): Promise<Float32Array> {
  const raw = path.join(path.dirname(clip), `.${path.basename(clip)}.${process.pid}.${Date.now()}.f32`);
  try {
    await ffmpeg(['-i', clip, '-ac', '1', '-ar', String(SAMPLE_RATE), '-t', '30', '-f', 'f32le', '-y', raw]);
    const bytes = fs.readFileSync(raw);
    return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  } finally {
    fs.rmSync(raw, { force: true });
  }
}

/** What the encoder heard, kept for the last recording: a long script reads many passages from one. */
let heard: { key: string; voice: Promise<Record<string, Tensor>> } | null = null;
function listenTo(e: Engine, clip: string): Promise<Record<string, Tensor>> {
  const key = `${clip}:${fs.statSync(clip).mtimeMs}`;
  if (heard?.key !== key) {
    const voice = samplesOf(clip).then((samples) => e.encoder.run({ audio_values: new e.ort.Tensor('float32', samples, [1, samples.length]) }));
    voice.catch(() => { heard = null; });
    heard = { key, voice };
  }
  return heard.voice;
}

const ints = (e: Engine, values: readonly number[]): Tensor =>
  new e.ort.Tensor('int64', BigInt64Array.from(values, BigInt), [1, values.length]);

async function readPassage(e: Engine, text: string, clip: string): Promise<Float32Array> {
  const voice = await listenTo(e, clip);
  const prompt = Array.from((await e.tokenizer(text)).input_ids.data as BigInt64Array, Number);

  const written = (await e.embed.run({ input_ids: ints(e, prompt) }))['inputs_embeds']!;
  const condition = voice['audio_features']!;
  const width = condition.dims[2]!;
  const joined = new Float32Array(condition.data.length + written.data.length);
  joined.set(condition.data as Float32Array, 0);
  joined.set(written.data as Float32Array, condition.data.length);
  let embeds: Tensor = new e.ort.Tensor('float32', joined, [1, joined.length / width, width]);

  const pasts = e.language.inputNames.filter((name) => name.startsWith('past_key_values'));
  let past: Record<string, Tensor> = Object.fromEntries(
    pasts.map((name) => [name, new e.ort.Tensor('float32', new Float32Array(0), [1, HEADS, 0, HEAD_DIM])]),
  );
  let length = embeds.dims[1]!;
  let positions = Array.from({ length }, (_, i) => i);
  const spoken: number[] = [];
  const seen = new Set<number>([START]);

  for (let step = 0; step < MAX_TOKENS; step++) {
    const out = await e.language.run({
      inputs_embeds: embeds,
      attention_mask: ints(e, new Array<number>(length).fill(1)),
      position_ids: ints(e, positions),
      ...past,
    });
    const logits = out['logits']!;
    const size = logits.dims[2]!;
    const last = (logits.data as Float32Array).subarray(logits.data.length - size);
    let best = 0;
    let bestScore = -Infinity;
    for (let token = 0; token < size; token++) {
      let score = last[token]!;
      if (seen.has(token)) score = score < 0 ? score * REPETITION_PENALTY : score / REPETITION_PENALTY;
      if (score > bestScore) { best = token; bestScore = score; }
    }
    if (best === STOP) break;
    spoken.push(best);
    seen.add(best);
    past = Object.fromEntries(pasts.map((name) => [name, out[name.replace('past_key_values', 'present')]!]));
    embeds = (await e.embed.run({ input_ids: ints(e, [best]) }))['inputs_embeds']!;
    positions = [length];
    length += 1;
  }
  if (spoken.length === 0) throw new Error('nothing was read; try a longer recording');

  const tokens = [...Array.from(voice['audio_tokens']!.data as BigInt64Array, Number), ...spoken.filter((token) => token < START), SILENCE, SILENCE, SILENCE];
  const out = await e.decoder.run({
    speech_tokens: ints(e, tokens),
    speaker_embeddings: voice['speaker_embeddings']!,
    speaker_features: voice['speaker_features']!,
  });
  return out[e.decoder.outputNames[0]!]!.data as Float32Array;
}

/** Sentences gathered up to the length it reads well, and a runaway sentence cut at a comma or a space. */
export function passagesOf(text: string, most = CHARS): string[] {
  const pieces = text.split(/(?<=[.!?…]["”’)]?)\s+/).flatMap((sentence) => {
    const cut: string[] = [];
    let rest = sentence.trim();
    while (rest.length > most) {
      const head = rest.slice(0, most);
      const comma = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
      const at = comma > most / 3 ? comma + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : most;
      cut.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    return rest === '' ? cut : [...cut, rest];
  });
  const passages: string[] = [];
  for (const piece of pieces) {
    const last = passages.at(-1);
    if (last !== undefined && last.length + 1 + piece.length <= most) passages[passages.length - 1] = `${last} ${piece}`;
    else passages.push(piece);
  }
  return passages;
}

/** Now and then it stops for seconds in the middle of a passage. No pause is kept longer than a breath. */
export function withoutStalls(samples: Float32Array, longest = 0.55): Float32Array {
  const frame = SAMPLE_RATE / 50;
  const allowed = Math.round(longest * 50);
  const kept: Float32Array[] = [];
  let quiet = 0;
  for (let at = 0; at < samples.length; at += frame) {
    const piece = samples.subarray(at, at + frame);
    quiet = piece.every((sample) => Math.abs(sample) < 0.012) ? quiet + 1 : 0;
    if (quiet <= allowed) kept.push(piece);
  }
  const out = new Float32Array(kept.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of kept) { out.set(piece, at); at += piece.length; }
  return out;
}

function wav(samples: Float32Array): Buffer {
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(36 + samples.length * 2, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(SAMPLE_RATE, 24); bytes.writeUInt32LE(SAMPLE_RATE * 2, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((sample, i) => bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32_767), 44 + i * 2));
  return bytes;
}

/** One reading at a time: two at once take longer than one after the other. */
let turn: Promise<unknown> = Promise.resolve();

export function speak(options: { text: string; reference: string }): Promise<Buffer> {
  const work = turn.then(async () => {
    engine ??= load();
    engine.catch(() => { engine = null; });
    const e = await engine;
    const parts: Float32Array[] = [];
    for (const passage of passagesOf(options.text)) parts.push(withoutStalls(await readPassage(e, passage, options.reference)));
    const all = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) { all.set(part, at); at += part.length; }
    return wav(all);
  });
  turn = work.catch(() => {});
  return work;
}
