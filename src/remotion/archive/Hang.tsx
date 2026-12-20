import type { ReelLine, ReelWord } from '../../reel.js';
import { carriesMeaning } from '../../reel.js';
import { STAGE, clamp, faceOf, measure, swing } from './stage.js';

/**
 * The captions: words are weights on strings, hung from a ruler that draws
 * itself as the line is said.
 *
 * Each word drops on its onset and swings as a pendulum until it is still, and
 * knocks the one beside it a little as it arrives. Over a photocopy every word
 * is a black paper tag, because light type on white paper is not type.
 */

export type Look = 'set' | 'ink' | 'red';
const LOOKS: Record<Look, { text: string; rail: string; bob: string; tag: string | null }> = {
  set: { text: '#f6ecd9', rail: '#d9ac62', bob: '#ffd58a', tag: null },
  ink: { text: '#f1ece0', rail: '#15161a', bob: '#c01810', tag: '#15161a' },
  red: { text: '#fff3e4', rail: '#ffd9b0', bob: '#fff0d0', tag: null },
};

const ROOM = 1_460;
const GAP = 0.5;
const LEAD = 1.5;

type Placed = { text: string; key: boolean; startMs: number; x: number; y: number; width: number; row: number };

const shown = (word: ReelWord, latin: string | null): { text: string; key: boolean } => {
  const key = carriesMeaning(word.text);
  if (latin !== null) return { text: word.text, key };
  return { key, text: key ? word.text.toUpperCase() : word.text.toLowerCase().replace(/^i(?=$|['’.,!?])/, 'I') };
};

/** Rows as they will hang, shrunk together when the widest would not fit. */
export function hangRows(rows: readonly (readonly ReelWord[])[], at: { x: number; y: number; align: 'left' | 'centre'; size: number }, latin: string | null): { size: number; words: Placed[] } {
  const set = rows.map((row) => row.map((word) => ({ ...shown(word, latin), startMs: word.startMs })));
  const widthOf = (row: (typeof set)[number], size: number): number => row.reduce((sum, word) => sum + measure(word.text, faceOf(word.key, size, latin)), 0) + size * GAP * (row.length - 1);
  const widest = Math.max(1, ...set.map((row) => widthOf(row, at.size)));
  const size = at.size * Math.min(1, ROOM / widest);
  const words = set.flatMap((row, index) => {
    let x = at.align === 'left' ? at.x : at.x - widthOf(row, size) / 2;
    return row.map((word) => {
      const width = measure(word.text, faceOf(word.key, size, latin));
      const placed = { ...word, x, y: at.y + index * size * LEAD, width, row: index };
      x += width + size * GAP;
      return placed;
    });
  });
  return { size, words };
}

export const visibleRows = (lines: readonly ReelLine[], keep: (word: ReelWord) => boolean = () => true): ReelWord[][] =>
  lines.map((line) => line.words.filter((word) => !word.hidden && keep(word))).filter((row) => row.length > 0);

export const Hang: React.FC<{
  rows: readonly (readonly ReelWord[])[];
  at: { x: number; y: number; align: 'left' | 'centre'; size: number };
  look: Look;
  now: number;
  latin: string | null;
}> = ({ rows, at, look, now, latin }) => {
  if (rows.length === 0) return null;
  const { size, words } = hangRows(rows, at, latin);
  const first = words[0]!;
  const from = first.startMs - 120;
  if (now < from) return null;
  const style = LOOKS[look];
  const rail = first.y - size * 1.12;
  const left = Math.min(...words.map((word) => word.x)) - size * 0.25;
  const right = Math.max(...words.map((word) => word.x + word.width)) + size * 0.25;
  const through = clamp((now - from) / (words.at(-1)!.startMs + 350 - from));
  const head = left + (right - left) * (through * 0.65 + through * through * (3 - 2 * through) * 0.35);
  const step = size * 0.3;
  const ticks = Array.from({ length: Math.floor((head - left) / step) + 1 }, (_, index) => ({ x: left + index * step, height: index % 5 === 0 ? size * 0.2 : size * 0.1 }));
  const shadow = style.tag === null ? `drop-shadow(0 ${size * 0.05}px ${size * 0.1}px rgba(0,0,0,0.95)) drop-shadow(0 0 ${size * 0.22}px rgba(0,0,0,0.8))` : undefined;

  return (
    <svg width={STAGE.width} height={STAGE.height} style={{ position: 'absolute', inset: 0, overflow: 'visible', filter: shadow }}>
      <line x1={left} y1={rail} x2={head} y2={rail} stroke={style.rail} strokeWidth={Math.max(2.5, size * 0.045)} />
      {ticks.map((tick, index) => <line key={index} x1={tick.x} y1={rail} x2={tick.x} y2={rail - tick.height} stroke={style.rail} strokeWidth={Math.max(2, size * 0.03)} />)}
      <circle cx={head} cy={rail} r={size * 0.1} fill={style.bob} />
      {words.map((word, index) => {
        const seconds = (now - word.startMs + 30) / 1000;
        if (seconds < 0) return null;
        const pivot = word.row === 0 ? rail : word.y - size * 0.98;
        const side = index % 2 === 0 ? -1 : 1;
        // A long word on the same string swings through a smaller angle.
        const reach = clamp((size * 3.2) / word.width, 0.35, 1);
        let angle = swing(seconds, 0.5 * side * reach);
        const next = words[index + 1];
        if (next !== undefined && next.row === word.row) {
          const knocked = (now - next.startMs) / 1000 - 0.04;
          angle += swing(knocked, 0.085 * -side * reach, 11.5, 4.2) * clamp(knocked / 0.07);
        }
        const y = word.y - pivot + size * 0.55 * Math.exp(-seconds * 13);
        const face = faceOf(word.key, size, latin);
        const hook = y - size * (style.tag === null ? 0.5 : 0.7);
        const spread = word.width > size * 1.5 ? Math.min(word.width * 0.32, size * 1.2) : 0;
        return (
          <g key={`${word.startMs}-${index}`} transform={`translate(${word.x + word.width / 2} ${pivot}) rotate(${(angle * 180) / Math.PI})`} opacity={clamp(seconds / 0.05)}>
            {(spread === 0 ? [0] : [-spread, spread]).map((x) => <line key={x} x1={0} y1={0} x2={x} y2={hook} stroke={style.rail} strokeWidth={Math.max(2, size * 0.03)} />)}
            {style.tag === null ? null : <rect x={-word.width / 2 - size * 0.17} y={y - size * 0.7} width={word.width + size * 0.34} height={size * 1.4} rx={size * 0.08} fill={style.tag} />}
            <text x={-word.width / 2} y={y + size * 0.42} fill={style.text} style={{ fontFamily: face.family, fontWeight: face.weight, fontStyle: face.italic ? 'italic' : 'normal', fontSize: face.size, letterSpacing: face.tracking }}>{word.text}</text>
          </g>
        );
      })}
    </svg>
  );
};
