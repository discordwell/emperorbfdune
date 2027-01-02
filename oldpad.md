# Older session summaries

### 2026-03-18T04:07UTC - GdbClient Module Extraction + readDword Null Safety
- Extracted `GdbClient` class from `house-select-inject.ts` into standalone `tools/visual-oracle/qemu/GdbClient.ts`
- `readDword` now returns `number | null` (was `number` returning -1 on error)
- All callers in `house-select-inject.ts` updated: `readDwordOrThrow()` helper for critical reads, null checks for loop iterations
- Made `QemuController.qmpCommand` public for external script access
- 19 new unit tests for GdbClient (mock TCP socket), all passing
- 77 total visual-oracle tests passing (5 files)

### 2026-03-17T10:00UTC - QEMU GDB Injection: House Select → Campaign Map WORKING
- **BREAKTHROUGH**: Navigated Emperor past house-select screen to campaign map in QEMU VM using GDB stub injection
- Technique: selectFn (vtable[0x3C] entry=3) → HW breakpoint on crash handler (0x5b44fc) → redirect EIP to campaign shellcode
- v42/v43 failures: "process dead" was (a) reading breadcrumbs from wrong process context (QEMU GDB uses virtual addresses via current page table), (b) `mov esp, 0x16F000` in uncommitted stack guard pages causing nested exception
- v44 FIX: SW breakpoint at shellcode guarantees game context; single-step confirms breadcrumbs DEADBEEF+CAFEBABE
- v45 FIX: `sub esp, 0x200` from crash handler's ESP (committed stack region); full shellcode (prepScreen → openScreen → commitScreen → flushScreenQueue) completes successfully
- Campaign map renders: golden elliptical planet view with territory boundaries visible in QMP screendump
- Snapshot `campaign-v45` saved — Atreides selected, campaign map screen active
- Key insight: Crash handler at 0x5b44fc is game code — no process filtering needed (unlike ExitProcess at 0x75a5214f which fires for all processes)
- Key insight: QEMU GDB IAT patches get evicted (dirty bit bypass) — only HW breakpoints + code-address BPs survive
- Reference script: `/tmp/qemu-gdb-callfn45.ts`

### 2026-03-11T13:50UTC - Parser Bug Fixes: Case Sensitivity, ViewRange, Armour
- **CRITICAL FIX**: 4 bullet types (Cal50_B→[cal50_B], Mortar_B→[MORTAR_B], KobraHowitzer_B→[KOBRAHOWITZER_B], Howitzer_B→[HOWITZER_B]) had case-mismatched section headers. Parser now uses case-insensitive fallback via `getSection()` helper.
  - Sniper was doing 100 dmg instead of 600, Mortar doing 100 instead of 375, Kobra deployed doing 100 instead of 600
- **ViewRange fix**: Extended values parsed — "4,8,InfRock" now captures viewRangeExtended=8, viewRangeExtendedTerrain=InfRock (40+ units affected)
- **Armour fix**: Terrain bonus parsed — "None, 50, InfRock" now captures armourTerrainBonus=50, armourTerrainType=InfRock (36+ infantry affected)
- Added 4 new UnitDef fields: viewRangeExtended, viewRangeExtendedTerrain, armourTerrainBonus, armourTerrainType
- Source truth: 13,389 fields (up from 12,785), 0 mismatches
- All 772 tests pass (6 new regression tests)

### 2026-03-11T12:30UTC - Parity Verification System Implementation
- Implemented 3-layer parity verification system (Zachathon pattern)
- **Layer 1**: Source truth audit — independent raw INI parser + RulesParser cross-check → 12,785 fields, 0 mismatches
- **Layer 2**: 11 new behavioral test files (345 total tests) covering GN/CB/WH/VT/PR/MV/HV/SM/WM/SW/BL codes
- **Layer 3**: Documentation (PARITY_WORKFLOW.md, MISSING_FEATURES.md)
- New files: `scripts/parity/rawIniParser.ts`, `scripts/parity/sourceTruth.ts`, `scripts/report-source-parity.ts`
- Package.json: `parity:source`, `parity:source:strict`, `parity:tests` scripts added
- Key findings during testing:
  - ThumperDuration not in rules.txt (uses default 500)
  - GUMaker has wormAttraction=-20 (repels worms)
  - AntiPersonnel and Flare_W warheads declared but have no section definitions
  - DeathHandSplat_B has damageFriendly=true but friendlyDamageAmount=0
- All 766 tests pass across 55 files, zero regressions

### 2026-03-10T06:30UTC - QEMU VNC Display + Click Input Investigation
- **CRITICAL**: `-display none` breaks ALL input to VM. Must use `-vnc :0` for QMP input events to reach guest
- Updated QemuController.ts: `-vnc :0`, network port forwarding, mouseClick uses HMP `mouse_button` instead of `input-send-event btn`
- Updated qemu-config.ts: added `vncDisplay` and `portForwards` config
- All 14 QemuController unit tests passing
- **UNSOLVED**: Game title screen menu buttons resist ALL click methods:
  - input-send-event btn (tablet) — NO
  - HMP mouse_button (PS/2) — NO (but DID advance title intro animation once)
  - VNC client click (vncdo) — NO
  - PostMessage WM_LBUTTONDOWN — NO
  - SendInput from within VM (siclick.exe) — NO
  - mouse_event absolute — NO
  - SendMessage WM_LBUTTONDOWN — NO
  - DInput hook TCP buffer injection — command served but click didn't register
  - QMP send-key keyboard — NO
- **Cursor hover DOES work** via usb-tablet absolute positioning (proven by menu highlight effects)
- Game window: `proc=Game.exe cls=DuneIII title='Dune'`
- Deployed tools in VM: siclick.exe (SetCursorPos + SendInput + window activation), wmclick HTTP endpoint
- VM snapshot `vnc-with-tools` saved with all tools + game running on title screen
- **Next steps**: (1) Try hooking GetAsyncKeyState in DInput hook DLL, (2) Try game CLI args to skip menu, (3) Inject WndProc call from within DInput hook, (4) Use debugger to find menu click handler

### 2026-03-08T01:05UTC - QEMU VM Game Running: WineD3D + resource.cfg Fix
- **ROOT CAUSE FOUND**: Game crash at 0x0052A58C was NOT DirectDraw — it was RULES.TXT not found
- `resource.cfg` had wrong paths: all mapped to `data` instead of `data\model`, `data\3ddata`, etc.
- Correct `resource.cfg` at `gamedata/resource.cfg` (506 bytes) uses subdirectory paths
- WineD3D + Mesa llvmpipe software rendering WORKS: DDraw.dll(592K) → wined3d.dll → opengl32.dll → libgallium_wgl.dll
- dgVoodoo2 does NOT work on Win7 SP1 (needs Platform Update KB2670838 for D3D 11.1)
- Game reaches title screen, fully interactive (v1.09 confirmed in-game)
- VM snapshot saved as `game-ready` for instant restore
- Disassembled GAME.EXE v1.09 (2,510,848 bytes) crash site: game prints error but doesn't bail out → NULL dereference
- Created `/tmp/qmp-type.py` helper for typing text into VM via QMP
- Key VM facts: AutoPlay still triggers despite registry, ISO batch files need 8.3 filenames

### 2026-03-11T12:30UTC - Parity Verification System Implementation
- Implemented 3-layer parity verification system (Zachathon pattern)
- **Layer 1**: Source truth audit — independent raw INI parser + RulesParser cross-check → 12,785 fields, 0 mismatches
- **Layer 2**: 11 new behavioral test files (345 total tests) covering GN/CB/WH/VT/PR/MV/HV/SM/WM/SW/BL codes
- **Layer 3**: Documentation (PARITY_WORKFLOW.md, MISSING_FEATURES.md)
- New files: `scripts/parity/rawIniParser.ts`, `scripts/parity/sourceTruth.ts`, `scripts/report-source-parity.ts`
- Package.json: `parity:source`, `parity:source:strict`, `parity:tests` scripts added
- Key findings during testing:
  - ThumperDuration not in rules.txt (uses default 500)
  - GUMaker has wormAttraction=-20 (repels worms)
  - AntiPersonnel and Flare_W warheads declared but have no section definitions
  - DeathHandSplat_B has damageFriendly=true but friendlyDamageAmount=0
- All 766 tests pass across 55 files, zero regressions

### 2026-03-10T06:30UTC - QEMU VNC Display + Click Input Investigation
- **CRITICAL**: `-display none` breaks ALL input to VM. Must use `-vnc :0` for QMP input events to reach guest
- Updated QemuController.ts: `-vnc :0`, network port forwarding, mouseClick uses HMP `mouse_button` instead of `input-send-event btn`
- Updated qemu-config.ts: added `vncDisplay` and `portForwards` config
- All 14 QemuController unit tests passing
- **UNSOLVED**: Game title screen menu buttons resist ALL click methods:
  - input-send-event btn (tablet) — NO
  - HMP mouse_button (PS/2) — NO (but DID advance title intro animation once)
  - VNC client click (vncdo) — NO
  - PostMessage WM_LBUTTONDOWN — NO
  - SendInput from within VM (siclick.exe) — NO
  - mouse_event absolute — NO
  - SendMessage WM_LBUTTONDOWN — NO
  - DInput hook TCP buffer injection — command served but click didn't register
  - QMP send-key keyboard — NO
- **Cursor hover DOES work** via usb-tablet absolute positioning (proven by menu highlight effects)
- Game window: `proc=Game.exe cls=DuneIII title='Dune'`
- Deployed tools in VM: siclick.exe (SetCursorPos + SendInput + window activation), wmclick HTTP endpoint
- VM snapshot `vnc-with-tools` saved with all tools + game running on title screen
- **Next steps**: (1) Try hooking GetAsyncKeyState in DInput hook DLL, (2) Try game CLI args to skip menu, (3) Inject WndProc call from within DInput hook, (4) Use debugger to find menu click handler
