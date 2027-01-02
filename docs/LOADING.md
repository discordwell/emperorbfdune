# From the press on "Start" to the first picture

What a battle needs comes as early as somebody knows which battle it will be, and nothing else comes before the first picture.

| When | What |
|---|---|
| the page opens | the worker of the rules reads its program, the texts of the rules come, the browser wakes the graphics card up |
| the battle is known (`src/core/Ahead.ts`) | the ground of its map is made, the models of the first base are made, the worker reads the map, the shaders are translated |
| "Start" | the battle is set up on both sides. What was expected lies ready; the rest is loaded now |
| the first picture | everybody who is to be seen stands there. Then come sound and music, the other models of all houses in the battle, blasts and worms (`src/utils/Later.ts`) |
| after it, and not in the original look | larger pictures, finer models and the form of the ground ([LOOKS.md](LOOKS.md)) |

Who knows the battle early calls `expectBattle`, or `expectSoon` in a list that somebody goes through: the address (`src/index.ts`), the title for whoever has fought a skirmish here before, the page of the skirmish, the room of friends, and the briefing of the campaign. To expect the wrong one costs some work and nothing else: only the last map is kept.

## When you change something

- **Something new is seen in the first picture.** `UnitRenderer.enterAll` has to wait for it. `loading.mjs` says `LATE` for units without a model.
- **A house begins with other units.** `typesAtStart` in `src/core/FreshGameSpawn.ts` is made from the same lists as the base itself.
- **A new shader.** Put its mesh into the scene when the battle is set up, also if nobody sees it yet: `SceneManager.translate` finds it there. What needs no battle can go into `src/rendering/translateAhead.ts`.
- **Something that the first picture does not show** goes through `later()`.
- **A mission** is shown after its first step, which sets its scene. A skirmish does not wait for that.

## How long it takes

```sh
PORT=8080 node tools/play/loading.mjs 5                          # by the address with nothing kept, once more, and from the menu
PORT=8080 node tools/play/loading.mjs 1 --timeline               # what page, worker and files do when
PORT=8080 node tools/play/loading.mjs 5 --line 20,40             # over a line of 20 Mbit/s, 40 ms there and back
PORT=8080,8081 node tools/play/loading.mjs 7                     # two versions in turns
PORT=8080 node tools/play/loading.mjs 5 --disc EMPEROR1.iso --ways again,menuAgain   # files from the player's own disc
```

Nothing is drawn there, so it says nothing about the graphics card.
