import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from 'remotion';
import { REEL, REEL_FADE_MS, REEL_SILENCE_MS, type ReelTransition } from '../../reel.js';
import { beatRng } from '../../rng.js';
import type { BeatSheet } from '../../schema.js';
import { Grain } from '../Grain.js';
import { Atmosphere } from '../Atmosphere.js';
import { TitleCard } from '../TitleCard.js';
import { DISPLAY_FONT_FAMILY, LABEL_FONT_FAMILY } from '../font.js';
import { easeInOut, easeOut, msToFrame, ramp } from '../explainer/theme.js';
import { OVERLAP, framings } from './camera.js';
import { ReelCaptions } from './ReelCaptions.js';
import { Decode, ReelScene, fitBlock } from './moves.js';

/**
 * The documentary reel.
 *
 * One shot per phrase, cut on the words, most of them flowing into the next:
 * the old shot keeps moving underneath while the new one slides or fades in
 * over it. The captions sit over the shots and
 * under the transitions, because a digital cut breaks the whole frame, words
 * included, and a caption that stayed clean through a glitch would give the
 * trick away. Everything is a function of the frame and the sheet's seed, so
 * frames can be drawn in any order.
 */

const WIDTH = 1080;
const HEIGHT = 1920;

type Cut = { frame: number; kind: ReelTransition; seed: number };

/** How far into a transition this frame is: 0 outside it, 1 at the cut. */
function strength(frame: number, cut: number, beforeMs: number, afterMs: number): number {
  const from = cut - msToFrame(beforeMs);
  const to = cut + msToFrame(afterMs);
  if (frame <= from || frame >= to) return 0;
  return frame < cut ? (frame - from) / (cut - from) : (to - frame) / (to - cut);
}

/**
 * The mosaic and the torn slices, as SVG filters over the finished frame.
 *
 * The mosaic keeps one point in every block and grows it to fill the block.
 * The glitch is a displacement map built from flat bands, each band's red
 * saying how far its slice slides, with a ghost of the red channel laid back
 * over it. Both need only the frame itself, so any shot can be cut either way.
 */
const Filters: React.FC<{ pixel: number; glitch: number; seed: number }> = ({ pixel, glitch, seed }) => {
  const block = 2 * Math.max(3, Math.round((4 + pixel * 70) / 2));
  const rng = beatRng(seed, 'glitch');
  const slices = Array.from({ length: 16 }, () => ({ y: rng() * HEIGHT, height: 30 + rng() * 190, shift: rng() }));
  return (
    <svg width={0} height={0} style={{ position: 'absolute' }}>
      {pixel > 0 ? (
        <filter id="reel-pixel" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feFlood x={block / 2 - 1} y={block / 2 - 1} width={2} height={2} />
          <feComposite width={block} height={block} />
          <feTile result="points" />
          <feComposite in="SourceGraphic" in2="points" operator="in" />
          <feMorphology operator="dilate" radius={block / 2} />
        </filter>
      ) : null}
      {glitch > 0 ? (
        <filter id="reel-glitch" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feFlood floodColor="rgb(128,128,128)" result="still" />
          {slices.map((slice, index) => (
            <feFlood key={index} x={0} y={slice.y} width={WIDTH} height={slice.height} floodColor={`rgb(${Math.round(slice.shift * 255)},128,128)`} result={`band${index}`} />
          ))}
          <feMerge result="map">
            <feMergeNode in="still" />
            {slices.map((_, index) => <feMergeNode key={index} in={`band${index}`} />)}
          </feMerge>
          <feDisplacementMap in="SourceGraphic" in2="map" scale={300 * glitch} xChannelSelector="R" yChannelSelector="G" result="torn" />
          <feColorMatrix in="torn" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" />
          <feOffset dx={18} result="ghost" />
          <feComposite in="torn" in2="ghost" operator="arithmetic" k1={0} k2={1} k3={0.4} k4={0} />
        </filter>
      ) : null}
    </svg>
  );
};

/** Off-white blocks filling the frame in a random order, then clearing in another. */
const Blocks: React.FC<{ amount: number; after: boolean; seed: number }> = ({ amount, after, seed }) => {
  const rng = beatRng(seed, after ? 'blocks-out' : 'blocks-in');
  return (
    <AbsoluteFill>
      {Array.from({ length: 28 }, (_, index) =>
        rng() < amount ? (
          <div key={index} style={{ position: 'absolute', left: (index % 4) * 270, top: Math.floor(index / 4) * (HEIGHT / 7), width: 271, height: HEIGHT / 7 + 1, background: '#f4f2ec' }} />
        ) : null,
      )}
    </AbsoluteFill>
  );
};

/** The title card: the title decodes out of noise on the stinger, with a line under it. */
const Title: React.FC<{ title: string; label: string; seed: number }> = ({ title, label, seed }) => {
  const frame = useCurrentFrame();
  const { size, lines } = fitBlock(title.toUpperCase(), { max: 250, width: 930, height: 760, family: DISPLAY_FONT_FAMILY, weight: 800, tracking: -0.045 });
  return (
    <AbsoluteFill style={{ background: '#000000' }}>
      <AbsoluteFill style={{ background: `radial-gradient(ellipse 70% 38% at 50% 48%, rgba(255,255,255,${interpolate(frame, [0, 5, 60], [0.28, 0.13, 0.07], { extrapolateRight: 'clamp' })}), rgba(0,0,0,0))` }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', transform: `scale(${1 + frame * 0.0014})` }}>
        <div style={{ fontFamily: DISPLAY_FONT_FAMILY, fontWeight: 800, fontSize: size, lineHeight: 0.94, letterSpacing: '-0.045em', color: REEL.white, textAlign: 'center' }}>
          {lines.map((line, index) => (
            <div key={index}><Decode text={line} frame={frame - index * 2} length={8} seed={seed + index} /></div>
          ))}
        </div>
        {label === '' ? null : (
          <div style={{ fontFamily: LABEL_FONT_FAMILY, fontWeight: 500, fontSize: 32, letterSpacing: '0.3em', marginTop: 56, marginRight: '-0.3em', color: REEL.red, opacity: interpolate(frame, [8, 13], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) }}>
            {label.toUpperCase()}
          </div>
        )}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/**
 * A shot arriving over the one before it, and leaving under the one after.
 *
 * A slide carries a sideways blur that fades as it settles, as a camera would
 * leave, and the old shot drifts the same way more slowly so the two read as
 * one movement.
 */
const Flow: React.FC<{ id: string; enter: ReelTransition; exit: ReelTransition | null; length: number; side: number; exitSide: number; children: React.ReactNode }> = ({ id, enter, exit, length, side, exitSide, children }) => {
  const frame = useCurrentFrame();
  const coming = OVERLAP[enter] === 0 ? 1 : ramp(frame, 0, OVERLAP[enter], enter === 'slide' ? easeOut : easeInOut);
  const next = OVERLAP[enter] === 0 ? 1 : ramp(frame + 1, 0, OVERLAP[enter], enter === 'slide' ? easeOut : easeInOut);
  const going = exit === 'slide' ? ramp(frame, length, OVERLAP.slide, easeOut) : 0;
  const blur = enter === 'slide' ? Math.min(60, (next - coming) * 190) : 0;
  const x = enter === 'slide' ? (1 - coming) * side * 100 : 0;
  return (
    <AbsoluteFill
      style={{
        transform: x !== 0 || going > 0 ? `translateX(${x - going * exitSide * 26}%)` : undefined,
        opacity: enter === 'dissolve' ? coming : 1,
        filter: blur > 1 ? `url(#flow-${id})` : going > 0 ? `brightness(${1 - going * 0.45})` : undefined,
      }}
    >
      {blur > 1 ? (
        <svg width={0} height={0} style={{ position: 'absolute' }}>
          <filter id={`flow-${id}`} x="-10%" y="0" width="120%" height="100%" colorInterpolationFilters="sRGB"><feGaussianBlur stdDeviation={`${blur} 0`} edgeMode="duplicate" /></filter>
        </svg>
      ) : null}
      {children}
    </AbsoluteFill>
  );
};

export const ReelVideo: React.FC<{ sheet: BeatSheet; fontFamily: string }> = ({ sheet, fontFamily }) => {
  const frame = useCurrentFrame();
  const { seed } = sheet.meta;
  const drop = sheet.reel?.drop ?? null;
  const titleFrom = drop === null ? 0 : Math.round(msToFrame(drop.startMs + REEL_SILENCE_MS));
  const titleTo = drop === null ? 0 : Math.round(msToFrame(drop.endMs));

  const cuts: Cut[] = sheet.beats.flatMap((beat, index) => {
    const at = Math.round(msToFrame(beat.startMs));
    if (index === 0) return [];
    // Out of the title it is always the blocks: the one wipe big enough to follow a drop.
    return [{ frame: at, kind: at === titleTo ? 'blocks' : (beat.shot?.transition ?? 'hard'), seed: seed + index * 31 }];
  });
  const spans = sheet.beats.map((beat) => {
    const from = Math.round(msToFrame(beat.startMs));
    return { from, length: Math.max(1, Math.round(msToFrame(beat.endMs)) - from) };
  });
  const framed = framings(sheet.beats, spans.map((span) => span.length));
  // What a shot arrives with, where the one before it runs right up to it.
  const entering = (index: number): ReelTransition => {
    const span = spans[index];
    const before = spans[index - 1];
    if (span === undefined || before === undefined || before.from + before.length !== span.from) return 'hard';
    return sheet.beats[index]!.shot?.transition ?? 'hard';
  };
  const sideOf = (index: number): number => ((seed + index) % 2 === 0 ? 1 : -1);

  let pixel = 0;
  let glitch = 0;
  let blocks = 0;
  let active: Cut | null = null;
  for (const cut of cuts) {
    if (Math.abs(frame - cut.frame) > 8 || cut.kind === 'hard' || OVERLAP[cut.kind] > 0) continue;
    const amount = cut.kind === 'pixel' ? strength(frame, cut.frame, 100, 120) : cut.kind === 'glitch' ? strength(frame, cut.frame, 50, 180) : strength(frame, cut.frame, 120, 140);
    if (amount <= 0) continue;
    active = cut;
    pixel = cut.kind === 'pixel' ? amount : 0;
    glitch = cut.kind === 'glitch' ? amount : 0;
    blocks = cut.kind === 'blocks' ? amount : 0;
  }

  // An old screen switching off: the picture falls to a line, then the line to nothing.
  const offFrom = drop === null ? Infinity : msToFrame(drop.startMs - 280);
  const dark = drop !== null && frame >= offFrom && frame < titleFrom;
  const collapse = drop === null ? 1 : interpolate(frame, [offFrom, offFrom + 7], [1, 0.0022], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const shrink = drop === null ? 1 : interpolate(frame, [offFrom + 6, offFrom + 12], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const total = Math.round(msToFrame(sheet.meta.durationMs));
  const fade = interpolate(frame, [total - msToFrame(REEL_FADE_MS), total - 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  return (
    <AbsoluteFill style={{ backgroundColor: '#000000', overflow: 'hidden' }}>
      <Filters pixel={pixel} glitch={glitch} seed={(active?.seed ?? 0) + (glitch > 0 ? Math.floor(frame / 2) : 0)} />
      <AbsoluteFill
        style={{
          filter: pixel > 0 ? 'url(#reel-pixel)' : glitch > 0 ? 'url(#reel-glitch)' : dark ? `brightness(${1 + (1 - collapse) * 2.5})` : undefined,
          transform: dark ? `scale(${shrink}, ${collapse})` : undefined,
        }}
      >
        {sheet.beats.map((beat, index) => {
          if (beat.shot == null) return null;
          const { from, length } = spans[index]!;
          const exit = index + 1 < sheet.beats.length ? entering(index + 1) : null;
          return (
            <Sequence key={beat.id} from={from} durationInFrames={length + (exit === null ? 0 : OVERLAP[exit])} name={`${beat.id} ${beat.shot.move}`}>
              <Flow id={beat.id} enter={entering(index)} exit={exit} length={length} side={sideOf(index)} exitSide={sideOf(index + 1)}>
                <ReelScene beat={beat} shot={beat.shot} seed={seed + index} durationInFrames={length} fontFamily={fontFamily} framing={framed[index]!} />
              </Flow>
            </Sequence>
          );
        })}
        <Atmosphere sheet={sheet} />
        {/* Over every shot, so words stay still and sharp while the pictures move under them. */}
        {sheet.meta.subtitles === 'none' ? null : sheet.beats.map((beat, index) =>
          beat.shot == null ? null : (
            <Sequence key={`words-${beat.id}`} from={spans[index]!.from} durationInFrames={spans[index]!.length} name={`${beat.id} words`}>
              <ReelCaptions shot={beat.shot} startMs={beat.startMs} seed={seed + index} scale={sheet.meta.captionScale} fontFamily={fontFamily} />
            </Sequence>
          ),
        )}
        {drop === null ? null : (
          <Sequence from={titleFrom} durationInFrames={Math.max(1, titleTo - titleFrom)} name="title">
            <Title title={sheet.meta.title || drop.title} label={drop.label} seed={seed} />
          </Sequence>
        )}
      </AbsoluteFill>
      {blocks > 0 && active !== null ? <Blocks amount={blocks} after={frame >= active.frame} seed={active.seed} /> : null}
      <TitleCard sheet={sheet} fontFamily={fontFamily} />
      <Grain opacity={0.13} />
      {fade > 0 ? <AbsoluteFill style={{ backgroundColor: '#000000', opacity: fade }} /> : null}
    </AbsoluteFill>
  );
};
