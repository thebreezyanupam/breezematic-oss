/**
 * What moves on the screen while a video is being made.
 *
 * glyphs  pictures and words drawn in characters, which resolve into the real picture
 * particles  dust over an empty canvas, which builds the picture up
 * vanish  the opposite: a picture that breaks into particles and blows away
 * fluid   the original animation: coloured dye carried by a small fluid solver
 * light   the glow the screen throws on the room behind it
 *
 * Everything runs at about 30 frames a second and stops when the page is hidden:
 * the video is usually being drawn on the same graphics card.
 */
'use strict';
const Motion = (() => {
const still = matchMedia('(prefers-reduced-motion: reduce)');

/** Calls step(seconds) at a steady rate until stopped. */
function ticker(step) {
  let raf = 0, last = 0;
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    if (document.hidden || now - last < 1000 / 32) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    step(dt);
  };
  raf = requestAnimationFrame(frame);
  return () => cancelAnimationFrame(raf);
}

/* ------------------------------------------------------------------- glyphs */
const RAMP = " .`:-~+=cxszaXE#%@";
const GLYPH_VERT = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }';
const GLYPH_FRAG = `
precision highp float;
uniform vec2 uRes, uCell, uSizeA, uSizeB, uPointer;
uniform float uTime, uMix, uReveal, uSolid, uScan, uCount;
uniform sampler2D uA, uB, uAtlas;
float hash(vec2 v) { v = fract(v * vec2(123.34, 456.21)); v += dot(v, v + 45.32); return fract(v.x * v.y); }
float noise(vec2 v) {
  vec2 i = floor(v), f = fract(v); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec2 cover(vec2 uv, vec2 size) {
  float s = uRes.x / uRes.y, i = size.x / size.y;
  return (uv - 0.5) * (s > i ? vec2(1.0, i / s) : vec2(s / i, 1.0)) + 0.5;
}
vec3 picture(vec2 uv, float m) { return mix(texture2D(uA, cover(uv, uSizeA)).rgb, texture2D(uB, cover(uv, uSizeB)).rgb, m); }
void main() {
  vec2 f = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 cell = floor(f / uCell), local = fract(f / uCell), uv = f / uRes;
  vec2 mid = (cell + 0.5) * uCell / uRes, q = uCell / uRes * 0.27;
  float h = hash(cell + 1.7);
  float m = smoothstep(h * 0.7, h * 0.7 + 0.3, uMix);
  vec3 c = 0.25 * (picture(mid + q, m) + picture(mid - q, m) + picture(mid + vec2(q.x, -q.y), m) + picture(mid + vec2(-q.x, q.y), m));
  vec3 grey = vec3(0.3, 0.55, 0.15);
  float l = dot(c, grey);
  // Against what is around it, so a pale picture still has a subject in it.
  vec2 far = uCell / uRes * vec2(7.0, 4.0);
  float around = 0.25 * dot(picture(mid + far, m) + picture(mid - far, m) + picture(mid + vec2(far.x, -far.y), m) + picture(mid + vec2(-far.x, far.y), m), grey);
  float tone = clamp(0.12 + 0.62 * l * l + 1.5 * (l - around) * (1.0 - 0.4 * l) + 0.2 * l, 0.0, 1.0);

  // Characters drifting through the dark, until the picture reaches them.
  float n = noise(cell * vec2(0.07, 0.11) + vec2(uTime * 0.16, -uTime * 0.42));
  n *= noise(cell * vec2(0.21, 0.16) - vec2(uTime * 0.3, uTime * 0.12)) * 1.5;
  float line = mix(1.0 - mid.y, noise(cell * 0.13 + 9.0), 0.22) + (h - 0.5) * 0.05;
  float at = uReveal * 1.2 - 0.1;
  float shown = smoothstep(line, line + 0.05, at);
  float edge = exp(-pow((at - line) / 0.035, 2.0)) * step(0.001, uReveal) * step(uReveal, 0.999);

  float lum = mix(n * 0.6, tone, shown) + edge * 0.5;
  float index = floor(clamp(lum, 0.0, 0.999) * uCount);
  float flip = hash(cell + floor(uTime * 7.0 + h * 10.0));
  if (flip > 0.985 && index > 0.0) index = floor(hash(cell + uTime) * uCount);
  float ink = texture2D(uAtlas, vec2((index + local.x) / uCount, local.y)).r;
  vec3 drift = mix(vec3(0.16, 0.42, 0.46), vec3(1.0, 0.68, 0.3), smoothstep(0.35, 0.75, n)) * (0.35 + n);
  vec3 lit = max(vec3(0.0), mix(vec3(l), c, 1.55)) * (1.35 - 0.3 * l);
  vec3 ascii = vec3(0.018, 0.03, 0.034) + ink * mix(drift, lit, shown) + lit * 0.16 * shown + edge * vec3(1.0, 0.62, 0.22) * (ink * 0.9 + 0.1);

  // Where the characters have become the picture itself.
  float near = 1.0 - smoothstep(0.1, 0.2, length((mid - uPointer) * vec2(1.0, uRes.y / uRes.x)) + (h - 0.5) * 0.07);
  float sweep = fract(uTime * 0.055) * 1.5 - 0.25;
  float band = 1.0 - smoothstep(0.05, 0.1, abs(mid.y - sweep) + (h - 0.5) * 0.08);
  float solid = smoothstep(h * 0.6, h * 0.6 + 0.4, uSolid);
  solid = mix(max(solid, near * shown), solid * (1.0 - max(near, band)), uScan);
  gl_FragColor = vec4(mix(ascii, picture(uv, m), solid), 1.0);
}`;

function atlas() {
  const w = 32, h = 56;
  const canvas = Object.assign(document.createElement('canvas'), { width: w * RAMP.length, height: h });
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#000'; pen.fillRect(0, 0, canvas.width, h);
  pen.fillStyle = '#fff'; pen.textAlign = 'center'; pen.textBaseline = 'middle';
  pen.font = '700 46px "Cascadia Mono", Consolas, Menlo, ui-monospace, monospace';
  [...RAMP].forEach((glyph, i) => pen.fillText(glyph, (i + 0.5) * w, h / 2 + 2));
  return canvas;
}

/** Null when this machine cannot draw it. after(canvas) runs while the frame is still readable. */
function glyphs(canvas, { scan = 0, after = () => {} } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (gl === null) return null;
  const compileOne = (type, source) => { const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s); return s; };
  const p = gl.createProgram();
  gl.attachShader(p, compileOne(gl.VERTEX_SHADER, GLYPH_VERT));
  gl.attachShader(p, compileOne(gl.FRAGMENT_SHADER, GLYPH_FRAG));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(p)); return null; }
  gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const place = gl.getAttribLocation(p, 'p');
  gl.enableVertexAttribArray(place);
  gl.vertexAttribPointer(place, 2, gl.FLOAT, false, 0, 0);
  const at = (name) => gl.getUniformLocation(p, name);
  const u = Object.fromEntries(['uRes', 'uCell', 'uSizeA', 'uSizeB', 'uPointer', 'uTime', 'uMix', 'uReveal', 'uSolid', 'uScan', 'uCount', 'uA', 'uB', 'uAtlas'].map((name) => [name, at(name)]));
  const texture = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([4, 8, 9, 255]));
    return t;
  };
  let a = { t: texture(), w: 1, h: 1 }, b = { t: texture(), w: 1, h: 1 };
  const signs = texture();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas());

  const now = { time: Math.random() * 60, mix: 1, reveal: 0, solid: 0 };
  const want = { reveal: 0, solid: 0 };
  let rate = { reveal: 0.9, solid: 0.8 };
  const pointer = { x: -9, y: -9 };
  const size = () => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * ratio), h = Math.round(canvas.clientHeight * ratio);
    if (w > 0 && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; }
  };
  const draw = () => {
    size();
    const ratio = canvas.width / Math.max(1, canvas.clientWidth);
    const cell = Math.max(6, Math.min(9, canvas.clientWidth / 62)) * ratio;
    gl.viewport(0, 0, canvas.width, canvas.height);
    [a.t, b.t, signs].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    gl.uniform1i(u.uA, 0); gl.uniform1i(u.uB, 1); gl.uniform1i(u.uAtlas, 2);
    gl.uniform2f(u.uRes, canvas.width, canvas.height);
    gl.uniform2f(u.uCell, cell, cell * 1.7);
    gl.uniform2f(u.uSizeA, a.w, a.h); gl.uniform2f(u.uSizeB, b.w, b.h);
    gl.uniform2f(u.uPointer, pointer.x, pointer.y);
    gl.uniform1f(u.uTime, now.time); gl.uniform1f(u.uMix, now.mix);
    gl.uniform1f(u.uReveal, now.reveal); gl.uniform1f(u.uSolid, now.solid);
    gl.uniform1f(u.uScan, still.matches ? 0 : scan); gl.uniform1f(u.uCount, RAMP.length);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    after(canvas);
  };
  const toward = (key, dt) => {
    const gap = want[key] - now[key], most = rate[key] * dt;
    now[key] += Math.abs(gap) < most ? gap : Math.sign(gap) * most;
  };
  const move = (event) => {
    const box = canvas.getBoundingClientRect();
    pointer.x = (event.clientX - box.left) / box.width;
    pointer.y = (event.clientY - box.top) / box.height;
  };
  const leave = () => { pointer.x = pointer.y = -9; };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', leave);

  // With motion turned off there is one finished frame, drawn when something changes.
  const settle = () => { if (still.matches) { Object.assign(now, want, { mix: 1 }); draw(); } };
  const stop = ticker((dt) => {
    if (still.matches || canvas.clientWidth === 0) return;
    now.time += dt;
    now.mix = Math.min(1, now.mix + dt * 1.1);
    toward('reveal', dt);
    if (now.reveal >= want.reveal || want.solid < now.solid) toward('solid', dt);
    draw();
  });
  const watcher = new ResizeObserver(settle);
  watcher.observe(canvas);
  return {
    /** Dissolves from what is showing to another picture, or a canvas with words on it. */
    picture(source) {
      [a, b] = [b, a];
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, b.t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      b.w = source.naturalWidth || source.width; b.h = source.naturalHeight || source.height;
      now.mix = 0;
      settle();
    },
    to(values, speed = {}) { Object.assign(want, values); rate = { ...rate, ...speed }; settle(); },
    set(values) { Object.assign(now, values); Object.assign(want, values); settle(); },
    stop() { stop(); watcher.disconnect(); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave); gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

/* ---------------------------------------------------------------- particles */
/** Every particle carries its own small square of the picture, so once they have landed it is the picture itself. */
const GRAIN = `#version 300 es
precision highp float;
float hash(vec2 v) { v = fract(v * vec2(123.34, 456.21)); v += dot(v, v + 45.32); return fract(v.x * v.y); }
float noise(vec2 v) {
  vec2 i = floor(v), f = fract(v); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
`;
function shaders(gl, vert, frag) {
  const p = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]]) {
    const s = gl.createShader(type);
    gl.shaderSource(s, GRAIN + source); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) console.warn(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
  const u = {};
  for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
  return { p, u };
}
function surface(gl) {
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, key, value);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([8, 8, 10, 255]));
  return t;
}

const ROOM_VERT = 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }';
/** The empty canvas: near black, two slow lights, and a fine lattice that shows where the light passes. */
const ROOM_FRAG = `
uniform vec2 uRes; uniform float uTime, uRatio, uLine; uniform vec3 uTintA, uTintB; out vec4 o;
void main() {
  vec2 f = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y), uv = f / uRes, q = (uv - 0.5) * uRes / min(uRes.x, uRes.y);
  vec2 a = vec2(0.34 * sin(uTime * 0.11), -0.42 + 0.22 * cos(uTime * 0.09)), b = vec2(-0.36 * cos(uTime * 0.08), 0.5 + 0.2 * sin(uTime * 0.13));
  float la = exp(-dot(q - a, q - a) * 2.6), lb = exp(-dot(q - b, q - b) * 2.2);
  vec3 c = vec3(0.022, 0.022, 0.028) + uTintA * la * 0.2 + uTintB * lb * 0.17;
  float gap = 15.0 * uRatio;
  vec2 g = (fract(f / gap) - 0.5) * gap;
  float dot_ = 1.0 - smoothstep(0.55 * uRatio, 1.15 * uRatio, length(g));
  float sweep = exp(-pow((fract(uTime * 0.07) * 2.6 - 0.8 - (uv.x * 0.35 + uv.y)) * 4.5, 2.0));
  c += dot_ * (0.045 + 0.1 * (la + lb) + 0.34 * sweep) * mix(vec3(1.0), uTintA + 0.35, 0.4);
  c += (uTintA * 0.5 + 0.2) * exp(-pow((uv.y - uLine) * 9.0, 2.0)) * 0.16 * step(0.001, uLine) * step(uLine, 0.999);
  c *= 1.0 - 0.35 * smoothstep(0.35, 1.05, length(uv - 0.5) * 1.5);
  o = vec4(c + (hash(f + fract(uTime)) - 0.5) / 160.0, 1.0);
}`;
const DUST_VERT = `
in float aLanded;
uniform vec2 uRes, uPointer; uniform float uCell, uTime, uMix, uRatio; uniform int uCols, uCount;
out vec2 vUv; out float vT, vSoft, vMix;
void main() {
  int i = gl_VertexID; bool loose = i >= uCount;
  vec2 g = vec2(i % uCols, i / uCols);
  float h = hash(g + 1.7), k = hash(g.yx + 8.3), r = hash(g + 31.1);
  vec2 home = (g + 0.5) * uCell;
  vec2 dust = vec2(h + 0.06 * sin(uTime * (0.15 + 0.2 * k) + r * 6.3), fract(k - uTime * (0.008 + 0.03 * r)) * 1.1 - 0.05) * uRes;
  float t = loose ? 0.0 : aLanded, e = t * t * (3.0 - 2.0 * t); e = 1.0 - pow(1.0 - e, 1.6);
  float m = smoothstep(h * 0.6, h * 0.6 + 0.4, uMix), puff = sin(m * 3.14159) * step(0.999, t);
  float turn = noise(home * 0.006 / uRatio + uTime * 0.12) * 12.6;
  vec2 way = vec2(cos(turn), sin(turn));
  vec2 pos = mix(dust, home, e) + way * (sin(e * 3.14159) * (40.0 + 70.0 * r) + puff * 9.0) * uRatio;
  vec2 off = pos - uPointer; float far = length(off) / (62.0 * uRatio), push = exp(-far * far) * step(0.0, uPointer.x);
  pos += off / max(1.0, length(off)) * push * (14.0 + 26.0 * h) * uRatio;
  float big = pow(r, 14.0);
  float flying = (1.4 + 2.2 * r) * uRatio;
  gl_PointSize = loose ? (1.2 + 1.6 * h * h + 15.0 * big) * uRatio : mix(flying, uCell, smoothstep(0.72, 1.0, t)) * (1.0 - 0.45 * max(puff, push));
  vSoft = loose ? (big > 0.2 ? 0.1 : 0.22 + 0.5 * k * (0.6 + 0.4 * sin(uTime * (1.0 + r) + h * 6.3))) : -1.0;
  vT = t * (1.0 - max(puff, push) * 0.2); vMix = m; vUv = home / uRes;
  gl_Position = vec4(pos / uRes * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;
const DUST_FRAG = `
in vec2 vUv; in float vT, vSoft, vMix;
uniform vec2 uRes, uSizeA, uSizeB; uniform float uCell, uWords; uniform vec3 uTintA; uniform sampler2D uA, uB; out vec4 o;
vec2 cover(vec2 uv, vec2 size) { float s = uRes.x / uRes.y, i = size.x / size.y; return (uv - 0.5) * (s > i ? vec2(1.0, i / s) : vec2(s / i, 1.0)) + 0.5; }
void main() {
  vec2 at = gl_PointCoord - 0.5; float round_ = 1.0 - smoothstep(0.28, 0.5, length(at));
  if (vSoft >= 0.0) { o = vec4(mix(vec3(1.0), uTintA, 0.45) * round_ * vSoft, 0.0); return; }
  vec2 uv = vUv + at * uCell / uRes;
  vec3 c = mix(texture(uA, cover(uv, uSizeA)).rgb, texture(uB, cover(uv, uSizeB)).rgb, vMix);
  float key = mix(1.0, smoothstep(0.1, 0.3, max(c.r, max(c.g, c.b))), uWords);
  float a = mix(round_, 1.0, smoothstep(0.8, 1.0, vT)) * smoothstep(0.0, 0.22, vT) * key;
  float air = 1.0 - smoothstep(0.55, 1.0, vT);
  c = mix(c, c * 1.25 + uTintA * 0.28 + 0.1, air);
  o = vec4(c * a, a * (1.0 - 0.55 * air));
}`;

/** Particles drift over an empty canvas and build the picture up from the floor. Null when this machine cannot draw it. */
function particles(canvas, { after = () => {}, tints = ['#7c5cff', '#38c0f0'] } = {}) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false });
  if (gl === null) return null;
  const behind = shaders(gl, ROOM_VERT, ROOM_FRAG), dust = shaders(gl, DUST_VERT, DUST_FRAG);
  if (!behind || !dust) return null;
  const [tintA, tintB] = tints.map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255));
  const LOOSE = 320;
  const buffer = gl.createBuffer(), slot = gl.getAttribLocation(dust.p, 'aLanded');
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  let a = { t: surface(gl), w: 1, h: 1 }, b = { t: surface(gl), w: 1, h: 1 };
  let cols = 0, count = 0, cell = 1, ratio = 1, landed = new Float32Array(LOOSE), order = new Float32Array(0), speed = new Float32Array(0);
  let time = Math.random() * 60, mix = 1, reveal = 0, want = 0, rate = 0.5, spelling = false, pending = null, any = false;
  const pointer = { x: -999, y: -999 }, seen = { x: -999, y: -999 };

  /** When each particle's turn comes: up from the floor for a picture, across for words. */
  const plan = () => {
    const rows = Math.ceil(canvas.height / cell);
    for (let i = 0; i < count; i++) {
      const x = (i % cols) / cols, y = Math.floor(i / cols) / rows;
      const drift = 0.5 + 0.25 * Math.sin(x * 9 + 1.3) + 0.25 * Math.sin(x * 21 + y * 5);
      order[i] = spelling ? x * 0.6 + speed[i] * 0.38 : (1 - y) * 0.78 + drift * 0.12 + speed[i] * 0.09;
    }
  };
  const size = () => {
    const r = Math.min(devicePixelRatio || 1, 2), w = Math.round(canvas.clientWidth * r), h = Math.round(canvas.clientHeight * r);
    if (w === 0 || (canvas.width === w && canvas.height === h && count > 0)) return;
    canvas.width = w; canvas.height = h; ratio = r;
    cell = Math.max(2, Math.round(Math.max(3.4, Math.sqrt(canvas.clientWidth * canvas.clientHeight / 26000)) * r));
    cols = Math.ceil(w / cell); count = cols * Math.ceil(h / cell);
    landed = new Float32Array(count + LOOSE); order = new Float32Array(count);
    speed = Float32Array.from({ length: count }, Math.random);
    plan();
    gl.bufferData(gl.ARRAY_BUFFER, landed, gl.DYNAMIC_DRAW);
  };
  const draw = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.disable(gl.BLEND);
    gl.useProgram(behind.p);
    gl.disableVertexAttribArray(slot);
    gl.uniform2f(behind.u.uRes, canvas.width, canvas.height);
    gl.uniform1f(behind.u.uTime, time); gl.uniform1f(behind.u.uRatio, ratio); gl.uniform1f(behind.u.uLine, spelling ? 0 : 1 - reveal);
    gl.uniform3fv(behind.u.uTintA, tintA); gl.uniform3fv(behind.u.uTintB, tintB);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(dust.p);
    gl.enableVertexAttribArray(slot); gl.vertexAttribPointer(slot, 1, gl.FLOAT, false, 0, 0);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, landed);
    [a.t, b.t].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); });
    const { u } = dust;
    gl.uniform1i(u.uA, 0); gl.uniform1i(u.uB, 1); gl.uniform1i(u.uCols, cols); gl.uniform1i(u.uCount, count);
    gl.uniform2f(u.uRes, canvas.width, canvas.height); gl.uniform2f(u.uPointer, seen.x * ratio, seen.y * ratio);
    gl.uniform2f(u.uSizeA, a.w, a.h); gl.uniform2f(u.uSizeB, b.w, b.h);
    gl.uniform1f(u.uCell, cell); gl.uniform1f(u.uTime, time); gl.uniform1f(u.uMix, mix); gl.uniform1f(u.uRatio, ratio); gl.uniform1f(u.uWords, spelling ? 1 : 0);
    gl.uniform3fv(u.uTintA, tintA);
    gl.drawArrays(gl.POINTS, 0, count + (still.matches ? 0 : LOOSE));
    after(canvas);
  };
  const load = (source) => {
    [a, b] = [b, a];
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, b.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    b.w = source.naturalWidth || source.width; b.h = source.naturalHeight || source.height;
  };
  const settle = () => {
    if (!still.matches) return;
    size();
    if (count === 0) return;
    if (pending) { load(pending); pending = null; }
    mix = 1; reveal = want;
    for (let i = 0; i < count; i++) landed[i] = order[i] <= reveal ? 1 : 0;
    draw();
  };
  const move = (event) => { const box = canvas.getBoundingClientRect(); pointer.x = event.clientX - box.left; pointer.y = event.clientY - box.top; if (seen.x < 0) Object.assign(seen, pointer); };
  const leave = () => { pointer.x = pointer.y = seen.x = seen.y = -999; };
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerleave', leave);
  const stop = ticker((dt) => {
    if (still.matches || canvas.clientWidth === 0) return;
    size();
    time += dt; mix = Math.min(1, mix + dt * 0.8);
    seen.x += (pointer.x - seen.x) * 0.25; seen.y += (pointer.y - seen.y) * 0.25;
    // Words let go before the next ones gather.
    if (pending && !any) { load(pending); pending = null; mix = 1; reveal = 0; }
    const aim = pending ? 0 : want;
    reveal += Math.sign(aim - reveal) * Math.min(Math.abs(aim - reveal), dt * (pending ? 4 : rate));
    any = false;
    for (let i = 0; i < count; i++) {
      const on = !pending && order[i] <= reveal;
      landed[i] = on ? Math.min(1, landed[i] + dt / (0.8 + speed[i] * 0.9)) : Math.max(0, landed[i] - dt / (0.3 + speed[i] * 0.4));
      if (landed[i] > 0) any = true;
    }
    draw();
  });
  const watcher = new ResizeObserver(settle);
  watcher.observe(canvas);
  return {
    /** The next picture takes over from this one, particle by particle. */
    picture(source) { if (spelling) { spelling = false; plan(); } load(source); mix = 0; settle(); },
    /** Words on a dark canvas: the last ones scatter, then these gather. */
    say(source) { if (!spelling) { spelling = true; plan(); } pending = source; want = 1; rate = 1.1; settle(); },
    to(value, pace = 0.3) { want = value; rate = pace; settle(); },
    stop() { stop(); watcher.disconnect(); canvas.removeEventListener('pointermove', move); canvas.removeEventListener('pointerleave', leave); gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

/* ------------------------------------------------------------------- vanish */
const ASH_VERT = `
uniform vec2 uRes, uOrigin, uSize, uFrom; uniform float uCell, uGone, uTime, uRatio; uniform int uCols;
out vec2 vUv; out float vT;
void main() {
  vec2 g = vec2(gl_VertexID % uCols, gl_VertexID / uCols), home = (g + 0.5) * uCell;
  float h = hash(g + 1.7), r = hash(g.yx + 4.1);
  // It starts under the finger and spreads.
  float turn_ = clamp(length(home - uFrom * uSize) / length(uSize) * 0.74 + noise(g * 0.08) * 0.2 + h * 0.06, 0.0, 1.0);
  float t = clamp((uGone * 1.55 - turn_) / 0.55, 0.0, 1.0), e = t * t;
  float turn = noise(home * 0.013 / uRatio + uTime * 0.35) * 12.6;
  vec2 pos = uOrigin + home + (vec2(cos(turn), sin(turn)) * e * (16.0 + 34.0 * r) + vec2(0.3 + 0.3 * r, -1.0) * e * t * (45.0 + 95.0 * h)) * uRatio;
  gl_PointSize = t == 0.0 ? uCell : uCell * mix(1.15, 0.35, t);
  vT = t; vUv = home / uSize;
  gl_Position = vec4(pos / uRes * vec2(2.0, -2.0) + vec2(-1.0, 1.0), 0.0, 1.0);
}`;
const ASH_FRAG = `
in vec2 vUv; in float vT; uniform vec2 uSize; uniform float uCell; uniform sampler2D uPicture; out vec4 o;
void main() {
  vec2 at = gl_PointCoord - 0.5, uv = vUv + at * uCell / uSize;
  if (uv.x > 1.0 || uv.y > 1.0) discard;
  vec4 c = texture(uPicture, uv);
  float a = c.a * mix(1.0, 1.0 - smoothstep(0.3, 0.5, length(at)), smoothstep(0.0, 0.1, vT)) * (1.0 - smoothstep(0.66, 1.0, vT));
  // Lit as they let go, so a dark picture is seen to break up too.
  float lit = sin(min(1.0, vT * 1.3) * 3.14159);
  o = vec4((c.rgb * (1.0 + 0.5 * lit) + vec3(0.2, 0.19, 0.24) * lit) * a, a);
}`;
/**
 * Turns the picture of something into particles and lets them blow away.
 * place: where it sits on the canvas, in CSS pixels. gone: 0 whole, 1 nothing left,
 * so it can be run backwards. Null when this machine cannot draw it.
 */
function vanish(canvas, picture, place, from) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true });
  const ash = gl && shaders(gl, ASH_VERT, ASH_FRAG);
  if (!ash) return null;
  const ratio = canvas.width / canvas.clientWidth, cell = Math.max(2, Math.round(2.4 * ratio)), started = performance.now();
  const cols = Math.ceil(picture.width / cell), count = cols * Math.ceil(picture.height / cell);
  surface(gl);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.useProgram(ash.p);
  gl.uniform2f(ash.u.uRes, canvas.width, canvas.height);
  gl.uniform2f(ash.u.uOrigin, Math.round(place.x * ratio), Math.round(place.y * ratio));
  gl.uniform2f(ash.u.uSize, picture.width, picture.height);
  gl.uniform2f(ash.u.uFrom, from.x, from.y);
  gl.uniform1f(ash.u.uCell, cell); gl.uniform1f(ash.u.uRatio, ratio); gl.uniform1i(ash.u.uCols, cols);
  return {
    draw(gone) {
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(ash.u.uGone, gone); gl.uniform1f(ash.u.uTime, (performance.now() - started) / 1000);
      gl.drawArrays(gl.POINTS, 0, count);
    },
    stop() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

/** Words, big enough to be read once they are drawn in characters or particles. */
function words(text, ratio, colours = ['#fff1dc', '#ffb454']) {
  const canvas = Object.assign(document.createElement('canvas'), { width: Math.round(900 * Math.sqrt(ratio)), height: Math.round(900 / Math.sqrt(ratio)) });
  const pen = canvas.getContext('2d');
  pen.fillStyle = '#05090a'; pen.fillRect(0, 0, canvas.width, canvas.height);
  const lines = text.split('\n');
  const font = (size) => { pen.font = `800 ${size}px InterDisplay, InterVariable, sans-serif`; };
  font(100);
  const widest = Math.max(...lines.map((each) => pen.measureText(each).width));
  const size = Math.min(canvas.height * 0.5, canvas.height * 0.8 / lines.length, 100 * canvas.width * 0.86 / widest);
  font(size);
  const paint = pen.createLinearGradient(0, canvas.height * 0.3, canvas.width, canvas.height * 0.7);
  paint.addColorStop(0, colours[0]); paint.addColorStop(1, colours[1]);
  pen.fillStyle = paint; pen.textAlign = 'center'; pen.textBaseline = 'middle';
  lines.forEach((each, i) => pen.fillText(each, canvas.width / 2, canvas.height / 2 + (i - (lines.length - 1) / 2) * size * 1.02));
  return canvas;
}

/* -------------------------------------------------------------------- light */
/** Copies a picture, a video or a canvas, very small, onto the glow behind the screen. */
function light(canvas) {
  canvas.width = 24; canvas.height = 24;
  const pen = canvas.getContext('2d');
  let last = 0;
  return (source) => {
    if (performance.now() - last < 110) return;
    last = performance.now();
    pen.globalAlpha = still.matches ? 1 : 0.22;
    try { pen.drawImage(source, 0, 0, 24, 24); } catch { /* not ready yet */ }
  };
}

/* -------------------------------------------------------------------- fluid */
/** The original. Null without WebGL2 or float textures. */
function fluid(canvas, palette, after = () => {}) {
const FLUID = {
  gl: null, canvas: null, raf: null, last: 0, acc: 0,
  programs: null, buffers: null, quad: null,
  emitters: [], colours: [], t: 0, running: false,
};
const SIM_RES = 128;
const DYE_RES = 256;
const FRAME_MS = 1000 / 32;
const TUNE = { dye: 0.12, velocity: 0.14, radius: 0.02, push: 620 };
const PRESSURE_DECAY = 0.8;
const PRESSURE_ITERATIONS = 14;
const CURL_STRENGTH = 22;

const VERT = `
precision highp float;
attribute vec2 aPosition;
varying vec2 vUv, vL, vR, vT, vB;
uniform vec2 texelSize;
void main () {
  vUv = aPosition * 0.5 + 0.5;
  vL = vUv - vec2(texelSize.x, 0.0);
  vR = vUv + vec2(texelSize.x, 0.0);
  vT = vUv + vec2(0.0, texelSize.y);
  vB = vUv - vec2(0.0, texelSize.y);
  gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAG = {
  copy: `
    precision mediump float; precision mediump sampler2D;
    varying highp vec2 vUv; uniform sampler2D uTexture; uniform float value;
    void main () { gl_FragColor = value * texture2D(uTexture, vUv); }`,

  splat: `
    precision highp float; precision highp sampler2D;
    varying vec2 vUv; uniform sampler2D uTarget;
    uniform float aspectRatio, radius; uniform vec2 point; uniform vec3 color;
    void main () {
      vec2 p = vUv - point.xy;
      p.x *= aspectRatio;
      vec3 splat = exp(-dot(p, p) / radius) * color;
      gl_FragColor = vec4(texture2D(uTarget, vUv).xyz + splat, 1.0);
    }`,

  advect: `
    precision highp float; precision highp sampler2D;
    varying vec2 vUv;
    uniform sampler2D uVelocity, uSource;
    uniform vec2 texelSize;
    uniform float dt, dissipation;
    void main () {
      vec2 coord = vUv - dt * texture2D(uVelocity, vUv).xy * texelSize;
      gl_FragColor = texture2D(uSource, coord) / (1.0 + dissipation * dt);
    }`,

  divergence: `
    precision mediump float; precision mediump sampler2D;
    varying highp vec2 vUv, vL, vR, vT, vB;
    uniform sampler2D uVelocity;
    void main () {
      float L = texture2D(uVelocity, vL).x;
      float R = texture2D(uVelocity, vR).x;
      float T = texture2D(uVelocity, vT).y;
      float B = texture2D(uVelocity, vB).y;
      vec2 C = texture2D(uVelocity, vUv).xy;
      // Reflect at the walls, so the box behaves like a container rather than
      // leaking velocity off the edge and slowly going flat.
      if (vL.x < 0.0) { L = -C.x; }
      if (vR.x > 1.0) { R = -C.x; }
      if (vT.y > 1.0) { T = -C.y; }
      if (vB.y < 0.0) { B = -C.y; }
      gl_FragColor = vec4(0.5 * (R - L + T - B), 0.0, 0.0, 1.0);
    }`,

  curl: `
    precision mediump float; precision mediump sampler2D;
    varying highp vec2 vUv, vL, vR, vT, vB;
    uniform sampler2D uVelocity;
    void main () {
      float L = texture2D(uVelocity, vL).y;
      float R = texture2D(uVelocity, vR).y;
      float T = texture2D(uVelocity, vT).x;
      float B = texture2D(uVelocity, vB).x;
      gl_FragColor = vec4(0.5 * ((R - L) - (T - B)), 0.0, 0.0, 1.0);
    }`,

  vorticity: `
    precision highp float; precision highp sampler2D;
    varying vec2 vUv, vL, vR, vT, vB;
    uniform sampler2D uVelocity, uCurl;
    uniform float curl, dt;
    void main () {
      float L = texture2D(uCurl, vL).x;
      float R = texture2D(uCurl, vR).x;
      float T = texture2D(uCurl, vT).x;
      float B = texture2D(uCurl, vB).x;
      float C = texture2D(uCurl, vUv).x;
      // The whole reason this pass exists: the solver's own numerical damping
      // eats small eddies, and without putting that rotation back the field
      // turns into slow blobs -- which is what it was replacing.
      vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
      force /= length(force) + 0.0001;
      force *= curl * C;
      force.y *= -1.0;
      vec2 vel = texture2D(uVelocity, vUv).xy + force * dt;
      gl_FragColor = vec4(clamp(vel, -1000.0, 1000.0), 0.0, 1.0);
    }`,

  pressure: `
    precision mediump float; precision mediump sampler2D;
    varying highp vec2 vUv, vL, vR, vT, vB;
    uniform sampler2D uPressure, uDivergence;
    void main () {
      float L = texture2D(uPressure, vL).x;
      float R = texture2D(uPressure, vR).x;
      float T = texture2D(uPressure, vT).x;
      float B = texture2D(uPressure, vB).x;
      float divergence = texture2D(uDivergence, vUv).x;
      gl_FragColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
    }`,

  gradient: `
    precision mediump float; precision mediump sampler2D;
    varying highp vec2 vUv, vL, vR, vT, vB;
    uniform sampler2D uPressure, uVelocity;
    void main () {
      float L = texture2D(uPressure, vL).x;
      float R = texture2D(uPressure, vR).x;
      float T = texture2D(uPressure, vT).x;
      float B = texture2D(uPressure, vB).x;
      vec2 velocity = texture2D(uVelocity, vUv).xy - vec2(R - L, T - B);
      gl_FragColor = vec4(velocity, 0.0, 1.0);
    }`,

  display: `
    precision highp float; precision highp sampler2D;
    varying vec2 vUv; uniform sampler2D uTexture;
    void main () {
      vec3 c = texture2D(uTexture, vUv).rgb;
      // Rolled off rather than clamped: three overlapping emitters reach well
      // past 1.0 where they meet, and a hard clip turns every crossing into a
      // flat white patch with a visible edge.
      c = c / (c + vec3(0.72));
      gl_FragColor = vec4(c, 1.0);
    }`,
};

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader) || 'shader failed');
  }
  return shader;
}

function program(gl, fragSource) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VERT));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fragSource));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) || 'link failed');
  }
  const uniforms = {};
  const count = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const name = gl.getActiveUniform(p, i).name;
    uniforms[name] = gl.getUniformLocation(p, name);
  }
  return { p, uniforms };
}

function makeFbo(gl, w, h, internal, format, type, filter) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, null);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  gl.viewport(0, 0, w, h);
  gl.clear(gl.COLOR_BUFFER_BIT);

  return {
    texture, fbo, width: w, height: h,
    texelSizeX: 1 / w, texelSizeY: 1 / h,
    attach(id) { gl.activeTexture(gl.TEXTURE0 + id); gl.bindTexture(gl.TEXTURE_2D, texture); return id; },
  };
}

function makeDouble(gl, w, h, internal, format, type, filter) {
  let a = makeFbo(gl, w, h, internal, format, type, filter);
  let b = makeFbo(gl, w, h, internal, format, type, filter);
  return {
    width: w, height: h, texelSizeX: 1 / w, texelSizeY: 1 / h,
    get read() { return a; }, get write() { return b; },
    swap() { const t = a; a = b; b = t; },
  };
}

function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Builds the solver. Returns false when this machine cannot run it. */
function fluidInit(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, depth: false, stencil: false, antialias: false, preserveDrawingBuffer: false,
  });
  if (gl === null) return false;
  // Half-float render targets are the whole technique; without them the
  // velocity field quantises to 8 bits and the flow stairsteps.
  if (gl.getExtension('EXT_color_buffer_float') === null) return false;

  let programs;
  try {
    programs = {
      copy: program(gl, FRAG.copy),
      splat: program(gl, FRAG.splat),
      advect: program(gl, FRAG.advect),
      divergence: program(gl, FRAG.divergence),
      curl: program(gl, FRAG.curl),
      vorticity: program(gl, FRAG.vorticity),
      pressure: program(gl, FRAG.pressure),
      gradient: program(gl, FRAG.gradient),
      display: program(gl, FRAG.display),
    };
  } catch {
    return false;
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, -1, 1, 1, 1, 1, -1]), gl.STATIC_DRAW);
  const elements = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(0);

  const half = gl.HALF_FLOAT;
  FLUID.gl = gl;
  FLUID.canvas = canvas;
  FLUID.programs = programs;
  FLUID.buffers = {
    dye: makeDouble(gl, DYE_RES, DYE_RES, gl.RGBA16F, gl.RGBA, half, gl.LINEAR),
    velocity: makeDouble(gl, SIM_RES, SIM_RES, gl.RG16F, gl.RG, half, gl.LINEAR),
    divergence: makeFbo(gl, SIM_RES, SIM_RES, gl.R16F, gl.RED, half, gl.NEAREST),
    curl: makeFbo(gl, SIM_RES, SIM_RES, gl.R16F, gl.RED, half, gl.NEAREST),
    pressure: makeDouble(gl, SIM_RES, SIM_RES, gl.R16F, gl.RED, half, gl.NEAREST),
  };
  return true;
}

function blit(target) {
  const gl = FLUID.gl;
  if (target === null) {
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  } else {
    gl.viewport(0, 0, target.width, target.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  }
  gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
}

function splat(x, y, dx, dy, colour) {
  const gl = FLUID.gl;
  const { splat: prog } = FLUID.programs;
  const { velocity, dye } = FLUID.buffers;

  gl.useProgram(prog.p);
  gl.uniform1i(prog.uniforms.uTarget, velocity.read.attach(0));
  gl.uniform1f(prog.uniforms.aspectRatio, 1);
  gl.uniform2f(prog.uniforms.point, x, y);
  gl.uniform3f(prog.uniforms.color, dx, dy, 0);
  gl.uniform1f(prog.uniforms.radius, TUNE.radius);
  blit(velocity.write);
  velocity.swap();

  gl.uniform1i(prog.uniforms.uTarget, dye.read.attach(0));
  gl.uniform3f(prog.uniforms.color, colour[0], colour[1], colour[2]);
  blit(dye.write);
  dye.swap();
}

function fluidStep(dt) {
  const gl = FLUID.gl;
  const P = FLUID.programs;
  const B = FLUID.buffers;
  gl.disable(gl.BLEND);

  gl.useProgram(P.curl.p);
  gl.uniform2f(P.curl.uniforms.texelSize, B.velocity.texelSizeX, B.velocity.texelSizeY);
  gl.uniform1i(P.curl.uniforms.uVelocity, B.velocity.read.attach(0));
  blit(B.curl);

  gl.useProgram(P.vorticity.p);
  gl.uniform2f(P.vorticity.uniforms.texelSize, B.velocity.texelSizeX, B.velocity.texelSizeY);
  gl.uniform1i(P.vorticity.uniforms.uVelocity, B.velocity.read.attach(0));
  gl.uniform1i(P.vorticity.uniforms.uCurl, B.curl.attach(1));
  gl.uniform1f(P.vorticity.uniforms.curl, CURL_STRENGTH);
  gl.uniform1f(P.vorticity.uniforms.dt, dt);
  blit(B.velocity.write);
  B.velocity.swap();

  gl.useProgram(P.divergence.p);
  gl.uniform2f(P.divergence.uniforms.texelSize, B.velocity.texelSizeX, B.velocity.texelSizeY);
  gl.uniform1i(P.divergence.uniforms.uVelocity, B.velocity.read.attach(0));
  blit(B.divergence);

  // The previous frame's pressure, faded. Starting from zero every frame throws
  // away a good guess and makes the same number of iterations converge worse.
  gl.useProgram(P.copy.p);
  gl.uniform1i(P.copy.uniforms.uTexture, B.pressure.read.attach(0));
  gl.uniform1f(P.copy.uniforms.value, PRESSURE_DECAY);
  blit(B.pressure.write);
  B.pressure.swap();

  gl.useProgram(P.pressure.p);
  gl.uniform2f(P.pressure.uniforms.texelSize, B.velocity.texelSizeX, B.velocity.texelSizeY);
  gl.uniform1i(P.pressure.uniforms.uDivergence, B.divergence.attach(0));
  for (let i = 0; i < PRESSURE_ITERATIONS; i++) {
    gl.uniform1i(P.pressure.uniforms.uPressure, B.pressure.read.attach(1));
    blit(B.pressure.write);
    B.pressure.swap();
  }

  gl.useProgram(P.gradient.p);
  gl.uniform2f(P.gradient.uniforms.texelSize, B.velocity.texelSizeX, B.velocity.texelSizeY);
  gl.uniform1i(P.gradient.uniforms.uPressure, B.pressure.read.attach(0));
  gl.uniform1i(P.gradient.uniforms.uVelocity, B.velocity.read.attach(1));
  blit(B.velocity.write);
  B.velocity.swap();

  gl.useProgram(P.advect.p);
  gl.uniform2f(P.advect.uniforms.texelSize, B.velocity.texelSizeX, B.velocity.texelSizeY);
  gl.uniform1i(P.advect.uniforms.uVelocity, B.velocity.read.attach(0));
  gl.uniform1i(P.advect.uniforms.uSource, B.velocity.read.attach(0));
  gl.uniform1f(P.advect.uniforms.dt, dt);
  gl.uniform1f(P.advect.uniforms.dissipation, TUNE.velocity);
  blit(B.velocity.write);
  B.velocity.swap();

  gl.uniform1i(P.advect.uniforms.uVelocity, B.velocity.read.attach(0));
  gl.uniform1i(P.advect.uniforms.uSource, B.dye.read.attach(1));
  gl.uniform1f(P.advect.uniforms.dissipation, TUNE.dye);
  blit(B.dye.write);
  B.dye.swap();

  gl.useProgram(P.display.p);
  gl.uniform1i(P.display.uniforms.uTexture, B.dye.read.attach(0));
  blit(null);
}

/**
 * Where the stirring comes from.
 *
 * The demo needs a cursor; this has three emitters on slow Lissajous paths
 * with unequal, non-harmonic periods, so they never return to the same
 * arrangement. Velocity is injected along each one's direction of travel --
 * which is what a dragged cursor does, and why the result curls rather than
 * just glowing.
 */
function fluidStir(dt) {
  FLUID.t += dt;
  const t = FLUID.t;
  for (let i = 0; i < FLUID.emitters.length; i++) {
    const e = FLUID.emitters[i];
    const x = e.cx + e.r * Math.sin(t * e.ax + e.px);
    const y = e.cy + e.r * Math.cos(t * e.ay + e.py);
    const dx = (x - e.x) * TUNE.push;
    const dy = (y - e.y) * TUNE.push;
    e.x = x;
    e.y = y;
    splat(x, y, dx, dy, FLUID.colours[i]);
  }
}

function fluidFrame(now) {
  if (!FLUID.running) return;
  FLUID.raf = requestAnimationFrame(fluidFrame);

  /**
   * Time is accumulated, not gated on.
   *
   * The obvious limiter -- return early while the gap is under the frame
   * budget, and leave `last` alone -- is wrong twice. It compares floats, so
   * at 60Hz the two-frame gap lands a hair under a 33.333ms budget and it
   * waits a third frame: measured 21fps, not 30. And because the step then
   * clamps dt while the real gap keeps growing, simulated time falls behind
   * the clock -- 1.39s of fluid for 2s of wall clock, a field running 31% slow
   * for no stated reason.
   *
   * Accumulating instead makes each step worth exactly the time that passed,
   * so the field runs at the same speed on a 60Hz panel and a 144Hz one and
   * the cap only decides how often it is redrawn.
   */
  FLUID.acc += now - FLUID.last;
  FLUID.last = now;
  if (FLUID.acc < FRAME_MS) return;

  // Clamped so a backgrounded tab returning after a minute advances one step,
  // not a minute's worth in a single frame.
  const dt = Math.min(FLUID.acc / 1000, 0.05);
  FLUID.acc = 0;
  fluidStir(dt);
  fluidStep(dt);
  after(canvas);
}

if (still.matches || !fluidInit(canvas)) return null;
// Dye builds up to about seventy times one frame's worth, so each frame adds very little.
FLUID.colours = palette.map((hex) => hexToRgb(hex).map((c) => c * 0.025));
// Three separate territories, so the whole frame fills.
FLUID.emitters = [
  { x: 0.30, y: 0.72, cx: 0.30, cy: 0.72, r: 0.22, ax: 0.113, ay: 0.077, px: 0.0, py: 1.3 },
  { x: 0.70, y: 0.46, cx: 0.70, cy: 0.46, r: 0.24, ax: 0.071, ay: 0.131, px: 2.1, py: 0.4 },
  { x: 0.46, y: 0.24, cx: 0.46, cy: 0.24, r: 0.20, ax: 0.091, ay: 0.059, px: 4.2, py: 3.1 },
];
FLUID.last = performance.now();
FLUID.running = true;
FLUID.raf = requestAnimationFrame(fluidFrame);
return {
  stop() {
    FLUID.running = false;
    cancelAnimationFrame(FLUID.raf);
    FLUID.gl.getExtension('WEBGL_lose_context')?.loseContext();
  },
};
}

return { glyphs, particles, vanish, fluid, light, words, still };
})();
