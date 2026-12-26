# BreezeMatic

[![CI](https://github.com/thebreezyanupam/breezematic-oss/actions/workflows/ci.yml/badge.svg)](https://github.com/thebreezyanupam/breezematic-oss/actions/workflows/ci.yml)

**A script in, a finished video out.** BreezeMatic turns a script into a reel, a short or a
long video: read aloud, timed to the word, illustrated, mixed and ready to post. It runs on
your own computer, it is free and open source, and nothing you make is uploaded unless you
publish it.

**Website:** https://breezematic-oss.vercel.app

| Dark Archive | Kinetic documentary | Whiteboard | Painted |
|---|---|---|---|
| ![Dark Archive](src/app/assets/look-archive.jpg) | ![Kinetic documentary](src/app/assets/look-documentary.jpg) | ![Whiteboard](src/app/assets/look-whiteboard.jpg) | ![Painted](src/app/assets/look-painted.jpg) |

## Start

You need [Node](https://nodejs.org) 22.5 or newer, [FFmpeg](https://ffmpeg.org) and Chrome or
Chromium.

```
corepack enable
pnpm install
pnpm cli app
```

Open http://localhost:4747/app, paste a script, pick a look and press **Create**. No account
or key is needed. **Settings, System** lists everything the app needs and says how to add what is
missing. `pnpm cli doctor` does the same in the terminal.

The first video takes longer, because the voice, the speech timing model and the picture
checker are downloaded once and then kept.

With Docker: `docker compose build`, then `docker compose up app`.

## What you can make

**Short** videos are vertical, 1080 × 1920. There are five looks:

| look | what it is |
|---|---|
| **Dark Archive** | photocopied case files and dark 3D sets in turn, huge words behind the subject, captions hung on strings |
| **Kinetic documentary** | fast cuts on the words, cut-outs, big numbers and archive pictures, made for reels |
| **Whiteboard** | handwriting and drawings |
| **Painted** | watercolour, painted live |
| **Illustrations** | a drawn scene for every line (needs a Cloudflare, Gemini or fal.ai key) |

More styles live in the **Store**. Add one from a GitHub link, or have Claude make one, and put
the ones you want on the home screen. Each added style is a folder of its own in
[`styles/`](styles/README.md), so a copy of this project can have new styles without any other
file changing.

Each look has its own **Style settings**: a background effect (gradient, clouds, fluid, aurora or
static) and its strength, captions, sound effects and their volume. A title on the video is optional.

**Long** videos are widescreen, with three looks: Cinematic, Storybook and Stick figure. Long
also makes sleep stories.

## The app

- **Create** takes your script, or writes one from an idea if you have added an AI key. Choose
  the look, voice, background music and caption size. While a video is made you see the time
  left, and its progress stays in the sidebar. When it is done, a short report says how long each
  step took. If the app is closed part way, it carries on
  with the video when you start it again.
- **Videos** holds everything you have made. Download a video, post it to YouTube or a Facebook
  Page, or open it in the **editor** to change it and make it again.
- **Store** has every style. Choose which are on the home screen, and add or delete your own.
- **Voices** plays every voice and holds the ones you have copied.
- **Settings** has your channels, keys, spending and the animation shown while a video is made.

### Copy a voice

On the **Voices** page, add a short recording and your videos can be read in that voice. It uses
[Chatterbox Turbo](https://github.com/resemble-ai/chatterbox) on your own computer, so it is free
and the recording is not uploaded. It reads English. Only copy a voice you have permission to use.

## Keys

Every key is optional. Paste one into **Settings**, under **Keys**, and the app works out which
company it belongs to.

| key | what it adds |
|---|---|
| **Gemini**, **Claude** or **OpenAI** | writes scripts from an idea and picks the pictures and film; any one is enough |
| **fal.ai** | pictures made for the video instead of found, about 2¢ for a short |
| **Cloudflare** | draws the Illustrations look, and fills in where the free archives have no picture |
| **Pexels**, **ElevenLabs**, **Freesound** | stock footage, more voices, more sound effects |

With more than one AI key, Gemini is asked first, then Claude, then OpenAI, and the next one
takes over if one fails. Set `LLM_PROVIDER` to choose which goes first. Picture checks use each
company's small, cheap model. **Settings** shows what has been spent, by the app's own estimate.

Keys are kept in `.local/keys.json` on your computer, which git ignores. `.env.example` lists
every setting.

## Where pictures and film come from

BreezeMatic searches Wikipedia, Wikimedia Commons, the Internet Archive, NASA, the Met and
Openverse. It uses only public domain and CC BY work, and writes the credits each video owes to
`work/<video>/credits.txt`. Include them when you publish.

- **With a Gemini, Claude or OpenAI key** (Kinetic documentary and Dark Archive), the model plans a search for
  each line, looks at what came back, and chooses the picture or clip that shows it.
- **Without one**, a small vision model on your computer (CLIP, about 150 MB) compares pictures
  with the script and drops those that do not show the subject.

Matching is good but not perfect. Concrete subjects (an animal, a place, a person, a machine)
work much better than abstract ones. Check the video before you post it, and swap any picture
you do not like in the editor.

## Videos made with Claude

Claude Code can make a whole video for you, or change one shot of it. Such a video is kept as separate finished shots, so
changing one takes seconds and the rest is not rendered again. Start from **Make one with Claude** on the Videos page, or
from **Ask Claude** on any shot in the editor. [docs/SHOTS.md](docs/SHOTS.md) has the commands.

Wikimedia allows very few requests from apps that do not say who they are, so finding pictures
can take a minute or two. Setting `CONTACT_URL` to a public page of yours raises that limit. The
address is sent to the archives.

## What it costs

| part | cost |
|---|---|
| Voice, copied voices, word timing, archive pictures, rendering | free, on your computer |
| Script or picture choices with an AI key | depends on the company and model |
| Pictures from fal.ai | about a third of a cent each |

`COST_CEILING_USD` (2¢ by default) sets the limit the app compares a video's spending with.

## How it works

| stage | what it does | built on |
|---|---|---|
| script | writes narration, or shapes a pasted script without changing a word | Gemini, Claude, OpenAI, or a local splitter |
| voice | reads it aloud | Kokoro, Chatterbox, Gemini TTS, ElevenLabs |
| align | pins every word to the moment it is said | whisper.cpp |
| plan | decides cuts, motion, emphasis and sound cues | `src/stages/plan.ts`, `src/stages/reelplan.ts` |
| pictures | finds, checks and cuts out pictures and clips | the archives above, CLIP, BiRefNet, Depth Anything V2 |
| render | draws the video at 30 fps | Remotion, React, three.js, p5.brush |
| mix | places effects and music under the voice, mastered to −14 LUFS | FFmpeg |
| publish | uploads with a description and credits | YouTube Data API, Facebook Pages |

Every stage reads and writes one JSON file, the beat sheet, defined in
[`src/schema.ts`](src/schema.ts). The app and the command line call the same stages.

```
src/
  app/            the local server and its pages
  stages/         the pipeline; pipeline.ts puts the stages together
  providers/      the AI, voice, picture and publishing services
  remotion/       what each look draws; reel/ is Kinetic documentary, archive/ is Dark Archive
  cli.ts          the command line
tests/            the test suite
```

[docs/REFERENCE.md](docs/REFERENCE.md) covers the command line, the beat sheet, type styles,
generated pictures, music, sound and optional accounts.

## Tests

```
pnpm test
pnpm typecheck
```

The tests run offline, with no keys and no models. They cover planning, the beat sheet, script
handling, picture matching, key handling, camera motion and the time-left estimate.
[CI](.github/workflows/ci.yml) runs both on every push and pull request.

Calls to Claude, OpenAI and fal.ai are tested with stand-in answers, not with live accounts.

## License

BreezeMatic is free software under the [GNU Affero General Public License v3.0](LICENSE), with an
[additional permission](LICENSE-EXCEPTION.md) for using it with Remotion. You can use, change and
share it. If you run a modified version as a service for other people, you have to offer them its
source too.

**Remotion is not open source.** BreezeMatic draws with [Remotion](https://www.remotion.dev), which
is free for individuals, non-profits and companies with up to three employees. Larger for-profit
companies need a [paid licence](https://www.remotion.dev/license).

Fonts, icons, models and other third-party material are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
