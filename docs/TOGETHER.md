# Playing together

Two to eight people fight one battle, each in his own browser. Somebody presses "Play together" and sends the link; whoever opens it is in the same room.

## On the server

Besides the files of the page it needs one small program that introduces the browsers to each other: `server/introduce.js`. One file, no packages, Node 20 or later.

```sh
PORT=8790 node server/introduce.js
```

```
# Caddyfile, in the block of the site
handle /together* {
	reverse_proxy 127.0.0.1:8790
}
```

- It runs inside a limit of 50 MB (`MemoryMax=50M` in systemd): 15 MB after the start, 34 MB at the most with 300 people who all send over it. Tools that count Node's own program code too show about 45 MB more. It writes nothing to the disk, and a restart loses nothing: the browsers come back and bring the room along.
- `http://127.0.0.1:8790/` answers how many rooms and people there are.
- Two browsers that reach each other directly send it nearly nothing (one short question a second). Where they cannot, it hands on about 5 KB a second for each pair, and a few hundred KB when somebody comes back into a battle.
- To find each other, browsers must learn their own public address. They ask public servers for it (Cloudflare, Google). With `STUN_PORT=3478` the program answers that itself; then UDP port 3478 must be open, and `STUN=` (empty) leaves the others out.
- It shows a game that somebody hosts on his Wi-Fi to all who come from the same public address, and to nobody else. Behind a web server it takes the address from `X-Forwarded-For`, which Caddy sets by itself. By the newer protocol (IPv6) the first half of the address counts.
- `npm start` and `npm run dev` have it inside. Nothing else has to run on one's own machine.

## How it works

- **Every machine plays the whole game.** Only orders go over the line. That works because the rules give the same result everywhere: one source of chance (`simRng`), mathematics that is equal in all browsers (`src/utils/SimMath.ts`), no rule that asks who sits at the screen (`src/core/Me.ts`), and no question of a screen that changes anything: what the rules remember must not depend on who asked first. `tools/together/twins.mjs` proves the last two.
- **One leads** (`src/net/Circle.ts`). He puts all orders in their row: each gets the step in which it takes effect (`Turns.ts`), and he goes on by his own clock. A slow line makes only its own end late. The others run a few steps behind, as many as their line needs (`Pace.ts`). An order of theirs takes effect after one way there and back.
- **When nothing is heard of him** for five seconds, or he says goodbye, the one who came first of the others leads, after all have told him what they know. Who hears nobody at all, and not the server either, has lost his own line: he waits for it.
- **Lost packets do not matter:** each message repeats what has not arrived yet (`Line.ts`, `packets.ts`). A line begins over the server, goes directly from browser to browser as soon as that works, and back again when it breaks.
- **Each second a number for the whole state is compared** (`hashGame`). Who differs, comes late or has loaded his page anew gets the state of the one who leads, as a saved game has it (400 to 600 KB), and goes on from there, in a running battle too (`replaceBattle`).
- **Who is missing holds the others up for a minute at most,** and for three minutes in the whole battle. Anybody may end the wait. Then a computer leads his side until he is back (`computerLeads`, `personLeads` in `src/simulation/Leaders.ts`).
- **The menu pauses for all** where everybody fights the computer, as it does for one alone: all read who it was, and anybody goes on (`src/ui/MenuPause.ts`). Against each other it stops nothing, and 'Pause for all' is in it.
- **When all have loaded their pages anew,** the battle goes on from what a browser has kept (`ownCopy.ts`). So it does when both have closed their tabs: the main menu of each has "Back to the battle" for twelve hours, and the one who comes first goes on without waiting for those who had gone.
- **Maps drawn in the editor** are not in the list of a room: only the browser of whoever drew one has it.
- The room itself is plain data and pure rules (`RoomState.ts`, `roomRules.ts`); `Room.ts` keeps it on the line, and the server keeps what the one who leads has written down last, for whoever comes when nobody is there.

The rules run in their worker (`docs/WORKER.md`), and the line on the page. Between them go only these: take one step with a given list of orders, the number for the state of each 25th step, a state out and a state in.

## On one Wi-Fi

"Play on this Wi-Fi" in the main menu lists the games that are open in this network now, and has "Host a game". One press on a name joins.

- **A browser cannot search a network.** But all who are in one come to the server from the same public address, so the server tells them of each other (`server/introduce.js`, `src/net/Nearby.ts`). Without the internet there is no such list, unless the game runs on a machine in the house: then its own server does the same.
- **What is told:** the name of the host, the map and how many play. In a hotel strangers share the address. So the host can send somebody away (the cross beside his name), and that browser does not come in again.
- **How long:** while somebody can come in. It goes when the battle begins, when the host leaves, and after five seconds without a sign of him; after the battle it is there again.
- **The battle stays in the house.** The browsers find each other by their addresses there; the server then only hears that they are still there, about 1 KB a second. Where a Wi-Fi keeps its devices apart it goes over the server by itself. The room says which it is, and in the battle the list of who is there.
- **The host decides** the map, the rules and when it begins. Who joins has his own side to choose. In a room that only the link leads to everybody decides everything, as before.
- It is a room like any other: `host` in `RoomState` makes the difference, and the link leads into it too.

## A campaign together

Somebody plays a campaign and presses "With a friend" on its map or in a briefing. Whoever opens that link sees what he sees, and both lead the same side in every battle: one army, one purse.

- **The campaign stays with its owner.** Only his browser keeps it, and it goes on whether somebody is there or not. The room gets what is kept (`Progress` in `src/campaign/CampaignFlow.ts`) and what he has before him (`Look`); the others make the same screens from it (`src/campaign/Guest.ts`). No text and no picture goes over the line, and a campaign of their own stays as it was.
- **The room stays from battle to battle.** Its code begins with `campaign-`, and the owner's browser remembers it (`src/campaign/Host.ts`) until the campaign ends or he presses "Play alone". He may load his page anew, go away or come back tomorrow: the link is the same.
- **To fight each other**: on the page "With a friend" the owner presses "Fight each other", and all who are there go with him into a battle room of its own. "Back to the campaign" stands there for each of them (`goToDuel` in `src/net/enterRoom.ts`).
- **The battle is set up as for one person.** All sit at side 0, and nothing in its setup says that it is shared. Who comes for the first time in the middle of it gets a seat, and nobody waits for him (`seatAll` in `Battle.ts`). When one is gone, the other leads on.
- **The result** lies in the room too. An owner who was away at the end gets it when he comes back, once.
- **What the other does:** thin rings in his colour round those he has in hand, and a mark where he has just sent them (`src/ui/SameSide.ts`). Only the first goes over the line, and only when it changes.
- Retreat, "Give up" and "Back to the map" are the owner's. So is saving: a save of such a battle is one for him alone.

## Trying it

Two browsers without a window on one machine, `PORT` as `npm run dev` has it. They draw nothing unless a picture is asked for, so that several fit on one machine.

| `tools/together/` | |
|---|---|
| `two.mjs`, `eight.mjs`, `late.mjs` | from the link into a battle; eight people; a third one who comes while two fight, and watches |
| `bad.mjs play\|cut\|lid\|reload\|leader\|both\|gone [--relay]` | on a bad line, 200 ms there and back, one packet in twenty lost: a pulled plug, a closed lid, pages loaded anew. Each browser has a network of its own (`lines.mjs`; Linux, `sudo`) |
| `whole.mjs --bad --trouble` | a whole battle on such a line to the page of the result, and back into the room |
| `wifi.mjs [--apart]` | a game hosted on a Wi-Fi, from the list to the battle: two people in one house and a third in another, each house with a router of its own (`houses.mjs`; Linux, `sudo`, Caddy). `--apart`: the devices do not reach each other |
| `campaign.mjs [--steps=3000] [--bad] [--guest\|--owner]` | some missions of one campaign one after the other, from its map |
| `mixed.mjs firefox`, `webkit`, `hidden.mjs` | two kinds of browsers in one battle; the one who leads looks at another tab (both need a screen: `Xvfb`) |
| `table.mjs` | two people led by hand, picture by picture |
| `bed.mjs` | two friends against the computer: the menu of one pauses for both, the other goes on, both leave by 'Exit game' and both come back |
| `repair.mjs` | one of two battles is spoilt on purpose and has to come right again, once and without a trace |
| `replace.mjs`, `twins.mjs` | without a browser: a state put into a running battle; the same battle from each seat |
