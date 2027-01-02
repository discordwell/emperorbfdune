# The campaign

How the campaign works here, and where it leaves the original of 2001. The rules were read from the original game and written down in own words.

## The map

Arrakis has 33 territories. Each of the three great houses starts with eleven; nobody else owns land. Three of them are capitals: 1 (Harkonnen), 31 (Ordos), 33 (Atreides). The player plays one house and always begins with the same map.

A round goes like this:

1. The player attacks a neighbouring territory. There is no passing.
2. The first enemy house moves, then the second. They attack the player or each other, and the player is attacked exactly once in every round.
3. New missions are dealt to the territories that can be attacked.

**What a territory gives.** In a battle, each side gets reinforcements from every territory of its own that touches the battlefield: the first delivery after about four minutes, then one every four to five minutes. Where the attack comes from decides where the attacker enters. Buildings that outlive a battle stand there again at the next one.

**Reserve armies** belong to the player alone. One comes after each mission of the story. An army can move to a neighbouring territory of his own, and joins a battle there or next door. Armies that took part are spent, except one that stays on the conquered land.

**Retreat.** Ten units off the map within three minutes save an army; the battle is lost.

## The chapters

In this order:

| Phase | What happens |
|---|---|
| 0 | First mission of the house |
| 1 | Two battles: one attack, one defence |
| 10 | The Heighliner |
| 2 | Two battles: one attack, one defence |
| 11 | The home world is attacked (Atreides, Ordos). Harkonnen: the player takes a brother's side and fights one of two battles of the civil war (14 or 15) |
| 3 | War over the map until the player takes an enemy capital |
| 12 | Attack on the home world of the house that held that capital |
| 13 | The last battle |

Taking a capital has a mission of its own. The campaign is lost after too many lost battles in the third chapter, with a lost attack on a capital, or when a territory in front of one's own capital falls.

## The missions

There are 228 scripts. A script does not belong to a territory: it is dealt at random from a pool that fits the chapter and the houses. `ATP1M6FR` reads: Atreides, pool 1, attack (`M`) or defence (`D`), number 6, about the Fremen.

- **Goal and victory are two things.** A battle is won when the enemy has neither a building that counts (walls and small windtraps do not) nor an MCV. The script's own goal decides what the mentat says afterwards, which mission of defence follows in the same round, and who becomes a friend.
- **Side houses** (Fremen, Sardaukar, Ix, Tleilaxu, Guild) become friends or turn away through these missions. A friend lends buildings and units in the battles that follow.
- **Missions of the story** end by their script alone. No reinforcements, no retreat. A lost one can be fought again.

## Start of a battle

| | Attacker | Defender |
|---|---|---|
| Money | 5000 | 2500 |
| Base | one MCV | construction yard, barracks, refinery, two windtraps, or what still stands |
| Units worth | 20 | 5 |
| Each reserve army | 20 | 20 |

The worth of a unit is `ReinforcementValue` in rules.txt: a light infantryman 1, a battle tank 6 or 7.

## Difficulty

The steps are two tables of data: [CampaignDifficulty.ts](../src/campaign/CampaignDifficulty.ts) for the map, `campaign` in [Skill.ts](../src/ai/Skill.ts) for the battle.

On the map, "normal" is the original:

| | Easy | Normal | Hard |
|---|---|---|---|
| Lost battles that end the third chapter | 8 | 5 | 5 |
| Territories before the capital that may fall | 1 | 0 | 0 |
| A lost battle can be fought again | always | capitals and story | capitals and story |
| Reserve army after a mission of the story | yes | yes | no |
| Enemy houses | may rest | may rest | never rest, and push for the capital |

In battle, against an enemy whom the briefing calls a normal attacker:

| | Easy | Normal | Hard |
|---|---|---|---|
| First attack, not before minute | 8 | 6 | 4 |
| Quiet after an attack, in minutes | 4 | 1.5 | 0.7 |
| Units in the first attack at most, and more with each minute after it | 6, +0.75 | 10, +1.5 | 20, +2.5 |
| Nobody attacks in the first mission for | 150 s | 100 s | 50 s |
| Builds a lost yard again, gets help from a side house | no | no | yes |
| The mentat says of an attack | from where, and who | from where | nothing |
| And before the men of a script set out | 30 seconds before, for 20 or more 2 minutes, with a clock | the same | nothing |
| New men on the Heighliner of the Harkonnen, when three are left | twice | once | never |
| The computer's reinforcements grow, and it attacks with everything when clearly ahead, from minute | never | 30 | 20 |
| The player's buildings mend by themselves | yes | no | no |

The words in the briefing ("weak", "strong", "attacker", "defender") change first troops, turrets, size and pace of the attacks: `WORDS` in Skill.ts. The strength bar counts the same numbers.

## What the player is told

[StoryGoals.ts](../src/campaign/goals/StoryGoals.ts) says for every mission of the story how it is won and lost, what is to be done, from when on, with whom or what, and when it is done. [MissionGoals.ts](../src/campaign/goals/MissionGoals.ts) looks at it once a second. The list under the clock, the marks in the picture and on the radar, the briefing and the page "Mission" all come from there. On a phone the list is one line that a tap opens.

Half of the battles for a territory have a second task, which does not decide them. [SecondTasks.ts](../src/campaign/goals/SecondTasks.ts) has its words and who is meant; the list calls it "Bonus", and the result page uses the same words. Whether it was done, the script alone says with `MissionOutcome`: `TRUE` ticks the line off, `FALSE` strikes it out, and what it says before the first step is only where it starts. Where a script keeps to itself that nobody can do it any more, the table says so (`lost`).

- The numbers of variables are those of the scripts in `decompiled_missions/`.
- A target that the original leaves to the search is shown as an area until the player has been there.
- In a battle for a territory the last three buildings, or the base of an enemy who has not been seen for a minute, are marked.
- Idle men spare what has to be taken.
- A loaded battle starts paused. In a pause one looks about, selects, gives orders and places buildings: the next step has begun then, and the rest of it waits (`Game.begin`).
- What a clock counts down to, and who is meant where a script of a territory does not say it, stands in [MissionHelp.ts](../src/campaign/MissionHelp.ts).

## The training

It is our own course and not the original's script: 18 steps, each of which stays until it is done. [LessonSteps.ts](../src/campaign/LessonSteps.ts) has the steps, [Teacher.ts](../src/campaign/Teacher.ts) leads through them. No storms and no worms come there. Whoever loses his soldiers in the defence finds the raiders gone back until five new ones stand at the ramp.

## With friends

The button "With a friend" stands over all screens of the campaign. How it works: [playing together](TOGETHER.md#a-campaign-together).

## Where it leaves the original

- An enemy's temper is rolled once a turn: what the map shows is what one fights.
- Battles between the enemy houses do not change the player's friends. In the original they did, by mistake.
- Looking at a territory uses nothing up. In the original its mission was lost by clicking on it.
- The enemy houses never attack a capital. In the original that could hang the map.
- Land that was explored, craters and spice are not kept from one battle to the next; buildings are.
- In battle the rules are those of every skirmish: a hit takes less than in the original, so fights last longer. Only Contaminators fall faster than they did, since one touch of theirs kills, and so does the base that ends the lesson. Leeches fall a little sooner than in a skirmish.
- The computer leads its army better than the original's, so it gets a smaller one: the original's table by tech level, times what [Skill.ts](../src/ai/Skill.ts) says for easy, normal and hard.
- In the first mission of a house nobody attacks at the beginning, and the enemy's guard grows while the player builds.
- Fewer nameless men come in the raids of the mission scripts on easy and normal.
- The mentat warns of the bomb on a gift of the smugglers (ATP2D11SM, HKP2D12SM) eight seconds after it has come, and from then on everybody shoots at it. In the original he does so 20 or 32 seconds after the harvester has met somebody [exe 0x4F0CA7]. By then it has blown up in the base, unless the player has men far outside.
- The last chapters (capitals, home worlds, civil war, final battle) are milder on easy and normal: what their scripts send has less health, the computer gets less of their money and the player more, and their clocks run half as long again on normal and twice as long on easy. The numbers stand in `lastChapter` in Skill.ts; hard has the original's.
- The three final battles come one thing after the other on easy and normal: the first army of the script is smaller, its armies have less money to go on building, and the computer itself only defends at first (`finalBattle` in Skill.ts).
- On easy and normal no barrels lie beside the ships that have to fall on the Heighliner of the Harkonnen: they went off with the ship and took the whole squad along. The mentat names barrels when the player's men come near the first ones.
- A mission of the story that can no longer be won ends after a minute, and every lost battle says what lost it.

## Trying it without a picture

```
npx tsx tools/missions/play.ts ATP1M6FR --verbose    one mission, played by a robot
npx tsx tools/missions/table.ts ATP1 --jobs=4        many
npx tsx tools/missions/goals.ts HKStart              what the player is told to do, and when
npx tsx tools/missions/tasks.ts [--fail]             does what each second task asks for, and tells whether the script agrees
npx tsx tools/missions/pupil.ts --seeds=3            the training, played by a robot pupil; --clumsy: he loses his soldiers once
npx tsx tools/missions/campaigns.ts --seeds 60       whole campaigns, battles decided by dice
node tools/battle/same.mjs --saved 16 ATP1M6FR       saved and loaded, compared step by step; --missions: all
```

They need the files of your own copy of the game in `extracted/`. In the browser `/?mission=ATP1M6FR` fights one mission alone, and `/?fakebattle=1` plays the campaign without its battles.
