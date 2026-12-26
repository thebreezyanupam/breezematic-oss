# Videos made of shots

A video made of shots keeps every shot as its own finished piece. Changing one shot makes that piece again and joins
the rest untouched, so an edit to a long video takes seconds instead of a full render.

The editor and the command line work on the same video. A clip put in from the command line appears in an editor that
is already open.

## Change one shot

```
pnpm cli shots list <video>
pnpm cli shots show <video> <shot>
pnpm cli shots put <video> <shot> <clip or picture> --note "slower turn of the head"
```

`<shot>` is its number, counted from 1. `show` says what is spoken there, how the shot was made, where its film is, and
how many frames it needs. `put` adds a new version, uses it, and joins the video again. Older versions stay, and can be
chosen again in the editor.

- Make the clip exactly as many frames as `show` says, at the same size and frame rate. A longer clip is cut. A shorter
  one holds its last frame. `--from <frame>` starts further into the clip.
- Leave captions and sound out of the clip. The editor adds both.
- Pass `--made "<how>"` when the way of making the shot changed: the scripts, the command, the folder. The next change
  starts from that note.
- The files in `work/<video>/` belong to the editor. Do not write to them by hand.

## Make a new video

Make the sound first, because its timing decides how long each shot is. Then make one clip for each shot, and describe
them in a file:

```json
{
  "title": "Why lighthouses changed the sea",
  "fps": 60,
  "width": 1920,
  "height": 1080,
  "audio": { "voice": "voice.wav", "music": "music.wav", "mix": "mix.wav" },
  "captions": [{ "text": "For a long time,", "startMs": 400, "endMs": 1500 }],
  "shots": [
    { "name": "The dark coast", "file": "shots/01.mp4", "made": "node scene.mjs 01, from this folder" },
    { "name": "The first lamp", "file": "shots/02.mp4" },
    { "name": "The map", "file": "map.png", "frames": 240 }
  ]
}
```

```
pnpm cli shots new <video> <file.json>
```

- `<video>` is a short name in lower case with dashes. The files are copied in, and the originals are left alone.
- Paths are read from the folder the file is in.
- One long clip can serve many shots: give each one the same `file`, with `from` (its first frame) and `frames`.
- `name` is what the person sees in the editor, so say what happens in the shot.
- `made` is how the shot was made. Write enough there for somebody new to make it again.
- Give `voice` and `music` apart, both at the levels they have in the finished video, so each can be made louder or
  quieter in the editor. `mix` is optional: the finished sound, used as it is until one of the two is moved.
- Captions belong in `captions`, not in the film. Captions drawn into the film cannot be changed in the editor.
- All the shots together should be as long as the sound.

`pnpm cli shots export <video>` joins the video again when something was changed without it. The result is
`out/<video>.mp4`.
