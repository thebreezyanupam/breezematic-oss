# Third-party notices

BreezeMatic's own code is licensed under the GNU AGPL v3 with an additional
permission for Remotion (see [LICENSE](LICENSE) and [LICENSE-EXCEPTION.md](LICENSE-EXCEPTION.md)).
This file lists what the repository contains or depends on that belongs to
someone else, and under what terms.

## Contained in this repository

| What | Where | Licence | Credit |
|---|---|---|---|
| Inter | `src/remotion/fonts/inter-*.woff2`, `web/font.woff2`, `web/display.woff2`, `src/app/assets/inter-display.woff2` | SIL OFL 1.1 | The Inter Project Authors — [licence](licenses/OFL-1.1-inter.txt) |
| Caveat | `src/remotion/fonts/caveat-*.woff2` | SIL OFL 1.1 | The Caveat Project Authors — [licence](licenses/OFL-1.1-caveat.txt) |
| Source Serif 4 | `src/remotion/fonts/source-serif-4-*.woff2` | SIL OFL 1.1 | Adobe — [licence](licenses/OFL-1.1-source-serif-4.txt) |
| IBM Plex Mono | `src/remotion/fonts/ibm-plex-mono-*.woff2` | SIL OFL 1.1 | IBM Corp. — [licence](licenses/OFL-1.1-ibm-plex-mono.txt) |
| Instrument Serif | `src/remotion/fonts/instrument-serif-*.woff2` | SIL OFL 1.1 | The Instrument Serif Project Authors — [licence](licenses/OFL-1.1-instrument-serif.txt) |
| JetBrains Mono | `src/remotion/fonts/jetbrains-mono-*.woff2` | SIL OFL 1.1 | The JetBrains Mono Project Authors — [licence](licenses/OFL-1.1-jetbrains-mono.txt) |
| Noto Sans Devanagari | `src/remotion/fonts/noto-sans-devanagari-*.woff2` | SIL OFL 1.1 | The Noto Project Authors — [licence](licenses/OFL-1.1-noto-sans-devanagari.txt) |
| War icons (silhouettes) | `src/remotion/war/icons.ts` | CC BY 3.0 (a few CC0) | game-icons.net — icons by Lorc, Delapouite and the other artists named on each icon in the file. https://game-icons.net |
| Website pictures | `web/app.jpg`, `src/web/app.jpg`, `web/look-*` | — | The app, and the sample videos from `src/app/assets`, credited below. |

## Used at run time (installed from npm or downloaded, not contained here)

| What | Licence | Note |
|---|---|---|
| **Remotion** (`remotion`, `@remotion/*`) | [Remotion License](https://www.remotion.dev/license) | **Not open source.** Free for individuals, non-profits and companies with up to 3 employees; larger for-profit companies need a [company licence](https://www.remotion.dev/license). Whoever runs BreezeMatic is the Remotion licensee. |
| p5.brush | MIT | Alejandro Campos Uribe — [licence](licenses/MIT-p5.brush.md) |
| React, zod, commander, fflate, three, @anthropic-ai/sdk, @supabase/supabase-js, onnxruntime-node, @remotion/rough-notation | MIT | |
| sharp, @google/genai, @huggingface/transformers, kokoro-js | Apache-2.0 | |
| lucide-static, d3-geo, topojson-client, world-atlas | ISC | |
| Kokoro-82M voice model | Apache-2.0 | downloaded on first use |
| Depth Anything V2 Small, BiRefNet lite | Apache-2.0 / MIT | downloaded on first use |
| RTMO-l pose model (OpenMMLab) | Apache-2.0 | downloaded on first use |
| CLIP ViT-B/32 picture matching model (OpenAI) | MIT | downloaded on first use |
| Chatterbox Turbo voice model (Resemble AI) | MIT | downloaded when a voice is first copied |
| "Btv1b10572088s phare de Cordouan retouche", Charles Mercereau, cropped and toned in `src/app/assets/long-cinematic.*` | public domain | https://commons.wikimedia.org/wiki/File:Btv1b10572088s_phare_de_Cordouan_retouche.jpg |
| "Edystone Winstanley lighthouse Smeaton 1813", Jaaziell Johnston and John Smeaton, cropped and toned in `src/app/assets/long-cinematic.*` | public domain | https://commons.wikimedia.org/wiki/File:Edystone_Winstanley_lighthouse_Smeaton_1813.jpg |
| "Vulpes vulpes ssp fulvus", Joanne Redwood, cropped in `src/app/assets/long-storybook.*` | CC0 | https://commons.wikimedia.org/wiki/File:Vulpes_vulpes_ssp_fulvus.jpg |
| "Common foxes in the snow", Wilhelm Kuhnert, cropped in `src/app/assets/long-storybook.mp4` | public domain | https://commons.wikimedia.org/wiki/File:Common_foxes_in_the_snow.jpg |
| Photos in `src/app/assets/look-cinema.*` and `look-explainer.*` | not recorded | the sources were not kept when these samples were made |
| "Boston 1919 molasses disaster - el train structure", unknown author, photocopied in `src/app/assets/look-archive.*` | public domain | https://commons.wikimedia.org/wiki/File:Boston_1919_molasses_disaster_-_el_train_structure.jpg |
| "Monotrilho de SP (2)", Governo de São Paulo, cut out and toned in `src/app/assets/look-archive.*` | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Monotrilho_de_SP_(2).jpg |
| "Forest Hills El 1910", unknown author, cut out and photocopied in `src/app/assets/look-archive.*` | public domain | https://commons.wikimedia.org/wiki/File:Forest_Hills_El_1910.jpg |
| "Boston Back Bay reflection", Robbie Shade, cropped and toned in `src/app/assets/look-archive.*` and `look-documentary.*` | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Boston_Back_Bay_reflection.jpg |
| Pictures in `src/app/assets/look-storybook.*` | — | drawn by AI for the video (FLUX.1 [schnell]) |
| Bee and flower drawings in `src/app/assets/look-painted.*` | CC BY 3.0 | game-icons.net |
| whisper.cpp | MIT | built on first use |
| game-icons.net (full set, painted mode) | CC BY 3.0 | downloaded on first use; each video's credits are written next to it |
| Natural Earth | public domain | via world-atlas |

## Content fetched for each video

Pictures, footage, music and sound effects that a video uses (Wikimedia
Commons, Pexels, Freesound and others) keep their own licences. BreezeMatic
writes the credits each video owes into `work/<slug>/`, and the description it
drafts for publishing includes them.
