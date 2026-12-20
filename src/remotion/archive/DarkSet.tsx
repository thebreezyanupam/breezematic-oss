import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { continueRender, delayRender, staticFile, useCurrentFrame } from 'remotion';
import type { ReelShot } from '../../reel.js';
import { beatRng } from '../../rng.js';
import { isFootageFile, type Beat } from '../../schema.js';
import { EX } from '../explainer/theme.js';
import { DISPLAY_FONT_FAMILY } from '../font.js';
import { STAGE, clamp, settle, swing } from './stage.js';

/**
 * A dark room, built and lit for one shot.
 *
 * The subject stands on a wooden floor as a piece of cut card, or hangs as a
 * print when it could not be cut out, under one warm lamp. Behind it is the
 * word the line turns on, taller than the subject and lit from inside, so the
 * subject really is in front of it and the camera's move proves it.
 */

const HERO = { width: 2_000, height: 700 } as const;
/** What the word is lit with. Turned over from set to set, so two in a row differ. */
const LIGHTS = ['#dbe6ff', '#f5a25f', '#f4d3a2'] as const;

type Canvas = { canvas: HTMLCanvasElement; draw: CanvasRenderingContext2D };
function canvasOf(width: number, height: number): Canvas {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return { canvas, draw: canvas.getContext('2d')! };
}

/** Old boards: each its own brown, with grain along it and a dark gap between. */
function boards(seed: number): THREE.CanvasTexture {
  const rng = beatRng(seed, 'boards');
  const { canvas, draw } = canvasOf(1_024, 1_024);
  for (let i = 0; i < 8; i++) {
    const tone = 70 + rng() * 45;
    draw.fillStyle = `rgb(${tone * 1.2}, ${tone * 0.86}, ${tone * 0.58})`;
    draw.fillRect(i * 128, 0, 128, 1_024);
    for (let line = 0; line < 60; line++) {
      draw.fillStyle = `rgba(${rng() < 0.5 ? '0,0,0' : '255,220,170'},${rng() * 0.12})`;
      draw.fillRect(i * 128 + rng() * 126, rng() * 700, 1 + rng() * 2.5, 200 + rng() * 800);
    }
    draw.fillStyle = 'rgba(0,0,0,0.9)';
    draw.fillRect(i * 128, 0, 4, 1_024);
    draw.fillRect(i * 128, rng() * 1_024, 128, 4);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(5, 3);
  texture.anisotropy = 8;
  return texture;
}

/** A stained plaster wall. */
function plaster(seed: number): THREE.CanvasTexture {
  const rng = beatRng(seed, 'plaster');
  const { canvas, draw } = canvasOf(1_024, 512);
  draw.fillStyle = '#7d6a52';
  draw.fillRect(0, 0, 1_024, 512);
  for (let i = 0; i < 260; i++) {
    const x = rng() * 1_024;
    const y = rng() * 512;
    const radius = 12 + rng() ** 2 * 130;
    const blot = draw.createRadialGradient(x, y, 0, x, y, radius);
    blot.addColorStop(0, rng() < 0.6 ? 'rgba(20,12,6,0.2)' : 'rgba(225,200,160,0.13)');
    blot.addColorStop(1, 'rgba(0,0,0,0)');
    draw.fillStyle = blot;
    draw.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Draws the word as far as it has come together: each letter's head, then its foot, then the middle joining them. */
function drawHero(to: Canvas, mask: Canvas, tint: Canvas, text: string, family: string, colour: string, seconds: number): void {
  const { width, height } = HERO;
  const top = 70;
  const tall = height - top * 2;
  mask.draw.clearRect(0, 0, width, height);
  to.draw.clearRect(0, 0, width, height);
  if (seconds < 0) return;
  const px = 600;
  mask.draw.font = `900 ${px}px ${family}`;
  mask.draw.textBaseline = 'alphabetic';
  mask.draw.fillStyle = '#ffffff';
  const letters = [...text];
  const widths = letters.map((letter) => mask.draw.measureText(letter).width);
  const box = mask.draw.measureText(text);
  const rise = Math.max(px * 0.5, box.actualBoundingBoxAscent);
  const deep = Math.max(0, box.actualBoundingBoxDescent);
  const stretch = tall / (rise + deep);
  // Condensed to seven tenths, further when a long word needs it, and less for a
  // short one, so a two-figure number still shows either side of its subject.
  const squeeze = Math.min(stretch * (letters.length <= 3 ? 1 : letters.length === 4 ? 0.85 : 0.7), (width - 200) / widths.reduce((sum, each) => sum + each + 14, 0));
  let x = (width - widths.reduce((sum, each) => sum + (each + 14) * squeeze, 0)) / 2;
  const stagger = Math.min(0.055, 0.4 / letters.length);
  letters.forEach((letter, index) => {
    for (const [from, until, late] of [[0, 0.3, 0], [0.55, 1.02, 0.04], [0.3, 0.55, 0.09]] as const) {
      const come = clamp((seconds - index * stagger - late) / 0.09);
      if (come <= 0) continue;
      const span = (until - from) * tall;
      const y = from === 0 ? top - 30 : from === 0.55 ? top + until * tall - span * come : top + from * tall;
      mask.draw.save();
      mask.draw.beginPath();
      mask.draw.rect(x - 20, y, widths[index]! * squeeze + 40, span * come + (from === 0 ? 30 : 1));
      mask.draw.clip();
      mask.draw.translate(x, top + rise * stretch);
      mask.draw.scale(squeeze, stretch);
      mask.draw.fillText(letter, 0, 0);
      mask.draw.restore();
    }
    x += (widths[index]! + 14) * squeeze;
  });
  const layer = (fill: string, dx: number, blur: number, alpha: number): void => {
    tint.draw.globalCompositeOperation = 'copy';
    tint.draw.filter = `blur(${blur}px)`;
    tint.draw.drawImage(mask.canvas, dx, 0);
    tint.draw.filter = 'none';
    tint.draw.globalCompositeOperation = 'source-in';
    tint.draw.fillStyle = fill;
    tint.draw.fillRect(0, 0, width, height);
    to.draw.globalAlpha = alpha;
    to.draw.drawImage(tint.canvas, 0, 0);
    to.draw.globalAlpha = 1;
  };
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16)) as [number, number, number];
  layer(colour, 0, 34, 0.4);
  // A cheap projector: red and blue land a little either side of the rest.
  layer(`rgb(${r},${Math.round(g * 0.35)},${Math.round(b * 0.2)})`, -7, 4, 0.8);
  layer(`rgb(${Math.round(r * 0.2)},${Math.round(g * 0.45)},${b})`, 7, 4, 0.8);
  layer(colour, 0, 3, 1);
}

type Room = { draw: (frame: number) => void; dispose: () => void };
type RoomOptions = { picture: HTMLImageElement | null; cut: boolean; hero: string; hitFrame: number; seed: number; family: string };

function buildRoom(canvas: HTMLCanvasElement, { picture, cut, hero, hitFrame, seed, family }: RoomOptions): Room {
  const rng = beatRng(seed, 'room');
  const side = seed % 2 === 0 ? 1 : -1;
  const colour = LIGHTS[seed % LIGHTS.length]!;
  const trash: { dispose: () => void }[] = [];
  const keep = <T extends { dispose: () => void }>(thing: T): T => {
    trash.push(thing);
    return thing;
  };

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(STAGE.width, STAGE.height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#020202');
  scene.fog = new THREE.Fog('#020202', 8, 17);
  const camera = new THREE.PerspectiveCamera(35, STAGE.width / STAGE.height, 0.1, 40);

  const floor = new THREE.Mesh(
    keep(new THREE.PlaneGeometry(26, 14)),
    keep(new THREE.MeshStandardMaterial({ map: keep(boards(seed)), roughness: 0.62, metalness: 0.05 })),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  const wall = new THREE.Mesh(keep(new THREE.PlaneGeometry(26, 10)), keep(new THREE.MeshStandardMaterial({ map: keep(plaster(seed)), roughness: 1 })));
  wall.position.set(0, 4.6, -4.4);
  wall.receiveShadow = true;
  scene.add(floor, wall);

  scene.add(new THREE.HemisphereLight('#4a5570', '#1a0f08', 0.5));
  const lamp = new THREE.SpotLight('#ffb878', 330, 22, 0.42, 0.75, 1.9);
  lamp.position.set(-side * 2.6, 6.2, 5);
  lamp.target.position.set(0, 0.7, 0);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(2_048, 2_048);
  lamp.shadow.bias = -0.0006;
  lamp.shadow.radius = 5;
  const wash = new THREE.SpotLight('#c98a4e', 60, 16, 0.75, 1, 1.8);
  wash.position.set(side * 3, 5.6, 0);
  wash.target.position.set(side * 0.6, 2.2, -4.4);
  scene.add(lamp, lamp.target, wash, wash.target);

  // The word, and the light it gives off once it is there.
  const word = canvasOf(HERO.width, HERO.height);
  const mask = canvasOf(HERO.width, HERO.height);
  const tint = canvasOf(HERO.width, HERO.height);
  const wordMap = keep(new THREE.CanvasTexture(word.canvas));
  wordMap.colorSpace = THREE.SRGBColorSpace;
  wordMap.anisotropy = 8;
  const tall = 2.55;
  const sign = new THREE.Mesh(
    keep(new THREE.PlaneGeometry((tall * HERO.width) / HERO.height, tall)),
    keep(new THREE.MeshBasicMaterial({ map: wordMap, transparent: true, toneMapped: false, fog: false, depthWrite: false })),
  );
  sign.position.set(0, 1.86, -1.7);
  sign.renderOrder = -1;
  const glow = new THREE.PointLight(colour, 0, 9, 1.8);
  glow.position.set(0, 1.5, -1.25);
  scene.add(sign, glow);

  // The subject.
  const stand = new THREE.Group();
  if (picture !== null) {
    const ratio = picture.naturalWidth / picture.naturalHeight;
    const across = Math.min(1_400, picture.naturalWidth);
    const graded = canvasOf(across, Math.max(1, Math.round(across / ratio)));
    graded.draw.filter = 'saturate(0.55) contrast(1.12)';
    graded.draw.drawImage(picture, 0, 0, graded.canvas.width, graded.canvas.height);
    const map = keep(new THREE.CanvasTexture(graded.canvas));
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    // Only a narrow subject may stand up into the word, and then beside its middle:
    // anything wide stays under it, or it would hide what it is there to show.
    const tallest = hero === '' ? [2.35, 1.95, 1.7] : cut ? [2.2, 1.6, 1.3] : [1.5, 1.3, 1.15];
    const high = Math.min(ratio < 0.7 ? tallest[0]! : ratio < 1.2 ? tallest[1]! : tallest[2]!, (cut ? 3.6 : 2.7) / ratio);
    const aside = hero !== '' && cut && ratio < 1.2 ? side * 1.1 : 0;
    const wide = high * ratio;
    if (cut) {
      const shape = keep(new THREE.PlaneGeometry(wide, high));
      const front = new THREE.Mesh(shape, keep(new THREE.MeshStandardMaterial({ map, transparent: true, alphaTest: 0.4, roughness: 0.85, side: THREE.DoubleSide })));
      front.castShadow = true;
      front.receiveShadow = true;
      front.customDepthMaterial = keep(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.4, side: THREE.DoubleSide }));
      stand.add(front);
      // The thickness of the card, as the camera slides past its edge.
      const edge = keep(new THREE.MeshStandardMaterial({ map, color: '#5b4a38', alphaTest: 0.4, roughness: 1 }));
      for (let i = 1; i <= 6; i++) {
        const layer = new THREE.Mesh(shape, edge);
        layer.position.z = -0.011 * i;
        stand.add(layer);
      }
      stand.position.set(aside, high / 2 - 0.02, 0);
      stand.rotation.y = side * 0.1;
    } else {
      const card = new THREE.Mesh(keep(new THREE.BoxGeometry(wide + 0.14, high + 0.14, 0.03)), keep(new THREE.MeshStandardMaterial({ color: '#d9cfba', roughness: 0.9 })));
      const front = new THREE.Mesh(keep(new THREE.PlaneGeometry(wide, high)), keep(new THREE.MeshStandardMaterial({ map, roughness: 0.6 })));
      front.position.z = 0.017;
      card.castShadow = true;
      front.receiveShadow = true;
      // Turned about the point it hangs from, so it swings rather than rocks.
      const hung = new THREE.Group();
      hung.add(card, front);
      const line = keep(new THREE.CylinderGeometry(0.007, 0.007, 6, 6));
      const thread = keep(new THREE.MeshStandardMaterial({ color: '#d9ac62', roughness: 0.6 }));
      for (const x of [-1, 1]) {
        const string = new THREE.Mesh(line, thread);
        string.position.set(x * wide * 0.42, high / 2 + 3, 0);
        hung.add(string);
      }
      hung.position.y = -6 - high / 2;
      stand.add(hung);
      stand.position.set(0, 6 + high + 0.16, 0);
    }
  }
  scene.add(stand);

  const motes = Array.from({ length: 150 }, () => ({ x: (rng() - 0.5) * 8, y: rng() * 4, z: -2 + rng() * 5, phase: rng() * 6.3, speed: 0.05 + rng() * 0.12 }));
  const dust = keep(new THREE.BufferGeometry());
  const places = new THREE.BufferAttribute(new Float32Array(motes.length * 3), 3);
  dust.setAttribute('position', places);
  scene.add(new THREE.Points(dust, keep(new THREE.PointsMaterial({ color: '#ffcf9a', size: 0.017, transparent: true, opacity: 0.5, depthWrite: false }))));

  return {
    draw: (frame) => {
      const seconds = frame / EX.fps;
      const since = (frame - hitFrame) / EX.fps;
      const landed = hero !== '' && since >= 0;
      const kick = landed ? Math.exp(-since * 13) : 0;
      if (hero !== '') {
        drawHero(word, mask, tint, hero, family, colour, landed ? since + 1 / EX.fps : -1);
        wordMap.needsUpdate = true;
        sign.scale.setScalar(1 + 0.07 * kick);
        glow.intensity = landed ? 15 * settle(since / 0.35) + 46 * kick : 0;
      }
      if (!cut && picture !== null) stand.rotation.z = swing(seconds + 0.12, 0.035 * side, 2.6, 0.5) + (landed ? swing(since, 0.012 * -side, 9, 3) : 0);

      // A fast push that settles, then creeps; and the room jumps when the word lands.
      const push = 1 - Math.exp(-3.4 * (seconds + 0.04));
      const shake = landed ? Math.exp(-since * 11) * 0.05 : 0;
      camera.position.set(
        side * (1.5 - 1.05 * push - 0.07 * seconds) + Math.sin(frame * 2.1) * shake,
        1.55 + 0.35 * (1 - push) + Math.cos(frame * 2.7) * shake,
        10 - 1.9 * push - 0.13 * seconds,
      );
      camera.lookAt(0, 1.72, -0.4);

      motes.forEach((mote, index) => places.setXYZ(index, mote.x + Math.sin(seconds * 0.6 + mote.phase) * 0.12, (mote.y + seconds * mote.speed) % 4, mote.z));
      places.needsUpdate = true;
      renderer.render(scene, camera);
    },
    dispose: () => {
      for (const thing of trash) thing.dispose();
      renderer.dispose();
      // A tab draws dozens of sets and is only allowed a few contexts at once.
      renderer.forceContextLoss();
    },
  };
}

export const DarkSet: React.FC<{ beat: Beat; shot: ReelShot; seed: number; latin: string | null }> = ({ beat, shot, seed, latin }) => {
  const frame = useCurrentFrame();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const roomRef = useRef<Room | null>(null);
  const [handle] = useState(() => delayRender('dark set'));
  const [ready, setReady] = useState(false);
  const still = beat.background.image?.file ?? null;
  const cut = shot.cutout !== null;
  const file = shot.cutout?.file ?? (still !== null && !isFootageFile(still) ? still : null);
  const hitFrame = Math.round((((shot.atMs ?? beat.startMs) - beat.startMs) / 1000) * EX.fps);

  useEffect(() => {
    let cancelled = false;
    const build = (picture: HTMLImageElement | null): void => {
      if (cancelled || canvasRef.current === null) return;
      roomRef.current = buildRoom(canvasRef.current, { picture, cut, hero: shot.text.toUpperCase(), hitFrame, seed, family: latin ?? DISPLAY_FONT_FAMILY });
      setReady(true);
    };
    if (file === null) build(null);
    else {
      const picture = new Image();
      picture.onload = () => build(picture);
      picture.onerror = () => {
        console.error('breezematic: no picture for the set', file);
        build(null);
      };
      picture.src = staticFile(`images/${file}`);
    }
    return () => {
      cancelled = true;
      roomRef.current?.dispose();
      roomRef.current = null;
    };
  }, [file, cut, shot.text, hitFrame, seed, latin]);

  useLayoutEffect(() => {
    if (!ready || roomRef.current === null) return;
    roomRef.current.draw(frame);
    continueRender(handle);
  }, [ready, frame, handle]);
  useEffect(() => () => continueRender(handle), [handle]);

  return <canvas ref={canvasRef} width={STAGE.width} height={STAGE.height} style={{ position: 'absolute', inset: 0, width: STAGE.width, height: STAGE.height }} />;
};
