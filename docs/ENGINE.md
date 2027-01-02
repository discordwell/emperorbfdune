# The engine in Rust

The rules run 25 times a second, so a step has 40 ms. Movement, ways and combat took 95 % of it in TypeScript. They are written in Rust now and run as WebAssembly. The rest of the rules stays TypeScript.

This page says why only these three. Two shapes were built and timed on the same fight.

- **Shared.** Movement, ways and combat in Rust (`rust/`). Units and buildings lie in one block of memory with a column for each field, and both languages read and write it. This is the shape of the game.
- **Whole.** All rules in Rust, and the page gets a block of numbers after each step. This was a trial, on the branch `love-rust-trial` (`rust/trial`).

## What was chosen

Shared. Whole is faster in every comparison, by 0.1 to 0.2 ms a step with 200 units, 0.2 to 0.6 with 1,000 and 0.6 to 1.1 with 5,000. With 5,000 units 95 of 100 steps of Shared already end within 10 of the 40 ms. For that last millisecond some 9,900 more lines of rules would have to be written again, and those are the lines that change most.

## The numbers

The fight is `tools/battle/fight.ts`: five sides in one melee in the middle of map M29, five refineries with four harvesters each, one crawling worm, no computer players. The clock starts after 1,600 steps and runs for 400.

Middle value of a step in ms:

| Units | Engine | Node | Chromium | Firefox | WebKit |
|---|---|---|---|---|---|
| 200 | TypeScript | 0.49 | 0.49 | 0.86 | 0.64 |
| | Shared | 0.27 | 0.26 | 0.40 | 0.38 |
| | Whole | 0.15 | 0.13 | 0.20 | 0.22 |
| 1,000 | TypeScript | 3.75 | 4.64 | 6.22 | 5.56 |
| | Shared | 1.45 | 1.51 | 1.92 | 1.70 |
| | Whole | 1.22 | 1.31 | 1.32 | 1.34 |
| 5,000 | TypeScript | 20.2 | 23.8 | 30.9 | 26.9 |
| | Shared | 6.0 | 6.9 | 6.4 | 7.3 |
| | Whole | 5.4 | 5.8 | 5.7 | 6.3 |

With 5,000 units, 95 of 100 steps are shorter than the first number. The second is the processor time of the whole program for each step:

| Engine | Node | Chromium | Firefox | WebKit |
|---|---|---|---|---|
| TypeScript | 26.2, 21.8 | 34.4, 24.5 | 44.1, 35.0 | 34.7, 31.1 |
| Shared | 8.3, 6.7 | 9.1, 7.7 | 8.2, 7.2 | 9.9, 9.1 |
| Whole | 6.6, 6.1 | 7.8, 6.3 | 6.9, 6.3 | 7.7, 6.7 |

Natively, without WebAssembly, Whole takes 0.13, 1.13 and 5.12 ms (processor time of the thread). Movement and combat alone are 0.12, 1.10 and 5.03 of that (mean values).

| | Shared | Whole |
|---|---|---|
| Size of the .wasm | 323 KB, packed 126 | 457 KB, packed 175 |
| From nothing to the end of the first step | 0.2 s | 0.2 s |
| Writing the block for the page, 5,000 units (202 KB) | 0.2 ms | 0.1 ms |

TypeScript alone also needs about 0.2 s to the first step.

**How sure this is.** Each value is the lowest middle value of three runs, and the engines took turns. Other programs kept the 16 cores busy, so the times are too high, and runs of the same thing differ by up to half. Node and Chromium were measured three times over, Firefox and WebKit once. The table has the quietest pass of each. Whole was ahead in all 24 comparisons. All three engines end each fight with the same check number. No Mac, laptop or phone was measured.

## Where the difference comes from

In Node with 5,000 units a step of Shared takes 6.2 ms on average: movement 4.4, combat 1.1, harvesters 0.1, everything else 0.6. Whole takes 5.4. About half a millisecond is the rest of the rules, which takes 0.2 ms in Rust (timed natively). The remaining 0.3 ms is probably the copying of lists and the calls between the languages.

Most of that rest is loops over all units in `src/simulation/abilities`: who hides, who crushes whom, who sets up a gun. If it ever matters, these can go to Rust one at a time.

## What would be written twice

The engine in TypeScript stays as the judge of the one in Rust, so whatever goes over exists twice. Battles 0 to 6 and 14 missions were played, and every file counted of which something ran in a step. Lines are without comments and blanks. Commits are since 2026-12-10 without merges, 814 in all, all of them from two days.

| | Files | Lines | Commits that touched them |
|---|---|---|---|
| Movement, ways, combat | 10 | 3,395 | 102 |
| The rest, without what only sets a battle up | 81 | 9,876 | 256 |

Shared has the first row twice, Whole both. Of the second row 4,878 lines are in `src/simulation`, 2,240 in `src/ai`, the others in `src/campaign` and `src/core`.

Changed most often in the rest: `HarvestSystem.ts` (38 times), `ProductionSystem.ts` (36), `AIPlayer.ts` (35), `EntityFactory.ts` (30), `ScriptFunctions.ts` (27), `SandwormSystem.ts` (25). In the first row it is `CombatSystem.ts` (69) and `MovementSystem.ts` (34).

## What the trial has and what it leaves out

It has units and buildings coming and going in the order of bitecs, deaths, harvesters that work and flee, growing spice and mounds, the crawling worm, hiding, mending, crushing and burning ink vine: 1,800 lines of Rust. Movement and combat are the same code as in Shared.

It was held against TypeScript number by number, and no difference was found: 300 units over 9,000 steps, 1,000 over 3,000, 5,000 over 2,000, looking at every 5th to 20th step.

It leaves out computer players, production, missions, carryalls, orders of a person, the great worm and riders, whirlwinds, crates, and special units that somebody has to command. So Whole is timed here without work that Shared does look for in each step, and its lead may be smaller in a real battle.

## What would speak for Whole

- **Computer players.** They are not in this fight. Four of them take 1 ms a step on average with 1,000 units and 2 ms with 5,000, and single steps of theirs took 30 to 50 ms on the busy machine. Nobody has measured what Rust would make of that. Spreading their thinking over several steps comes first, since it needs no second version.
- **Rules that stand still.** Once the rest changes seldom, writing it twice costs less.
- **Many more units.** With 5,000, movement is 70 % of a step or more in both shapes, so more units are won there and not by moving the rest.

## Why one thread

Threads that share memory need two headers from the web server, and a second way to run for every place that does not send them. One thread in the worker is enough for what is wanted: 5,000 units on a fast machine, 1,000 on an ordinary laptop. In the melee of `tools/battle/melee.mjs`, with four computer players thinking, a step takes 9 of its 40 ms with 5,000 units and 2 with 1,000, and 95 of 100 steps less than 14 and 4. TypeScript needs 48 and 7 there, 61 and 10 (a rented machine with little else to do, 2027-01-01; under load half as much again). The fight in the table above is a lighter one. And the picture does not wait for a step. A laptop four times slower would just keep up with 5,000 in most steps, and easily with 1,000. So there is nothing to fall back from, every browser runs the same program, and the same orders give the same game without further proof. If many more units are ever wanted, movement is what threads would have to share.

## Measure it again

```sh
node tools/battle/melee.mjs 1000,5000                 # the melee with computer players, and which system needs what
node tools/battle/engines.mjs                         # both engines, Node and three browsers
node tools/battle/engines.mjs chromium old,rust 1000  # one browser, one size
```

Two traps, both met here:

- Playwright puts a debugger on every worker of a page in Firefox, and under it WebAssembly runs four times as slowly (8 ms instead of 2 with 1,000 units). `engines.mjs` uses a shared worker there, which has none.
- `import()` of a .wasm file makes esbuild copy each byte as a property of its own. That cost up to 0.4 s at the start of a battle. `src/engine/bytes.ts` avoids it.
