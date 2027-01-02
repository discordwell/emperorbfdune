# Emperor: Battle for Dune in the browser

The game of 2001, rebuilt in TypeScript and three.js. It is not made or endorsed by Electronic Arts. No model, texture, sound, film or text of the game is in this repository: you need a copy of your own.

## Play

You need [Node](https://nodejs.org) 20 or later.

```sh
npm ci
npm start
```

Open http://localhost:8080 and choose your files. `PORT=8000 npm start` takes another port. Only this computer reaches it; `HOST=0.0.0.0 npm start` lets a phone in the same network play too.

With friends: press `Play together` and send them the link. It works on one machine at once, over the net as soon as they can reach your server ([how](docs/TOGETHER.md)). A campaign has a button of its own for that, `With a friend`: both lead the same army. In one house `Play on this Wi-Fi` lists the games that others host there.

The menu has the campaign of each house, the lesson, skirmish against one or more computer players, saved games, the films and a map editor, whose maps can be played at once. A skirmish can be a large battle, with up to a thousand units a side. `?` in a battle lists the keys, and F9 stops it while you give orders.

## Your own files

Choose or drop any of these, together or one after the other:

- images of the discs (`.iso`, or `.bin`, `.img` and `.mdf`)
- a disc in the drive, as a folder
- the folder of the installed game

| From | What | Size |
|---|---|---|
| Disc 1 | the game, sounds, 8 songs, the opening films. This is enough for skirmish and campaign | 580 MB |
| Disc 2, 3, 4 | films, 13 more songs and the speech of Atreides, Harkonnen, Ordos | 410 to 600 MB each |
| Installed game | the same as disc 1, without the films | 410 MB |

The files stay in your browser, and nothing is sent anywhere. The next visit starts at once. `Game files` in the menu, or http://localhost:8080/?files, leads back to this page, to add a disc or to remove everything.

It needs a browser from 2023 or later, in a normal window, not a private one. Chromium, Firefox and Safari's engine (WebKit) have each been played through a battle with saving and loading; Safari itself, on a Mac or a phone, has not. Safari deletes what a page has kept after seven days of use without a visit to it.

## Put it on a web server

`npm run build` writes `dist/`. The server hands out `index.html`, `start.css`, `sw.js`, `manifest.json`, `icons/`, `dist/` and `assets/maps/`, at the top of an address with https. Nothing else runs on the server but one small program for playing together, [`server/introduce.js`](docs/TOGETHER.md#on-the-server).

### Files for yourself on your server

Who has a server of his own can keep the game there for himself, behind a password. The start page then shows a small field for it, and with the right word the game can be played at once on any computer: what a battle needs is read from the server, and all of it comes into the browser meanwhile.

```sh
npx tsx tools/own-folder.ts ~/own EMPEROR1.iso EMPEROR2.iso EMPEROR3.iso EMPEROR4.iso
```

This makes `~/own/game/`, 2 GB. The program that answers at `/own/` and asks for the password is not in this repository; `src/import/ownServer.ts` says what the page expects of it. Music alone works too, in `music/` with a `list.json`. The files are the game's: never put them where everybody can have them.

## Work on it

```sh
npm run dev         # serves and builds after each change
npm run typecheck
npm test
npm run test:e2e    # Playwright, through the menus into battles
rust/build.sh       # only after a change in rust/, with Rust installed: the built engine lies in the repository
```

The rules of a battle run in a worker, 25 steps a second, so that the picture never waits for them ([how](docs/WORKER.md)). Movement, ways and combat are written in Rust there ([why only these](docs/ENGINE.md)). Each of them stands in TypeScript as well, and `node tools/battle/judge.mjs` plays a battle in both and compares every number: whoever changes one changes the other.

`src/import/` opens the original files inside the browser. The service worker `src/import/sw.ts` answers `/extracted/...` and most of `/assets/...` from them. The game reads models, maps, rules, texts, mission scripts and films as they are on the discs; only pictures of the menus, sounds and the far ground are converted.

With the same files on the server no start page appears, and the tools below run without a browser. This unpacks the images of the four discs, with Python, ffmpeg and about 7 GB of room:

```sh
bash tools/setup-assets.sh ~/game /folder/with/the/images
```

`server/serve.js`, which `npm start` and `npm run dev` use, sends many files in one packed answer; from any other web server they come one by one. The browser keeps them for the next battle. After a change of `extracted/` or `assets/` run `npm run manifest`, and every browser asks for them anew.

Any battle has an address, and loading the page again fights it again:

| Address | |
|---|---|
| `/?skirmish=AT,M29,HK:hard,OR&seed=7` | house, map, enemies. `/?skirmish=,M29,HK,OR` only watches. All that can be set: `src/config/skirmish.ts` |
| `/?skirmish=AT&map=M1&enemies=HK:hard,OR&people=Anna,Ben&teams=1,1,2&sit=1` | several people lead the first sides, and this screen sits at side 1. Without a network the others stand still |
| `/?mission=ATP1M1FR&strength=hard` | one mission of the campaign alone, names in `decompiled_missions/` |
| `/?fakebattle=1` | the campaign without its battles: it asks who wins |
| `...&size=large` | a large battle |
| `...&engine=page` or `old` | the rules on the page and not in their worker, for tools that step a battle by hand; `old` with all of them in TypeScript |

Without a browser, for `extracted/` from your own copy. Each tool says at its top what it can do:

| | |
|---|---|
| `tools/battle/*.mjs` | skirmishes of computer players, orders, income, speed: `node tools/battle/diary.mjs M22 AT:hard HK` |
| `tools/together/twins.mjs` | the same battle from the seat of each of its people: it must come to the same state everywhere |
| `tools/missions/*.ts` | missions and whole campaigns, played by a robot: `npx tsx tools/missions/play.ts ATP1M6FR --verbose` |
| `tools/play/*.mjs` | the page itself with mouse, keys and fingers: `PORT=8080 node tools/play/commanding.mjs` |
| `tools/play/measure.mjs` | what a melee of 200 to 5,000 units costs on this machine and its graphics card |
| `tools/sharp/*` | the game's pictures made larger: with large nets for the owner of the discs (`enlarge.py`), and with the small one that runs in the player's browser (`browser.mjs`), which `learn.py` teaches |

More to read: [playing together](docs/TOGETHER.md), [where the rules run](docs/WORKER.md), [the campaign](docs/CAMPAIGN.md), [its original files](docs/ORIGINAL_CAMPAIGN_FORMAT.md), [how the numbers are checked against rules.txt](PARITY_WORKFLOW.md), and `claudepad.md` with the formats and the rules of the game (`Key Findings`).

The films are played as they are on the discs, in Bink. `src/import/formats/bink.ts` and `binkdata.ts` decode them; they are a translation of the decoder of [FFmpeg](https://ffmpeg.org) and stand under its licence, the LGPL 2.1 or later.

A battle has three looks, in the options and on the key O: `Original` as in 2001, `Sharp`, the same picture cleaner, and `Rich`, with a low sun, form in the ground and dust in the air. How they are made: [docs/LOOKS.md](docs/LOOKS.md).

For the sharper look the browser enlarges the player's own pictures itself and keeps them (`src/rendering/enlarge/`); none is sent anywhere. Its net has learned from realesr-general-wdn-x4v3 of [Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN), whose licence, BSD 3-Clause, lies beside it.
