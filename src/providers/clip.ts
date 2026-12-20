import path from 'node:path';
import { ROOT } from '../config.js';
import { log } from '../log.js';

/**
 * CLIP, run locally: how well a picture matches a sentence.
 *
 * A file name says what a picture was called, not what it shows, and matching
 * on names is how a video about octopuses got a Navy poster and a plate of
 * ravioli. This looks at the picture instead. MIT licensed, about 150 MB,
 * fetched from Hugging Face once and kept in assets/models; no key, no cost,
 * and no picture or script leaves the computer.
 */

const MODEL = 'Xenova/clip-vit-base-patch32';

type Vector = number[];
type Clip = {
  text: (lines: string[]) => Promise<Vector[]>;
  image: (file: Buffer) => Promise<Vector>;
};

let loading: Promise<Clip> | null = null;

function unit(values: ArrayLike<number>): Vector {
  const list = Array.from(values);
  const length = Math.hypot(...list) || 1;
  return list.map((value) => value / length);
}

async function load(): Promise<Clip> {
  const t = await import('@huggingface/transformers');
  t.env.cacheDir = path.join(ROOT, 'assets', 'models');
  t.env.allowLocalModels = true;
  log.info('pictures: loading the picture checker (downloads once, about 150 MB)');
  const [tokenizer, textModel, processor, visionModel] = await Promise.all([
    t.AutoTokenizer.from_pretrained(MODEL),
    t.CLIPTextModelWithProjection.from_pretrained(MODEL, { dtype: 'q8' }),
    t.AutoProcessor.from_pretrained(MODEL, {}),
    t.CLIPVisionModelWithProjection.from_pretrained(MODEL, { dtype: 'q8' }),
  ]);
  return {
    async text(lines) {
      const { text_embeds } = await textModel(tokenizer(lines, { padding: true, truncation: true }));
      const size = text_embeds.dims[1] as number;
      return lines.map((_, i) => unit((text_embeds.data as Float32Array).slice(i * size, (i + 1) * size)));
    },
    async image(file) {
      const picture = await t.RawImage.fromBlob(new Blob([new Uint8Array(file)]));
      const { image_embeds } = await visionModel(await processor(picture.rgb()));
      return unit(image_embeds.data as Float32Array);
    },
  };
}

export function clip(): Promise<Clip> {
  // A failed load is not kept, so a dropped connection does not disable it for good.
  loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

export const CLIP_MODEL = MODEL;

export function similarity(a: readonly number[], b: readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * (b[i] ?? 0);
  return sum;
}
