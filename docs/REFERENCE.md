# Reference

The command line and the details behind each stage. Start with the [README](../README.md).

## Commands

| command | purpose |
|---|---|
| `pnpm cli doctor` | binaries, directories, provider config, fixture health |
| `pnpm cli script --topic "<topic>" --variants 3` | generate narration drafts (needs a Gemini, Claude or OpenAI key) |
| `pnpm cli pronounce "<text>"` | show the spoken form the TTS stage will receive |
| `pnpm cli plan --topic "<topic>"` | assemble a beat sheet, validate it, print the beat table |
| `pnpm cli render --topic "<topic>"` | render the silent picture track to `work/<slug>/picture.mp4` |
| `pnpm cli stills --topic "<topic>"` | one still per template, for reviewing type without a full render |
| `pnpm cli mix --topic "<topic>"` | sound design and mastering, writes `out/<slug>.mp4` |
| `pnpm cli app` | the local UI at http://127.0.0.1:4747 |
| `pnpm cli validate <file>` | re-validate a hand-edited beat sheet |
| `pnpm cli cache stats` | cached entries per stage |
| `pnpm cli cache clear [namespace]` | drop cached stage output |

Useful flags: `--force` (ignore cache), `--strict` (exit non-zero on lint warnings),
`--no-table`, `--log-level debug`, `--check-files` (validate only).

`plan` also takes `--script-file <file>` with `--no-adapt`, and `--image-source stock|ai`
with `--images <n>`. See [Writing the script yourself](#writing-the-script-yourself) and
[Pictures](#pictures).

## The beat sheet is the contract

Every stage reads and writes one JSON object, defined in [`src/schema.ts`](../src/schema.ts).
No stage reaches into another stage's internals. Edit `work/<slug>/beatsheet.json` by
hand, run `pnpm cli validate` on it, and re-render — generation does not have to run again.
`render`, `stills` and `mix` read the sheet that is on disk; only `plan` writes one, and
`--force` is what asks for regeneration.

Validation is split in two on purpose:

- **Schema** (`parseBeatSheet`) — hard structural invariants. Ordering, non-overlap,
  unique beat ids, indices in range, everything inside `meta.durationMs`. These fail.
- **Lint** (`lintBeatSheet`) — the style contract. Beat length 1.5–3s, boundaries snapped
  to the music grid within ±120ms, no repeated template or motion back to back, a
  high-contrast template at least every 4 beats, hook under 12 words and inside 2s,
  blur inside the range for the imagery mode, scrim 0.55–0.70, a whoosh on every cut,
  SFX 12–18 dB under narration.
  These warn, so a deliberate hand edit is never blocked. `--strict` turns them fatal.

## Display text vs spoken text

The script carries two forms of every line. `script.fullText` is what appears on screen —
`$4.2b`, `90%`, `2019`. `script.spokenText` is what goes to TTS — "four point two billion
dollars", "ninety percent", "twenty nineteen". `script.pronunciation` records every
rewrite so later stages can map between the two domains.

This matters because `words[]` are whisper timings over the *spoken* audio, while
`beats[].lines[].text` is *display* text. A stat-slam beat shows `$4.2b`, not five words
of spelled-out number.

```
pnpm cli pronounce 'Netflix spent $4.2b in 2019, up 42%'
```

## Writing the script yourself

In the app, or with `--script-file` on the CLI, narration can be supplied instead
of generated. Paste it however you have it — prose is fine.

```
pnpm cli plan --topic "why short passwords fail" --script-file draft.txt
```

What arrives is prose; what the pipeline needs is beats. A preparation pass
(`src/stages/adapt.ts`) does that shaping, and only that shaping:

- **Nothing is reworded.** Every candidate is checked against the original before it is
  accepted — the words that come out have to be a *subsequence* of the words that went in.
  A model that improves the writing fails that check and is thrown away in favour of the
  local splitter, which breaks at sentence ends, then clauses, then conjunctions.
- **Only length costs words.** Narration runs at about 2.75 words a second, so anything
  past `PLAN.pastedMaxWords` (151) cannot fit under a minute. Whole sentences go, taken
  from the middle, opening and ending kept. The log says so; it is never silent.
- **One emphasis word per beat** is marked `*like this*`, the same hint `*word*` has always
  been. Marks you write yourself survive.

The app keeps every word, however long the script is. On the command line, `--no-adapt`
turns the pass off and takes the lines exactly as written.

Without an AI key the local splitter does the job alone, so this is still the way to
run the pipeline with no key at all. Everything downstream is unchanged: the same
pronunciation pass — `2019` still becomes "twenty nineteen" for TTS while the screen keeps
the digits — then voice, alignment, planning and lint.

## Accounts and history

Optional, and off until you configure it. By default everything — projects, voices,
preferences, connected channels — lives on your computer and there is nothing to sign in
to. Preferences and project history go into a local database, `.local/breezematic.db`: a
single SQLite file that Node reads and writes itself, so there is no database to install
or run. Each project's beat sheet is kept there, so a video whose work folder you deleted
can still be re-rendered from the Library. To sign in and sync between computers, bring your own free Supabase project and paste
its URL and publishable key into **Settings**. Setup is five
minutes and written out in [`supabase/README.md`](../supabase/README.md); the schema is
[`supabase/migrations/0001_init.sql`](../supabase/migrations/0001_init.sql).

**No video is ever uploaded.** What syncs is the account, your preferences (theme,
default background, default draft) and one row per project holding the beat sheet. That
is deliberate: the beat sheet is the contract every stage reads, so it is all another
machine needs to re-render the same video. The MP4 stays where it was made.

The library shows both sides of that at once — files on this machine, then a section for
projects your account has that this device does not. Those pull the beat sheet down and
render locally.

`supabase-js` runs in the local server rather than the page. The page has no build step,
so keeping the client on the server side means no bundler and no new browser dependency;
the session is stored in `.cache/supabase-session.json` (gitignored, mode 600) so you
stay signed in across restarts. Row level security means the `anon` key is
safe — it is designed to be public. The `service_role` key is never used.

## Backgrounds

`meta.effect` picks the field behind the type: `gradient`, `clouds`, `fluid` or `aurora`.
Each is a fullscreen fragment shader on one three.js quad, coloured from the beat's
palette in `PALETTES`, then blurred, desaturated and scrimmed by the same treatment the
type sits on.

```
pnpm cli plan --topic "why do humans lie" --effect clouds
```

Every field is a pure function of `(uv, time, seed)`. That is not a stylistic choice:
Remotion renders frames in parallel across several browser tabs and gives each tab an
arbitrary range, so a stateful simulation — the ping-pong buffers a real fluid solver
needs — would draw a different picture depending on which tab happened to get the frame.
`fluid` iterates a noise field through its own gradient instead, which is
indistinguishable at this blur level and reproducible.

Rendering these needs a real WebGL context, so `render` and `stills` run under Chrome
for Testing rather than the headless shell. Chrome now refuses its software WebGL
fallback unless launched with `--enable-unsafe-swiftshader`, which Remotion 4 only
passes behind a v5 flag; under the headless shell every field comes out black. The first
render downloads Chrome for Testing (~183 MB) into the Remotion cache.

## Type styles

`meta.style` sets how the type is drawn. Only Inter is bundled, so the
difference between these comes from weight, casing, tracking, line spacing and
how the emphasis word is marked — not from swapping families.

| style | look | emphasis marked by |
|---|---|---|
| `editorial` | mixed weights, sentence case, rules (default) | weight jump |
| `brutalist` | all caps, heavy, very tight | weight jump |
| `whisper` | light, lowercase, wide tracking, airy | accent colour |
| `highlight` | marker-pen block behind the key word | filled block |
| `outline` | all caps, hollow key word | stroke |

```
pnpm cli plan --topic "why do humans lie" --style highlight
```

Every token in `STYLES` is read by the fitter as well as the renderer, and that
is not incidental. The fitter measures each line to decide the type size, so if
it measured with the wrong casing or tracking the text would run off the frame —
uppercase is markedly wider than lowercase. For the same reason a highlighted
word claims its full font box rather than its glyph extents (an inline
background paints the box, and spacing it by the glyphs let the block ride up
and hide the line above), and an outline stroke is added on all four sides
(it straddles the glyph edge, so half of it reaches past the ink).

## Pictures

Two decisions, kept apart: **where the picture comes from** (`meta.imageSource`) and
**how hard it reads** behind the type (`meta.imagery`).

| source | what you get | cost |
|--------|--------------|------|
| `stock` | openly licensed pictures from free archives, matched to the script | free |
| `ai` | FLUX.1 [schnell], prompted from the script itself | ~$0.003 an image |

```
pnpm cli plan --topic "why airplane windows are round" --image-source ai --images 6
```

### Generated pictures

`FLUX_API_KEY` turns them on; without it the app greys the option out and the CLI stops
before it has spent a minute on narration for a video that would come out blank.

Prompts are written from the script, not the topic. The writer is shown the whole
narration for context and then the beats cut into as many consecutive sections as there
are images, and it answers with two things: a **look** — one descriptive sentence fixing
the palette, light and period every image shares — and one prompt per section. Each
prompt has to depict what *its own section* says: if the line names a thing, a place, a
trade or a year, the photograph shows that thing, in that place, in that period. The
prompt that comes back is `scene + look + rules`, in that order, because the model weights
the front of a prompt most. One image then covers a run of consecutive beats, so the
picture turns over with the argument rather than with every cut.

The rules at the end — no text, no signage, no watermark, vertical framing — are appended
by us rather than asked for, so a prompt that drifts cannot drop them. Two failure modes
are guarded explicitly: prompts may not describe the calm middle of the frame as being
"for text" (every word in a prompt gets rendered, including that one), and a look the
writer has already worked into a prompt is not appended a second time.

**If the pictures are not accurate enough, the model is the lever.** `fal-ai/flux/schnell`
is distilled for four steps and priced accordingly; `fal-ai/flux/dev` renders the same
prompt far more faithfully at about ten times the cost. Set `FLUX_MODEL`, and set
`FLUX_USD_PER_IMAGE` with it or the ledger understates every video. `FLUX_STEPS` follows
the model when left unset — 4 for schnell, 28 for anything else, since a non-distilled
model at four steps is mud.

Images are requested at `FLUX_WIDTH`×`FLUX_HEIGHT`, 864×1536 by default. That is exactly
9:16 and about 1.3MP. Asking for the full 1080×1920 is 2.1MP, past what Flux was trained
on, and is where doubled horizons and third arms come from — the picture is blurred and
scrimmed behind type anyway.

**Six images, not sixteen.** At $0.003 each, one picture per beat is $0.03–0.05 and blows
`COST_CEILING_USD` on its own. `FLUX_IMAGES` defaults to 6 (~$0.018) and the app shows the
running cost next to the field. Raise both together if you want one per beat.

Generated files land in `public/images/` as `ai-<hash>.jpg`, keyed on prompt, seed, model
and size, so the same sheet re-renders without paying again. There is no licence to
satisfy, but `work/<slug>/credits.txt` still lists every prompt — it is the only record of
what is on screen.

### How hard the picture reads

`meta.imagery` decides how hard a photograph reads behind the type:

| mode | what you get |
|------|--------------|
| `off` | procedural field only, as before |
| `blend` | photo as texture, the shader dissolving into it (default) |
| `photo` | photo leads, the shader only tints it |

```
pnpm cli plan --topic "why airplane windows are round" --imagery blend
```

### Found pictures

Only **public domain and CC BY** are used. Share-alike is excluded because it would make the
finished video share-alike too, and non-commercial and no-derivatives rule the use out.
Attribution is written to `work/<slug>/credits.txt` on every plan.

Photographs are blurred far less than procedural fields (`TREATMENT.imageBlurScale`),
because a blur tuned for a gradient turns a picture into a smear.

Fetched files land in `public/images/` and `public/videos/` (gitignored).

## Music

Drop audio files in `assets/music/` and they are picked up — nothing else to
configure, and no key.

```
pnpm cli plan --topic "why do humans lie" --music ambient-pad.wav
pnpm cli plan --topic "why do humans lie" --music calm
pnpm cli plan --topic "why do humans lie" --music none
```

With no `--music` the track is chosen by the seed, so a topic always gets the
same bed. Long tracks do not open the way a 40 second short wants them to, so
the start point is picked inside the track — deterministically, skipping the
first few seconds, and always leaving the whole video's worth of audio ahead.

`calm`, `upbeat` and `tense` are built in and written to the length of the video. With an
empty `assets/music/` and no choice, a quiet bed is generated from the seed.

Where to find tracks: [Pixabay Music](https://pixabay.com/music/),
[Free Music Archive](https://freemusicarchive.org/), and the YouTube Audio
Library all offer free-to-use beds. Check the licence for your use.

## Sound

`mix` takes the silent picture and the beat sheet and produces the finished MP4. The
picture is the master clock — whole-frame rounding can leave it a few milliseconds off
`meta.durationMs`, so every stem is padded and cut to the picture's probed length.

Each stage is a separate FFmpeg pass writing a cached stem, so any one of them can be
listened to on its own:

1. **narration** — two-pass `loudnorm` to `-16` LUFS. Pass one measures the file, pass
   two applies a single linear gain rather than riding the level.
2. **music** — two-pass `loudnorm` to `-26` LUFS, looped and cut to length, then ducked
   under the narration with `sidechaincompress` (200ms attack, 400ms release).
3. **sfx** — one input per distinct sample, fanned out with `asplit`, each copy delayed
   to its cue time and set to its own gain.
4. **master** — the sum, two-pass `loudnorm` to `-14` LUFS with a `-1` dBTP ceiling and
   an `alimiter` behind it as a hard stop. The number the command prints is measured off
   the finished file, not the target it asked for.

The duck depth is a number, not a feel: `sidechaincompress` pulls `over * (1 - 1/ratio)`
dB once the key sits `over` dB above the threshold, so `AUDIO.duckDb` and
`AUDIO.duckOvershootDb` in [`src/config.ts`](../src/config.ts) determine the ratio.

### SFX samples

The beat sheet carries cues — `whoosh` on every cut, `impact`, `riser`, `click` — long
before there are samples to play them with. `mix` runs either way: cues with no sample
are reported and dropped, and the graph is built from whatever is present.

Drop files in `assets/sfx/`. A sample serves a cue when its filename starts with the cue
name, so `whoosh.wav`, `whoosh-01.wav` and `whoosh_soft.aiff` all answer to `whoosh`.
Files are sorted by name and a cue's `variant` picks among them modulo the count, so
adding a sample changes which variant plays but never makes the choice random. Anything
in the directory that matches no cue is listed as ignored.

## Determinism

Same beat sheet + same seed produces the same picture: all randomness goes through
`src/rng.ts` (seeded mulberry32, scoped per beat id), fonts are bundled rather than
fetched, and cache keys are content hashes of stage inputs.

Byte-identical output is only claimed for stages 5–8, inside Docker. Stages 1–3 are not
reproducible by nature — an LLM is not deterministic at any temperature, and TTS and ASR
drift across library and CPU versions. That is exactly why the beat sheet is the
checkpoint: freeze it once, re-render forever.

The planning half of that claim is checked on every push: see [Tests](../README.md#tests).
