import { AbsoluteFill, Sequence, interpolate, useCurrentFrame } from 'remotion';
import { REEL_FADE_MS, type ReelShot } from '../../reel.js';
import type { Beat, BeatSheet } from '../../schema.js';
import { EX, msToFrame } from '../explainer/theme.js';
import { FONT_FAMILY } from '../font.js';
import { Atmosphere } from '../Atmosphere.js';
import { Grain } from '../Grain.js';
import { TitleCard } from '../TitleCard.js';
import { DarkSet } from './DarkSet.js';
import { Hang, visibleRows, type Look } from './Hang.js';
import { Clipping, Copy, Slab } from './Paper.js';
import { ARCHIVE, STAGE, clamp, faceOf, measure, swing } from './stage.js';

/**
 * The archive look: a case file and a dark room, in turn.
 *
 * Shot widescreen in the middle of the tall frame, and cut hard on the words.
 * The contrast between a bright page and a black room is the transition, so
 * there is no other. Everything is a function of the frame and the sheet's
 * seed, so frames can be drawn in any order.
 */

const CAPTION = 66;
const STRING = '#d9ac62';

/** The last line: its last word hung by itself, and dropped by one string when the line is a question. */
const Ending: React.FC<{ beat: Beat; shot: ReelShot; now: number; scale: number; latin: string | null }> = ({ beat, shot, now, scale, latin }) => {
  const text = latin === null ? shot.text.toUpperCase() : shot.text;
  const seconds = (now - (shot.atMs ?? beat.startMs) + 30) / 1000;
  const rows = visibleRows(shot.lines);
  const size = 150 * Math.min(1, 1_320 / measure(text, faceOf(true, 150, latin)));
  const face = faceOf(true, size, latin);
  const width = measure(text, face);
  const from = rows.length === 0 ? 0 : 250 + (rows.length - 1) * CAPTION * scale * 1.5 + 54;
  const baseline = Math.max(600, from + 230);
  const hook = baseline - size * 1.02 + size * 0.5 * Math.exp(-seconds * 13);
  const left = STAGE.width / 2 - width * 0.36;
  const right = STAGE.width / 2 + width * 0.36;
  const slipped = /\?["')\]]*$/.test(shot.text) ? seconds - 0.85 : -1;
  const angle = slipped > 0 ? 0.2 * (1 - Math.exp(-slipped * 5.5) * Math.cos(slipped * 13)) : swing(seconds, 0.035, 9, 4);
  const curl = slipped > 0 ? Math.exp(-slipped * 3) * Math.sin(slipped * 22) * 26 : 0;
  return (
    <>
      <Hang rows={rows} at={{ x: STAGE.width / 2, y: 250, align: 'centre', size: CAPTION * scale }} look="set" now={now} latin={latin} />
      {seconds < 0 ? null : (
        <svg width={STAGE.width} height={STAGE.height} style={{ position: 'absolute', inset: 0 }} opacity={clamp(seconds / 0.05)}>
          <line x1={left} y1={from} x2={left} y2={hook} stroke={STRING} strokeWidth={3} />
          {slipped > 0
            ? <path d={`M ${right} ${from} q ${curl} 30 ${curl * 0.6 + 6} 56`} fill="none" stroke={STRING} strokeWidth={3} />
            : <line x1={right} y1={from} x2={right} y2={hook} stroke={STRING} strokeWidth={3} />}
          <g transform={`translate(${left} ${hook}) rotate(${(angle * 180) / Math.PI})`}>
            <text x={STAGE.width / 2 - width / 2 - left} y={size * 1.02} fill={ARCHIVE.cream} style={{ fontFamily: face.family, fontWeight: face.weight, fontSize: face.size, letterSpacing: face.tracking }}>{text}</text>
          </g>
        </svg>
      )}
    </>
  );
};

const Scene: React.FC<{ beat: Beat; shot: ReelShot; seed: number; captions: boolean; scale: number; latin: string | null; flash: boolean }> = ({ beat, shot, seed, captions, scale, latin, flash }) => {
  const frame = useCurrentFrame();
  const now = beat.startMs + (frame / EX.fps) * 1000;
  const size = CAPTION * scale;
  if (shot.move === 'hang') return <Ending beat={beat} shot={shot} now={now} scale={scale} latin={latin} />;
  const paper = shot.move === 'copy' || shot.move === 'clipping';
  const look: Look = paper ? 'ink' : shot.move === 'slab' ? 'red' : 'set';
  // Words said after the huge one hang under it, so the line still reads downwards.
  // Split at the word itself: its letters may land a little before it is said.
  const huge = shot.lines.flatMap((line) => line.words).find((word) => word.hidden);
  const split = !paper && shot.text !== '' && shot.atMs !== null ? (huge?.startMs ?? shot.atMs) : Infinity;
  const before = visibleRows(shot.lines, (word) => word.startMs < split);
  const after = visibleRows(shot.lines, (word) => word.startMs >= split);
  return (
    <>
      {paper ? (shot.move === 'clipping' && shot.cutout !== null ? <Clipping beat={beat} shot={shot} seed={seed} flash={flash} /> : <Copy beat={beat} shot={shot} seed={seed} flash={flash} />) : null}
      {shot.move === 'slab' ? <Slab beat={beat} shot={shot} seed={seed} flash={false} /> : null}
      {paper || shot.move === 'slab' ? null : <DarkSet beat={beat} shot={shot} seed={seed} latin={latin} />}
      {paper ? null : <AbsoluteFill style={{ background: 'radial-gradient(ellipse 75% 80% at 50% 50%, rgba(0,0,0,0) 52%, rgba(0,0,0,0.6) 100%)' }} />}
      {captions ? (
        <>
          <Hang rows={before} at={paper ? { x: 80, y: 132, align: 'left', size } : { x: STAGE.width / 2, y: 118, align: 'centre', size }} look={look} now={now} latin={latin} />
          <Hang rows={after} at={{ x: STAGE.width / 2, y: 838 - (after.length - 1) * size * 1.5, align: 'centre', size }} look={look} now={now} latin={latin} />
        </>
      ) : null}
    </>
  );
};

export const ArchiveVideo: React.FC<{ sheet: BeatSheet; fontFamily: string }> = ({ sheet, fontFamily }) => {
  const frame = useCurrentFrame();
  const { seed, subtitles, captionScale } = sheet.meta;
  const latin = fontFamily === FONT_FAMILY ? null : fontFamily;
  const total = Math.round(msToFrame(sheet.meta.durationMs));
  const fade = interpolate(frame, [total - msToFrame(REEL_FADE_MS), total - 1], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const onPaper = (beat: Beat | undefined): boolean => beat?.shot?.move === 'copy' || beat?.shot?.move === 'clipping';
  return (
    <AbsoluteFill style={{ backgroundColor: '#000000' }}>
      <div style={{ position: 'absolute', left: 0, top: STAGE.top, width: STAGE.width, height: STAGE.height, overflow: 'hidden', background: ARCHIVE.charcoal, transform: `scale(${STAGE.scale})`, transformOrigin: '0 0' }}>
        {sheet.beats.map((beat, index) => {
          if (beat.shot == null) return null;
          const from = Math.round(msToFrame(beat.startMs));
          const length = Math.max(1, Math.round(msToFrame(beat.endMs)) - from);
          return (
            <Sequence key={beat.id} from={from} durationInFrames={length} name={`${beat.id} ${beat.shot.move}`}>
              <Scene beat={beat} shot={beat.shot} seed={seed + index} captions={subtitles !== 'none'} scale={captionScale} latin={latin} flash={onPaper(beat) && onPaper(sheet.beats[index - 1])} />
            </Sequence>
          );
        })}
        <Grain opacity={0.12} />
        {fade > 0 ? <AbsoluteFill style={{ backgroundColor: '#000000', opacity: fade }} /> : null}
      </div>
      <Atmosphere sheet={sheet} />
      <TitleCard sheet={sheet} fontFamily={fontFamily} />
    </AbsoluteFill>
  );
};
