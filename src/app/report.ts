import fs from 'node:fs';
import path from 'node:path';
import { beatSheetPath, dirs, workDir } from '../config.js';
import { readJson, writeJsonAtomic } from '../json.js';
import { log } from '../log.js';
import { beatWords, parseBeatSheet } from '../schema.js';
import { takeNotes } from '../engines.js';
import { spendingSince, spentSince } from '../spend.js';

/**
 * What making a video came to: how long it took and where the time went, and
 * what is in it. Kept beside the video, so it can be read again later.
 */
export type Report = {
  kind: string;
  finishedAt: string;
  totalMs: number;
  /** In the order they ran. */
  steps: { id: string; ms: number }[];
  lengthMs: number | null;
  words: number | null;
  photos: number | null;
  clips: number | null;
  bytes: number | null;
  usd: number;
  /** Where the money went. Missing from reports made before this was kept. */
  spending?: { purpose: string; usd: number; calls: number }[];
  /** Anything about the video worth knowing. */
  notes?: string[];
};

const FILE = (slug: string): string => path.join(workDir(slug), 'report.json');

/** Never throws: the video is finished, and this is only about it. */
export function writeReport(run: { slug: string; kind: string; startedMs: number; steps: Record<string, number> }, now = Date.now()): void {
  try {
    const short = run.kind === 'make' || run.kind === 'produce';
    const sheet = short && fs.existsSync(beatSheetPath(run.slug)) ? parseBeatSheet(readJson(beatSheetPath(run.slug))) : null;
    const files = [...new Set(sheet?.beats.flatMap((beat) => beat.background.image?.file ?? []) ?? [])];
    const clips = files.filter((file) => /\.(mp4|webm|mov)$/i.test(file)).length;
    const video = path.join(dirs.out, `${run.slug}.mp4`);
    const report: Report = {
      kind: run.kind,
      finishedAt: new Date(now).toISOString(),
      totalMs: now - run.startedMs,
      steps: Object.entries(run.steps).map(([id, ms]) => ({ id, ms: Math.round(ms) })),
      lengthMs: sheet?.meta.durationMs ?? null,
      words: sheet === null ? null : sheet.beats.flatMap((beat) => beatWords(beat.lines)).length,
      photos: sheet === null ? null : files.length - clips,
      clips: sheet === null ? null : clips,
      bytes: short && fs.existsSync(video) ? fs.statSync(video).size : null,
      usd: spentSince(run.slug, run.startedMs),
      spending: spendingSince(run.slug, run.startedMs),
      notes: takeNotes(),
    };
    writeJsonAtomic(FILE(run.slug), report);
  } catch (error) {
    log.debug(`report: not written (${(error as Error).message})`);
  }
}

export function readReport(slug: string): Report | null {
  try {
    return readJson(FILE(slug)) as Report;
  } catch {
    return null;
  }
}
