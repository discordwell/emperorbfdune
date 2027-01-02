# The rules in a worker, a twin on the page

However long a step of the rules takes, the picture, the camera, the mouse and the side bar go on. The rules run in a worker (`src/twin/rules.worker.ts`) by a clock of their own. The page has a *twin* of the battle: the same `GameContext` with the same systems, which nobody steps. After each step the worker sends a packet, and the page fills the twin with it. So picture, side bar and mouse read `ctx` as if the rules ran on the page.

| Address | Where the rules run |
|---|---|
| nothing, or `?engine=worker` | in the worker, movement and combat in Rust |
| `?engine=page` | on the page, in Rust: for tools and tests that step a battle by hand (`window.game.step()`) |
| `?engine=old` | on the page, all in TypeScript |

The choice holds for the tab. `?slow=30` makes every step in the worker take at least 30 ms.

## When you change something

- **The page reads a field of the rules that it did not read before.** Name it in `src/twin/told.ts`, or in `columns.ts` if there is a number for each unit. `tools/play/twin.mjs` says what was forgotten.
- **The page changes something in the rules.** Orders go through `ctx.orders.give` as ever. Everything else is a deed (`letters.ts`, `DEEDS` in `rules.worker.ts`).
- **The rules ask something of the page**, as missions do. Pass it on in `src/twin/recorders.ts`. What nobody passes on is an error in the console.
- **Somebody changes `Commands.plans`.** He has to raise `Commands.version`: the plans are sent only then.
- **A listener reads a unit when something happens to it.** It sees the unit as it is at the end of the step. Who died in the step has his weapons until his death is told.

## A step is taken over after a picture

With 5,000 units the page needs several milliseconds for a step: packet, units, effects, radar, side bar. No picture waits for that. As soon as a picture is handed over (`Game.hasTime`, `afterPicture` in `src/utils/Later.ts`), or a packet arrives, three tasks follow each other, and the next picture may come between any two of them.

1. `TwinFeed.between` fills the twin with the step that the next picture will show. `PictureClock.soon` says which one that is. A step that somebody has asked for is taken over as well, before its time.
2. `game:tick` tells radar, side bar and sounds.
3. `SceneManager.between` writes what stands from step to step: rows of the units, clouds, lights.

If the next picture is quicker, it does itself what is missing. So nothing may rely on a step being taken over inside a picture, and `ctx` may be one step ahead of the last picture for some milliseconds.

`node tools/play/after.mjs 5000 usual --old ADDRESS --new ADDRESS` says what a step and its pictures take of the processor, for two versions in turns.

## A click

An order takes effect at the beginning of a step, and the record says in which. The step does not wait for its time then: with the letter `soon` the worker does the next one at once, but never more than one before its time (`begins` in `rules.worker.ts`). There are never more steps for it, they only come sooner. The page takes over a step that has carried out a person's orders as soon as its packet is there (`isAsked`), although the picture clock has not come to it, and the next picture shows it. Until it has, the share of the step that the picture gets (`alpha`) is below 0. Units go in a straight line from where they were seen last to where this step has them (`UnitRenderer.step`), and everything else goes on evenly, because it moves with the share. Whoever writes something new that moves between two steps has to bear a share from about -2 to 1.

With several people an order waits for its turn as before, and nobody sends `soon`. The page takes over the step of that turn at once all the same.

What needs no answer of the rules shows with the next picture: marks, rings, voices, buttons, and the plan of a building that was placed. That stays and fades while the scaffold rises.

## In a pause

The player gives orders while the battle stands still, and sees at once what comes of them. The worker carries them out in the beginning of the next step (`Game.beginAsked`) and sends a packet that says so (`hasBegun`). The rest of that step waits until the battle goes on. The picture runs on to the last step that is done, for a few hundredths of a second, and then stands still.

## Played together

With others the worker has no clock. The page has the line, the turns and the clock for all (`src/net/Battle.ts`, `docs/TOGETHER.md`), and hands each turn with its orders to the worker when it is due (`Game.given`, letter `turn`). The worker takes that step at once. Its packet says when it was due, so the picture goes evenly here too.

- **The number for the whole state** comes with the packet of its step (`Game.over` is the last step that has come), and is compared with the one of whoever leads.
- **A state for somebody else** has two halves like a save. The worker writes down the rules, the page adds what both may see (`Reader` in `GameState.ts`).
- **A state of somebody else** goes to the worker first (letter `replace`). It answers with everything as at a beginning, and the page fills the same twin anew (`TwinFeed.replace`). Steps of the old battle that are still on their way are thrown away, except for the words in them: both sides count those.
- **With many turns to make up for** the picture shows each step as it comes. At most 30 are on their way at a time.
- **Nobody looks at the page:** `Game.beat` goes on handing over turns and filling the twin.

## The parts of `src/twin`

| File | What it does |
|---|---|
| `packet.ts` | one step as one piece of memory: who came and went, numbers of all units, shots and sight, small state, events in their order |
| `columns.ts`, `told.ts` | what is in it |
| `codec.ts` | writes small state by the declarations of the save. An object stays the same object on the page: the picture knows worms and ships by themselves. Of one that has only simple values and is as it was, only its number is sent |
| `clock.ts` | which moment of the battle a picture shows: a step behind, and as much more as the steps come unevenly |
| `RulesWorker.ts`, `startTwin.ts`, `twin.ts` | the page's side: letters to and from the worker, starting, filling the twin in time, saving |
| `rules.worker.ts`, `recorders.ts`, `letters.ts` | the worker's side, its stand-ins for the picture, and what both write to each other |
| `compare.ts` | both sides of the same step, for tests |

## Saving

A save has two halves. The worker writes down the rules and packs them, the page adds camera, shroud, messages and the selection. A page that is closed cannot wait for the worker. So the worker writes everything down every 20 seconds, in a gap between two steps, and the page keeps that and all orders since then. When such a battle is loaded, the worker plays these orders up to the step at which the page was left.

## Is it still right?

```sh
node tools/battle/twin.mjs 5 0 7 ATP1M1FR          # both sides in Node: every number of every unit, every 125 steps
node tools/battle/twin.mjs --cost                  # what packing and reading take
PORT=8080 node tools/play/twin.mjs                 # the same in the page, and what it reads and is not told
PORT=8080 node tools/battle/same.mjs --browser     # the worker plays as Node does
PORT=8080 node tools/play/keeping.mjs              # saved, loaded, left, gone back to: still one game
PORT=8080 node tools/play/rhythm.mjs 30            # pictures and units go evenly with steps of 30 ms
PORT=8080 node tools/play/click.mjs                # from a click to the picture that shows it, beside the rules on the page
PORT=8080 node tools/play/lesson.mjs               # the whole lesson with mouse and keys
PORT=8080 node tools/together/repair.mjs           # two people, one battle spoilt: after the repair page and worker are still the same
PORT=8080 node tools/play/memory.mjs               # does the page's memory grow in a long battle? It names the lists that only get longer
```

In tests and in the console `inRules(({ ctx, ecs, game, events }, ...args) => ..., ...args)` runs a function where the rules are, and gives its answer back.
