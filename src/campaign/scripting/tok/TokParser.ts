/**
 * Parses .tok binary bytecode into an AST.
 *
 * Binary format:
 *   [4 bytes: data_size (LE u32)]
 *   [4 bytes: null_count (LE u32)]
 *   [payload: null-separated segments]
 *
 * Each segment is decoded into a token stream, then the stream of all
 * segments is parsed into an AST via recursive descent.
 */

import {
  type TokProgram, type TokBlock, type TokStatement,
  type TokExpr, type TokFuncCall, type TokAssignment,
  VarType, KEYWORD_THRESHOLD, KW,
} from './TokTypes';

// ---------------------------------------------------------------------------
// Token types produced by the decoder
// ---------------------------------------------------------------------------

const enum TokKind {
  Func,     // function ID to be called
  Keyword,  // keyword/operator token ID (>= 162)
  Var,      // variable reference (slot number)
  Type,     // unit, building or effect: index into TOK_TYPE_NAMES
  Message,  // index into the mission messages of all three houses
  Tip,      // index into the object tips
  Int,      // integer literal
  Ascii,    // standalone ASCII character (digit, paren, comma, semicolon)
}

interface Token {
  kind: TokKind;
  value: number;   // func ID, keyword ID, var slot, table index, int value, or char code
}

// ---------------------------------------------------------------------------
// Phase 1: Split binary into segments and decode tokens
// ---------------------------------------------------------------------------

function splitSegments(data: Uint8Array): Uint8Array[] {
  const segments: Uint8Array[] = [];
  let start = 0;
  for (let i = 0; i < data.length; i++) {
    if (data[i] === 0) {
      segments.push(data.subarray(start, i));
      start = i + 1;
    }
  }
  if (start < data.length) {
    segments.push(data.subarray(start));
  }
  return segments;
}

/** The byte in front of an id says which table the id belongs to. */
const PREFIX = { word: 0x80, variable: 0x81, type: 0x82, message: 0x83, tip: 0x84 } as const;

/**
 * A segment is plain ASCII (digits, brackets, commas) with ids in between.
 * A variable is `81 slot`; every other id is `prefix low high`, seven bits
 * in each byte. Id bytes have their top bit set, so that no id holds a zero.
 */
function decodeSegment(seg: Uint8Array): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < seg.length) {
    const prefix = seg[i];
    if (prefix < 0x80) {
      tokens.push({ kind: TokKind.Ascii, value: prefix });
      i++;
      continue;
    }
    if (prefix === PREFIX.variable) {
      tokens.push({ kind: TokKind.Var, value: seg[i + 1] & 0x7f });
      i += 2;
      continue;
    }
    const id = (seg[i + 1] & 0x7f) | ((seg[i + 2] & 0x7f) << 7);
    i += 3;
    switch (prefix) {
      case PREFIX.word:
        tokens.push({ kind: id >= KEYWORD_THRESHOLD ? TokKind.Keyword : TokKind.Func, value: id });
        break;
      case PREFIX.type: tokens.push({ kind: TokKind.Type, value: id }); break;
      case PREFIX.message: tokens.push({ kind: TokKind.Message, value: id }); break;
      case PREFIX.tip: tokens.push({ kind: TokKind.Tip, value: id }); break;
      default: throw new Error(`Unknown prefix 0x${prefix.toString(16)} in mission script`);
    }
  }
  return tokens;
}

// ---------------------------------------------------------------------------
// Phase 2: Combine multi-digit integers from token stream
// ---------------------------------------------------------------------------

function combineDigits(tokens: Token[]): Token[] {
  const out: Token[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];

    // Check if this starts a digit sequence
    if (isDigitAscii(t) || (isMinusAscii(t) && i + 1 < tokens.length && isDigitAscii(tokens[i + 1]))) {
      let numStr = '';
      if (isMinusAscii(t)) {
        numStr = '-';
        i++;
      }
      while (i < tokens.length && isDigitAscii(tokens[i])) {
        numStr += String.fromCharCode(tokens[i].value);
        i++;
      }
      i--; // back up since outer loop will increment
      out.push({ kind: TokKind.Int, value: parseInt(numStr, 10) });
    } else {
      out.push(t);
    }
  }

  return out;
}

function isDigitAscii(t: Token): boolean {
  return t.kind === TokKind.Ascii && t.value >= 0x30 && t.value <= 0x39;
}

function isMinusAscii(t: Token): boolean {
  return t.kind === TokKind.Ascii && t.value === 0x2D; // '-'
}

// ---------------------------------------------------------------------------
// Phase 3: Parse token stream into AST
// ---------------------------------------------------------------------------

class Parser {
  private tokens: Token[] = [];
  private pos = 0;
  private varDecls = new Map<number, VarType>();

  parse(allSegmentTokens: Token[][]): TokProgram {
    // Flatten all segment tokens, inserting semicolons between segments
    const flat: Token[] = [];
    for (let si = 0; si < allSegmentTokens.length; si++) {
      const seg = allSegmentTokens[si];
      if (seg.length === 0) continue;
      for (const t of seg) flat.push(t);
      flat.push({ kind: TokKind.Ascii, value: 0x3B }); // semicolon separator
    }

    this.tokens = flat;
    this.pos = 0;

    // Parse variable declarations first
    this.parseVarDeclarations();

    // Parse top-level blocks
    const blocks: TokBlock[] = [];
    while (this.pos < this.tokens.length) {
      this.skipSemicolons();
      if (this.pos >= this.tokens.length) break;

      if (this.isKeyword(KW.if)) {
        const block = this.parseBlock();
        if (block) blocks.push(block);
        continue;
      }

      // Some scripts contain top-level statements outside any explicit if/endif
      // block. Model them as implicit unconditional blocks so runtime semantics
      // stay "evaluate each top-level item every tick".
      const stmt = this.parseStatement();
      if (stmt) {
        blocks.push({
          kind: 'block',
          condition: { kind: 'bool', value: true },
          body: [stmt],
          elseBody: [],
        });
      }
    }

    return blocks;
  }

  getVarDecls(): Map<number, VarType> {
    return this.varDecls;
  }

  private parseVarDeclarations(): void {
    // Scan for variable declarations: int(vN), obj(vN), pos(vN)
    // These appear as: Keyword(int/obj/pos), Ascii('('), Var(slot), Ascii(')')
    while (this.pos < this.tokens.length) {
      const saved = this.pos;
      this.skipSemicolons();
      if (this.pos >= this.tokens.length) break;

      const t = this.tokens[this.pos];
      if (t.kind === TokKind.Keyword && (t.value === KW.int || t.value === KW.obj || t.value === KW.pos)) {
        const varType = t.value === KW.int ? VarType.Int
          : t.value === KW.obj ? VarType.Obj
          : VarType.Pos;
        this.pos++;
        if (this.matchAscii(0x28)) { // '('
          if (this.pos < this.tokens.length && this.tokens[this.pos].kind === TokKind.Var) {
            const slot = this.tokens[this.pos].value;
            this.varDecls.set(slot, varType);
            this.pos++;
          }
          this.matchAscii(0x29); // ')'
        }
      } else {
        // Not a var declaration — rewind and stop
        this.pos = saved;
        break;
      }
    }
  }

  private parseBlock(): TokBlock | null {
    // Expect: if keyword
    if (!this.isKeyword(KW.if)) return this.skipToNextBlock();

    this.pos++; // consume 'if'

    // Parse condition (wrapped in parens at top level)
    const condition = this.parseExpression();

    this.skipSemicolons();

    // Parse body statements until else or endif
    const body: TokStatement[] = [];
    const elseBody: TokStatement[] = [];

    while (this.pos < this.tokens.length) {
      this.skipSemicolons();
      if (this.pos >= this.tokens.length) break;

      if (this.isKeyword(KW.endif)) {
        this.pos++; // consume endif
        break;
      }
      if (this.isKeyword(KW.else)) {
        this.pos++; // consume else
        this.skipSemicolons();
        // Parse else body
        while (this.pos < this.tokens.length) {
          this.skipSemicolons();
          if (this.pos >= this.tokens.length) break;
          if (this.isKeyword(KW.endif)) {
            this.pos++;
            break;
          }
          const stmt = this.parseStatement();
          if (stmt) elseBody.push(stmt);
        }
        break;
      }

      const stmt = this.parseStatement();
      if (stmt) body.push(stmt);
    }

    return { kind: 'block', condition, body, elseBody };
  }

  private parseStatement(): TokStatement | null {
    this.skipSemicolons();
    if (this.pos >= this.tokens.length) return null;

    const t = this.tokens[this.pos];

    // Nested if block
    if (t.kind === TokKind.Keyword && t.value === KW.if) {
      return this.parseBlock();
    }

    // Variable assignment: var = expr
    if (t.kind === TokKind.Var) {
      const slot = t.value;
      const nextIdx = this.pos + 1;
      if (nextIdx < this.tokens.length
        && this.tokens[nextIdx].kind === TokKind.Keyword
        && this.tokens[nextIdx].value === KW.assign) {
        this.pos += 2; // consume var and =
        const value = this.parseExpression();
        return {
          kind: 'assign',
          varSlot: slot,
          varType: this.varDecls.get(slot) ?? VarType.Int,
          value,
        } satisfies TokAssignment;
      }
    }

    // Function call as statement
    if (t.kind === TokKind.Func) {
      return this.parseFuncCallStatement();
    }

    // Two scripts say `v == TRUE` where they mean `v = TRUE`: it does nothing
    if (t.kind === TokKind.Var) {
      this.parseExpression();
      return null;
    }

    throw new Error(`Mission script: token ${t.kind}:${t.value} where a statement should start`);
  }

  private parseFuncCallStatement(): TokFuncCall {
    const funcId = this.tokens[this.pos].value;
    this.pos++; // consume function token

    const args = this.parseFuncArgs();

    return { kind: 'call', funcId, args };
  }

  private parseFuncArgs(): TokExpr[] {
    const args: TokExpr[] = [];

    if (!this.matchAscii(0x28)) return args; // '('

    while (this.pos < this.tokens.length) {
      if (this.isAscii(0x29)) { // ')'
        this.pos++;
        break;
      }
      if (this.isAscii(0x2C)) { // ','
        this.pos++;
        continue;
      }
      args.push(this.parseExpression());
    }

    return args;
  }

  private parseExpression(): TokExpr {
    return this.parseLogicalOr();
  }

  private parseLogicalOr(): TokExpr {
    let left = this.parseLogicalAnd();
    while (this.matchKeyword(KW.or)) {
      const right = this.parseLogicalAnd();
      left = { kind: 'binary', op: '||', left, right };
    }
    return left;
  }

  private parseLogicalAnd(): TokExpr {
    let left = this.parseComparison();
    while (this.matchKeyword(KW.and)) {
      const right = this.parseComparison();
      left = { kind: 'binary', op: '&&', left, right };
    }
    return left;
  }

  private parseComparison(): TokExpr {
    let left = this.parseAddSub();
    while (this.pos < this.tokens.length && this.tokens[this.pos].kind === TokKind.Keyword) {
      const kw = this.tokens[this.pos].value;
      let op: '==' | '!=' | '>=' | '<=' | '>' | '<' | null = null;
      switch (kw) {
        case KW.eq:
        case KW.assign: // `if (v3 = TRUE)`, once, by mistake
          op = '=='; break;
        case KW.neq: op = '!='; break;
        case KW.gte: op = '>='; break;
        case KW.lte: op = '<='; break;
        case KW.gt: op = '>'; break;
        case KW.lt: op = '<'; break;
      }
      if (!op) break;
      this.pos++;
      const right = this.parseAddSub();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseAddSub(): TokExpr {
    let left = this.parsePrimary();
    while (this.pos < this.tokens.length && this.tokens[this.pos].kind === TokKind.Keyword) {
      const kw = this.tokens[this.pos].value;
      let op: '+' | '-' | null = null;
      if (kw === KW.plus) op = '+';
      else if (kw === KW.minus) op = '-';
      if (!op) break;
      this.pos++;
      const right = this.parsePrimary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parsePrimary(): TokExpr {
    if (this.pos >= this.tokens.length) {
      return { kind: 'literal', value: 0 };
    }

    const t = this.tokens[this.pos];

    // Integer literal
    if (t.kind === TokKind.Int) {
      this.pos++;
      return { kind: 'literal', value: t.value };
    }

    // Variable reference
    if (t.kind === TokKind.Var) {
      const slot = t.value;
      this.pos++;
      // A few scripts write a variable like a function: `v5()`
      if (this.matchAscii(0x28)) this.matchAscii(0x29);
      return {
        kind: 'var',
        slot,
        varType: this.varDecls.get(slot) ?? VarType.Int,
      };
    }

    // Name from one of the three tables; the function knows which one it takes
    if (t.kind === TokKind.Type || t.kind === TokKind.Message || t.kind === TokKind.Tip) {
      this.pos++;
      return { kind: 'string', index: t.value };
    }

    // Boolean literal
    if (t.kind === TokKind.Keyword && t.value === KW.TRUE) {
      this.pos++;
      return { kind: 'bool', value: true };
    }
    if (t.kind === TokKind.Keyword && t.value === KW.FALSE) {
      this.pos++;
      return { kind: 'bool', value: false };
    }

    // Function call as expression
    if (t.kind === TokKind.Func) {
      const funcId = t.value;
      this.pos++;
      const args = this.parseFuncArgs();
      return { kind: 'callExpr', funcId, args };
    }

    // Neg() function via Keyword for the '-' unary case
    if (t.kind === TokKind.Keyword && t.value === KW.minus) {
      this.pos++;
      const operand = this.parsePrimary();
      // Represent as 0 - operand
      return { kind: 'binary', op: '-', left: { kind: 'literal', value: 0 }, right: operand };
    }

    // Parenthesized sub-expression
    if (t.kind === TokKind.Ascii && t.value === 0x28) {
      this.pos++;
      const inner = this.parseExpression();
      this.matchAscii(0x29);
      return inner;
    }

    throw new Error(`Mission script: token ${t.kind}:${t.value} where a value should stand`);
  }

  private isKeyword(kw: number): boolean {
    return this.pos < this.tokens.length
      && this.tokens[this.pos].kind === TokKind.Keyword
      && this.tokens[this.pos].value === kw;
  }

  private matchKeyword(kw: number): boolean {
    if (!this.isKeyword(kw)) return false;
    this.pos++;
    return true;
  }

  private isAscii(ch: number): boolean {
    return this.pos < this.tokens.length
      && this.tokens[this.pos].kind === TokKind.Ascii
      && this.tokens[this.pos].value === ch;
  }

  private matchAscii(ch: number): boolean {
    if (this.isAscii(ch)) {
      this.pos++;
      return true;
    }
    return false;
  }

  private skipSemicolons(): void {
    while (this.pos < this.tokens.length
      && this.tokens[this.pos].kind === TokKind.Ascii
      && this.tokens[this.pos].value === 0x3B) {
      this.pos++;
    }
  }

  private skipToNextBlock(): null {
    // Skip tokens until we find an 'if' keyword or end
    while (this.pos < this.tokens.length) {
      if (this.isKeyword(KW.if)) return null;
      this.pos++;
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export interface ParseResult {
  program: TokProgram;
  varDecls: Map<number, VarType>;
  varSlotCount: number;
}

export function parseTokFile(buffer: ArrayBuffer): ParseResult {
  const data = new Uint8Array(buffer);

  if (data.length < 8) {
    return { program: [], varDecls: new Map(), varSlotCount: 0 };
  }

  // Read header
  const view = new DataView(buffer);
  const _dataSize = view.getUint32(0, true);
  const _nullCount = view.getUint32(4, true);

  // Split payload into segments
  const payload = data.subarray(8);
  const segments = splitSegments(payload);

  // Count leading empty segments (= variable slot count)
  let emptyCount = 0;
  for (const s of segments) {
    if (s.length === 0) emptyCount++;
    else break;
  }

  // Decode each non-empty segment into tokens, then combine multi-digit integers
  const allSegmentTokens: Token[][] = [];
  for (const seg of segments) {
    if (seg.length === 0) continue;
    const raw = decodeSegment(seg);
    const combined = combineDigits(raw);
    allSegmentTokens.push(combined);
  }

  // Parse into AST
  const parser = new Parser();
  const program = parser.parse(allSegmentTokens);

  return {
    program,
    varDecls: parser.getVarDecls(),
    varSlotCount: emptyCount,
  };
}
