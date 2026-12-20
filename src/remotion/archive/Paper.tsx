import { Img, OffthreadVideo, staticFile, useCurrentFrame } from 'remotion';
import { TEAR_MS, type ReelShot } from '../../reel.js';
import { beatRng } from '../../rng.js';
import { isFootageFile, type Beat } from '../../schema.js';
import { EX } from '../explainer/theme.js';
import { DISPLAY_FONT_FAMILY, LABEL_FONT_FAMILY } from '../font.js';
import { mediaSrc } from '../media.js';
import { ARCHIVE, STAGE, clamp, settle } from './stage.js';

/**
 * The case file: everything here has been through a photocopier, and one thing
 * in each shot is red.
 */

const { width: W, height: H } = STAGE;
const FILL: React.CSSProperties = { position: 'absolute', inset: 0 };
const channel = (hex: string, at: number): number => parseInt(hex.slice(at, at + 2), 16) / 255;

/**
 * A photocopier, as an SVG filter.
 *
 * Each point is compared with the picture's middle grey and with what is round
 * it, so a face in shadow still has features, then pushed hard to black or to
 * paper. The grain goes in before that push, which is why it eats the edges
 * the way toner does instead of lying over the top.
 */
const Photocopier: React.FC<{ id: string; level: number; seed: number; local?: number; keepShape?: boolean }> = ({ id, level, seed, local = 1, keepShape = false }) => {
  const slope = 11;
  const table = (at: number): string => `${channel(ARCHIVE.ink, at)} ${channel(ARCHIVE.paper, at)}`;
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }}>
      <filter id={id} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feColorMatrix in="SourceGraphic" values="0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0.3 0.59 0.11 0 0  0 0 0 0 1" result="grey" />
        <feGaussianBlur in="grey" stdDeviation={24} edgeMode="duplicate" result="around" />
        <feComposite in="grey" in2="around" operator="arithmetic" k1={0} k2={0.5 * (1 + local)} k3={-0.5 * local} k4={0.5 - 0.5 * level} result="lifted" />
        <feTurbulence type="fractalNoise" baseFrequency={0.75} numOctaves={2} seed={seed} />
        <feColorMatrix values="0 0 0 1 0  0 0 0 1 0  0 0 0 1 0  0 0 0 0 1" result="grain" />
        <feComposite in="lifted" in2="grain" operator="arithmetic" k1={0} k2={1} k3={0.36} k4={-0.18} />
        <feComponentTransfer>
          <feFuncR type="linear" slope={slope} intercept={0.5 - slope / 2} />
          <feFuncG type="linear" slope={slope} intercept={0.5 - slope / 2} />
          <feFuncB type="linear" slope={slope} intercept={0.5 - slope / 2} />
        </feComponentTransfer>
        <feComponentTransfer result="printed">
          <feFuncR type="table" tableValues={table(1)} />
          <feFuncG type="table" tableValues={table(3)} />
          <feFuncB type="table" tableValues={table(5)} />
        </feComponentTransfer>
        {keepShape ? <feComposite in="printed" in2="SourceAlpha" operator="in" /> : null}
      </filter>
    </svg>
  );
};

/** A ring drawn by hand, gone round a little more than once. */
const Ring: React.FC<{ x: number; y: number; rx: number; ry: number; drawn: number; seed: number }> = ({ x, y, rx, ry, drawn, seed }) => {
  const rng = beatRng(seed, 'ring');
  const around = 70;
  const points = Array.from({ length: Math.floor(around * 1.08 * clamp(drawn)) + 1 }, (_, i) => {
    const angle = -2 + (i / around) * 2 * Math.PI;
    return `${x + (rx + i * 0.16) * Math.cos(angle) + (rng() - 0.5) * 3},${y + (ry + i * 0.16) * Math.sin(angle) + (rng() - 0.5) * 3}`;
  });
  return points.length < 2 ? null : (
    <svg width={W} height={H} style={{ ...FILL, overflow: 'visible' }}>
      <polyline points={points.join(' ')} fill="none" stroke={ARCHIVE.red} strokeWidth={10} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

/** What the picture is, typed along the bottom like an exhibit label. */
const Label: React.FC<{ text: string; seconds: number }> = ({ text, seconds }) => {
  const typed = text.slice(0, Math.max(0, Math.floor((seconds - 0.1) * 45)));
  return typed === '' ? null : (
    <div style={{ position: 'absolute', left: 40, bottom: 36, background: ARCHIVE.ink, color: ARCHIVE.paper, fontFamily: LABEL_FONT_FAMILY, fontWeight: 700, fontSize: 30, lineHeight: 1, padding: '11px 14px', whiteSpace: 'pre' }}>{typed}</div>
  );
};

/** A rubber stamp, not quite evenly inked. */
const Stamp: React.FC<{ text: string; seconds: number; seed: number }> = ({ text, seconds, seed }) => {
  if (seconds < 0) return null;
  const size = Math.min(200, 1_500 / text.length);
  return (
    <>
      <svg width={0} height={0} style={{ position: 'absolute' }}>
        <filter id={`stamp-${seed}`} x="-10%" y="-20%" width="120%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency={0.11} numOctaves={3} seed={seed % 90} />
          <feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -9 6.6" result="gaps" />
          <feComposite in="SourceGraphic" in2="gaps" operator="in" />
        </filter>
      </svg>
      <div
        style={{
          position: 'absolute', left: 800, top: 600, transform: `translate(-50%, -50%) rotate(-7deg) scale(${1 + 0.5 * clamp(1 - seconds / 0.09)})`,
          filter: `url(#stamp-${seed})`, background: ARCHIVE.red, color: ARCHIVE.paper, outline: `${size * 0.05}px solid ${ARCHIVE.red}`, outlineOffset: size * 0.06, padding: `${size * 0.1}px ${size * 0.26}px`,
          fontFamily: DISPLAY_FONT_FAMILY, fontWeight: 900, fontSize: size, lineHeight: 1, letterSpacing: '0.02em', whiteSpace: 'nowrap',
        }}
      >
        {text}
      </div>
    </>
  );
};

type Props = { beat: Beat; shot: ReelShot; seed: number; flash: boolean };
const hitAt = (beat: Beat, shot: ReelShot): number => ((shot.atMs ?? beat.startMs) - beat.startMs) / 1000;

export const Copy: React.FC<Props> = ({ beat, shot, seed, flash }) => {
  const frame = useCurrentFrame();
  const seconds = frame / EX.fps;
  const file = beat.background.image?.file ?? null;
  const boil = Math.floor(frame / 3);
  // In quickly, then creeping: the lens settles on the page and never quite stops.
  const zoom = 1.02 + 0.11 * settle(seconds / 1.1) + 0.018 * seconds;
  const { subject } = shot;
  let placed: React.CSSProperties = { ...FILL, width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 35%' };
  let ring: { x: number; y: number; rx: number; ry: number } | null = null;
  if (subject !== null) {
    const scale = Math.max(W / subject.width, H / subject.height);
    const w = subject.width * scale;
    const h = subject.height * scale;
    const slide = (size: number, room: number, centre: number, at: number): number => Math.min(0, Math.max(room - size, at - centre * size));
    const x = slide(w, W, (subject.left + subject.right) / 2, W / 2);
    const y = slide(h, H, (subject.top + subject.bottom) / 2, H * 0.56);
    placed = { position: 'absolute', left: x, top: y, width: w, height: h, maxWidth: 'none' };
    const left = Math.max(60, x + subject.left * w);
    const right = Math.min(W - 60, x + subject.right * w);
    const top = Math.max(210, y + subject.top * h);
    const bottom = Math.min(H - 50, y + subject.bottom * h);
    ring = { x: (left + right) / 2, y: (top + bottom) / 2, rx: clamp((right - left) * 0.6, 130, 640), ry: clamp((bottom - top) * 0.6, 110, 320) };
  }
  return (
    <div style={{ ...FILL, background: ARCHIVE.paper, overflow: 'hidden', filter: flash && frame === 0 ? 'invert(1)' : undefined }}>
      <div style={{ ...FILL, transform: `scale(${zoom}) rotate(${(seed % 2 === 0 ? -1 : 1) * 0.5}deg)`, transformOrigin: ring === null ? '50% 50%' : `${ring.x}px ${ring.y}px` }}>
        <Photocopier id={`copy-${beat.id}`} level={shot.level ?? 0.42} seed={1 + ((seed + boil) % 6)} />
        <div style={{ ...FILL, filter: `url(#copy-${beat.id})`, background: '#ffffff' }}>
          {file === null ? null : isFootageFile(file) ? <OffthreadVideo src={mediaSrc(file)} muted style={placed} /> : <Img src={mediaSrc(file)} style={placed} />}
        </div>
        {shot.hud && ring !== null ? <Ring {...ring} drawn={settle((seconds - hitAt(beat, shot)) / 0.45)} seed={seed + boil} /> : null}
      </div>
      {shot.text === '' ? null : <Stamp text={shot.text} seconds={seconds - hitAt(beat, shot)} seed={seed} />}
      <Label text={shot.label} seconds={seconds} />
    </div>
  );
};

/** The subject cut out of its photocopy and put down on paper, over a red disc. */
export const Clipping: React.FC<Props> = ({ beat, shot, seed, flash }) => {
  const frame = useCurrentFrame();
  const seconds = frame / EX.fps;
  const boil = Math.floor(frame / 3);
  const cut = shot.cutout!;
  const side = seed % 2 === 0 ? 1 : -1;
  const scale = Math.min(1_180 / cut.width, 690 / cut.height);
  const width = cut.width * scale;
  const height = cut.height * scale;
  const centre = { x: W / 2 + (width < 800 ? side * 170 : 0), y: H - 20 - height / 2 };
  const down = settle(seconds / 0.22);
  const disc = settle((seconds - 0.08) / 0.4);
  const radius = clamp(Math.min(width, height) * 0.56, 230, 360);
  return (
    <div style={{ ...FILL, background: ARCHIVE.paper, overflow: 'hidden', filter: flash && frame === 0 ? 'invert(1)' : undefined }}>
      <Photocopier id={`page-${beat.id}`} level={0.3} local={0} seed={1 + ((seed + boil) % 6)} />
      <div style={{ ...FILL, filter: `url(#page-${beat.id})`, background: 'linear-gradient(90deg, #303030 0, #b8b8b8 26px, #ededed 90px, #ededed 100%)' }} />
      <div style={{ ...FILL, transform: `scale(${1 + 0.05 * settle(seconds / 1.2) + 0.016 * seconds})`, transformOrigin: `${centre.x}px ${centre.y}px` }}>
        <div style={{ position: 'absolute', left: centre.x - radius - side * width * 0.16, top: centre.y - radius - height * 0.1, width: radius * 2, height: radius * 2, borderRadius: '50%', background: ARCHIVE.red, transform: `scale(${disc})` }} />
        <Photocopier id={`clip-${beat.id}`} level={0.46} seed={1 + ((seed + boil) % 6)} keepShape />
        <div style={{ position: 'absolute', left: centre.x - width / 2, top: centre.y - height / 2, width, height, transform: `rotate(${side * (2.2 + (1 - down) * 7)}deg) scale(${1.22 - 0.22 * down})`, filter: `drop-shadow(${-side * 10}px 14px 0 rgba(13,14,16,0.85))` }}>
          <Img src={staticFile(`images/${cut.file}`)} style={{ width, height, maxWidth: 'none', filter: `url(#clip-${beat.id})` }} />
        </div>
      </div>
    </div>
  );
};

/** A denial: a blank black card, the word thrown onto it, then the card in two. */
export const Slab: React.FC<Props> = ({ beat, shot, seed }) => {
  const frame = useCurrentFrame();
  const seconds = frame / EX.fps;
  const landed = seconds - Math.max(0, hitAt(beat, shot));
  const card = { width: 1_080, height: 440 };
  const size = Math.min(250, (card.width - 130) / (shot.text.length * 0.66));
  const torn = landed - TEAR_MS / 1000;
  const apart = settle(torn / 0.6) + Math.max(0, torn) * 0.06;
  const down = settle((seconds + 0.04) / 0.25);
  const thrown = settle((landed + 0.03) / 0.14);
  const jolt = landed < 0 ? 0 : Math.exp(-landed * 14);
  const rng = beatRng(seed, 'tear');
  const rip = Array.from({ length: 23 }, (_, i) => ({ x: card.width * (0.56 - 0.12 * (i / 22)) + (rng() - 0.5) * 34, y: (card.height * i) / 22 }));
  const line = rip.map((point) => `${point.x}px ${point.y}px`);
  const halves = [`polygon(0 0, ${line.join(', ')}, 0 100%)`, `polygon(100% 0, ${line.join(', ')}, 100% 100%)`];
  return (
    <div style={{ ...FILL, overflow: 'hidden', background: 'radial-gradient(circle at 12% 14%, #ff6a50 0, #f02c14 24%, #cf1204 55%, #7c0600 84%, #3a0200 100%)' }}>
      {(torn > 0 ? [0, 1] : [0]).map((half) => {
        const way = torn <= 0 ? 0 : half === 0 ? -1 : 1;
        return (
          <div
            key={half}
            style={{
              position: 'absolute', left: (W - card.width) / 2, top: 290, width: card.width, height: card.height,
              transform: `translate(${way * 150 * apart}px, ${way * 46 * apart}px) rotate(${-3 - (1 - down) * 9 + way * 7 * apart}deg) scale(${1.35 - 0.35 * down + 0.07 * jolt})`,
              filter: 'drop-shadow(20px 26px 18px rgba(40,0,0,0.7))',
            }}
          >
            <div style={{ ...FILL, clipPath: torn > 0 ? halves[half] : undefined, background: '#101012', border: '15px solid #eeece4', boxSizing: 'border-box', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#eceae2', fontFamily: DISPLAY_FONT_FAMILY, fontWeight: 900, fontSize: size, letterSpacing: '-0.01em', whiteSpace: 'nowrap' }}>
              {landed < 0 ? null : <span style={{ transform: `scale(${1.9 - 0.9 * thrown})` }}>{shot.text}</span>}
              {/* The white fibre along a tear. */}
              {torn > 0 ? (
                <svg width={card.width} height={card.height} style={{ position: 'absolute', left: -15, top: -15 }}>
                  <polyline points={rip.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#eeece4" strokeWidth={half === 0 ? 22 : 12} />
                </svg>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
};
