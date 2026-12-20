# Styles

Every added style is one folder here, and the folder is the whole style. The app finds it by
itself: it is listed in the **Store**, and from there it can be put on the home screen. Nothing
else in the project has to change.

```
styles/
  neon-nights/
    style.json     required
    Look.tsx       optional, its own animation
    preview.mp4    optional, shown in the Store (vertical, a few seconds, no sound)
    preview.jpg    the first picture of preview.mp4, needed with it
```

The folder name is small letters, digits and dashes.

## style.json

```json
{
  "name": "Neon nights",
  "look": "documentary",
  "about": "Fast cuts over glowing colour",
  "author": "Your name",
  "license": "MIT",
  "music": "tense",
  "captionScale": 0.9,
  "options": { "effect": "fluid", "effectStrength": 60, "subtitles": "burned", "sfxAmount": "big" }
}
```

`look` is the look it is built on: `archive`, `documentary`, `whiteboard`, `painted` or
`storybook`. That look finds the pictures, times the words and makes the sounds. Only `name` and
`look` are required. `src/app/styles.ts` lists every setting and what it accepts.

## Look.tsx

Without it, the style is drawn by the look it is built on. With it, the style draws itself:

```tsx
import { AbsoluteFill } from 'remotion';
import type { PackLook } from '../../src/remotion/packs.js';

const Look: PackLook = ({ sheet, fontFamily }) => <AbsoluteFill style={{ fontFamily }}>...</AbsoluteFill>;
export default Look;
```

`sheet` holds the beats, the words with their times, and the pictures. Keep everything the style
needs in its folder. Run `pnpm typecheck` after a change, because a file that does not compile
stops every video.

## Sharing one

Push it to GitHub and give people the link to the folder, such as
`https://github.com/name/project/tree/main/styles/neon-nights`. **Add a style** in the Store takes
that link. It only brings `style.json`. A `Look.tsx` is a program, so the app never downloads one:
to use it, read it first and copy the folder here yourself.
