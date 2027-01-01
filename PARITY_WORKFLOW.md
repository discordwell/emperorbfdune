# The numbers of rules.txt

The game reads `extracted/MODEL0001/rules.txt` itself. Two checks tell whether it reads and uses it rightly. Both need your own copy of the game.

- `npm run parity:source` compares every value of the file with what `src/config/RulesParser.ts` made of it, and writes the list to `test-results/parity/`. `parity:source:strict` fails when one differs. Names differ in upper and lower case, because the file spells them in both ways; `DeviateDuration` stands twice in the file, and the last one counts.
- `npm run parity:tests` runs `tests/parity/`: prices, build times, damage, ranks, power, spice, storms, palace weapons and who may build what, each against the file.

Without the file these tests are skipped, so `npm test` passes on a fresh checkout. `REAL_RULES_REQUIRE=1` makes its absence a failure. A new test that reads the file begins with `describeWithRules(...)` from `tests/parity/rulesOracle.ts`.

`tools/visual-oracle/` runs the original in a virtual machine and lays its pictures beside ours.
