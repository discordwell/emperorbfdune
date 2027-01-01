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

On the map, "normal" is the original. The steps are data in [CampaignDifficulty.ts](../src/campaign/CampaignDifficulty.ts).

| | Easy | Normal | Hard |
|---|---|---|---|
| Lost battles that end the third chapter | 8 | 5 | 5 |
| Territories before the capital that may fall | 1 | 0 | 0 |
| A lost battle can be fought again | always | capitals and story | capitals and story |
| Reserve army after a mission of the story | yes | yes | no |
| Enemy houses | may rest | may rest | never rest, and push for the capital |

## Where it leaves the original

- An enemy's temper is rolled once a turn: what the map shows is what one fights.
- Battles between the enemy houses do not change the player's friends. In the original they did, by mistake.
- Looking at a territory uses nothing up. In the original its mission was lost by clicking on it.
- The enemy houses never attack a capital. In the original that could hang the map.
- Land that was explored, craters and spice are not kept from one battle to the next; buildings are.
- In battle the rules are those of every skirmish: a hit takes less than in the original, so fights last longer. Only Contaminators fall as fast as they did, since one touch of theirs kills, and the base that ends the lesson.
- The computer leads its army better than the original's, so it gets a smaller one: the original's table by tech level, times what [Skill.ts](../src/ai/Skill.ts) says for easy, normal and hard.

## Trying it without a picture

```
npx tsx tools/missions/play.ts ATP1M6FR --verbose    one mission, played by a robot
npx tsx tools/missions/table.ts ATP1 --jobs=4        many
npx tsx tools/missions/campaigns.ts --seeds 60       whole campaigns, battles decided by dice
node tools/battle/same.mjs --saved 16 ATP1M6FR       saved and loaded, compared step by step; --missions: all
```

They need the files of your own copy of the game in `extracted/`. In the browser `/?mission=ATP1M6FR` fights one mission alone, and `/?fakebattle=1` plays the campaign without its battles.
