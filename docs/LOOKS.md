# Original, Sharp and Rich

A battle has three looks: "Look" in the options, and the key O where one fights alone (with friends O points at a place). `src/rendering/Look.ts` has one table with the strengths of each. Each strength is a number that every shader reads, so a look can change in the middle of a battle. **Original stays what it is, point for point.**

## Where it is made

| What | How | Where |
|---|---|---|
| Rounder and bevelled models | `original/Finer.ts` works them out of the plain model. They lie behind it in the common geometry, and `Troupe.dress` in `Stage.ts` chooses the triangles | worker |
| Larger pictures | the owner's set from `/own/sharp/`, or a small net makes them here (`enlarge/`). One goes to the card before each picture (`showLarger`) | worker |
| What the ground is made of, its grain | `ground/FinerGround.ts`, `ground/paintGrain.ts` | worker |
| Slabs, dunes and their shadows | `ground/Form.ts` paints them in about 55 strips, one before each picture. Then they rise softly | card |
| Shade where things stand close | `Overhead.ts`: all models once more from above, in their coarsest shape | card, each picture |
| Dust, haze, smoke | `Air.ts`, `battle/Puffs.ts`, `battle/Blasts.ts` | card |
| Glow | `Glow.ts`: the battlefield is drawn into a picture in memory, and goes onto the screen with its glow | card, each picture |

The first picture waits for none of it: it goes through `later()`. In the original look nobody asks for any of it.

A drawn map has no pictures that say what is sand and what is rock. Its shader takes that from `cover` (`natureOfDrawn`).

## When you change something

- **Unit tests do not see a broken shader.** `tools/sharp/check.mjs` asks every program of the page, and lays two looks beside each other.
- **Is Original still the same?** `OLD=http://localhost:A NEW=http://localhost:B node tools/play/alike.mjs base,chosen,cloaked usual,near,far` has to say 0.000 or 0.001. Scenes with chance in them differ: hold them against the old version beside itself.
- **Never read from the screen in the middle of a picture.** The glow did that once, and when the card was behind Chromium showed a black picture now and then. No picture that the page read back was black. Only `Page.startScreencast` showed it.
- **A tool that draws nothing** has to let single meshes be drawn all the same (`glance` in `tools/play/hold.mjs`): what is painted once would stay empty, and the ground be black.
- **Something new for each model** is a number in `OWN` (`Stage.ts`), not a material: all models of a shelf are one draw call each, and share one.

## What it costs

`node tools/play/card.mjs 1000 usual,far --points --look rich` counts. `--fine 1` and `--fine 0` are what `Quality.ts` takes away before it gives up pixels. M29, 1,000 units, 1600 by 900, one picture:

| | Original | Sharp | Rich | Rich, fine 1 | Rich, fine 0 |
|---|---|---|---|---|---|
| Draw calls | 187 | 226 | 236 | 235 | 188 |
| Triangles | 213k | 316k | 403k | 404k | 367k |
| Points painted | 9.1M | 12.3M | 12.9M | 12.4M | 9.7M |
| Looks at a texture | 25M | 58M | 66M | 56M | 36M |

`--fine -1` is the step after that: the form of the ground goes, and it costs as much as the original's again (`drawWith` in `Look.ts`, `hasForm` in `Quality.ts`). At the start of a battle a picture then looks 15.5 million times at a texture, the original 13.9 and Rich with fine 0 24; with 1,000 units 24, 21 and 31. Only when that is too slow fewer points are drawn. A card that is three times too slow goes there in one step.

One card was timed, an M4 Max at 1920 by 1080, at the start of a battle: 3.8, 5.2 and 6.9 ms. Counted for the same scene those are 22, 43 and 62 million looks at a texture. So a picture takes about 2.1 ms and 0.08 ms for each million, and with 1,000 units Rich would take 1.8 times as long as Original. That is worked out and not measured: `tools/play/measure.mjs 1000 --look rich` measures it on a machine with a card.
