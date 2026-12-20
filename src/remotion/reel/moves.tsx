import { AbsoluteFill, Img, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { geoArea, geoGraticule, geoMercator, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry, MultiPolygon } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import countriesTopo from 'world-atlas/countries-50m.json';
import { formatValue, decimalsOf } from '../../explainer.js';
import { REEL, bare, carriesMeaning, type ReelMove, type ReelShot } from '../../reel.js';
import { beatRng } from '../../rng.js';
import { isFootageFile, type Beat } from '../../schema.js';
import { ACCENT_FONT_FAMILY, DISPLAY_FONT_FAMILY, LABEL_FONT_FAMILY, SERIF_FONT_FAMILY } from '../font.js';
import { mediaSrc } from '../media.js';
import { PLAIN_FRAMING, leanFrom, zoomAt, type Framing } from './camera.js';
import { EX, easeInOut, easeOut, msToFrame, pop, ramp, textWidth, wrapLines } from '../explainer/theme.js';

/**
 * The shot library: one component per move, each never quite still.
 *
 * Every picture starts already moving and keeps moving until the cut, because
 * a held frame reads as the edit having stopped. What a shot does on its word
 * (the pin, the number, the stroke) is timed from the sheet, so it lands when
 * the word is said and the sound under it lands with it.
 */

const WIDTH = 1080;
const HEIGHT = 1920;

type Move = { beat: Beat; shot: ReelShot; seed: number; durationInFrames: number; fontFamily: string; framing?: Framing };

/** Whether a colour is light enough to want dark type on it. */
export function groundOf(colour: string): { light: boolean; ink: string } {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as [number, number, number];
  const light = r * 0.299 + g * 0.587 + b * 0.114 > 150;
  return { light, ink: light ? REEL.ink : '#ffffff' };
}

/** What the captions over a shot sit on: the colour itself, paper, or a dark picture. */
export function captionInk(shot: ReelShot, seed: number): { light: boolean; plain: string; accent: string } {
  const paper = shot.move === 'strike' || (shot.move === 'stat' && seed % 2 === 1);
  if (paper) return { light: true, plain: REEL.ink, accent: REEL.red };
  // On the colour itself a word in that colour would vanish, so there the serif alone marks it.
  if (shot.move === 'cutout') return { light: groundOf(shot.accent).light, plain: groundOf(shot.accent).ink, accent: groundOf(shot.accent).ink };
  if (shot.move === 'stat') return { light: false, plain: REEL.white, accent: REEL.white };
  return { light: false, plain: REEL.white, accent: shot.accent === REEL.teal ? '#5cc3d1' : shot.accent };
}

/** The largest setting of some words that fits a box, broken into lines. */
export function fitBlock(
  text: string,
  box: { max: number; width: number; height: number; family: string; weight: number; tracking: number; lineHeight?: number },
): { size: number; lines: string[] } {
  for (let size = box.max; ; size = Math.floor(size * 0.94)) {
    const lines = wrapLines(text, size, box.width, box.family, box.weight, box.tracking);
    const widest = Math.max(...lines.map((line) => textWidth(line, size, box.family, box.weight, box.tracking)));
    if (size < 40 || (widest <= box.width && lines.length * size * (box.lineHeight ?? 0.96) <= box.height)) return { size, lines };
  }
}

const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%/';

/** Letters resolving out of noise, left to right. */
export const Decode: React.FC<{ text: string; frame: number; length: number; seed: number }> = ({ text, frame, length, seed }) => {
  const rng = beatRng(seed + Math.floor(frame / 1.5), text);
  const solved = Math.floor((frame / length) * text.length);
  return <>{[...text].map((letter, index) => (index < solved || letter === ' ' ? letter : frame < 0 ? ' ' : GLYPHS[Math.floor(rng() * GLYPHS.length)])).join('')}</>;
};

const eventFrame = (beat: Beat, atMs: number | null): number => Math.round(msToFrame((atMs ?? beat.startMs) - beat.startMs));

const DOTS: React.CSSProperties = { backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.16) 4px, transparent 4.8px)', backgroundSize: '36px 36px' };
const PAPER: React.CSSProperties = {
  backgroundColor: REEL.paper,
  backgroundImage: 'linear-gradient(rgba(0,0,0,0.07) 2px, transparent 2px), linear-gradient(90deg, rgba(0,0,0,0.07) 2px, transparent 2px)',
  backgroundSize: '120px 120px',
  backgroundPosition: '-1px -1px',
};
const VIGNETTE = 'radial-gradient(ellipse 72% 62% at 50% 46%, rgba(0,0,0,0) 42%, rgba(0,0,0,0.65) 100%)';

const Sticker: React.FC<{ text: string; background: string; frame: number; from: number; style?: React.CSSProperties }> = ({ text, background, frame, from, style }) => (
  <div
    style={{
      fontFamily: LABEL_FONT_FAMILY, fontWeight: 700, fontSize: 44, letterSpacing: '0.03em', padding: '14px 24px', whiteSpace: 'nowrap',
      background, color: groundOf(background).ink, opacity: frame >= from ? 1 : 0,
      transform: `scale(${0.55 + 0.45 * pop(frame, from, { damping: 11, stiffness: 300, mass: 0.5 })})`, ...style,
    }}
  >
    {text}
  </div>
);

/* ---------------------------------------------------------------- pictures -- */

const Brackets: React.FC<{ rect: { x: number; y: number; w: number; h: number }; label: string; colour: string; frame: number; from: number }> = ({ rect, label, colour, frame, from }) => {
  if (frame < from) return null;
  const t = ramp(frame, from, 6);
  const grow = (1 - t) * 70;
  const arm = 46;
  const corner = (right: boolean, bottom: boolean): React.CSSProperties => ({
    position: 'absolute', width: arm, height: arm, boxSizing: 'border-box',
    [right ? 'right' : 'left']: 0, [bottom ? 'bottom' : 'top']: 0,
    [right ? 'borderRight' : 'borderLeft']: `5px solid ${colour}`, [bottom ? 'borderBottom' : 'borderTop']: `5px solid ${colour}`,
  });
  return (
    <div style={{ position: 'absolute', left: rect.x - grow, top: rect.y - grow, width: rect.w + grow * 2, height: rect.h + grow * 2, opacity: t }}>
      <div style={corner(false, false)} /><div style={corner(true, false)} /><div style={corner(false, true)} /><div style={corner(true, true)} />
      {label === '' ? null : (
        <div style={{ position: 'absolute', left: 0, bottom: '100%', marginBottom: 16, fontFamily: LABEL_FONT_FAMILY, fontWeight: 700, fontSize: 34, letterSpacing: '0.04em', padding: '6px 14px', background: colour, color: groundOf(colour).ink, whiteSpace: 'nowrap' }}>
          {label}
        </div>
      )}
    </div>
  );
};

const Photo: React.FC<Move> = ({ beat, shot, durationInFrames, framing = PLAIN_FRAMING }) => {
  const frame = useCurrentFrame();
  const file = beat.background.image?.file ?? null;
  const zoom = zoomAt(frame, framing.start, leanFrom(beat, shot, durationInFrames));

  const subject = framing.subject ?? shot.subject;
  // A run of shots on one picture keeps one colour, or the colour would cut where the picture does not.
  const tint = framing.played > 0 ? framing.tint : shot.tint;
  let placed: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', objectPosition: '50% 38%' };
  let rect: { x: number; y: number; w: number; h: number } | null = null;
  let origin = '50% 42%';
  if (subject !== null) {
    // Fill the frame, then slide the picture so its subject is in the middle of it.
    const scale = Math.max(WIDTH / subject.width, HEIGHT / subject.height);
    const w = subject.width * scale;
    const h = subject.height * scale;
    const slide = (size: number, room: number, centre: number, at: number): number => Math.min(0, Math.max(room - size, at - centre * size));
    const x = slide(w, WIDTH, (subject.left + subject.right) / 2, WIDTH / 2);
    const y = slide(h, HEIGHT, (subject.top + subject.bottom) / 2, HEIGHT * 0.42);
    placed = { position: 'absolute', left: x, top: y, width: w, height: h };
    const left = Math.max(90, x + subject.left * w - 24);
    const top = Math.max(330, y + subject.top * h - 24);
    const right = Math.min(WIDTH - 90, x + subject.right * w + 24);
    const bottom = Math.min(1230, y + subject.bottom * h + 24);
    if (right - left > 160 && bottom - top > 160) {
      rect = { x: left, y: top, w: right - left, h: bottom - top };
      origin = `${(left + right) / 2}px ${(top + bottom) / 2}px`;
    }
  }
  const grade = 'grayscale(1) contrast(1.3) brightness(1.05)';

  return (
    <AbsoluteFill style={{ background: REEL.black, overflow: 'hidden' }}>
      <AbsoluteFill style={{ transform: `scale(${zoom})`, transformOrigin: origin }}>
        {file === null ? null : isFootageFile(file)
          ? <OffthreadVideo src={mediaSrc(file)} startFrom={framing.played} muted style={{ width: '100%', height: '100%', objectFit: 'cover', filter: grade }} />
          : <Img src={mediaSrc(file)} style={{ ...placed, maxWidth: 'none', filter: grade }} />}
        {tint === null ? null : <AbsoluteFill style={{ background: tint, mixBlendMode: 'multiply', opacity: 0.55 }} />}
      </AbsoluteFill>
      <AbsoluteFill style={{ background: VIGNETTE }} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0) 58%, rgba(0,0,0,0.6) 76%, rgba(0,0,0,0.72) 100%)' }} />
      {shot.hud && rect !== null ? <Brackets rect={rect} label={shot.label} colour={tint === null ? shot.accent : '#ffffff'} frame={frame} from={Math.max(3, eventFrame(beat, shot.atMs))} /> : null}
    </AbsoluteFill>
  );
};

const Cutout: React.FC<Move> = ({ shot, seed }) => {
  const frame = useCurrentFrame();
  const cut = shot.cutout!;
  const scale = Math.min(980 / cut.width, 980 / cut.height);
  const width = cut.width * scale;
  const height = cut.height * scale;
  const side = seed % 2 === 0 ? 1 : -1;
  const enter = ramp(frame, 0, 7);
  const drift = 1 + frame * 0.0016;
  const echo = 1 - ramp(frame, 0, 21);
  const src = staticFile(`images/${cut.file}`);
  const place: React.CSSProperties = { position: 'absolute', left: (WIDTH - width) / 2, top: 790 - height / 2, width, height, maxWidth: 'none' };
  return (
    <AbsoluteFill style={{ background: shot.accent, overflow: 'hidden' }}>
      <AbsoluteFill style={groundOf(shot.accent).light ? { backgroundImage: 'radial-gradient(circle, rgba(0,0,0,0.12) 4px, transparent 4.8px)', backgroundSize: '36px 36px' } : DOTS} />
      <AbsoluteFill style={{ transform: `translateY(${(1 - enter) * 220}px) rotate(${side * (3.5 - frame * 0.035)}deg) scale(${drift * (0.9 + 0.1 * enter)})`, transformOrigin: '50% 42%' }}>
        {echo > 0.02 ? [3, 2, 1].map((copy) => (
          <Img key={copy} src={src} style={{ ...place, opacity: 0.35 / copy, filter: 'grayscale(1) contrast(1.3)', transform: `translateX(${-side * copy * 46 * echo}px)` }} />
        )) : null}
        <Img src={src} style={{ ...place, filter: 'grayscale(1) contrast(1.3) brightness(1.05) drop-shadow(0 26px 34px rgba(0,0,0,0.35))' }} />
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* ---------------------------------------------------------------- evidence -- */

const Evidence: React.FC<Move> = ({ beat, shot, seed }) => {
  const frame = useCurrentFrame();
  const found = shot.evidence!;
  const sweep = ramp(frame, eventFrame(beat, shot.atMs), 12, easeInOut);
  const enter = ramp(frame, 0, 6);
  const size = found.quote.length > 150 ? 50 : 58;
  return (
    <AbsoluteFill style={{ background: '#111111', overflow: 'hidden' }}>
      <AbsoluteFill style={{ transform: `translateY(${(1 - enter) * 60}px) rotate(${seed % 2 === 0 ? -1.4 : 1.4}deg) scale(${1.02 + frame * 0.0018})`, transformOrigin: '50% 45%' }}>
        <div style={{ position: 'absolute', left: 66, right: 66, top: 330, background: '#fbfaf6', padding: '64px 60px 70px', boxShadow: '0 30px 80px rgba(0,0,0,0.6)', fontFamily: SERIF_FONT_FAMILY, color: '#1b1b1b', maxHeight: 900, overflow: 'hidden', boxSizing: 'border-box' }}>
          <div style={{ fontSize: 76, lineHeight: 1.05, paddingBottom: 22, marginBottom: 30, borderBottom: '3px solid #c9c5ba' }}>{found.title}</div>
          <div style={{ fontSize: size, lineHeight: 1.42 }}>
            <span style={{ color: '#8f8b82' }}>{found.before === '' ? '' : `…${found.before.slice(-90).replace(/^\S*\s/, '')} `}</span>
            <span style={{ backgroundImage: `linear-gradient(${REEL.highlighter}, ${REEL.highlighter})`, backgroundRepeat: 'no-repeat', backgroundSize: `${sweep * 100}% 100%`, padding: '4px 0' }}>{found.quote}</span>
            <span style={{ color: '#8f8b82' }}>{` ${found.after}`}</span>
          </div>
          <div style={{ position: 'absolute', left: 0, right: 0, top: 770, height: 130, background: 'linear-gradient(rgba(251,250,246,0), #fbfaf6)' }} />
        </div>
      </AbsoluteFill>
      <div style={{ position: 'absolute', left: 66, top: 262, background: '#000000', color: REEL.white, fontFamily: LABEL_FONT_FAMILY, fontWeight: 500, fontSize: 30, letterSpacing: '0.04em', padding: '12px 20px', maxWidth: 900, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
        {found.source}
      </div>
    </AbsoluteFill>
  );
};

/* --------------------------------------------------------------------- map -- */

const topo = countriesTopo as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
const COUNTRIES = (feature(topo, topo.objects.countries) as unknown as FeatureCollection<Geometry, { name: string }>).features;
const GRID = geoGraticule().step([4, 4])();

/** A country's largest landmass, so France is framed as France and not as France and French Guiana. */
function mainland(country: Feature<Geometry>): Feature<Geometry> {
  if (country.geometry.type !== 'MultiPolygon') return country;
  const parts = (country.geometry as MultiPolygon).coordinates.map((coordinates): Feature<Geometry> => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates } }));
  return parts.reduce((best, part) => (geoArea(part) > geoArea(best) ? part : best));
}

const Map: React.FC<Move> = ({ beat, shot }) => {
  const frame = useCurrentFrame();
  const places = shot.places.flatMap((place, index) => {
    const country = COUNTRIES.find((each) => each.properties.name === place.name);
    if (country === undefined) return [];
    const land = mainland(country);
    return [{ ...place, label: index === 0 && shot.label !== '' ? shot.label : place.name.toUpperCase(), country, land, centre: geoPath().centroid(land) as [number, number], from: Math.max(2, eventFrame(beat, place.atMs)) }];
  });
  const target: FeatureCollection = { type: 'FeatureCollection', features: places.map((place) => place.land) };
  const projection = geoMercator();
  if (places.length > 0) projection.fitExtent([[210, 430], [WIDTH - 210, 1130]], target);
  // A small country still needs its neighbours round it to be somewhere.
  if (projection.scale() > 4_200) projection.scale(4_200).center(places[0]!.centre).translate([WIDTH / 2, 780]);
  const path = geoPath(projection);
  const zoom = 1 + 0.15 * ramp(frame, 0, 34) + (frame / EX.fps) * 0.02;
  return (
    <AbsoluteFill style={{ background: REEL.black, overflow: 'hidden' }}>
      <svg width={WIDTH} height={HEIGHT} style={{ position: 'absolute', inset: 0, overflow: 'visible', transform: `scale(${zoom})`, transformOrigin: '540px 780px' }}>
        <path d={path(GRID) ?? ''} fill="none" stroke="#ffffff" strokeOpacity={0.05} strokeWidth={1.5} />
        {COUNTRIES.map((country, index) => <path key={index} d={path(country) ?? ''} fill="#1a1d22" stroke="#ffffff" strokeOpacity={0.18} strokeWidth={1.4} />)}
        {places.map((place) => {
          const lit = ramp(frame, place.from, 5);
          return <path key={place.name} d={path(place.country) ?? ''} fill="#4a1512" fillOpacity={lit} stroke={REEL.red} strokeWidth={3.5} strokeOpacity={lit} />;
        })}
      </svg>
      {places.map((place) => {
        const raw = projection(place.centre) ?? [540, 780];
        const x = 540 + (raw[0] - 540) * zoom;
        const y = 780 + (raw[1] - 780) * zoom;
        const drop = pop(frame, place.from, { damping: 9, stiffness: 320, mass: 0.5 });
        const ring = ramp(frame, place.from + 2, 11);
        const open = ramp(frame, place.from + 2, 7);
        const flip = x > 600;
        return frame < place.from ? null : (
          <div key={place.name} style={{ position: 'absolute', left: x, top: y }}>
            <div style={{ position: 'absolute', width: 2 * (16 + 60 * ring), height: 2 * (16 + 60 * ring), transform: 'translate(-50%, -50%)', border: `4px solid ${REEL.red}`, borderRadius: '50%', opacity: 1 - ring, boxSizing: 'border-box' }} />
            <div style={{ position: 'absolute', width: 36, height: 36, transform: `translate(-50%, -50%) scale(${drop})`, background: REEL.red, borderRadius: '50%', boxShadow: '0 0 0 6px rgba(255,59,47,0.25)' }} />
            <div style={{ position: 'absolute', [flip ? 'right' : 'left']: 0, top: -112, width: 3, height: 94, background: '#ffffff', transform: `scaleY(${open})`, transformOrigin: 'bottom' }} />
            <div style={{ position: 'absolute', [flip ? 'right' : 'left']: 0, top: -186, clipPath: flip ? `inset(0 0 0 ${(1 - open) * 100}%)` : `inset(0 ${(1 - open) * 100}% 0 0)`, background: '#ffffff', color: REEL.ink, fontFamily: LABEL_FONT_FAMILY, fontWeight: 700, fontSize: 48, letterSpacing: '0.03em', padding: '8px 22px', whiteSpace: 'nowrap' }}>
              {place.label}
            </div>
          </div>
        );
      })}
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse 80% 70% at 50% 42%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.6) 100%)' }} />
    </AbsoluteFill>
  );
};

/* ----------------------------------------------------------------- numbers -- */

const Stat: React.FC<Move> = ({ beat, shot, seed }) => {
  const frame = useCurrentFrame();
  const from = Math.max(0, eventFrame(beat, shot.atMs) - 1);
  const paper = seed % 2 === 1;
  const value = shot.value ?? 0;
  const text = `${shot.prefix}${formatValue(value, decimalsOf(value))}${shot.suffix}`;
  const size = Math.min(820, (900 / textWidth(text, 100, DISPLAY_FONT_FAMILY, 800, -0.05)) * 100);
  const scale = interpolate(frame, [from, from + 4.5], [1.5, 1], { easing: easeOut, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) + Math.max(0, frame - from) * 0.0016;
  return (
    <AbsoluteFill style={{ ...(paper ? PAPER : { backgroundColor: '#c4241a' }), overflow: 'hidden' }}>
      {paper ? null : <AbsoluteFill style={DOTS} />}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', top: -220, height: HEIGHT - 80 }}>
        <div style={{ fontFamily: DISPLAY_FONT_FAMILY, fontWeight: 800, fontSize: size, lineHeight: 0.86, letterSpacing: '-0.05em', color: paper ? REEL.ink : '#ffffff', opacity: frame >= from ? 1 : 0, transform: `scale(${scale})`, whiteSpace: 'nowrap' }}>{text}</div>
        {shot.label === '' ? null : <Sticker text={shot.label} background={paper ? REEL.red : '#000000'} frame={frame} from={from + 6} style={{ fontSize: 58, marginTop: 40, rotate: '-2deg' }} />}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Counter: React.FC<Move> = ({ beat, shot }) => {
  const frame = useCurrentFrame();
  const value = shot.value ?? 0;
  const decimals = decimalsOf(value);
  // Running from the cut, so the number is already moving when it is named.
  const land = Math.max(16, eventFrame(beat, shot.atMs) + 9);
  const t = Math.min(1, Math.max(0, frame / land));
  const run = t ** 2.2;
  const show = `${shot.prefix}${formatValue(Number((value * run).toFixed(decimals)), decimals)}${shot.suffix}`;
  const full = `${shot.prefix}${formatValue(value, decimals)}${shot.suffix}`;
  const size = Math.min(430, (900 / textWidth(full, 100, LABEL_FONT_FAMILY, 700)) * 100);
  const colour = run < 0.45 ? REEL.ice : run < 0.92 ? REEL.gold : REEL.red;
  const hit = t >= 1 ? 1 + 0.07 * (1 - ramp(frame, land, 7)) : 1;
  return (
    <AbsoluteFill style={{ background: REEL.black, overflow: 'hidden' }}>
      <AbsoluteFill style={{ backgroundImage: 'linear-gradient(rgba(255,255,255,0.045) 2px, transparent 2px)', backgroundSize: '100% 8px' }} />
      <AbsoluteFill style={{ background: `radial-gradient(ellipse 80% 30% at 50% 41%, ${colour}2e, rgba(0,0,0,0))` }} />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', top: -220, height: HEIGHT - 80, transform: `scale(${hit + frame * 0.0012})` }}>
        <div style={{ fontFamily: LABEL_FONT_FAMILY, fontWeight: 700, fontSize: size, lineHeight: 1, letterSpacing: '-0.04em', color: colour, textShadow: `0 0 40px ${colour}`, whiteSpace: 'nowrap' }}>{show}</div>
        <div style={{ width: 900, height: 8, marginTop: 44, background: 'rgba(255,255,255,0.12)' }}><div style={{ width: `${run * 100}%`, height: '100%', background: colour }} /></div>
        {shot.label === '' ? null : <Sticker text={shot.label} background={t >= 1 ? REEL.red : '#24282e'} frame={frame} from={4} style={{ marginTop: 40, fontSize: 50 }} />}
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

/* ------------------------------------------------------------------- words -- */

const DateShot: React.FC<Move> = (props) => {
  const { beat, shot, seed } = props;
  const frame = useCurrentFrame();
  const from = eventFrame(beat, shot.atMs);
  const { size, lines } = fitBlock(shot.text, { max: 360, width: 930, height: 700, family: LABEL_FONT_FAMILY, weight: 700, tracking: -0.04, lineHeight: 1.02 });
  return (
    <AbsoluteFill style={{ background: REEL.black }}>
      {beat.background.image === null ? null : <AbsoluteFill style={{ opacity: 0.42 }}><Photo {...props} shot={{ ...shot, hud: false, tint: shot.accent }} /></AbsoluteFill>}
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', top: -220, height: HEIGHT - 80, transform: `scale(${1 + frame * 0.0014})` }}>
        <div style={{ width: 130, height: 10, background: shot.accent, marginBottom: 40, transform: `scaleX(${ramp(frame, 0, 8)})` }} />
        <div style={{ fontFamily: LABEL_FONT_FAMILY, fontWeight: 700, fontSize: size, lineHeight: 1.02, letterSpacing: '-0.04em', color: REEL.white, textAlign: 'center', whiteSpace: 'pre', textShadow: '0 0 30px rgba(0,0,0,0.6)' }}>
          {lines.map((line, index) => <div key={index}><Decode text={line} frame={frame - from + 2} length={13} seed={seed + index} /></div>)}
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
};

const Strike: React.FC<Move> = ({ beat, shot }) => {
  const frame = useCurrentFrame();
  const from = Math.max(0, eventFrame(beat, shot.atMs));
  const size = Math.min(330, (900 / textWidth(shot.text, 100, DISPLAY_FONT_FAMILY, 800, -0.045)) * 100);
  const width = textWidth(shot.text, size, DISPLAY_FONT_FAMILY, 800, -0.045) + 70;
  const draw = ramp(frame, from + 2, 7.5, easeInOut);
  return (
    <AbsoluteFill style={{ ...PAPER, alignItems: 'center', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', top: 620, height: 400, display: 'flex', alignItems: 'center', transform: `scale(${1 + frame * 0.0016})` }}>
        <div style={{ fontFamily: DISPLAY_FONT_FAMILY, fontWeight: 800, fontSize: size, letterSpacing: '-0.045em', lineHeight: 1, color: REEL.ink, transform: `scale(${interpolate(frame, [0, 4], [1.25, 1], { easing: easeOut, extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })})` }}>{shot.text}</div>
        {draw <= 0 ? null : <div style={{ position: 'absolute', left: -35, top: 200, width: width * draw, height: 24, marginTop: -6, borderRadius: 12, background: REEL.red, transform: 'rotate(-4deg)', transformOrigin: 'left center' }} />}
      </div>
    </AbsoluteFill>
  );
};

/** The phrase as the picture: each word landing on its onset, the one that matters in the serif. */
const Type: React.FC<Move> = ({ beat, shot, seed }) => {
  const frame = useCurrentFrame();
  const words = shot.lines.flatMap((line) => line.words.map((word, index) => ({ ...word, accent: index === line.accent })));
  const lead = words.filter((word) => word.accent).sort((a, b) => bare(b.text).length - bare(a.text).length)[0] ?? words.find((word) => carriesMeaning(word.text));
  const ground = seed % 3;
  const back: React.CSSProperties = ground === 0 ? PAPER : { backgroundColor: ground === 1 ? shot.accent : REEL.black };
  const ink = ground === 0 ? REEL.ink : ground === 1 ? groundOf(shot.accent).ink : REEL.white;
  const { size } = fitBlock(words.map((word) => word.text).join(' '), { max: 210, width: 880, height: 860, family: DISPLAY_FONT_FAMILY, weight: 800, tracking: -0.045 });
  return (
    <AbsoluteFill style={{ ...back, overflow: 'hidden' }}>
      {ground === 1 ? <AbsoluteFill style={DOTS} /> : null}
      <div style={{ position: 'absolute', left: 90, right: 90, top: 330, height: 980, display: 'flex', flexWrap: 'wrap', alignContent: 'center', alignItems: 'baseline', columnGap: size * 0.24, transform: `scale(${1 + frame * 0.0014})` }}>
        {words.map((word) => {
          const from = eventFrame(beat, Math.max(beat.startMs, word.startMs - 20));
          const enter = ramp(frame, from, 4.2);
          const serif = word === lead;
          return (
            <span key={word.startMs} style={{ fontFamily: serif ? ACCENT_FONT_FAMILY : DISPLAY_FONT_FAMILY, fontStyle: serif ? 'italic' : 'normal', fontWeight: serif ? 400 : 800, fontSize: serif ? size * 1.12 : size, lineHeight: `${size * 1.02}px`, letterSpacing: serif ? '-0.02em' : '-0.045em', color: serif && ground !== 1 ? (ground === 0 ? REEL.red : shot.accent) : ink, opacity: enter, transform: `translateY(${(1 - enter) * 34}px)` }}>
              {word.text}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};

/** The last line, out of focus and then in it. */
const Focus: React.FC<Move> = ({ beat, shot }) => {
  const frame = useCurrentFrame();
  const words = shot.lines.flatMap((line) => line.words);
  const lead = [...words].reverse().find((word) => carriesMeaning(word.text));
  const focus = ramp(frame, 0, 24);
  const { size } = fitBlock(shot.text, { max: 230, width: 860, height: 900, family: ACCENT_FONT_FAMILY, weight: 400, tracking: -0.02, lineHeight: 1.05 });
  return (
    <AbsoluteFill style={{ background: '#000000' }}>
      <AbsoluteFill style={{ background: 'radial-gradient(ellipse 70% 36% at 50% 45%, rgba(255,255,255,0.09), rgba(0,0,0,0))' }} />
      <div style={{ position: 'absolute', left: 80, right: 80, top: 300, height: 1100, display: 'flex', flexWrap: 'wrap', alignContent: 'center', justifyContent: 'center', alignItems: 'baseline', columnGap: size * 0.22, filter: `blur(${(1 - focus) * 20}px)`, transform: `scale(${1.04 - 0.04 * focus + frame * 0.0012})` }}>
        {words.map((word) => (
          <span key={word.startMs} style={{ fontFamily: ACCENT_FONT_FAMILY, fontStyle: 'italic', fontSize: size, lineHeight: `${size * 1.05}px`, letterSpacing: '-0.02em', color: word === lead ? (shot.accent === REEL.teal ? '#5cc3d1' : shot.accent) : REEL.white, opacity: ramp(frame, eventFrame(beat, Math.max(beat.startMs, word.startMs - 60)), 6) }}>
            {word.text}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
};

const MOVES: Record<ReelMove, React.FC<Move>> = {
  photo: Photo, cutout: Cutout, evidence: Evidence, map: Map, stat: Stat, counter: Counter, date: DateShot, strike: Strike, type: Type, focus: Focus,
};

export const ReelScene: React.FC<Move> = (props) => {
  const { shot } = props;
  // A cutout whose picture was swapped has nothing to cut, so it is shown as a picture.
  const Shot = MOVES[(shot.move === 'cutout' && shot.cutout === null) || (shot.move === 'evidence' && shot.evidence === null) ? 'photo' : (shot.move as ReelMove)];
  return <Shot {...props} />;
};
