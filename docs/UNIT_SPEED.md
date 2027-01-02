# How fast units move

**A unit goes `Speed` thirty-seconds of a tile in every update, and the original makes 25 updates a second unless the player changes it.** A tank with `Speed = 5` needs 6.4 updates for a tile, a quarter of a second, and crosses 3.9 tiles a second.

Until 2027-01-01 this rebuild took `Speed` for its own units a second. That is 0.64 of it: everything but bullets went 16 tiles where it should have gone 25, while buildings, guns and harvests kept the right time. Now `SPEED_SCALE` in `src/utils/MathUtils.ts` turns the numbers of rules.txt into world units a second, and `EntityFactory` uses it once for every unit. The scene `speeds` in `tools/battle/scenes.ts` holds it.

**[exe]**: read in GAME.EXE 1.4.0.0 of the discs, address given. **[data]**: in the files. **[film]**: measured.

## Evidence

| What | Says | How certain |
|---|---|---|
| `Speed` is read from rules.txt as it stands and added to the place whole, once in an update, on the ground and in the air [exe 0x528167, 0x5641A0, 0x564B30, 0x442030] | no other factor | certain |
| 32 of these units are a tile [exe 0x4E5D60; data: maps and models] | the same measure as the models | certain |
| Every object is updated once in each update [exe 0x593F20] | | certain |
| Setting of the game speed 1 to 7: 8, 10, 12, 15, 20, 25, 30 updates a second. It begins at 6 [exe 0x507DE0, 0x509E80, 0x4C05D0] | 25 a second | certain for this version |
| The foot of a walking Mongoose slips back 3.24 units in each frame of its model, and its timeline gives it 3.29 a frame. `MechSpeed` says 3 [data: AT_mongoose_H0.xbf] | one frame, one update, whole units | certain |
| rules.txt: "game coord per update"; of the Ornithopter with 30: "don't go above 32" [data] | 32 would be a tile in an update | good |
| Two films of the original, seven measurements | `Speed`/32 tiles an update, within 4 % | good |

The films, by a player who used the setting 6 ([first](https://archive.org/details/emperor-battle-for-dune-pc-session-1-uhj-3um-lga-8g), [second](https://archive.org/details/emperor-battle-for-dune-pc-finale-y-1-df-y-7kj-tey), archive.org). Distances by buildings whose tiles are in the map's script, time by the picture's own steps, by money that runs out while a unit is trained, and by the clock of the reinforcements:

| Unit | `Speed` | tiles an update | `Speed`/32 |
|---|---|---|---|
| light infantry | 4 | 0.126 | 0.125 |
| harvester | 4 | 0.127 | 0.125 |
| assault tank, three times | 5 | 0.158 to 0.160 | 0.156 |
| flame or missile tank | 6 | 0.180, on low sand, which reads low | 0.188 |
| buzzsaw | 8 | 0.249 | 0.250 |

Guides, the manual and the forums give no speeds in numbers.

## Before and after

The same seeds both times. In both columns the walkers go at their `MechSpeed`; that came one commit earlier.

| | before | after |
|---|---|---|
| Robot, 40 missions on normal (14 of the story, 26 others) | 33 won, 4 lost, 3 open | 35 won, 3 lost, 2 open |
| Length of the missions won both times | 15.2 min | 13.1 min (median) |
| Computer, normal against normal, 12 battles of 45 min | 8 % came to an end | 50 % |
| hard against normal, 8 battles | hard won 8, after 17 min | hard won 8, after 15 min |
| normal against easy, 8 battles, most of them open after 45 min | normal won or led in 7 | in all 8 |
| Newcomer against easy, 6 battles of 30 min | won 5, 1 open | won 6 |
| Newcomer against normal, 6 battles | won 4, lost 1, 1 open | won 5, lost 1 |
| A harvester brings in a minute, 8 maps | 551 | 679 |
| The same with a Carryall for each | 795 | 886 |
| 200 units across each of 6 maps in 150 s | 85 to 100 % there | all there |
| Longest time one of them stood | 15.6 s | 13.0 s |
| First meeting of two computers | after 0.9 min | after 0.6 min |

Two things tipped. Eight idle men with rockets stop an engineer 6 times out of 10 and no longer always; with rifles they still do. And in the mission "Save the Duke" the robot won 3 of 25 battles instead of 11: Contaminators came half as far again before they were shot. In missions they fall sooner now by as much (`CampaignSpawn.ts`), and it is 9 of 20 again, against 8 of the same 20 before.

Measured again on 2027-01-02, against the branch whose units still went at 0.64, and whose walkers went at `Speed`: a Devastator 8 and not 1, a Mongoose 10 and not 3.

| | there | at the true speed | since leeches fall sooner |
|---|---|---|---|
| Newcomer against easy, 54 battles | won 54 | won 54 | |
| Newcomer against normal, 54 battles | won 42, lost 1, 11 open | won 46, lost 1, 7 open | |
| Robot, 227 missions on normal, the same start | won 217 | won 222 | won 225 |
| ATP3D5TLFail and HKP3M3TL, where leeches come all the time, 40 battles | won 20 | won 12 | won 28 |
| HKENDMission, 20 battles | won 20, after 21 min | won 17, after 29 min | won 20, after 26 min |
| ORENDMission, 12 battles | won 1 of 10 | won 7 | won 11 |

Newer terms of the computer players on Normal, measured on the same day: he puts up two turrets first, trains less from minute 10 on, grows from minute 20 on, and gives up when he has had no army for five minutes. Against easy the newcomer won 54 of 54, against normal 46 with 8 open after 30 minutes and none lost. Given 45 minutes he won 98 of 108 and lost 10, all of them after minute 30. The middle one of his victories comes after 21 minutes, before these terms after 13; 42 of the 98 come in minute 21, when a computer that is worn down gives up. Of the 227 missions the robot won 223.

Leeches have to come near like Contaminators, so in missions they too fall sooner, by as much as they come farther. The final battle of House Harkonnen takes longer than it did, for its Devastators arrive minutes after the tanks.

## What changes the speed, in the original

- **Walkers** (`Mech`): their `Speed` counts for nothing. The timeline of the model gives a pace for each part of the step, times 1.2. Over a whole step that is 0.96 for the Devastator, 1.86 for the Minotaurus, 3.29 for the Mongoose: their `MechSpeed` of 1, 2 and 3, which the original itself uses only to keep groups together.
- **Men under fire** go at a second number of `Speed`, and there is none in rules.txt: then it is half.
- **A hit** takes `HitSlowDownAmount` per cent, and this fades away evenly over `HitSlowDownDuration`. Here it stays whole until the end: a difference, left as it is.
- **Turning:** the more a machine looks away from its way, the slower it goes. There is no acceleration on the ground; how units start and brake here is ours.
- **Ground:** neither slopes nor kinds of ground nor damage change the speed. The way is measured flat.
- **Aircraft** gain 0.4 in each update, turn by twice their `TurnRate`, and slow down inside their turning circle until they look at the goal. The last two are taken over here: with the right speed a Carryall flew round its harvester and never came over it.
- **Worms and sandstorms** have a `Speed` like units and had the same fault. Bullets and the Death Hand were right.

## Not certain

- **How many updates a second people remember.** The films ran at exactly 20, although the player says "6, the default", and their clock of reinforcements counts 25 updates for a second. In the program of the discs 20 is the setting 5. It may be another patch or a limit on pictures a second. Our rules make 25 steps a second. So a tank here now makes 3.9 tiles a second, in the films 3.1, before this change 2.5. Against everything else in the game (guns, building, spice) it is right either way, and the whole game here runs a quarter faster than those films. The game speed would change that, not this number.
- **In games over a network** the original does not keep to the player's setting: one kind of game begins at 20 updates a second [exe 0x509E80], and the host sets the rate anew by the slowest machine's pictures a second [exe 0x509FE0]. A finding only: our rules stay at 25 steps a second everywhere.
- Nothing faster than 8 was measured in a film. For trikes, hovercraft and aircraft the program alone speaks.
- **Feet:** those of the walkers fit the ground. Men slide, in the original too: their feet go back by about 2 units in a frame, and they move by 4 to 6.
