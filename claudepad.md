# Claudepad - Emperor: Battle for Dune Project

## Session Summaries

### 2027-01-02T09:10UTC - Three looks: Original, Sharp and Rich (branch love-sharp)
- **One table, `src/rendering/Look.ts`:** the strengths of each look as numbers, each a uniform of every shader. O goes through them, "Look" in the options too. Original stays what it was. To take something of Rich back, change its number there.
- **Everything is made from the player's own files, in his browser:** rounder shapes and bevels at load (`original/Round.ts`, `RoundBody.ts`, `Bevel.ts`, `Rings.ts`), larger skins by a small net (`enlarge/`, 178 KB, taught with free photographs), ground with form (`ground/Form.ts`), dust and haze (`Air.ts`, `battle/Puffs.ts`), low sun and warm lamps (`Surroundings.ts`, `Glow.ts`). No new models of the game's units were drawn.
- **The owner's set** (743 larger pictures, 14 MB, `tools/sharp/enlarge.py` and `pack.py`) lies behind his password at `/own/sharp/`, never in a commit. Without it each browser makes its own.
- **Unit tests do not see a broken shader.** Two parts that were joined both had a texture called `land`, all tests passed, and the ground was gone. After every join: `tools/sharp/check.mjs` (both looks of one moment, names broken shaders), `find.mjs` (how clearly soldiers stand out against the original look), `fight.mjs` (a fight of sixty, a march, a burning base).
- **Look at the picture before believing its number:** a measure said "better" while the ground was black, and "worse" because the soldiers stood inside a refinery.
- On a fast laptop's card, at 1,920 by 1,080, before the air was in: Rich 2.9 to 4.0 ms a picture, Original 1.9 to 2.8. Chromium drawing by the processor crashes on BC7 in arrays, so there the pictures go unpacked.
- **Open:** a weak card gains little from `look.fine` 0 on the ground; units do not darken in the shade of cliffs; menus and fonts are as they were; the burning base on T22 was black once in five attempts, cause unknown.
### 2027-01-02T06:00UTC - Three rebuilds become one game (branch love-join)
- `in-love` (look, sound, menus, the player's own discs), `in-battle` (rules of the fight, computer players, mouse and fingers) and `in-campaign` (missions, map, saving) are one game. Who decided: the rules and everything that one does in a battle from battle; how it looks and sounds, side bar, menus from love; scripts, campaign, saving from campaign.
- **One way into a battle:** `src/core/Session.ts startSession()`, for the page, `tools/battle` and `tools/missions`. `src/core/SystemInit.ts` builds the rules, then the picture (`src/rendering/createView.ts`), then side bar and input (`src/ui/createControls.ts`). `GameContext` is `Rules & Ground & View & Controls`.
- **The rules ask nothing of the picture.** `src/core/Step.ts`, `src/simulation` and `src/ai` tell it by events (`showBattle.ts` draws them, `tellBattle.ts` says them). A person's orders go through `ctx.orders`, those of a mission script through `ctx.sideOrders`. Work for later is data (`src/core/Deferred.ts`), so that it can be saved.
- **Proof that the fight stayed battle's:** the same battles in both checkouts, position, health and money of everybody every 1,500 steps, equal over 15,000 steps, heights left out. Three things differ on purpose: where crates land, attack runs of aircraft, how the Guild unloads.
- **Saving:** each new field of a system has to be named in its `static state` or `static transient`, a new system in `FIELDS` of `src/core/save/GameState.ts`; raise `SAVE_VERSION` when an old save would be read wrongly. `node tools/battle/same.mjs --saved 15` proves it (less than ten minutes prove nothing).
- **Testing by playing:** `tools/play/table.mjs` lets the battle stand still while the player thinks and answers in text. What only playing found: two Heighliners that went white (light-adding smoke ignores alpha), black opening films (scripts that forget to lift the shroud), an end page hidden by a running film, ink vine that looked like a torch.
- **Measure before you believe a change of the rules:** `tools/battle/newcomer.mjs` (54 battles of a player who gives an order every four seconds) and `tools/missions/table.ts` (228 missions, a robot). On 2 January: Easy 54 of 54 won, Normal 102 won, 0 open, 6 lost of 108; missions on Normal 220 won, 4 open, 4 lost. One battle alone says nothing: five starts each. All strengths of the computer stand in one table, `SKILLS` in `src/ai/Skill.ts`; what is different in the campaign stands there as `campaign`.
- **A robot that never sleeps wins where people lose:** the three final battles were 6 of 9 for the robot and lost by every tester on Normal. They have terms of their own now (`finalBattle`).
- **What testers say is the symptom:** "my men shot my yard" was a transport full of explosives, "the hints are broken" was that they end after a victory without a word, "the army stands still" was one enemy scout.
- **The pause is an order mode** (F9 or the clock, `src/ui/Pause.ts`). `table.mjs` holds the battle with it, so the sign is hidden there.
- **A battle must end.** Limits that make the computer mild (few and cheap units) also made him a wall: three dear tanks, trained anew from a full bank, held an hour. On Normal he trains less from minute 10, grows faster and faster from minute 20, and gives up when he is worn down (`isWornDown` in `src/ai/Surrender.ts` and `growsFrom` in `Skill.ts`).
- **With others:** every rule asks by side, never `PLAYER`; `tools/together/twins.mjs` proves it. Who led and leads no longer has to ask again for his orders (`askOnceMore` in `src/net/Battle.ts`).
- **Drawn maps:** `src/rendering/drawnShape.ts` makes heights, edges and cliffs out of kinds of ground; a saved battle carries its drawn map.
- Speed with 500 units and four computers: about 3 ms a step without a picture (1.0 in the first joined state: armies look farther, find ways round, and everything moves half as fast again). First step 1.7 s after the address.

### 2027-01-02T00:35UTC - The fast engine for everybody, also together (branch love-fast)
- **in-main is in** (cc123724: playing together, the campaign for two, the pace of 2001), its changed rules in Rust too: `eyes` of `Diplomacy` in the common memory, guns that nobody runs ahead of, how aircraft turn. `SAVE_VERSION` 11.
- **With others the rules run in the worker as well.** The line, the turns and the clock stay on the page (a worker has no WebRTC): `Battle.ts` hands each turn over when it is due (`Feed.hand`), its number comes back with the packet, a state goes out and in through the worker (`TwinFeed.replace` fills the same twin anew). `Game.given` is the last step handed over, `over` the last that came back, `getTickCount()` what the picture shows. `docs/WORKER.md`, "Played together".
- **Two faults of the line found by stuck pages**, both older than this: after a repair the old number was compared again, and the state was sent four times (`putChecks`); and turns that the new leader had never heard of were given up only if his lead began at a higher turn than the last one (`ledBy`).
- **How they were found**: `tools/together/campaign.mjs --bad --stuck` (pages that do nothing for up to nine seconds, so that the lead changes hands) and `--repairs`, several at once. `repair.mjs` spoils one battle on purpose.
- **The engine had too little room**: each goal that somebody walks to takes 7 KB, and in a fight of 5,000 nearly everybody has his own. 64 MB were full after 40 s, when a save was written. Now 160 MB, and the image of a save lies at the other end (`rust/src/heap.rs`). In a trap of WebAssembly (`unreachable`) think of memory first.
- **The first battle** begins 0.3 s after "Start" (4 s before, first visit over 20 Mbit/s), by an address after 4.1 (5.6): `src/core/Ahead.ts`, `docs/LOADING.md`, `tools/play/loading.mjs`. **A click**: the step comes to the order, a unit moves after 20 ms (40 to 100 before), `tools/play/click.mjs`. **After a step** nothing is done before a picture any more but after it: 5,000 units 14 ms to 1.4 for that picture, though the work itself is still 7.5 (aim 4), `tools/play/after.mjs`.
- **A stranger who played for an hour** found what 1,000 tests had not: one waited a minute for who had left for good (only when he had led), and for who was beaten.
- Learned: letters to a worker are a queue, but what the worker does with one may take a while: what comes meanwhile has to wait or be dropped by a rule. A packet that nobody shall see still teaches names (`Unpacker.skip`).

### 2027-01-01T23:20UTC - An engine that does not get slow (branch love-rust)
- **The rules of every battle run in a worker** (`src/twin`, `docs/WORKER.md`); the page has a twin of the battle that a packet fills after each step. However long a step takes, pictures, mouse and side bar go on. `?engine=page`: on the page, for tools that step by hand; `?engine=old`: all in TypeScript.
- **Movement, ways and combat are in Rust** (`rust/`, `src/engine`, `docs/ENGINE.md`), over the same columns that bitecs has, number for number as in TypeScript. **Whoever changes one of these rules changes both**, builds `rust/build.sh`, and asks the judge: `node tools/battle/judge.mjs melee:600 200`, `zoo:300`, `0` to `7`, a mission's name. What the page reads anew of the rules goes into `src/twin/told.ts` or `columns.ts`; `node tools/battle/twin.mjs 5 0 7 ATP1M1FR` says what was forgotten.
- Melee of 5,000 with four computers, calm rented machine: 9 ms a step (TypeScript 48), of 1,000: 2.2 (7). One thread, no shared memory, no headers. All rules in Rust was tried: 1 ms more, for 9,900 lines written twice.
- **The card moves the units** between two steps (`Stage.ts`): a third fewer triangles by coarser shapes, but 60 to 100 % more calls. Work of the page after a step with 5,000: 7 to 9 ms, aimed at 4. Nothing of it was ever seen on a real graphics card: `tools/play/measure.mjs` says what one needs.
- **Large battle** in the skirmish menu (`src/config/LargeBattle.ts`, `src/ai/GreatArmy.ts`): up to 1,000 a side, seen from twice as far. At most two of four sides reach it together.
- in-join up to d5bb3edd is in, its rules in Rust as well. `SAVE_VERSION` 10; older saves are shown as such and trap nobody.
- Learned: measure by the time of the processor, never by the clock of a busy machine; Playwright's Firefox runs WebAssembly four times too slowly in an ordinary worker; compare pictures only between versions with the same rules; a stranger who plays for an evening finds what 1,000 tests do not.

### 2027-01-02T00:30UTC - One Wi-Fi, and the way out (branch love-link)
- **Play on this Wi-Fi**: `server/introduce.js` tells those who come from one public address of each other's rooms (`show`, `look`, `near`); `src/net/Nearby.ts` and `Introducer.ts` stand on one `Wire.ts`. `RoomState.host` makes a room one of these: the host alone chooses the map and begins, and may send somebody away (`out`). Page: `src/ui/WifiPage.ts`.
- **The Escape menu**: `src/ui/MenuPause.ts` pauses for all where everybody fights the computer. `exitGame` in `core/KeepBattle.ts` closes the tab, or marks it and loads it anew: `src/import/closed.ts` shows the quiet page before the game is loaded. A second entry in the browser's history makes every browser refuse, so a desk's fresh tab gets none (`followBackButton`).
- **Back to a battle with others**: `ownCopy.ts` keeps it and where it was (`leftBattle`), for twelve hours as the server keeps the room. Who comes first goes on and waits for nobody who had gone.
- **Faults found on the way, all with tests**: who led and left for good was waited for; a pause stayed when its owner left; a page that left a room and came in again counted as somebody new (the owner of a shared campaign became a guest in it).
- **Tools**: `tools/together/houses.mjs` builds houses with routers that translate addresses and a real Caddy in front. A router must drop what comes uninvited, as all for the home do: without that Linux gives out new ports and no two houses meet directly. `PauseMenu` is made before `ctx.together` is set: ask for it when it is needed.

### 2027-01-01T22:35UTC - Playing together (branch love-link)
- **From a link to victory**: "Play together" in the menu, one link, one room (`src/net/RoomState.ts`, `roomRules.ts` pure; `Room.ts` on the line; `src/ui/RoomScreen.ts`), a battle, back into the same room. Who comes late watches. How it works and what the server needs: `docs/TOGETHER.md`.
- **The campaign for two**: "With a friend" on the map and in the briefing. Both lead side 0, one army and one purse; the friend's browser makes the owner's screens from his state (`src/campaign/Host.ts`, `Guest.ts`). Whom the other has in hand has thin rings, and a box does not take him (`src/ui/SameSide.ts`).
- **One leads, nobody waits**: who leads gives each order its step (`Turns.ts`), the others follow (`Pace.ts`). Somebody else leads when he is gone (`Circle.ts`). `Line.ts` is one line to one person, over WebRTC or the server, whichever works. `Battle.ts` binds it all to `ctx.game` (`Game.conduct`) and `ctx.orders` (`Orders.connect`).
- **A state can take the place of the running one** (`replaceBattle`): for who differs, comes back or comes late. Parts of `GameState.ts` that belong to one's own screen stay out (`Reader`). Who waits for a state must not lead, and who leads takes none (`tests/net/Battle.test.ts`).
- **Who sits here** is `PLAYER` of `src/core/Me.ts`, a live binding, and only the picture, the sound and the controls may ask. `PLAYER` of `Diplomacy.ts` is side 0 of the campaign. `tools/together/twins.mjs` finds a rule that asks who sits here. After each merge look for new `=== 0` and `const PLAYER = 0` in ui, input and rendering.
- **The pace of units is `Speed`/32 tiles in a step** (`SPEED_SCALE`), settled from the program, the models and two films: `docs/UNIT_SPEED.md`. Before, everything but bullets went 0.64 of its way.
- **Learned by pulling plugs**: a browser does not see that its WebSocket is dead (ask back every second); who hears nobody and not the server either must not lead; a page that draws or loads may say nothing for seconds and is not gone; what has to arrive waits for who is silent; a tab in the background needs a clock in a worker; two clocks (picture and beat) must not count the same time twice; a new `picture` field of the context that is undefined broke every saved game.
- **Learned on a starved machine** (five pairs of browsers on 8 cores, each page silent for seconds in turn): whoever takes the lead while another page still loads the battle must write that it is fought; whoever had to throw turns away and then leads goes on from the step he has played (`Turns.begin`), or his orders are over before they come; who is left in a battle that the others have seen the end of goes back into the room. Look for such faults with `campaign.mjs --bad --owner` several times at once (`NET=91` and so on), and not with one pair alone.
- **Learned from four strangers**: what one types to a friend must never become keys of the game (nine MCVs); a button says what becomes of the friend ("Go on without Ben"); words stand longer than one thinks; a page that opens at the end of a battle must take no press in its first second.
- **Tools**: `tools/together/*`, each browser in a network namespace with `tc netem`. Browsers there draw nothing (`drawNothing`), which makes eight of them possible on 8 cores.

### 2027-01-01T18:10UTC - The view of 2001, and the first hour of a newcomer (branch love-view)
- **Half a turn.** Models and maps are mirrored alike (z), but every building got an extra half turn and a footprint to match. Now the front of a building looks towards **+z at turn 0** (`BuildingGrid.IN_RULES`), the usual camera stands at 0.25 pi, and every map, the radar and the shadows lie as in the original (checked at the same places of T9, T22, T23). `Footprint` has `body` and `apron` as rectangles; `wayOutOf(eid)` says where a door leads. Maps and scripts count their turns from a front that looks away from the view: `turnsFrom = 2 - clockwise` (89 fronts on 16 maps; painted plates on the Atreides homeworld).
- **Saves:** on love-view `src/core/save/older.ts` brought old saves up to date. The joined game (love-join) has no such file and refuses saves of another version.
- **The original's models know more than we play.** `npx tsx` a few lines over `readXbf` and `readFxData` list a model's clips and events. Barracks, factories and palaces had "Move Start / Move / Move Stop": the building at work, with its lamps; that is the pose `works` in UnitRenderer. ArtIni.txt names the model of each type: the Carryall is the Guild's. A picture with an `@` in its name covers by its alpha, also beside a `!` (GAME.EXE 0x54BA82).
- **Line for beginners** (`src/ui/FirstSteps.ts`): first of all enemies in the base, then the last buildings of an enemy, then the yard; scouts go to the map's other starting places with one press; the army gathers once; the reason is which building stands idle. It also speaks in missions with a base, of the base only. `node tools/battle/newcomer.mjs --pace 12 --say 1` shows what it says to somebody who does nothing else, and where it goes round in circles: an army of 45 was told to gather for ten minutes.
- **Easy, measured by hand** by fresh players through `tools/play/table.mjs`: won in 9 and 12 minutes, and by one who gives an order every six seconds in 11 and a half, no building lost. The simulated newcomer with one press in twelve seconds wins 18 of 18. The table holds the clock itself, so its players never see the sign of the pause.
- **Who stands and looks on:** a fighter sees a building by its nearest wall, not by its middle (`CombatSystem.isInSight`); who is ahead of his group waits six looks and then helps (`foeOfComrades`). To see such things let forty men attack in `tools/battle` and count every ten seconds who has a target.
- Two branches mended burnt marks, the worm's ring and the glass in the same hours. Before mending a fault of the picture read what the others have joined since.
- Eight test runs at once take all 16 GB of a machine; four side by side need about 80 s.

### 2027-01-01T12:45UTC - The picture, the phone and the sound, second round (branch love-look)
- **What the original does was read from its files and its program (GAME.EXE), not guessed:** camera (`UI0001/CAMERA.INI`), the painted ground (`test.CPT`), light of blasts, particles, flying ruins, rings, craters, loudness. Each place in the code says what is the original's and what is ours.
- **View:** diagonal (225 degrees), 50 degrees steep, usual distance `USUAL_DISTANCE`, swoop at the start of a skirmish. Scripts that set the view to rotation 0 hide faults of turning: dragging and zooming went 90 degrees wrong in the usual view for half a day. `tools/play/camera.mjs` tries both.
- **Open, for the rules:** the original looks from the OPPOSITE corner (45 degrees in our coordinates) and its doors open to +z. Maps are upside down against the memory of 2001. Front of the buildings and view have to turn together.
- **Start:** the page asks for the game's files many at a time (`POST /files`, `server/serve.js`, `src/import/files.ts`; the service worker answers the same way from the player's discs) and keeps them in the browser. After a change of the game's files run `npm run manifest`.
- **A 2D canvas that is redrawn while the game runs belongs to the processor** (`willReadFrequently`): on the graphics card each of its pictures waits for all pictures of the battlefield before it.
- **Neither types nor tests see a broken shader.** After each merge run a real fight and read the console; two lines of GLSL met without a conflict and the ground was gone.
- **Pictures of effects only from a battle that runs and is drawn:** steps without drawing start particles at old places.
- Six fresh players tried it, all would go on. Firefox and WebKit play a battle. Not proven: a real graphics card, a real phone, Safari itself; nobody has listened to the sound.

### 2027-01-01T05:30UTC - The campaign works: scripts, map, saving, missions (branch love-campaign)
- **Mission scripts were misread since the beginning** (names and messages with 7 bits instead of 14, clock started at 1, relations between sides ignored, AiSpecial taken for "campaign only"). Now: `src/campaign/scripting/tok/*`, all 162 functions, by the original's rules. `tools/tok_scripts.py` writes the name tables and `decompiled_missions/`.
- **Campaign between battles** is new: rules in `src/campaign/CampaignGame.ts` (steps), screens in `src/ui/campaign/`, flow in `CampaignFlow.ts`. Rules in words: `docs/CAMPAIGN.md`. A battle is a `CampaignBattle` (src/campaign/Battle.ts) that `startSession()` sets up, in the browser and in the robots alike.
- **Saving** takes the whole state of all systems (`src/core/save/`). A new field of GameContext does not compile until GameState.ts says what it is; a class lists what is not state in `static transient`. Proof: `npx tsx tools/missions/saves.ts` (228 of 228 missions equal).
- **Robots instead of oracles**: `tools/missions/{play,table,war,saves,campaigns}.ts`. Run `saves.ts` on two or three missions after every merge: it found a dozen real faults that no test had seen.
- **Combat by the original's numbers**: salvos (src/config/Salvos.ts), flying shells, ranks, shields, sight of 12 tiles, two men to eight vehicles for the computer. Names in rules.txt are case-insensitive.
- **The game's own texts and map objects are not in the repository**: `tools/campaign_data.sh` takes them from the player's copy into `extracted/campaign/`. Commit 7d78552 still contains some: squash before anything is pushed.
- Learned: judge a mission by a person, not by the robot. A robot that repeats its orders every second keeps mortars from firing; a person needs about three times its time.

### 2027-01-01T02:19UTC - The game looks, sounds and handles like Emperor; five faults in the ground it stood on
- **The files:** the four discs are at archive.org (EmperorBattleForDune_201704), identical to the owner's. `tools/setup-assets.sh` gets and converts everything; or open the page and choose EMPEROR1.iso: the browser reads the original formats itself (`src/import/`, service worker `sw.ts`, own Bink decoder).
- **Faults found under everything:** the extractor cut six bytes off every stored file (map suns, territories, films); the terrain in `assets/maps/*.bin` was noise; models stood at a third of their size; 948 of 1,366 models could not load (material -1); mission scripts are decoded with the wrong operand width (not repaired: `docs/ORIGINAL_CAMPAIGN_FORMAT.md`).
- **Look:** the battlefield is drawn from the original .xbf/.tga with their own emitters, lights and timelines (`src/rendering/original/`, Stage = instanced figures, Effects/Particles = one draw call). 300 units: 641 -> about 50 draw calls. ModelManager, IconRenderer and the old EffectsManager look are gone.
- **HUD, menus, sound:** new HUD with round radar (`src/ui/hud.css`, Sidebar, News, FirstSteps, Purpose), the original's own menu scenes (FrontEndScene), skirmish on one page, sound from the original's tables (`src/audio/`), films (FilmPlayer). Phone and touch throughout.
- **Play:** every unit does its own thing on D (UnitActs, Errands, Transport), left-button orders as an option, a reload goes on where the battle was (KeepBattle), Harvester, MCV, Engineer and the heavy machines can be built (AiSpecial is a hint for the computer, not a ban).
- **Start and memory:** first tick after 2.6 s (was 5.5), 47 MB of page memory (was 209).
- **How it was tried:** fresh players who had not seen the code, in two rounds (newcomer, veteran of 2001, phone, own discs only). Round one: the newcomer would have quit; round two: the newcomer beat the easy computer in 17 minutes without a manual, all four would go on playing. What belongs to movement, weapons and the computer opponent stands in `docs/HANDOVER_BATTLE.md` (sections 8 to 11), what belongs to the campaign in `docs/ORIGINAL_CAMPAIGN_FORMAT.md` (section 10): other branches have these.
- **Changed in the simulation here** (the battle branch must take it over): terrain and footprints, turrets count from the hull, flight heights, pads and attack runs (`Aircraft.ts`), unit acts, strikes under way, chaos and fright, frigate, who may build what. List in section 10.
- **Plain still:** the territory map and the briefing (love-campaign), no multiplayer entry.
- **Not proven:** nothing ran on a real graphics card, phone, Safari, or was heard by ear.

### 2026-07-09T14:10UTC - Save/Load Determinism (Harvest lifecycle, Repairing buildings) + Hard-AI economy + Ranged standoff
- **4 genuine bugs fixed in one commit**, each with tests, each verified non-vacuous by path-scoped `git stash` of only the changed src (tests kept) → the fix-specific assertions fail against original source while controls pass. Seeded 3 parallel read-only bug-hunt agents (save/load-completeness, combat/movement, production/economy/AI) + a final adversarial read-only review of the diff; every finding personally re-traced in source before fixing. Suite: **901 pass / 74 files** (was 884/71). Typecheck + production build clean.
- **HarvestSystem spice-lifecycle not saved** (biggest deferred item from the 07-08 pass). `HarvestSystem` holds non-ECS state gating shared-`simRng` draws on `tickCounter % N` phases — mound spawn (%250), spice spread/growth, the %100 cash-fallback scan — plus `activeMound`/`regrowCooldown`/`bloomPending`/`noSpiceTimer`/`noSpiceDeliveryInterval`. `update()` runs once per game tick (index.ts:600→Game.ts:175), so on load `tickCounter` reset to 0 phased every gate relative to the restored game tick (RNG-stream desync) AND dropped an in-flight mound + a queued post-eruption bloom (spice the player earned, lost silently). Added `serialize()`/`deserialize()`/`getActiveMound()` (all non-eid → no index remap, unlike sandworm/ability); `deserialize` snaps the credit ticker + income-rate baseline to the restored solaris (a large restored tickCounter skips the `tickCounter<=1` fresh-game snap). restoreFromSave re-emits `bloom:warning` to rebuild the mound's warning ring (pure THREE, no simRng). New `tests/core/SaveLoadHarvest.test.ts` (8: round-trip, behavioral mound-phase preservation, bloom-deposit-survives-load, buildSaveData→restoreFromSave integration).
- **Repairing buildings not saved** (agent-found, HIGH). `ctx.repairingBuildings` (Set of building eids) drives `tickRepairs` (heal + solaris debit every tick, EntityFactory) and gates 2 `simRng.random()` sparkle draws/8 ticks (GameTickHandler:642-643). Save→load silently cancelled every in-progress repair + stopped the draws (desync). Serialized as save indices (mirrors controlGroups), cleared+remapped via indexToEid on load. New `tests/core/SaveLoadRepair.test.ts` (4). Both save/load fixes required adding `serialize:()=>undefined` + `repairingBuildings:new Set()` to the 4 sibling save/load test mocks (StormTimer/Sandworm/Crates/Passengers) to match the new buildSaveData/restoreFromSave contract.
- **Hard AI hoarded credits + under-built** (agent-found, MEDIUM balance inversion). `AIPlayer.buildFromCategory` (live data-driven path, SystemInit:291→makeBuildDecisionOriginal→buildFromCategory) pre-filtered candidates with raw `def.cost > solaris`, but `startProduction` deducts `getAdjustedCost = round(cost*mult)`; on hard the AI's mult is 0.5, so it skipped structures affordable at half price (canBuild, checked next, uses the adjusted cost — so the raw filter was both redundant AND wrong). Fixed to `getAdjustedCost(...) > solaris` (line 1379 already used this correct pattern). New `tests/ai/AIPlayerBuildCost.test.ts` (3). Left the hardcoded `minSolaris` phase thresholds (1727-1741) alone — those are tuned heuristics, not affordability bugs.
- **Ranged units overshot to point-blank on explicit attack** (agent-found, MEDIUM). CombatSystem's in-range `MoveTarget.active=0` "stop closing" clear only fired for attack-move; an explicit attack order (normal right-click enemy) or aggressive stance kept `MoveTarget.active=1`, so MovementSystem drove long-range units all the way to ~1 unit (ARRIVAL_THRESHOLD), squandering standoff range. Verified `issueMoveCommand` clears `AttackTarget.active` (CommandManager:384), so an AttackTarget-active unit has no competing player move order → clearing its MoveTarget in-range is safe. Extended the clear to explicit AttackTarget (left aggressive-stance auto-acquire chasing — more debatable, avoids the move-order-override edge). Also incidentally prevents the latent min-range dead-zone (unit now stops at max range). New `tests/simulation/combat.test.ts` cases (in-range stop + out-of-range chase control).
- **Deferred (future pass)**: agent-surfaced same-class save/load gaps left for later (all eid-keyed, need index remap): `escortTargets`, `suppressionTimers`/`infantrySuppressed`, active-sandstorm lifetime (only `stormWaitTimer` saved), `projectorHolograms` (Ordos), `lingerEffects`, niab/burrow/stealth/rearm timers. Other AI candidates (starport stock/price global not per-player; starport delivery stall behind a frozen normal queue item; AI `trainSpecialUnit` dead code so skirmish AI never fields engineers/saboteurs; wall multi-tile raw-cost; popupTurretInitialized leak on never-risen death) — genuine but out of this pass's scope. Architectural note (agent): several save/load desyncs exist only because cosmetic VFX jitter (repair sparkle, escort follow) draws `simRng` instead of `Math.random` (cf. BuildingDestructionSystem which does it right) — moving those off simRng would neutralize the desync half, but changes live draw counts → oracle-hash churn, so NOT taken.

### 2026-07-08T05:45UTC - Landed WIP (3 sim bugs) + Save/Load Determinism (Crates, Sandworm) + Harvester Capture + AoE Blast
- **8 genuine bugs fixed across 6 commits**, each with tests, each verified non-vacuous by path-scoped `git stash` of only the src file(s) (tests kept) → the fix-specific assertions fail against original source while controls pass. 4 parallel read-only bug-hunt agents (sandworm, save/load-completeness, combat/destruction, movement/harvest) seeded from prior deferred candidates + a final adversarial review agent on the whole session diff; every finding personally re-traced in source before fixing. Suite: **884 pass / 71 files** (was 867/69 at session start). Typecheck + production build clean throughout.
- **Landed the operator's in-progress WIP first** (3 sim bugs → 6 fails against original source): (a) in-flight delivery Carryalls (Health=9999 animation entities in unitQuery, tracked only by DeliverySystem) serialized as immortal phantom units on save/load → `DeliverySystem.getActiveCarryallEids()` + skip in buildSaveData; (b) `suppressedEntities` leaked on every building death (startDestruction suppresses combat but unregisterUnit ran first + ECS removal never touches CombatSystem) → clear suppression in removeEntity; (c) Starport orders stalled forever with no matching Factory/Barracks (queued in the factory/barracks queue → power/factory mult 0 → elapsed never advances; also wrongly halved by low power) → `QueueItem.starport` flag forces fixed 1.0/tick, round-trips via `{...i}` queue serialization. Commit ad48788.
- **Then extended the save/load-determinism theme** (same class as the already-fixed rngState + stormWaitTimer): the codebase deliberately round-trips `simRng.getState()` and the storm fix even avoids an extra draw to preserve it — but two non-ECS gated-RNG subsystems were still unsaved, so a save→load desynced the whole RNG stream (every later combat/AI/storm/worm draw shifts).
- **Crates** (commit ab46a10): `ctx.activeCrates` (Map) + `ctx.nextCrateId` are live gameplay state — GameTickHandler spawns a crate every 1000 ticks off simRng, gated by `activeCrates.size < 3`, and collection grants +CRATE_CREDITS/+CRATE_XP_BOOST/CRATE_HEAL_PCT. Absent from SaveData → crates vanished on load (lost payout) AND the size-gate flipped the next spawn draw. Plain Map, no ECS backing → must be serialized. Added `crates`/`nextCrateId` to SaveData; new `EffectsManager.clearAllCrates()`; restore clears+repopulates+respawns meshes (mirrors groundSplats). New `tests/core/SaveLoadCrates.test.ts` (6).
- **Sandworm subsystem** (commit c6844cf): `SandwormSystem` had NO save API — `worms[]` (pos/target/state/life + hunt-target & Fremen-rider eids), `tickCounter`, `thumpers[]`, per-side attract/repel flags all lost. Impact: worm hunting your harvester vanished; worm-rider stranded as a ground unit; **tickCounter→0 silenced ALL worm spawns for MIN_TICKS_WORM_CAN_APPEAR (1000t = 40s) after loading any save**; RNG desync via `worms.length < maxWorms` + `tickCounter % 100` spawn gate. Added `serialize()/deserialize()` (hunt/rider eids stored as save-array indices via the eid↔index maps like abilityState, remapped on load; unmappable rider → un-mount to roaming, unmappable hunt → null). Worm visuals auto-rebuild (updateWormVisuals is index-keyed off getWorms()). New `tests/core/SaveLoadSandworm.test.ts` (7: 6 serialize/deserialize unit + 1 end-to-end integration).
- **Harvester bound to a captured refinery** (commit 1d98f45): `isValidRefinery()` checked type/liveness/name but NOT owner — the lone sibling missing the owner filter that findRefinery + returnToRefinery's own reassignment loop both apply. Engineer capture flips `Owner.playerId[bid]` in place (AbilitySystem:563, no eid recycle, no event; buildings default canBeEngineered=true), so a captured refinery stayed "valid", returnToRefinery short-circuited, and the harvester kept shuttling into enemy territory forever, ignoring its own refineries. Fix: `owner` param on isValidRefinery (all 3 call sites have the harvester eid) → captured refinery invalid → retask to own refinery or IDLE. New `tests/simulation/harvest.test.ts` cases (retask, go-idle).
- **AoE blast retro-killed the survivors it spawned** (commit d710709): `applyBlastDamage` iterated the LIVE bitECS query (`healthQuery(world)`); when it dropped a building to 0 HP the synchronous `unit:died` → EventHandlers spawns survivor infantry inline (spawnUnit→addEntity) at the building centre (inside the blast) → appended to `healthQuery.dense` → hit by the still-running loop. So killing a production building with any AoE weapon silently voided the survivor mechanic (works fine for single-target kills). Fix: snapshot the query up front (`[...healthQuery(world)]`) — safe since all deaths defer removal (no mid-loop removals). New `tests/simulation/combat.test.ts` case drives applyBlastDamage with a unit:died→survivor-spawn listener.
- **Worm-rider command preserved on load** (commit dd47901, from the final adversarial review): restoreFromSave's snap-to-ground pass grounds+rallies elevated player-0 units; a restored mounted Fremen rider (live unit at y=1.5) got caught, so the re-linked worm chased the rally point instead of the player's command. Fix: run sandworm `deserialize` BEFORE the snap pass and skip current riders via new `SandwormSystem.getRiderEids()`. Low severity (mount survived, self-corrected) but completes the worm-restore properly. Review confirmed NO hard regressions elsewhere (ordering, symmetric eid remap, no aliasing, harvester owner-scope, AoE snapshot all verified correct).
- **Refuted leads** (agents, re-verified): `WORM_SPICE_DESTROY_RATE = 0.1` "vs 200" is NOT a bug — spice is normalized 0–1 per tile (SPICE_VALUE=200; harvester chunk 0.05, minimap `min(1,spice)`), and `RemoveSpice=200` in the comment is actually the **[HKBuzzsaw]** stat (rules.txt:8279), misattributed to the worm. Sandworm huntingEid/riderEid same-owner recycle: already guarded (UnitType+Health+Owner at :262-263), negligible (MAX_SURFACE_WORMS=1). Large-building eid-recycle "zombie" window: NOT real — getDyingEntities() has 0 callers, isDying() only used by a test, and bitECS recycle needs 1000 FIFO removals (unreachable in the ~219-tick window). New corpse-firing path: targets re-validated every tick.
- **Deferred (future pass)**: HarvestSystem internals not saved (harvestTimers/tickCounter/activeMound/bloomPending/noSpiceTimer/fleeing/airlifting — more entangled with ECS-derived harvester state that already round-trips); harvester `refEid: 0` hardcoded in save (self-heals via returnToRefinery nearest-refinery fallback + isValidRefinery `<=0` guard — sloppy but not sharp); minor: airlift landing uses `terrain.isPassable` (infantry passability) for a vehicle harvester; MovementSystem second arrival branch omits the stuckTicks/lastPos cleanup its sibling does; survivors with Combat appended to the main combatQuery loop can act the tick they spawn (broader than the blast fix).

### 2026-06-24T10:58UTC - Bugfixes: SW AI Idle, MCV Phantom Death, Credits Stat, Storm Save/Load, Hash Gaps
- **Five genuine bugs** found via 4 parallel read-only bug-hunt agents (save/load-determinism, combat/destruction, production/economy, abilities/superweapon/sandworm), then personally re-traced in source before fixing. Each fix verified non-vacuous by path-scoped `git stash` of *only* the src files (tests kept), re-running the new tests against original source and watching the fix-specific assertions fail (14 fails) while control/sanity tests still passed. Suite: **861 pass / 68 files** (was 843/65). Typecheck + production build clean.
- **AI superweapon never fired when the enemy had no buildings** (`SuperweaponSystem.ts`, confirmed deferred candidate). AI target selection scanned only `buildingQuery`; `bestCount` stays 0 when the human has units but zero structures (late-game razed base / units-only mission), so the charged Palace weapon sat full forever (the AI's only `fire()` call site). Fix: extracted a pure, DOM-free `static pickAiTarget(world, aiPid)` that picks the densest enemy-building cluster, else falls back to the densest **enemy-unit** cluster (skipping off-map passengers at x<-900), else null; `update()` calls it and applies the same RNG jitter. RNG draws are identical in the common (buildings-exist) case, so determinism is unchanged there. New `tests/simulation/superweapon.test.ts` (5).
- **AI MCV→ConYard deploy faked a unit death** (`EventHandlers.ts`). Consuming a produced MCV set `Health=0` and emitted plain `unit:died`, which (a) recorded a false `recordUnitLost` (MCV `countsForStats` defaults true) and (b) ran the full death pipeline — explosion + wreck + decal + minimap ping + a 'death' game event — at the AI base on every deploy. Fix: added `silent?: boolean` to the `unit:died` payload; when silent, stats/ping/VFX/anim and the event-queue 'death' push are skipped but cleanup (combat/movement/ability unregister) + deferred `removeEntity` still run. MCV consume now emits `silent: true`. New `tests/core/EventHandlers.test.ts` (silent vs normal control).
- **Credits-spent stat recorded base cost, not the amount actually deducted** (`EventHandlers.ts`). The `production:started` listener logged raw `def.cost`; `startProduction` deducts `getAdjustedCost` (`cost * difficulty multiplier`), so the post-game stat was wrong on every non-normal difficulty / for AI. Fix: record `productionSystem.getAdjustedCost(owner, unitType, isBuilding)`; the `>0` guard preserves "upgrades not counted". (Starport's separate variance pricing remains untracked — noted, out of scope.) Tests in `EventHandlers.test.ts`.
- **Sandstorm `stormWaitTimer` lost on save + RNG perturbed on load** (`SaveLoadSystem.ts` / `GameContext.ts`). `buildSaveData` never wrote it (it's a GameContext field, not previously in `SaveData`), and `restoreFromSave` *rerolled* it via `simRng.random()` — re-randomising storm cadence on every load AND consuming a draw, so a save→load diverged from an unsaved run. Fix: added `stormWaitTimer?` to `SaveData`, persist it, and restore it without any RNG draw (legacy saves without the field still reseed). New `tests/core/SaveLoadStormTimer.test.ts` asserts round-trip + `simRng.getState()` unchanged after restore.
- **SimulationHash blind to turret aim/cooldown/target** (`SimulationHash.ts`, latent — hash feeds only replay/desync which is built but unwired per memory). It hashed unit `Combat.fireTimer` but never `Rotation.y`/`TurretRotation.y`, and the building loop hashed **no** combat/targeting at all — so two states differing only in a turret's aim, fire timer, or target hashed equal (a desync blind spot, since aim gates firing in CombatSystem). Fix: hash `Rotation.y`/`TurretRotation.y` on units and `Combat.fireTimer`/`Rotation.y`/`TurretRotation.y`/`AttackTarget` on buildings (all `hasComponent`-guarded). Extended `tests/core/SimulationHash.test.ts` with 6 `computeSimulationHash` equality tests (first coverage of that fn).
- **Process note**: bug-hunt agents were strictly read-only (no source reverts this time). Agents surfaced larger deferred items intentionally left for a future pass: full Sandworm/Harvest *system* state (worms/riders/mound/tickCounters) not in save (HIGH, but needs eid-remapped serialization); uncollected crates not persisted; BuildingDestruction large-building eid-recycle "zombie building" window + `suppressedEntities` leak on recycle (both need 1000+ removals to trigger); sandworm stale `huntingEid` same-owner recycle; `WORM_SPICE_DESTROY_RATE` 0.1-vs-200 constant mismatch.

### 2026-06-24T05:35UTC - Bugfixes: Pathfinding Discard, Multi-Turret Lookup, Corpse Shot, Strategy Recycle
- **Four genuine bugs** found via 4 parallel read-only bug-hunt agents, each verified by reverting the fix and watching the new test fail. Suite: **843 pass / 65 files** (was 831/62). Typecheck + production build clean. Adversarial read-only review of the final diff: all four correct, no regressions, set/delete coverage cross-checked.
- **Units beelined at impassable targets; the A* path was discarded every tick** (`MovementSystem.ts`). The staleness check compared the cached path's *last waypoint* against the raw `MoveTarget`; but `PathfindingSystem.findPath` remaps an impassable target (building/rock/wall) to the nearest passable tile, so the endpoint legitimately differs by >2 units. In async mode (the gameplay default) the freshly-computed route was deleted before it was ever followed, and the unit perpetually chased a straight-line stub into the obstacle. Fix: track the destination each path was *requested* for (`pathTarget` map) and invalidate only when the commanded `MoveTarget` changes. `pathTarget` set at all 3 path-creation sites, deleted/cleared at all 8 teardown sites (mirrors `paths`). New `tests/simulation/movement-pathing.test.ts` drives a real MovementSystem+async pathfinder around a cliff wall.
- **Multi-turret units' weapons/AI-roles silently broke** (`RulesParser.ts` + 6 consumer files). 8 units (Devastator, Kobra, Flame Tank, Kindjal, Buzzsaw, Mortar Inf, ADV Sardaukar) store `TurretAttach` as a comma-separated list ("HKDevastatorGun, HKDevastatorMissile"); only `checkTurretDeployRestriction` split it. The rest looked up the whole joined string → miss → AI tagged them `scout` (never counted toward composition, never led counter-waves), `getBulletDef` fell back to 100 damage, `EntityFactory` defaulted attackRange/rof, and Sidebar/Mentat/SelectionPanel showed no weapon stats. Fix: new exported `primaryTurretName()` helper applied at AIPlayer:1202, CombatSystem ×3, EntityFactory ×2, Sidebar ×2, MentatScreen ×2, SelectionPanel. No-op for single-turret units (parser already trims). New `AIPlayerRoleClassification.test.ts` + 6 `RulesParser.test.ts` helper tests.
- **Dead units fired a "corpse shot"** (`CombatSystem.ts`). The per-entity firing loop snapshots `combatQuery` (no Health) and guarded only disabled/suppressed — not `Health<=0`. A unit killed earlier in the same tick is still in the snapshot (removal deferred ~13 ticks) and `unit:died` already unregistered its weapon, so it decremented its fire timer, re-acquired, and fired with the fallback 100 damage. Fix: `if (Health.current[eid] <= 0) continue;` at loop top (after the pre-loop DoT/suppression timers, which must still run). New combat test asserts a dead attacker emits no `combat:fire` and deals no damage.
- **AI commanded recycled foreign units** (`AIPlayer.ts` `createStrategyWorldView`). The data-driven StrategyRunner's `isUnitAlive`/`getUnitPosition` checked only `Health>0`, no owner — same recycle-hijack class as the already-fixed `scoutEntities`. A dead assignee's bitecs id reused by another player's unit before the next strategy tick (~75) stayed assigned and got move/attack-move orders. Fix: re-validate `Owner.playerId === playerId` (all StrategyRunner call sites operate only on own units). Data-driven mode is wired (`SystemInit.ts:291`, all enemy AIs). New `AIPlayerStrategyRecycle.test.ts`.
- **Process note**: review agent run strictly read-only (worktree-free); did not revert source. Also bumped the heavy `TokSaveRestoreCorpus` test (229 missions × 2 traces in one case) to an explicit 30s timeout — it was flaky under parallel suite load against the default 5s. Deferred candidates surfaced by agents: HarvestSystem/SandwormSystem internal `tickCounter` not saved (save/load determinism); SimulationHash omits `Rotation.y`/`TurretRotation.y` + building `Combat.fireTimer` (latent desync blind spot) — left for a future pass.

### 2026-06-18T06:50UTC - Bugfixes: Carryall Delivery Speed, Transport Save/Load Dup, AI Scout Recycle, Repeat Pop-Cap
- **Four genuine bugs** found via 4 parallel read-only bug-hunt agents (across Production/SaveLoad, Ability/Superweapon/Sandworm, Movement/Delivery/Destruction, AI/Combat), each independently verified by reverting the fix and watching the new test fail. Suite: **831 pass / 62 files** (was 823/59). Typecheck + production build clean. Adversarial read-only review of the final diff: no regressions.
- **Carryall delivery flew ~33x too slow** (`DeliverySystem.ts`). `CARRYALL_SPEED = 0.6` was assigned to `Speed.max`, but `MovementSystem` scales velocity by `*0.04` per tick, so the carryall moved 0.024 u/tick vs a normal unit's ~0.8. The real Carryall is `Speed=20` in rules.txt. Scripted `.tok` reinforcements (CarryAllDelivery/Delivery/StarportDelivery) crawled across the map and effectively never arrived (units only spawn on arrival). Fix: `CARRYALL_SPEED = 24` (raw rules units, faster than ground units). New `tests/simulation/delivery.test.ts` drives a real MovementSystem and asserts the delivery completes within budget.
- **Transport passengers duplicated + orphaned on save/load** (`SaveLoadSystem.ts` + `AbilitySystem` contract). Loaded passengers are parked at (-999) but stay live entities in `unitQuery`, so `buildSaveData` saved each one BOTH as a standalone off-map ghost AND as the APC's `passengerTypeIds`. On load the APC respawned fresh passengers while the -999 ghosts were also restored — permanent invisible units that count toward the cap. Fix: collect all transport-passenger eids and skip them in the standalone-unit save loop (they're recreated from the APC). New `tests/core/SaveLoadPassengers.test.ts`.
- **AI hijacked recycled foreign units via scout tracking** (`AIPlayer.ts`). `scoutEntities` was pruned only on `Health<=0`, never re-validated by owner — unlike `defenders`/`specialEntities`. A dead scout's bitecs id can be recycled into another player's unit before the 100-tick `manageScouting` prune; the stale entry survived and `assignNextScoutTarget` issued move orders to the foreign unit (MovementSystem moves any entity with `MoveTarget.active===1` regardless of owner). Fix: add `Owner.playerId[eid] !== this.playerId` to the prune. New `tests/ai/AIPlayerScouting.test.ts` (first `tests/ai/` coverage).
- **Repeat production stopped one short of the pop cap** (`ProductionSystem.ts`). The repeat-requeue gate added `+1` "to account for the not-yet-spawned unit" — but `production:complete` is emitted synchronously and its handler spawns the unit synchronously (`EventHandlers.ts:658`), so `unitCountCallback` already counts it. The `+1` double-counted → cap filled to 49/50. Fix: drop `+1` to match the `canBuild` check (`count + queued < maxUnits`). Strengthened `tests/simulation/production.test.ts` with an exact-fill-to-cap test.
- **Process note**: this time review agents were run strictly read-only (per last session's note); none reverted source. Bug-hunt agents also surfaced lower-severity candidates intentionally deferred (large-building destruction recycle window in `BuildingDestructionSystem`; AI superweapon idle when enemy has no buildings; cosmetic `Math.random`/`setTimeout` in sim VFX) — left for a future pass.

### 2026-06-17T23:15UTC - Bugfixes: Pathfinding Simplify, Formation Speed Cap, Harvester State Cleanup
- **Four genuine single-player gameplay bugs** found via parallel bug-hunt agents, each verified by reverting the fix and watching the new test fail (recent-commit convention).
- **`simplifyPath` left every other collinear waypoint** (`PathfindingSystem.ts` + the duplicate copy in `workers/pathfinder.worker.ts`). It compared raw displacement against the last *kept* point; once one collinear point was dropped, that anchor sat 2 steps back so magnitudes no longer matched and the next point was wrongly kept. A straight 11-tile run simplified to 6 points instead of 2; a pure diagonal to 4 instead of 2. Fix: compare `Math.sign` of step directions against the immediate predecessor `path[i-1]` (every reconstructed segment is a unit grid step, so axis-sign uniquely picks one of 8 headings). **Both copies synced** — production prefers the async worker, so fixing only the sync class would have left the browser path unchanged (caught in review).
- **Formation speed cap went stale** (`FormationSystem.ts`). `slowestSpeed` was computed once at creation and never recomputed; when the bottleneck unit died/arrived/broke for combat, survivors stayed capped to the departed unit's speed for the rest of the move. Fix: `recomputeSlowest(group)` helper, called on create + every membership change that leaves the group alive (`removeFromFormation`, `update()` prune).
- **Harvester `fleeing` not cleared on death** (`HarvestSystem.ts`). Death branch deleted `harvestTimers`/`airlifting` but not `fleeing`; the expiry loop only purges ids absent from `harvestQuery`, so a bitecs-recycled harvester id inherited a stale flee flag → sat idle (handleIdle short-circuits) and the debounce blocked it from fleeing for ≤250 ticks. Fix: `fleeing.delete(eid)` in the death branch (same class as the recent LockstepManager recycle fixes).
- **Harvester teleport-unloaded when carryall lost mid-airlift** (`HarvestSystem.ts`). If a Hanger was destroyed during the ~2s airlift, the next tick skipped the airlift branch and fell through to `UNLOADING` (airlift had zeroed `MoveTarget.active`, so the "still moving" guard passed) — delivering spice from the harvester's in-air position. Fix: in `handleReturning`, if `airlifting.has(eid)` for a now-non-carryall owner, drop the airlift, reset `Position.y`, and `returnToRefinery()` to resume a ground return.
- Tests: +1 pathfinding (corner-preservation) + strengthened 2 to exact counts; new `tests/simulation/formation.test.ts` (5); +3 harvest (recycle-flee, mid-airlift carryall loss, idle/flee). Suite: **823 pass / 59 files** (was 814/58). Typecheck + production build clean.
- **Process note**: the code-review subagent (general-purpose, write-enabled) reverted `PathfindingSystem.ts`+`HarvestSystem.ts` to prove tests non-vacuous and left them reverted; had to re-apply. Run review agents read-only or in a worktree next time.

### 2026-06-17T04:40UTC - Bugfixes: AI Harvester Flee + LockstepManager Determinism
- **AI harvesters never fled when damaged** (active gameplay bug, every match). `HarvestSystem`'s flee-on-damage logic listened to `unit:damaged`, but `CombatSystem` only emits that event for the *local* player (`targetOwner === localPlayerId`). `knownHarvesters` tracks ALL harvesters (via `harvestQuery`), so the mechanic was always meant to be universal. Fix: flee listener now subscribes to `combat:hit` (emitted for every hit, all owners, from the exact same point in `applyDamageToEntity`). Added `entityId` to the `combat:hit` payload (`EventBus.ts`, `CombatSystem.ts:696`).
  - **Semantic note**: `combat:hit` is not owner-gated, so a harvester caught in *friendly* AoE/splash now also flees (old `unit:damaged` excluded same-owner attacks). Arguably more correct; intentional. Spice-bloom AoE bypasses `applyDamageToEntity` so it still doesn't trigger flee.
  - Tests: `tests/simulation/harvest.test.ts` (7) — AI flee, glancing-hit no-flee, local-player regression, non-harvester ignore, debounce, RETURNING-guard, end-to-end via `CombatSystem.update()`. Verified 3/5 original cases FAIL against the pre-fix listener.
- **LockstepManager: three latent determinism bugs** (module built+ tested but not yet wired; `startRecording`/`ReplayPlayer.start` also never called). Fixed so it actually works when MP/replay is wired:
  1. **Desync detection never fired**: hashes are attached when `localTick % 25 === 0` but scheduled `INPUT_DELAY` (3) ticks ahead, so they live on ticks `≡ 3 (mod 25)`; `checkDesync` gated on `tick % 25 === 0` — a disjoint set. Removed the modulo guard; now gates on local-hash presence. Also `!localInput?.hash` → `=== undefined` (hash of 0 is valid).
  2. **Bootstrap deadlock**: local input always lands at `localTick+3`, so ticks 1..2 never got input and `tryAdvance()` stalled on tick 1 forever. Added `seedWarmup()` (constructor + `reset()`) to seed empty inputs for the warmup window.
  3. **Leaky cleanup**: old-buffer purge used `else break` assuming sorted Map iteration, but Maps iterate in insertion order; an early future-tick buffer made it bail and leak everything behind it. Removed the `break`.
  - Added `getBufferedTickCount()` diagnostic getter. Tests: `tests/net/LockstepManager.test.ts` (9, first `net/` coverage). Verified desync + cleanup tests FAIL against the buggy versions.
- Suite: 814 pass / 58 files (was 798/56). Typecheck + production build clean. Committed to `main`, not pushed (orchestrator handles push).

### 2026-06-11T01:00UTC - Maintenance: Suite Passes on Clean Checkouts + Repo Hygiene
- **Root cause of every-night nightly CI failures found**: full `vitest run` requires gitignored `extracted/MODEL0001/rules.txt` (proprietary game data, never in CI). 17 parity files crashed at collection/beforeAll, 10 GameFidelity tests failed. This is why the cron was red until disabled.
- **Fix**: new `describeWithRules(name, factory)` in `tests/parity/rulesOracle.ts` — skips suite AND suppresses factory when data absent (vitest executes skipIf'd describe bodies at collection, so factory suppression is required, verified on vitest 4.0.18). All 17 parity files + 3 GameFidelity describes converted. `REAL_RULES_REQUIRE=1` turns silent skip into hard fail (mirrors TOK_REFERENCE_REQUIRE `=1` convention — plain truthiness would make `=0` enable it).
- **Centralized rules.txt access**: exported `RULES_PATH`, `loadRawRulesText()`; killed ~10 duplicated path literals; GameFidelity now uses cached `getRealRules()` instead of re-parsing 224KB rules.txt per beforeEach (verified no test mutates the shared rules object).
- **tsx added to devDependencies**: `parity:source(:strict)` + 3 visual-oracle scripts referenced tsx but it was never declared — broken on clean install. Now: 13,400 fields, 0 mismatches, 1 documented divergence. Script exits 1 with clear message when data missing (both modes).
- **Hygiene**: removed accidentally-committed `C:\Users\User\screen.ppm` (1.4MB — filename invalid on Windows, broke `git checkout` there) and 3.2MB root screenshot; gitignore: `*.ppm`, `/Screenshot*.png`, `/C\:*` (root-anchored).
- **Bug fix in src/index.ts**: fetched `Rules.txt` but on-disk file is `rules.txt` — 404 on case-sensitive filesystems (Linux); worked only on APFS.
- Verified: with data 798/798 pass; without data 448 pass/17 files skipped/exit 0; REQUIRE=1 fails exit 1, REQUIRE=0 skips.
- **Option noted for operator**: rules.txt is 219KB text; force-adding it (like the 229 committed .tok files) would make parity tests CI-gating everywhere. IP call — not taken unilaterally.

### 2026-03-19T21:00UTC - Campaign Navigation: Root Cause Found + Path Forward
- **Root cause confirmed**: `selectScreenEntry("Campaign")` crashes because the Campaign mode handler (0x4E52B0/0x4E5320) dereferences `[0x808CDC]` (campaign state pointer) which is NULL on the title screen. The campaign state object is only created when entering campaign mode through the game's normal UI flow.
- **Proof**: `selectScreenEntry("Options")` works perfectly — game stays alive, `so=185`. Campaign is the ONLY entry that crashes.
- **Inline Bink patching works**: pokevp overwrites Bink DLL functions at their original addresses (0x1000xxxx range, already executable .text pages). VirtualProtect marks pages dirty → won't be evicted. No IAT patching or GDB needed for Bink.
- **Fake campaign state**: Tried allocating zeroed memory at 0x81A000, setting vtable=0x5C6718, difficulty, house index. Still crashes — the object needs deeply nested sub-objects properly initialized via C++ constructors.
- **Disassembly findings** (via sub-agent, full RE of mode handlers):
  - Game modes registered at 0x4E4E10: Load, Single, MPlayer, Skirmish, EasyCampaign, NormalCampaign, HardCampaign, Campaign, Internet, MainTutorial, Lan, Back, Options, Exit
  - Single handler (0x4E5090): `findScreen("MainMenuManager")`, sets `[obj+0xF4]=1` (gameMode=Single)
  - NormalCampaign handler (0x4E5320): reads `[0x808CDC]`, sets `[state+0xD38]=0x5C7FD0` (Normal difficulty), calls `openScreen("House", 1)`
  - Campaign state object layout: vtable at +0, house at +0x52C, difficulty at +0xD38, player objects at +0xC98, mission data at +0xCB8
  - Screen manager singleton at 0x809830 (different from TCP hook's 0x818718 screen stack)
  - openScreen at 0x4D8580, findScreen at 0x4D8440
  - No command-line args or IPC payload can bypass title screen — game always starts at title menu
- **Saved snapshots**: `title-clean-v2` (fresh game on title screen, new DLL, clean state), `desktop-new-dll` (desktop with DLL deployed, no game)
- **Next step**: Binary-patch GAME.EXE to add a NULL check before `[0x808CDC]` dereference in Campaign/NormalCampaign handlers, OR patch to call the Campaign state constructor before the handler runs

### 2026-03-19T12:00UTC - DInput Hook v2: Full Navigation Testing + Key Discoveries
- **Built & deployed new DInput hook** to QEMU VM via floppy image (game dir: `C:\Users\User\Emperor\`)
- **Snapshots**: `desktop-new-dll` (desktop + new hook DLL), `title-new-hook` (title screen + new hook running)
- **GDB direct shellcode works**: `title-to-campaign-inject.ts` — enters game context, writes Bink stubs via GDB (bypasses page permissions), calls prepScreen+openScreen+commitScreen → DEADBEEF+CAFEBABE confirmed
- **BUT**: Campaign map renders as static frame only. The shellcode's GetMessage loop replaces the game's real rendering loop → DInput polling stops, game frozen. Campaign-v45 has the same issue — it was never truly interactive.
- **Key discoveries**:
  - `pokevp` stubs crash (0xC0000005) because .data section pages are non-executable. GDB writes bypass this. Even with DEP=AlwaysOff, page-level NX is still set.
  - `selectFn(1)` from title screen enters a BLOCKING event loop (house-select screen's main loop). It doesn't return → HW breakpoint on crash handler never fires.
  - Interrupt after selectFn(1) lands in kernel mode. Single-stepping through kernel requires 50+ steps and still doesn't reach user mode. **Fix needed**: set breakpoint at PeekMessageA or similar frequently-called game function.
  - For interactive campaign: game MUST go through normal exit→relaunch flow (launcher re-launches GAME.EXE with campaign params). The shellcode shortcut only produces a static frame.
- **Path forward for interactive campaign**:
  1. **Option A**: Figure out the launcher's IPC protocol (0xBEEF message + shared memory) to launch GAME.EXE directly in campaign mode
  2. **Option B**: After selectFn(1) interrupt, use breakpoint at a game-loop function (e.g., hooked PeekMessageA) to re-enter game context, then call selectFn(3). Let the crash proceed normally → game exits → launcher relaunches in campaign mode → new DLL hooks the new process
  3. **Option C**: Wine backend (macOS) — game runs with macOS focus, DInput hook intercepts input. Wine doesn't need the relaunch workaround since it runs in a virtual desktop. But requires solving the macOS foreground focus requirement.

### 2026-03-19T09:00UTC - DInput Hook v2 Build + QEMU Deployment + Navigation Testing
- **Built updated DInput hook** (842 new lines): both QEMU (`dinput.dll`, TCP_HOST=10.0.2.2) and Wine (`dinput-wine.dll`, TCP_HOST=127.0.0.1) variants
- **New hook features tested**: `pokevp`, `forceclick`, `moveclick`, `timerscreen`, `timernav`, `houseselect`, `selectidx`, `gaslog`, PeekMessageA hook
- **Deployed new DLL to QEMU VM**: cold-booted Win7, copied via floppy image (mtools + QMP `change floppy0`), game dir is `C:\Users\User\Emperor\`
- **Saved snapshots**: `desktop-new-dll` (desktop with new DLL), `title-new-hook` (title screen, game running with new hook)
- **TCP hook confirmed working**: Hook polls 10.0.2.2:18890, all new commands respond correctly
- **Key findings**:
  - `wmkey 27` (Escape) successfully skips intro videos — confirmed WM_KEYDOWN delivery works
  - `screenentrysync Campaign` finds the correct screen entry but game crashes (0xC0000005) during transition
  - **Root cause**: Bink video stubs written via `pokevp` are on non-executable pages (PAGE_READWRITE .data section); game crashes executing them. GDB writes bypass page permissions — that's why GDB injection works but TCP doesn't
  - `forceclick` successfully moves cursor + forces GetAsyncKeyState/GetCursorPos but title menu ignores it (gas=3 total calls, not polled during menu)
  - `moveclick` pure DInput injection completes (state=7=COMPLETE) but menu still ignores clicks
  - PeekMessageA saw 8 mouse button events from forceclick but menu doesn't use PeekMessage for button detection
  - QMP keyboard (Down/Enter/Space) doesn't navigate title menu items
  - Title menu buttons resist ALL synthetic input methods — DInput, Win32 API, QMP keyboard, QMP mouse
- **GDB injection from title screen**: Created `title-to-campaign-inject.ts` — gets to game context, writes stubs, calls selectFn(1) for Campaign entry. HW breakpoint on crash handler fires but GDB register read fails. **Needs fix**: 2-step navigation (selectFn(1)→Campaign, then selectFn(3)→Atreides) and proper GDB error handling
- **Architecture conclusion**: GDB injection required for menu navigation (title→house-select→campaign). TCP hook handles in-game control (clicks, keys, observation)

## Key Findings

### Game Engine
- EBFD uses Intelligent Games' **Xanadu engine** (not W3D as sometimes claimed)
- W3D was Westwood's separate engine that later became SAGE for C&C Generals
- XBF is the Xanadu engine's 3D model format
- Game was the first Westwood-branded RTS to use full 3D
- Direct3D 7, 4:3 aspect ratios only

### The original's picture and sound (read from its files and its program)
- Ground: `mix(tile, test.CPT, its alpha) * (ambient + sun * (1 - texture.dat))`. No colour is ever lit brighter than it was painted, in none of its three parts: that makes the flat pools of light round blasts and keeps the houses' colours at night.
- Particles stand at their real depth, additive unless the texture's name has an `@`. At most 2,000 at once; below 25 pictures a second bursts are left out at random.
- A building that falls: one explosion, and each loose part of its ruin flies by itself. A machine: its death movement, ten scraps, one explosion, nothing else stays. Craters stay for good (`DamageToTile`, next picture at 64, 128, 192).
- Loudness: sliders 45/80/80, half volume is 10 dB less, 16 voices, the ear is the camera. `Range` of a sound is read and never used.
- Health is a ring over the head, no bar. Damage numbers do not exist.

### File Formats

#### Archive Formats: RFH/RFD (NOT .big)
EBFD does NOT use the .big archive format. It uses its own **RFH/RFD** paired archive system plus **BAG** files.

**RFH (Resource File Header) Structure:**
- Sequential records, each 24 bytes + variable filename length
- Offset 0-4: Filename string length (uint32)
- Offset 4-8: File date (uint32)
- Offset 8-12: Compressed flag (uint32)
- Offset 12-16: Compressed file size (uint32)
- Offset 16-20: Uncompressed file size (uint32)
- Offset 20-24: Start offset in corresponding .rfd data file (uint32)
- Offset 24+: Zero-terminated filename string

**RFD (Resource File Data) Structure:**
- Sequential data records as defined in the paired .rfh file
- **Stored (not compressed) entries have NO header.** Cutting six bytes off them too was a fault until 2026-12-31.
- If compressed, 6-byte header precedes data:
  - Offset 0-4: Uncompressed file size (uint32)
  - Offset 4-6: Magic number 0x78DA (zlib deflate marker)
- Compression: Deflate (same as zip - Huffman coding + LZ77)

**BAG Files:**
- Archive/container format for audio (music, dialog)
- Extractable but re-compression not yet supported by community tools

#### 3D Model Format: XBF
- Xanadu engine native 3D format
- 1521 XBF files in the game total
- Scene hierarchy with named objects
- 4x4 transformation matrices (column-major, 16 floats)
- Vertex geometry + normals
- Vertex animation with frame ranges (e.g., "Stationary: 104-133", "Idle", "Fire")
- Python library: xanlib (https://github.com/Lunaji/xanlib)
- Blender export supported via xanlib
- **FXData** in every .xbf: particle emitters, event timeline (show, hide, emit, sound, light), clip table. Decoded completely in `src/rendering/original/FxData.ts`
- Clip table: the name comes first, then its frame range. A movement may be made of several parts

#### Texture Format: TGA
- Standard TGA format for textures
- Referenced by XBF model files
- Name prefixes: `=` house colour patch, `!` adds light, `@` see-through by alpha, `%` lit by itself

#### Video Format: BIK (Bink Video)
- Cutscenes stored as .BIK files
- Located in DATA/MOVIES folder

#### Unit/Game Balance: rules.txt + artini.txt
- Text-based INI-style configuration files
- Must be placed in: `Westwood/Emperor/DATA/model/` (create "model" folder)
- Generated by TibEd tool, then hand-editable
- Controls: unit stats, costs, build times, movement speeds, turn rates, HP, damage, fire rates, attack ranges, harvester capacity, building properties
- Header text must match original for changes to register
- Multiplayer requires all players have matching rules.txt or "Out of Synch" error occurs

#### Map Format
- A map is `MAPS0001/#<id> .../test.xbf`: the ground as a model, and in its extra data heights, ground types, spice, base points and what stands there. Sections: docs/ORIGINAL_CAMPAIGN_FORMAT.md, 6. `test.CPF` is not passability.
- `assets/maps/*.bin`: 12 bytes (width, height as uint16), then three planes of a byte per tile: height, terrain (type 0-7 in the order of `[TerrainTypes]`, plus 128 where spice lies), texture. tools/convert_maps.py.
- Maps M45 to M51 have no spice at all.
- Official Map Editor released with patch v1.09 (beta, unsupported)
- test.lit: sun direction, then (ambient, sun) for units and (ambient, sun) for the ground; in our coordinates the sun is (x, y, -z). texture.dat: baked relief light, 8 texels a tile
- Maps without spice lie on other worlds (`src/config/Worlds.ts`): no worms, storms, blooms or thumpers there, and their dust is snow or earth.

#### Scale, speed, buildings (rules.txt against the models)
- 1 tile = 32 units of the models = 2 world units (`TILE_SIZE`); models are drawn at 2/32. An update is a tick, 25 a second.
- `Speed` is units per update, `TurnRate` radians per update. rules.txt has no acceleration for any unit: how units start and brake is ours.
- Who may go where: buildings on Rock only; vehicles on Rock, Sand, NBRock, Ramp; infantry also on InfRock; ORLaserTank, ORDustScout, ORAPC and ORDeviator also on DustBowl; worms on Sand.
- `Occupy`: one letter is one tile, the first row is the front. `b` wall; `s` free ground before the door, units pass and nobody builds; `d`, `p` docks and pads; `n` not part of the building. The rows without `s` are centred on the model's origin.
- `DeployTile = col,row` counts in the same rows. Factories have two, the first inside the door, the second outside. Refineries have three docks with a DeployAngle each.
- The front of an original model is its -z side.
- `AiSpecial` is a hint for how the computer forms its teams, not "campaign only". For sale is what ArtIni gives a build button, has a price and a building that makes it.
- `ai.ini` and `ai_difficulty.ini` differ by tech level, not by strength.

### Data Directory Structure (from resource.cfg)
```
MODEL_DATA    -> data/model/      (rules.txt, artini.txt, unit definitions)
AI_DATA       -> data/ai/         (AI behavior)
UIDATA        -> data/ui/         (user interface)
AUDIO         -> data/audio/      (sound effects)
3DDATA        -> data/3ddata/     (XBF models, TGA textures)
MAPS          -> data/maps/       (map files)
CAMPAIGN_DATA -> data/campaign/   (campaign definitions)
MISSION_DATA  -> data/missions/   (mission scripts)
SOUNDS        -> data/sounds/     (additional sound data)
STRINGS       -> data/strings/    (localization text)
SAVED_GAMES   -> data/saves/      (save game files)
```

CD disc data files:
- DIALOG.BAG - voice dialog audio
- MUSIC.BAG - music audio
- MOVIES0001.RFD/.RFH - cutscene video archives

### Modding Tools

| Tool | Purpose | Notes |
|------|---------|-------|
| **DuneEx** | View/extract/edit RFH/RFD/BAG archives | Primary extraction tool by Scorpio9a |
| **BagTool v0.3** | Custom BAG files for music/dialog | Can combine CD + HDD BAG files |
| **TibEd v1.53** | Generate rules.txt and artini.txt | Only tool that generates these files |
| **Dune Visual Mod Creator v1.12** | Edit unit/structure settings | Includes source code |
| **Emperor Ini Editor v0.6** | Edit rules.txt directly | Unit costs, build times |
| **Official Map Editor** | Create maps | Beta, unsupported, requires patch v1.09 |
| **Map Packer** | Pack/install custom maps | Required for sharing maps |
| **Dragon UnPACKer** | Extract BAG files | Third-party general archive tool |
| **xanlib (Python)** | Parse XBF 3D models | Export to Blender, handles all 1521 XBF files |
| **ebfd-re (GitHub)** | Format reverse engineering | IceReaper's project, C# |

### Unit Stats - All Three Houses

#### ATREIDES
**Infantry:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Scout | $30 | None | Unarmed recon, stealthed suit |
| Light Infantry | $60 | None | Assault rifle, anti-infantry |
| Sniper | $150 | None | Long-range anti-infantry |
| Kindjal Infantry | $150 | Upgraded Barracks | Pistol/deployed mortar |
| Engineer | $400 | Upgraded Barracks | Capture buildings, repair |

**Vehicles:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Sand Bike | $300 | None | Fast scout, anti-infantry |
| Mongoose | $800 | None | Bipedal mech, anti-armor |
| Harvester | $1000 | Refinery | Spice collection |
| APC | $600 | Upgraded Factory | Troop transport, stealthed when stationary |
| Repair Vehicle | $650 | Upgraded Factory | Repairs vehicles |
| Minotaurus | $1300 | Upgraded Factory | Artillery mech, anti-infantry/structure |
| Sonic Tank | $1400 | Starport | Sonic waves, friendly fire risk |
| MCV | $2000 | None | Deploys to Construction Yard |

**Aircraft:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Air Drone | $800 | None | Air-to-air |
| Ornithopter | $1000 | Upgraded Hangar | Missile strikes, needs rearming |
| Carryall | $1100 | None | Harvester transport |
| Advanced Carryall | $1800 | Upgraded Hangar | Any vehicle transport |

**Superweapon:** Hawk Strike (via Palace)

#### HARKONNEN
**Infantry:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Scout | $30 | None | Unarmed recon, stealthed |
| Light Infantry | $50 | None | Assault rifle |
| Trooper | $90 | None | Anti-vehicle, ranged |
| Flamethrower Infantry | $150 | Upgraded Barracks | Area denial, flame |
| Engineer | $400 | Upgraded Barracks | Capture/repair |

**Vehicles:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Buzzsaw | $350 | None | Fast scout, blade + cannons |
| Assault Tank | $900 | None | Standard anti-armor |
| Harvester | $1000 | Refinery | Spice collection |
| Flame Tank | $900 | Upgraded Factory | Dual flamethrowers, multi-target |
| Inkvine Catapult | $1000 | Upgraded Factory | Artillery, toxic residue DoT |
| Missile Tank | $1200 | Upgraded Factory | Anti-vehicle/aircraft |
| Devastator | $1750 | Starport | Heavy: dual plasma + missiles + self-destruct |
| MCV | $2000 | None | Deploys to Construction Yard |

**Aircraft:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Air Defense Platform | $1500 | None | Air-to-air + ground |
| Gunship | $1000 | Upgraded Hangar | Guided rockets, needs rearming |
| Carryall | $1100 | None | Harvester transport |
| Advanced Carryall | $1800 | Upgraded Hangar | Any vehicle transport |

**Superweapon:** Death Hand Missile (via Palace)

#### ORDOS
**Infantry:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Scout | $30 | None | Unarmed recon, stealthed |
| Chemical Trooper | $50 | None | Chemical weapon, area denial |
| AA Trooper | $100 | None | Anti-aircraft |
| Mortar Infantry | $100 | Upgraded Barracks | Deployed mortar, anti-vehicle |
| Saboteur | $150 | Upgraded Barracks | Suicide building destroyer |
| Engineer | $400 | Upgraded Barracks | Capture/repair |

**Vehicles:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| Dust Scout | $350 | None | Fast, can burrow for stealth |
| Laser Tank | $700 | None | Anti-armor hovercraft, laser reflects off shields |
| APC | $900 | Upgraded Factory | Missile-armed transport, shielded |
| Harvester | $1000 | Refinery | Spice collection |
| Kobra | $1200 | Upgraded Factory | Artillery, mobile fire, deployed extends range |
| Deviator | $950 | Starport | Converts enemy vehicles via missiles |
| MCV | $2000 | None | Deploys to Construction Yard |

**Aircraft:**
| Unit | Cost | Prerequisites | Role |
|------|------|---------------|------|
| AA Mine | $600 | None | Airborne ram mine |
| Carryall | $1100 | None | Harvester transport |
| Advanced Carryall | $1800 | Upgraded Hangar | Any vehicle transport |
| Eye In The Sky | $2000 | Upgraded Hangar | Drops Saboteur on target |

**Superweapon:** Chaos Lightning (via Palace)

### Sub-House Units

#### FREMEN
| Unit/Building | Cost | Prerequisites | Notes |
|---------------|------|---------------|-------|
| Fremen Camp | $600 / $1000 upgrade | Barracks | 0 power, trains Fremen |
| Fremen Warrior | $150 | Fremen Camp | Anti-infantry, stealthed, doesn't attract worms |
| Fremen Fedaykin | $250 | Upgraded Camp | Sonic beam weapon, can ride sandworms with Thumper Infantry |

#### SARDAUKAR
| Unit/Building | Cost | Prerequisites | Notes |
|---------------|------|---------------|-------|
| Sardaukar Barracks | $700 / $1000 upgrade | Barracks | -30 power, dark terrain only |
| Imperial Sardaukar | $300 | Sardaukar Barracks | Heavy infantry, machine guns, cannot be suppressed |
| Imperial Sardaukar Elite | $1100 | Upgraded Barracks | Rapid laser + melee, very tough |

#### IX
| Unit/Building | Cost | Prerequisites | Notes |
|---------------|------|---------------|-------|
| Ix Research Center | $1000 / $1500 upgrade | Factory | -60 power |
| Infiltrator | $500 | Ix Research Center | Suicide, stealthed, reveals stealthed enemies |
| Projector | $1500 | Upgraded Center | Creates holographic unit copies |

#### TLEILAXU
| Unit/Building | Cost | Prerequisites | Notes |
|---------------|------|---------------|-------|
| Flesh Vat | $1000 / $1500 upgrade | Factory | -60 power, dark terrain only |
| Contaminator | $300 | Flesh Vat | Infects organic units, replicates on kill |
| Leech | $800 | Upgraded Vat | Parasitizes vehicles, drains into new Leeches |

#### SPACING GUILD
| Unit/Building | Cost | Prerequisites | Notes |
|---------------|------|---------------|-------|
| Guild Palace | $2000 / $1600 upgrade | Factory | -180 power, dark terrain only |
| Maker | $1000 | Guild Palace | Heavy infantry, slow, doesn't attract worms |
| NIAB Tank | $2000 | Upgraded Palace | Multi-target electric discharge, can teleport |

**Sub-House Restrictions:** Ix and Tleilaxu are mutually exclusive. Up to 2 sub-houses in skirmish/multiplayer. Guild cannot be allied in campaign (only skirmish).

### Shared Building Tech Tree (All Houses)

| Building | Cost | Upgrade Cost | Power | Prerequisites |
|----------|------|-------------|-------|---------------|
| Construction Yard | $2000 (MCV) | - | 0 | None |
| Wind Trap | $225 | - | +100 | None |
| Wall | $20/tile | - | 0 | None |
| Refinery | $1500 | - | -40 | Wind Trap |
| Refinery Pad | $1200 | - | -20 | Refinery |
| Barracks | $225 | $800 | -20 | Wind Trap |
| Factory | $1000 | $1200 | -40 | Wind Trap |
| Outpost | $400 | - | -60 | Wind Trap |
| Machinegun Post | $550 | - | 0 | Barracks |
| Rocket Turret | $1200 | - | -75 | Barracks |
| Hangar | $1300 | $1200 | -50 | Factory |
| Landing Pad | $800 | - | -30 | Hangar |
| Starport | $1500 | - | -100 | Hangar |
| Palace | $1600 | - | -150 | Starport |

**Tech tree flow:** Wind Trap -> Refinery/Barracks/Factory -> Factory -> Hangar -> Starport -> Palace
**Upgrade unlocks:** Upgraded Barracks = advanced infantry; Upgraded Factory = advanced vehicles; Upgraded Hangar = advanced aircraft

### Veterancy System
- 3 ranks (chevrons), earned via combat kills
- Bonuses to HP/damage/range + special abilities at higher ranks
- Atreides unique: barracks veterans train new troops to next rank
- Harkonnen unique: units stay at full power until destroyed (no damage degradation)
- Ordos unique: units self-regenerate health

### What players stumbled over in the fight, and where the answer stands now
- Units that stopped at a cliff edge for good (M30): whole paths for groups, `src/simulation/Navigation.ts`. Checked on M30, M44, M50: all arrive.
- Harvesters in the sandstorm: they get out of its way by themselves (`HarvestSystem`, `STORM_REACH`). Checked: 11 storms on four maps, none lost.
- A slow death without a harvester: every refinery and pad gets its harvester back for nothing after `HarvReplacementDelay`.
- Aircraft that hung still before their target and stood inside each other on a pad: attack runs and a pad for each in `src/simulation/Aircraft.ts`. Close to its pad an aircraft must fly straight at it: with its turning circle it would go round it for ever.
- Hawk Strike and Chaos Lightning do no damage, although rules.txt gives `Hawk_B` and `Beserk_B` 1000: two branches read the original that way independently.
- North is up when the view begins, where low numbers on both axes lie at the lower right (`src/utils/Compass.ts`).

### Campaign
- Rules of the map, chapters, missions, difficulty: docs/CAMPAIGN.md. What the original's files say: docs/ORIGINAL_CAMPAIGN_FORMAT.md.
- No mission belongs to a territory, side houses join and leave by single missions, and only buildings outlive a battle: older notes here said otherwise.

### Currency
- Solaris (not "credits" though often called that colloquially)

### From the discs to the game
- In the browser src/import/ opens the player's own images, and the service worker answers the same addresses that a folder with unpacked files has.
- For Node and the dev server tools/setup-assets.sh unpacks everything to extracted/ and gamedata/. Models, maps, rules, texts, scripts, films are read as they are. Converted are only pictures (TGA to PNG, magenta is transparent), sounds (Opus, names in lower case) and the far ground of the maps.
- No text of the game lies in the repository: src/campaign/GameTexts.ts reads STRINGS0001 at the start.
- BAG entries: flags 1 stereo, 2 plain, 4 16 bit, 8 IMA ADPCM in blocks as in a WAV file, 32 MP3. The fifth number is the length of a block: without it every packed recording drifts and clips.
- The speech of the house discs is partly MP3: a converter that takes only .wav leaves out a third of it.

### Key Community Resources
- FED2k Forums: https://forum.dune2k.com/ (primary modding community)
- Dune2k.com: https://dune2k.com/ (downloads, editors, mods)
- CNCNZ.com: https://cncnz.com/games/emperor-battle-for-dune/ (unit/structure databases)
- ModDB: https://www.moddb.com/games/emperor-battle-for-dune/ (mods, downloads)
- GameBanana: https://gamebanana.com/games/3946 (mods, tutorials)
- ebfd-re (GitHub): https://github.com/IceReaper/ebfd-re (format reverse engineering, C#)
- xanlib (GitHub): https://github.com/Lunaji/xanlib (XBF Python library)
- pyBIG (GitHub): https://github.com/ClementJ18/pyBIG (BIG file library - for other Westwood games, NOT EBFD)
- ModdingWiki: https://moddingwiki.shikadi.net/wiki/Category:Westwood_Studios_File_Formats (Westwood format docs)
- XentaxWiki: http://wiki.xentax.com/index.php/Emperor_-_Battle_For_Dune_RFH (RFH format spec)

### 2026-03-20T04:00UTC - Stub binkw32.dll + Container Crash Root Cause
- **Built stub binkw32.dll** (51 exports, proper FakeBink handle) — prevents all Bink-specific crashes
- **Disassembled selectFn (0x4B09E0)**: full call chain from selectFn → 0x5253D0 → 0x4D8560 → deferred message → 0x4D27A0 → 0x4D2DB0 → 0x4D3E60 (std::wstring container assign)
- **Root cause of crash at 0x4D3FA0**: `std::wstring` container assignment function reads ESI from `[source_container + 0x14]` which contains 0x75A3B633 (Wine user32.dll internal address). This address was stored by Wine's WndProc/callback system into the game's screen manager container during runtime initialization. Zeroing the container doesn't help because the game rewrites it.
- **The crash cascade** (7-9 ACCESS_VIOLATIONs) happens in the deferred message handler path, triggered by selectFn posting a screen transition message
- **VEH-SKIP** catches all crashes and keeps the game alive, but the house selection logic doesn't complete (the crashing code IS the selection logic)
- **Campaign map DID render briefly** in the test without VEH-SKIP (confirmed via screenshot) — the selectFn transition partially succeeds before crashing
- **Stub binkw32.dll** is clean but doesn't fix this crash (it's not Bink-related)
