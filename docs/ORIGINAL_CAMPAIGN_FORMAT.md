# What the campaign's original files say

Read from the files and from the program of 2001, and written down in own words. How the campaign works here stands in [CAMPAIGN.md](CAMPAIGN.md).

**[data]**: read from the files. **[exe]**: read in the disassembly of GAME.EXE (2,449,408 bytes, 15 May 2001), address given; `tools/campaign/exe.py` prints
instructions at an address. **[guess]**: not proven.

| In the game | from |
|---|---|
| texts | `STRINGS0001/*.txt`, read by src/campaign/GameTexts.ts |
| mission scripts | `MISSIONS0001/*.tok`, read by src/campaign/scripting/tok/TokParser.ts |
| what stands on a map | `test.xbf` of the map, read by src/campaign/Battlefield.ts |
| shapes of the territories | `UI0001/FRONTEND/CAMPAIGN.XBF`, read by src/ui/campaign/ArrakisShapes.ts |
| recordings of a text | `Sounds/sounds.txt` and `Dialog/*.txt`, read by src/audio/SoundTables.ts |
| films | `UI0001/MOVIES.TXT`, written down in src/campaign/Films.ts |
| table of missions, names in scripts | `header.tok` and rules.txt, written to src/campaign/MissionPool.ts and TokNames.ts by tools/mission_pool.py and tools/tok_scripts.py |

## 1. The .tok format [data]

    0  uint32 size    4  uint32 number of zero bytes    8  payload

Payload, one token after another:

| byte | operand bytes | meaning |
|---|---|---|
| 00 | - | end of line |
| 01..7F | - | the ASCII character itself: digits ( ) , |
| 80 | 2 | function (0..161) or keyword (162..180) |
| 81 | **1** | variable number = byte & 7F |
| 82 | 2 | object type (index into the object table) |
| 83 | 2 | message id |
| 84 | 2 | tooltip id |

Two operand bytes are `lo hi`, each with bit 7 set: `value = (lo & 0x7F) | ((hi & 0x7F) << 7)`.
Numbers are plain ASCII digits. Function and keyword numbers in `TokTypes.ts` (FUNC, KW) are right.

Counts over all 228 scripts with this rule: functions 0..180, variables 0..112, objects 54..390, messages 5..2269,
tooltips 6..189, nothing left over. There are 1715 calls of Message (function 45) and 1715 message ids.

Examples (bytes from the files):

| bytes | meaning |
|---|---|
| `80 80 80 28 29` | `ModelTick()` |
| `82 B7 82` in ATP1M4FR | object 311 = StoryFRFremen, tooltip 14 FremenScout |
| `82 FB 81` in HKStart | object 251 = ATInfantry |
| `83 CF 82` in ATP1D4FR | message 335 = ATP1D4FRa |
| DAT Save The Duke | object 390 = DukeAchillus |

### Object table [data]

Go through `MODEL0001/rules.txt` from top to bottom and append every entry of these blocks, repeated blocks where they stand:
ExplosionTypes, SpiceMoundTypes, SplatTypes, CrateTypes, DebrisTypes, BulletTypes, BuildingTypes, UnitTypes.
NOT counted: HouseTypes, TerrainTypes, ArmourTypes, WarheadTypes, TurretTypes, BuildingGroupTypes, UnitGroupTypes. Index from 0.

Landmarks: 0 Muzzle1, 51 ConceptualBullet, 111 HKSmWindtrap (first building), 245 HKScout (first unit), 338 TLTurret,
340 BombBomb, 348 StuntFrigate, 360 GUMegaCannon, 390 DukeAchillus (last; 391 entries).
Entries are used as they are: nothing is swapped by the house of the side.

### Message and tooltip ids [data]

All `STRINGS0001/*.txt` files, in alphabetical order without regard to case:
Atreides Mission Text Strings, E_Output_Extra_Text_Pickups, E_Output_Pickup, E_Output_Text_Pickup, Harkonnen mission text strings,
Ordos mission text strings, Text strings, UISPOKEN. UTF-16 with BOM. A line without a section open starts a section, `[END]` ends it,
lines that begin with `;` do not count. Sections of the same name (case-blind) are joined. The id is the 0-based place in the joined list.

| list | entries | used by |
|---|---|---|
| MissionMessages | 2273 | Message, TimerMessage. AT from 0, E_Output_Pickup from 502, E_Output_Text_Pickup from 1389, HK from 1391, OR from 1847 |
| ObjectTips | 267 | ObjectToolTip |
| MiniBriefing | 160 | header.tok |
| Briefing | 306 | header.tok |
| Debriefing | 475 | header.tok, won and lost |

Landmarks: message 23 ATP1M4FRa, 335 ATP1D4FRa, 901 HKstart1, 1098 ORstart1, 1391 HKP1M1FRa, 1847 ORP1M1FRa. Tooltip 14 FremenScout, 69 Ghola.
Ids are global. The key (for example ATP1M4FRa) is also how the recording is found, see below.

## 2. header.tok: the mission table [data, meaning from exe]

uint32 count = 228, then 228 records of 232 bytes. Loaded at 0x4F6D80, record size in the code is 0xE8.
Houses: 0 AT, 1 OR, 2 HK, 3 IX, 4 TL, 5 FR, 6 IM (Sardaukar), 7 GU, 8 and 9 unused. Note: Ordos is 1, Harkonnen 2.

| offset | type | meaning |
|---|---|---|
| 0 | text | file name without .tok, then "txt"; bytes after the first zero are rubbish |
| 52 | int32 | the side this mission is about: the side house, or in a defence mission the great house that strikes (0x4F6B7A) |
| 56+p | byte | may be offered in phase p (0..15) |
| 72 | int32 | the phase it belongs to; 20 = forced only, -1 = never |
| 76..78 | byte x3 | playable by AT, OR, HK |
| 86..88 | byte x3 | enemy may be AT, OR, HK |
| 96 | byte | 0 in all 228. The code has a second way of choosing missions behind it, with the relations; it never runs |
| 97 | byte | 1 = defence mission (134), 0 = attack or special (94) |
| 100 | int32 | how many turns it stays on offer on its territory |
| 104, 108 | int32 | mini briefing, briefing (ids, -1 = none) |
| 112, 116 | int32 | debriefing when won, when lost |
| 120, 124 | int32 | record number of the defence mission that follows when this one was won / lost, -1 = none |
| 128, 132 | int32 | a follow-up for a neighbouring territory, by outcome; -1 in all 228 |
| 136+4h | int32 | relation needed with house h to be offered: 1 = not negative, 2 = negative. Behind offset 96, so without effect |
| 176+4h | int32 | relation with h afterwards. 1: +1 when the task was done. 2: -1 when done. 3: +1 when failed. 4: -1 when failed (0x4F7440) |
| 216+h | int8 | 1 = h fights for you from this mission on, -1 = h leaves you, also in this mission (0x490D6D, 0x492986) |

Every byte not listed is 0 in all 228 records, except 228..231, which are always -1.

"Done" and "failed" mean what the script reported with MissionOutcome(TRUE/FALSE), not who won the battle. [exe: byte +0x551 of the
campaign object, filled from the score object at 0x492903; that it is MissionOutcome is a guess that fits all texts]

## 3. Which mission is offered [exe unless said]

- Every territory holds a mission and a count of turns. After each round the count goes down; at 0, or when the phase no longer allows
  the mission, the territory gets a new one (0x4F61A0, 0x4F6540). Territories are dealt with in random order.
- Candidates: not used before, offsets 96 and 97 both 0, allowed in this phase (56+p), enemy byte 1 for the house that owns the
  territory (86..88), player byte 1 (0x4F6420, 0x4F60C0). One at random. A used mission is not offered again.
- So the number in the file name (ATP1M**4**FR) does NOT tie a mission to a territory. The map is the territory's own (T1..T33).
- Forced missions: `Forced Missions.txt`, territory numbers 0-based (32 = T33, 0 = T1, 30 = T31), record names as given there.
- **Follow-up**: after a battle the record in 120 (won) or 124 (lost) is the defence mission for the counterattack. If the great house in its
  offset 52 is one of the two enemies, that house must attack that territory next (0x4F6B40, 0x4933A2). ATP1M4FR leads to ATP1D4FR or ATP1D4FRFail.
- AI turn, for each of the two other houses (0x493300): draw 0..4. 0 = does nothing; 1 or 2 = attacks the human if it can; else attacks the other AI.
- D missions: plain after a won attack, `...Fail` after a lost one. Exceptions, so read the record and not the name: ATP1M19GN, HKP1M18GN and ORP1M16GN go to a
  `...Win` record when won and to the plain one when lost; ATP1M18SA goes to ATP1D18GN or ATP1D18SAFail; ATP2M16TL, ATp3M10FR, HKP2M12SM, HKP3M3TL and
  ORP1M13OR have the same record for both; ORP2M18TL has none.

Special missions by player, from offsets 72, 76, 86 [data]:

| phase | AT | OR | HK |
|---|---|---|---|
| 0 start | ATStart | ORStart | HKStart |
| 10 heighliner | Atreides Heighliner Mission | Ordos Heighliner Mission | HHK Heighliner Mission |
| 11 home defence | DAT Save The Duke | Ordos Homeworld Defense | none: phase 14 or 15 |
| 14 / 15 civil war | | | HHK Civil War Attack Mission / Defence Mission |
| 12 home attack on HK | Harkonnen homeworld assault_AT | Harkonnen homeworld assault_OR | |
| 12 home attack on OR | Ordos homeworld assault _Atreides | | Ordos homeworld assault |
| 12 home attack on AT | | T36 Atreides Homeworld Assault_OR | T36 Atreides Homeworld Assault |
| 13 end | ATENDMission | ORENDMission | HKENDMission |

ATTutorial has phase -1: it is the tutorial of the main menu, not the first mission of the campaign.
The map of a home attack is the VICTIM's: A1 Caladan, A2 Draconis IV, A3 Giedi Prime.
Which of the two follows is the jump point that was taken.

### Relations [exe]

One number from -3 to 3 for each pair of great house and side house, start and reset values at 0x4F7270:

| | IX | TL | FR | IM |
|---|---|---|---|---|
| AT | +1 | -2 | +1 | 0 |
| OR | +1 | +1 | -1 | 0 |
| HK | 0 | +1 | -2 | +1 |

After each mission of the human (0x4F72D0): if the phase NUMBER is higher than ever before, everything goes back to these values and the
mission's own change is skipped (so on reaching 10, 11 or 14/15, 12, 13). Otherwise every second mission each value below its start value rises by 1,
then the changes of offset 176 apply. As offset 96 is always 0, no relation ever decides anything in the shipped game: a favour display would
be true, but what wins a side house is offset 216.

I found no "alliance offer" and no limit of two: side houses join and leave through offset 216. The campaign screen says so BEFORE the attack (0x4849C8):
`ATallybreak1..4` when the mission would cost an ally you have, `ATallygain1..4` when it would win one you do not have
(1 Fremen, 2 Sardaukar, 3 Ix, 4 Tleilaxu; AT, HK or OR in front; in MissionMessages, AT at 710..717). That is the text for "what an attack here brings".

## 4. Territories [data, exe]

Start owners (0x4946E0), 1-based, all 33 owned, no neutral land:
HK 1-11. AT 12-14, 18-20, 24-26, 32, 33. OR 15-17, 21-23, 27-31.
`arrakis connections.txt`, line by line: Lines 34, 35, 36 are Giedi Prime (at 1), Draconis IV (at 31), Caladan (at 33).
Names: `#T2`..`#T36` in "Text strings.txt"; those of the three capitals, `#T1`, `#T31` and `#T33`, in E_Output_Text_Pickup.txt.

## 5. Phases and tech level [exe 0x495460, 0x495710, 0x495BF0; PhaseRules.txt]

- A battle counts whether won or lost, attack or defence. "Captured" counts battles won, a won defence too.
- A phase ends when all of its Battles, Captured, Phase conditions hold, OR when MaxBattles is reached; with JumpPoint also the jump point must be taken.
- Phases 1 and 2 have Battles 2, Captured 1, MaxBattles 2: they always end after two battles.
- JumpToChoice1 is the special mission's phase. After it the campaign goes on at the phase before it plus 1 (1 to 10 to 2, 2 to 11 to 3, 3 to 12).
  For Harkonnen 11 is replaced by the choice 14 or 15. Phase 13 decides the campaign: won or lost.
- Not found out: what the original does when a special mission before 13 is lost. MOVIES.TXT has a "phase failed" film for 0, 10, 11, 12, 14, 15, so a loss is
  shown; whether it repeats the mission I do not know.
- Tech level starts at 1. `[Tech Level N]` is the condition to LEAVE level N, not to reach it. So: 2 on entering phase 1, 3 after the first captured,
  4 on phase 2, 5 after a captured, 6 on phase 3, 7 after one captured, 8 after two more, end at phase 12. At most one step per battle; the counters start again at each step.
- 0x495420 hands out "current + 1", without the + 1 in phases 1 and 2 when its argument is set, at most 8. Its callers I did not follow: check before you use the numbers above for the player.
- Money: CampaignAttackMoney 5000, CampaignDefendMoney 2500 (rules.txt [General]).

## 6. Maps [data]

The scene of `MAPS0001/#<id> .../test.xbf` carries the map in its extra data: sections `A000 <number>`, length, content. Coordinates are in units of the game, 32 to a tile.

| section | content |
|---|---|
| 1 | height of each corner of a tile, float32, (width + 1) x (height + 1) |
| 2 | width and height in tiles |
| 3 | ground of each tile, in the order of `[TerrainTypes]` in rules.txt: 0 Sand, 1 Rock, 2 Cliff, 3 NBRock, 4 InfRock, 5 DustBowl, 6 MapEdge, 7 Ramp |
| 4 | 255 where spice lies |
| 5 | points by group and kind, names of 20 letters: "Base" has Default, Primary ... where a base may start |
| 7 | what stands there: name, x, owner, z, quarter turns clockwise as seen from above, from a front that looks away from the usual view. Owner 0 the player, 1 the computer's house, 2 nobody, 3 everybody's enemy |

The look of the ground lies beside it. [data, exe 0x425BA0, 0x54EE00, 0x539000]

| file | content |
|---|---|
| `test.CPT` | the "wash": a picture painted over the whole map, 8 points a tile. Width and height (2048), then 64 pieces of 256 x 256 in DXT3, row after row. Alpha is how much of it covers the pictures of the tiles |
| `texture.dat` | baked light, 2048 x 2048 bytes, 8 a tile: 0 full sun, 255 shade |
| `test.lit` | direction of the sun (x, y, -z), ambient and sun for the models, ambient and sun for the ground |
| `test.CPF` | 256 x 256 points RGB565, one a tile: mix(white, wash, alpha) in the light of the ground, for graphics cards that had no room for the wash. Older notes took it for what can be passed, and `test.CPT` for heights |

The ground is `mix(tile, wash, alpha) * (ambient + sun * (255 - light) / 256)`, in display colours. Spice is 1 to 4 triangles of `spicetga_32` on a tile,
18 units in radius give or take 6, blended over it without light [exe 0x542F50]. While a building is placed `Placement/build_building`, `build_skirt` and
`build_cantbuild` stand on the tiles.

## 7. Recordings [data]

`sounds.txt` has the sections of the text files again, with a row `key  code` for every part that is spoken. The code without its last letter, the language, is an
entry of `Dialog.txt` and the lists it includes, and the Data of that entry names the recording in a DIALOG.BAG. Packed recordings are IMA ADPCM in blocks as in a
WAV file, each with its first sample and step in front; the last number of a BAG entry is the length of a block.

## 8. Films [data]

MOVIES.TXT: a row is key, group, film, TRUE when another one follows, disc. `HouseIntro` has Ordos and Harkonnen the wrong way round, and the comments at
HouseWona and HouseWonb name the wrong brother: a is Gunseng, who rules after phase 14, b is Copec, after phase 15. A05_F01 is on the disc and no event names it.
SubTitle.ini has captions for places only, not for speech. Each film has one key frame, its first.
