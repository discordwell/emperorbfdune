# Oldpad: session summaries that claudepad.md has no room for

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
