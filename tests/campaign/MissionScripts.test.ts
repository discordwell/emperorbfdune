/** The mission scripts of the original game, from the player's own copy. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTokFile } from '../../src/campaign/scripting/tok/TokParser';
import { readGameTexts } from '../../tools/missions/texts';
import { textRows } from '../../src/campaign/GameTexts';
import { findScript } from '../../src/campaign/scripting/MissionScriptLoader';
import { TOK_SCRIPT_NAMES, TOK_TYPE_NAMES } from '../../src/campaign/scripting/tok/TokNames';
import { FUNC, type TokExpr, type TokStatement } from '../../src/campaign/scripting/tok/TokTypes';

const FOLDER = path.resolve(import.meta.dirname, '../../extracted/MISSIONS0001');
const HAS_GAME = existsSync(FOLDER);
if (HAS_GAME) readGameTexts(path.resolve(import.meta.dirname, '../..'));
const messages = textRows('MissionMessages');

function parse(name: string) {
  const bytes = readFileSync(path.join(FOLDER, `${name}.tok`));
  return parseTokFile(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)).program;
}

/** Every function call of a script, wherever it stands. */
function calls(name: string): { funcId: number; args: TokExpr[] }[] {
  const found: { funcId: number; args: TokExpr[] }[] = [];
  const expression = (e: TokExpr) => {
    if (e.kind === 'callExpr') { found.push(e); e.args.forEach(expression); }
    if (e.kind === 'binary') { expression(e.left); expression(e.right); }
  };
  const statement = (s: TokStatement) => {
    if (s.kind === 'call') { found.push(s); s.args.forEach(expression); }
    if (s.kind === 'assign') expression(s.value);
    if (s.kind === 'block') { expression(s.condition); s.body.forEach(statement); s.elseBody.forEach(statement); }
  };
  parse(name).forEach(statement);
  return found;
}

const namesUsed = (script: string, func: number, arg: number) => calls(script)
  .filter(c => c.funcId === func)
  .map(c => c.args[arg]).filter(a => a.kind === 'string').map(a => TOK_TYPE_NAMES[a.index]);

describe.skipIf(!HAS_GAME)('mission scripts', () => {
  it('are all listed, in whatever case they are asked for', () => {
    const files = readdirSync(FOLDER).filter(f => f.endsWith('.tok') && f !== 'header.tok').map(f => f.slice(0, -4));
    expect([...TOK_SCRIPT_NAMES].sort()).toEqual(files.sort());
    expect(findScript('ATP3M10FR')).toBe('ATp3M10FR');
    expect(findScript('ATP9M99XX')).toBeNull();
  });

  // Names were once read with seven bits: the Fremen village of this mission
  // came with Harkonnen flame tanks, and the player was sent two starports.
  it('put the right people on the map', () => {
    const village = new Set(namesUsed('ATP1M1FR', FUNC.NewObject, 1));
    for (const name of ['StoryFRFremen', 'INFemaleCiv', 'INYak', 'MCV', 'ATMongoose', 'HKTrooper']) expect(village).toContain(name);
    expect(new Set(namesUsed('ATP1M1FR', FUNC.NewObjectOffsetOrientation, 1))).toContain('FRCamp');
  });

  it('say the right lines', () => {
    const said = (script: string) => calls(script).filter(c => c.funcId === FUNC.Message)
      .map(c => c.args[0]).filter(a => a.kind === 'string').map(a => messages[a.index].key);
    expect(said('ATP1M1FR').slice(0, 4)).toEqual(['ATP1M1FRa', 'ATP1M1FRb', 'ATP1M1FRd', 'ATBuildOtherDefence']);
    expect(said('HKP1M1FR')[0]).toBe('HKP1M1FRa');
    expect(said('ORP1M1FR')[0]).toBe('ORP1M1FRa');
  });

  it('name only types and messages that exist', () => {
    for (const script of TOK_SCRIPT_NAMES) {
      for (const { funcId, args } of calls(script)) {
        for (const arg of args) {
          if (arg.kind !== 'string') continue;
          const table = funcId === FUNC.Message || funcId === FUNC.TimerMessage ? messages : TOK_TYPE_NAMES;
          expect(arg.index, `${script}: function ${funcId}`).toBeLessThan(table.length);
        }
      }
    }
  });
});
