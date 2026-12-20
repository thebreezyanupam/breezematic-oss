import { useCurrentFrame } from 'remotion';
import { REEL, type ReelShot } from '../../reel.js';
import { ACCENT_FONT_FAMILY, LABEL_FONT_FAMILY } from '../font.js';
import { EX, pop, ramp, textWidth } from '../explainer/theme.js';
import { captionInk, groundOf } from './moves.js';

/**
 * Every spoken word, as it is said.
 *
 * A line of two to five words, each one rising in on its own onset, and the
 * word that carries the line set in a big italic serif in the shot's colour.
 * Over a map the words are white labels instead, and the recap is typed out on
 * a black bar. Lines are replaced, never faded: the next thought takes the
 * place of the last.
 */

const ROOM = 930;
/** Clear of the captions, buttons and channel name the apps lay over the bottom of a reel. */
const LINE_Y = 1390;
const LEAD_MS = 20;

export const ReelCaptions: React.FC<{ shot: ReelShot; startMs: number; seed: number; scale: number; fontFamily: string }> = ({ shot, startMs, seed, scale, fontFamily }) => {
  const frame = useCurrentFrame();
  const now = startMs + (frame / EX.fps) * 1000;
  if (shot.captions === 'none') return null;
  const line = shot.lines.findLast((each, index) => index === 0 || each.startMs - LEAD_MS <= now);
  if (line === undefined) return null;
  const words = line.words.map((word, index) => ({ ...word, accent: index === line.accent })).filter((word) => !word.hidden);
  if (words.length === 0) return null;
  const onsetOf = (word: { startMs: number }): number => ((word.startMs - LEAD_MS - startMs) / 1000) * EX.fps;

  if (shot.captions === 'sticker') {
    return (
      <div style={{ position: 'absolute', left: 70, right: 130, top: LINE_Y - 70, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        {words.map((word) => {
          const enter = pop(frame, onsetOf(word), { damping: 11, stiffness: 300, mass: 0.5 });
          return (
            <span key={word.startMs} style={{ fontFamily, fontWeight: 500, fontSize: 58 * scale, lineHeight: `${84 * scale}px`, padding: '0 18px', background: word.accent ? shot.accent : '#ffffff', color: word.accent ? groundOf(shot.accent).ink : REEL.ink, opacity: frame >= onsetOf(word) ? 1 : 0, transform: `scale(${0.6 + 0.4 * enter})` }}>
              {word.text}
            </span>
          );
        })}
      </div>
    );
  }

  if (shot.captions === 'mono') {
    // Typed a key at a time, at the pace each word is said.
    const typed = words
      .map((word) => {
        const t = (now + LEAD_MS - word.startMs) / Math.max(90, (word.endMs - word.startMs) * 0.7);
        return word.text.slice(0, Math.max(0, Math.ceil(Math.min(1, t) * word.text.length))).toUpperCase();
      })
      .filter((text) => text !== '')
      .join(' ');
    return (
      <div style={{ position: 'absolute', left: 0, right: 0, top: LINE_Y - 62, minHeight: 124, background: 'rgba(0,0,0,0.92)', padding: '30px 70px', fontFamily: LABEL_FONT_FAMILY, fontWeight: 500, fontSize: 46 * scale, lineHeight: 1.35, letterSpacing: '0.03em', color: REEL.white, borderLeft: `14px solid ${shot.accent}`, boxSizing: 'border-box' }}>
        {typed}
        <span style={{ opacity: Math.floor(frame / 8) % 2 === 0 ? 1 : 0, color: shot.accent }}>█</span>
      </div>
    );
  }

  const { light, plain: ink, accent: accentInk } = captionInk(shot, seed);
  const plainSize = 80 * scale;
  const accentSize = 132 * scale;
  const gap = 22 * scale;
  const width = words.reduce((sum, word) => sum + textWidth(word.text, word.accent ? accentSize : plainSize, word.accent ? ACCENT_FONT_FAMILY : fontFamily, word.accent ? 400 : 300), 0) + gap * (words.length - 1);
  const fit = Math.min(1, ROOM / width);

  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: LINE_Y - 100, height: 200, display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: gap * fit, whiteSpace: 'nowrap' }}>
      {words.map((word) => {
        const enter = ramp(frame, onsetOf(word), 4.2);
        return (
          <span
            key={word.startMs}
            style={{
              fontFamily: word.accent ? ACCENT_FONT_FAMILY : fontFamily,
              fontStyle: word.accent ? 'italic' : 'normal',
              fontWeight: word.accent ? 400 : 300,
              fontSize: (word.accent ? accentSize : plainSize) * fit,
              letterSpacing: word.accent ? '-0.01em' : '-0.015em',
              lineHeight: '200px',
              color: word.accent ? accentInk : ink,
              opacity: enter,
              transform: `translateY(${(1 - enter) * 16}px)`,
              textShadow: light ? 'none' : '0 0 16px rgba(0,0,0,0.85), 0 2px 6px rgba(0,0,0,0.6)',
            }}
          >
            {word.text}
          </span>
        );
      })}
    </div>
  );
};
