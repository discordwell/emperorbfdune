/*
 * Bink demuxer
 * Copyright (c) 2008-2010 Peter Ross (pross@xvid.org)
 * Copyright (c) 2009 Daniel Verkamp (daniel@drv.nu)
 *
 * Bink video decoder
 * Copyright (c) 2009 Konstantin Shishkov
 * Copyright (C) 2011 Peter Ross <pross@xvid.org>
 *
 * Bink DSP routines
 * Copyright (c) 2009 Konstantin Shishkov
 *
 * Bink Audio decoder
 * Copyright (c) 2007-2011 Peter Ross (pross@xvid.org)
 * Copyright (c) 2009 Daniel Verkamp (daniel@drv.nu)
 *
 * This file is part of FFmpeg.
 *
 * FFmpeg is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Lesser General Public
 * License as published by the Free Software Foundation; either
 * version 2.1 of the License, or (at your option) any later version.
 *
 * FFmpeg is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with FFmpeg; if not, write to the Free Software
 * Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA
 */

// Translated to TypeScript and changed: libavformat/bink.c, libavcodec/bink.c, binkdsp.c and binkaudio.c of FFmpeg 7.1.5, versions f to i of Bink, which are what the library of 2003 can play.
// Taken unchanged from github.com/discordwell/generals-ts, src/formats/bink.ts.

import { bink_inter_quant, bink_intra_quant, bink_patterns, bink_scan, bink_tree_bits, bink_tree_lens } from './binkdata'

/** Fills `into` from `offset` on and says how many bytes there were. */
export type BinkRead = (offset: number, into: Uint8Array) => number

const BINK_AUD_STEREO = 0x2000
const BINK_AUD_USEDCT = 0x1000
const BINK_FLAG_ALPHA = 0x00100000

export interface BinkTrack {
  id: number
  rate: number
  channels: number
  dct: boolean
}

export interface BinkHead {
  version: number
  width: number
  height: number
  /** Pictures a second: `rate / rateDiv`. */
  rate: number
  rateDiv: number
  alpha: boolean
  largestFrame: number
  tracks: BinkTrack[]
  /** Where each frame begins, and where the last one ends. */
  offsets: Uint32Array
}

export function readBinkHead(read: BinkRead): BinkHead | null {
  const fixed = new DataView(new ArrayBuffer(44))
  if (read(0, new Uint8Array(fixed.buffer)) !== 44) return null
  const u32 = (at: number): number => fixed.getUint32(at, true)
  const version = u32(0) >>> 24
  if ((u32(0) & 0xffffff) !== 0x4b4942 || version < 0x66 || version > 0x69) return null

  const frames = u32(8)
  const trackCount = u32(40)
  const [width, height, rate, rateDiv] = [u32(20), u32(24), u32(28), u32(32)]
  if (frames === 0 || frames > 1000000 || trackCount > 256 || width === 0 || width > 7680 || height === 0 || height > 4800 || rate === 0 || rateDiv === 0) return null

  const tables = new DataView(new ArrayBuffer(12 * trackCount + 4 * frames))
  if (read(44, new Uint8Array(tables.buffer)) !== tables.byteLength) return null
  const tracks: BinkTrack[] = []
  for (let i = 0; i < trackCount; i++) {
    const flags = tables.getUint16(4 * trackCount + 4 * i + 2, true)
    tracks.push({
      id: tables.getUint32(8 * trackCount + 4 * i, true),
      rate: tables.getUint16(4 * trackCount + 4 * i, true),
      channels: flags & BINK_AUD_STEREO ? 2 : 1,
      dct: (flags & BINK_AUD_USEDCT) !== 0,
    })
  }

  const offsets = new Uint32Array(frames + 1)
  let largestFrame = 0
  for (let i = 0; i <= frames; i++) {
    // The lowest bit says that the frame needs no other one.
    offsets[i] = i < frames ? tables.getUint32(12 * trackCount + 4 * i, true) & ~1 : u32(4) + 8
    if (i > 0) {
      const size = offsets[i]! - offsets[i - 1]!
      if (size <= 0) return null
      if (size > largestFrame) largestFrame = size
    }
  }
  return { version, width, height, rate, rateDiv, alpha: (u32(36) & BINK_FLAG_ALPHA) !== 0, largestFrame, tracks, offsets }
}

/** Bits from the lowest one up. Behind the end there are zeros. */
class Bits {
  words: Uint32Array = new Uint32Array(0)
  pos: number = 0
  start: number = 0
  end: number = 0

  set(words: Uint32Array, startByte: number, endByte: number): void {
    this.words = words
    this.pos = this.start = startByte * 8
    this.end = endByte * 8
  }

  /** Up to 24 bits. */
  get(n: number): number {
    const pos = this.pos
    this.pos = pos + n
    const at = pos >> 5
    const shift = pos & 31
    let value = this.words[at]! >>> shift
    if (shift + n > 32) value |= this.words[at + 1]! << (32 - shift)
    return value & ((1 << n) - 1)
  }

  bit(): number {
    const pos = this.pos++
    return (this.words[pos >> 5]! >>> (pos & 31)) & 1
  }

  /** `v`, negative if the next bit is set. */
  signed(v: number): number {
    return this.bit() ? -v : v
  }

  float(): number {
    const power = this.get(5)
    return this.signed(this.get(23) * 2 ** (power - 23))
  }

  align32(): void {
    this.pos += (this.start - this.pos) & 31
  }

  left(): number {
    return this.end - this.pos
  }
}

/** For the next seven bits of each of the 16 codes: the leaf and, from bit 4 on, the length. */
const codes = new Uint8Array(16 << 7)
for (let i = 0; i < 256; i++) {
  const length = bink_tree_lens[i]!
  for (let rest = 0; rest < 128 >> length; rest++) codes[((i >> 4) << 7) | (rest << length) | bink_tree_bits[i]!] = (length << 4) | (i & 15)
}

// What a plane is made of comes in nine lists, each filled for one row of blocks at a time.
const BLOCK_TYPES = 0
const SUB_BLOCK_TYPES = 1
const COLORS = 2
const PATTERN = 3
const X_OFF = 4
const Y_OFF = 5
const INTRA_DC = 6
const INTER_DC = 7
const RUN = 8
const NB_SRC = 9
/** The trees 0 to 8 belong to the lists, and these 16 to the upper halves of the colours. */
const COL_HIGH = NB_SRC

const SKIP_BLOCK = 0
const SCALED_BLOCK = 1
const MOTION_BLOCK = 2
const RUN_BLOCK = 3
const RESIDUE_BLOCK = 4
const INTRA_BLOCK = 5
const FILL_BLOCK = 6
const INTER_BLOCK = 7
const PATTERN_BLOCK = 8
const RAW_BLOCK = 9

class Bundle {
  /** The width of the number that says how many values follow. */
  len: number = 0
  declare data: Int16Array
  /** How many values there are, and how many of them are taken. */
  dec: number = 0
  ptr: number = 0
  ended: boolean = false

  constructor(most: number) {
    this.data = new Int16Array(most)
  }
}

const av_log2 = (v: number): number => 31 - Math.clz32(v)

/** A plane of bytes with room for whole blocks of 16. `words` are the same bytes. */
class Plane {
  declare readonly stride: number
  declare readonly bytes: Uint8Array
  declare readonly words: Uint32Array

  constructor(width: number, height: number, fill: number) {
    this.stride = ((width + 15) & ~15) + 16
    this.bytes = new Uint8Array(this.stride * (((height + 15) & ~15) + 16)).fill(fill)
    this.words = new Uint32Array(this.bytes.buffer)
  }
}

const A1 = 2896 // (1/sqrt(2))<<12
const A2 = 2217
const A3 = 3784
const A4 = -5352

class Damaged extends Error {}

export class BinkVideo {
  declare readonly width: number
  declare readonly height: number
  /** The picture that was decoded last: brightness, blue, red and, if the film has it, opacity. */
  declare planes: Plane[]
  private declare last: Plane[]
  private declare readonly version: number
  private readonly bits: Bits = new Bits()
  private declare readonly bundles: Bundle[]
  private readonly treeCodes: Uint8Array = new Uint8Array(NB_SRC + 16)
  private readonly treeSyms: Uint8Array = new Uint8Array((NB_SRC + 16) * 16)
  private col_lastval: number = 0
  private readonly tmp1: Uint8Array = new Uint8Array(16)
  private readonly tmp2: Uint8Array = new Uint8Array(16)
  private readonly block: Int32Array = new Int32Array(64)
  private readonly temp: Int32Array = new Int32Array(64)
  private readonly ublock: Uint8Array = new Uint8Array(64)
  private readonly coef_list: Uint8Array = new Uint8Array(128)
  private readonly mode_list: Uint8Array = new Uint8Array(128)
  private readonly found: Uint8Array = new Uint8Array(64)

  constructor(head: BinkHead) {
    this.version = head.version
    this.width = head.width
    this.height = head.height
    const planes = (): Plane[] => {
      const made = [new Plane(head.width, head.height, 0), new Plane((head.width + 1) >> 1, (head.height + 1) >> 1, 128), new Plane((head.width + 1) >> 1, (head.height + 1) >> 1, 128)]
      if (head.alpha) made.push(new Plane(head.width, head.height, 255))
      return made
    }
    this.planes = planes()
    this.last = planes()
    this.bundles = []
    this.initLengths(Math.max(head.width, 8), (head.width + 7) >> 3)
  }

  /** Decodes the picture that lies between two bytes. When it is damaged, it answers false and the picture before stays. */
  decode(words: Uint32Array, start: number, end: number): boolean {
    this.bits.set(words, start, end)
    const planes = this.planes
    this.planes = this.last
    this.last = planes
    try {
      if (planes.length > 3) {
        if (this.version >= 0x69) this.bits.pos += 32
        this.decodePlane(3, false)
      }
      if (this.version >= 0x69) this.bits.pos += 32
      for (let plane = 0; plane < 3; plane++) {
        // From version h on red comes before blue.
        const index = plane && this.version >= 0x68 ? plane ^ 3 : plane
        if (this.bits.left() > 0) this.decodePlane(index, plane > 0)
        else this.planes[index]!.bytes.set(this.last[index]!.bytes)
      }
      return true
    } catch (e) {
      if (!(e instanceof Damaged)) throw e
      this.last = this.planes
      this.planes = planes
      return false
    }
  }

  private initLengths(width: number, bw: number): void {
    width = (width + 7) & ~7
    const blocks = av_log2((width >> 3) + 511) + 1
    const lengths = [blocks, av_log2((width >> 4) + 511) + 1, av_log2(bw * 64 + 511) + 1, av_log2((bw << 3) + 511) + 1, blocks, blocks, blocks, blocks, av_log2(bw * 48 + 511) + 1]
    for (let i = 0; i < NB_SRC; i++) {
      const bundle = (this.bundles[i] ??= new Bundle(1 << lengths[i]!))
      bundle.len = lengths[i]!
      bundle.dec = bundle.ptr = 0
      bundle.ended = false
    }
  }

  private huff(tree: number): number {
    const bits = this.bits
    const pos = bits.pos
    const at = pos >> 5
    const shift = pos & 31
    let next = bits.words[at]! >>> shift
    if (shift > 25) next |= bits.words[at + 1]! << (32 - shift)
    const code = codes[(this.treeCodes[tree]! << 7) | (next & 127)]!
    bits.pos = pos + (code >> 4)
    return this.treeSyms[(tree << 4) | (code & 15)]!
  }

  private readTree(tree: number): void {
    const { bits, treeSyms } = this
    const at = tree << 4
    if ((this.treeCodes[tree] = bits.get(4)) === 0) {
      for (let i = 0; i < 16; i++) treeSyms[at + i] = i
      return
    }
    if (bits.bit()) {
      const used = this.tmp1.fill(0)
      let len = bits.get(3)
      for (let i = 0; i <= len; i++) used[(treeSyms[at + i] = bits.get(4))] = 1
      for (let i = 0; i < 16 && len < 15; i++) if (!used[i]) treeSyms[at + ++len] = i
      return
    }
    const len = bits.get(2)
    let from = this.tmp1
    let to = this.tmp2
    for (let i = 0; i < 16; i++) from[i] = i
    for (let i = 0; i <= len; i++) {
      const size = 1 << i
      for (let t = 0; t < 16; t += size << 1) {
        // merge two lists of this size
        let a = t
        let b = t + size
        for (let out = t; out < t + size * 2; out++) {
          const second = a === t + size || (b < t + size * 2 && bits.bit())
          to[out] = second ? from[b++]! : from[a++]!
        }
      }
      const swap = from
      from = to
      to = swap
    }
    for (let i = 0; i < 16; i++) treeSyms[at + i] = from[i]!
  }

  /** How many values the row brings to a list, 0 while there are some left of the row before. */
  private count(b: Bundle): number {
    if (b.ended || b.dec > b.ptr) return 0
    const t = this.bits.get(b.len)
    if (t === 0) b.ended = true
    b.dec = t
    b.ptr = 0
    return t
  }

  private readRuns(b: Bundle): void {
    const t = this.count(b)
    if (t === 0) return
    if (this.bits.bit()) b.data.fill(this.bits.get(4), 0, t)
    else for (let i = 0; i < t; i++) b.data[i] = this.huff(RUN)
  }

  private readMotionValues(b: Bundle, tree: number): void {
    const t = this.count(b)
    if (t === 0) return
    if (this.bits.bit()) {
      const v = this.bits.get(4)
      b.data.fill(v ? this.bits.signed(v) : 0, 0, t)
    } else {
      for (let i = 0; i < t; i++) {
        const v = this.huff(tree)
        b.data[i] = v ? this.bits.signed(v) : 0
      }
    }
  }

  private readBlockTypes(b: Bundle, tree: number): void {
    const t = this.count(b)
    if (t === 0) return
    if (this.bits.bit()) {
      b.data.fill(this.bits.get(4), 0, t)
      return
    }
    let last = 0
    for (let i = 0; i < t; ) {
      const v = this.huff(tree)
      if (v < 12) b.data[i++] = last = v
      else {
        const run = v === 15 ? 32 : (v - 11) * 4
        if (t - i < run) throw new Damaged()
        b.data.fill(last, i, (i += run))
      }
    }
  }

  private readPatterns(b: Bundle): void {
    const t = this.count(b)
    for (let i = 0; i < t; i++) {
      const low = this.huff(PATTERN)
      b.data[i] = low | (this.huff(PATTERN) << 4)
    }
  }

  private color(): number {
    this.col_lastval = this.huff(COL_HIGH + this.col_lastval)
    const v = (this.col_lastval << 4) | this.huff(COLORS)
    if (this.version >= 0x69) return v
    return v & 0x80 ? 0x80 - (v & 0x7f) : 0x80 + v
  }

  private readColors(b: Bundle): void {
    const t = this.count(b)
    if (t === 0) return
    if (this.bits.bit()) b.data.fill(this.color(), 0, t)
    else for (let i = 0; i < t; i++) b.data[i] = this.color()
  }

  private readDcs(b: Bundle, has_sign: boolean): void {
    const { bits } = this
    const t = this.count(b)
    if (t === 0) return
    let v = bits.get(has_sign ? 10 : 11)
    if (v && has_sign) v = bits.signed(v)
    b.data[0] = v
    for (let i = 1; i < t; ) {
      const end = Math.min(i + 8, t)
      const bsize = bits.get(4)
      for (; i < end; i++) {
        if (bsize) {
          const v2 = bits.get(bsize)
          if (v2) v += bits.signed(v2)
          if (v < -32768 || v > 32767) throw new Damaged()
        }
        b.data[i] = v
      }
    }
  }

  private coefficient(bitsLeft: number): number {
    return bitsLeft ? this.bits.signed(this.bits.get(bitsLeft) | (1 << bitsLeft)) : this.bits.signed(1)
  }

  /** Reads an 8x8 block of DCT coefficients behind its first one, and takes them times the numbers of the table that it names. */
  private readDctCoeffs(dc: number, quant: Int32Array): void {
    const { bits, coef_list, mode_list, found } = this
    const block = this.block.fill(0)
    block[0] = dc
    let count = 0
    let list_start = 64
    let list_end = 70
    coef_list[64] = 4
    coef_list[65] = 24
    coef_list[66] = 44
    coef_list[67] = 1
    coef_list[68] = 2
    coef_list[69] = 3
    mode_list[64] = mode_list[65] = mode_list[66] = 0
    mode_list[67] = mode_list[68] = mode_list[69] = 3

    for (let left = bits.get(4) - 1; left >= 0; left--) {
      let list_pos = list_start
      while (list_pos < list_end) {
        let ccoef = coef_list[list_pos]!
        const mode = mode_list[list_pos]!
        if (!(mode | ccoef) || !bits.bit()) {
          list_pos++
          continue
        }
        if (mode === 1) {
          mode_list[list_pos] = 2
          for (let i = 0; i < 3; i++) {
            ccoef += 4
            coef_list[list_end] = ccoef
            mode_list[list_end++] = 2
          }
        } else if (mode === 3) {
          block[bink_scan[ccoef]!] = this.coefficient(left)
          found[count++] = ccoef
          coef_list[list_pos] = 0
          mode_list[list_pos++] = 0
        } else {
          if (mode === 0) {
            coef_list[list_pos] = ccoef + 4
            mode_list[list_pos] = 1
          } else {
            coef_list[list_pos] = 0
            mode_list[list_pos++] = 0
          }
          for (let i = 0; i < 4; i++, ccoef++) {
            if (bits.bit()) {
              coef_list[--list_start] = ccoef
              mode_list[list_start] = 3
            } else {
              block[bink_scan[ccoef]!] = this.coefficient(left)
              found[count++] = ccoef
            }
          }
        }
      }
    }

    const table = bits.get(4) << 6
    block[0] = Math.imul(block[0]!, quant[table]!) >> 11
    for (let i = 0; i < count; i++) {
      const index = found[i]!
      const at = bink_scan[index]!
      block[at] = Math.imul(block[at]!, quant[table + index]!) >> 11
    }
  }

  /** Reads an 8x8 block of differences to a moved one. */
  private readResidue(): void {
    const { bits, coef_list, mode_list, found } = this
    const block = this.block.fill(0)
    let masks_count = bits.get(7)
    let count = 0
    let list_start = 64
    let list_end = 68
    coef_list[64] = 4
    coef_list[65] = 24
    coef_list[66] = 44
    coef_list[67] = 0
    mode_list[64] = mode_list[65] = mode_list[66] = 0
    mode_list[67] = 2

    for (let mask = 1 << bits.get(3); mask; mask >>= 1) {
      for (let i = 0; i < count; i++) {
        if (!bits.bit()) continue
        const at = found[i]!
        block[at] = block[at]! < 0 ? block[at]! - mask : block[at]! + mask
        if (--masks_count < 0) return
      }
      let list_pos = list_start
      while (list_pos < list_end) {
        let ccoef = coef_list[list_pos]!
        const mode = mode_list[list_pos]!
        if (!(mode | ccoef) || !bits.bit()) {
          list_pos++
          continue
        }
        if (mode === 1) {
          mode_list[list_pos] = 2
          for (let i = 0; i < 3; i++) {
            ccoef += 4
            coef_list[list_end] = ccoef
            mode_list[list_end++] = 2
          }
        } else if (mode === 3) {
          const at = bink_scan[ccoef]!
          found[count++] = at
          block[at] = bits.signed(mask)
          coef_list[list_pos] = 0
          mode_list[list_pos++] = 0
          if (--masks_count < 0) return
        } else {
          if (mode === 0) {
            coef_list[list_pos] = ccoef + 4
            mode_list[list_pos] = 1
          } else {
            coef_list[list_pos] = 0
            mode_list[list_pos++] = 0
          }
          for (let i = 0; i < 4; i++, ccoef++) {
            if (bits.bit()) {
              coef_list[--list_start] = ccoef
              mode_list[list_start] = 3
            } else {
              const at = bink_scan[ccoef]!
              found[count++] = at
              block[at] = bits.signed(mask)
              if (--masks_count < 0) return
            }
          }
        }
      }
    }
  }

  /** The inverse cosine transform of `block`, columns first. */
  private idct(): void {
    const { block, temp } = this
    for (let i = 0; i < 8; i++) {
      const s0 = block[i]!
      const s1 = block[i + 8]!
      const s2 = block[i + 16]!
      const s3 = block[i + 24]!
      const s4 = block[i + 32]!
      const s5 = block[i + 40]!
      const s6 = block[i + 48]!
      const s7 = block[i + 56]!
      if ((s1 | s2 | s3 | s4 | s5 | s6 | s7) === 0) {
        temp[i] = temp[i + 8] = temp[i + 16] = temp[i + 24] = temp[i + 32] = temp[i + 40] = temp[i + 48] = temp[i + 56] = s0
        continue
      }
      const a0 = (s0 + s4) | 0
      const a1 = (s0 - s4) | 0
      const a2 = (s2 + s6) | 0
      const a3 = Math.imul(A1, s2 - s6) >> 11
      const a4 = (s5 + s3) | 0
      const a5 = (s5 - s3) | 0
      const a6 = (s1 + s7) | 0
      const a7 = (s1 - s7) | 0
      const b0 = (a4 + a6) | 0
      const b1 = Math.imul(A3, a5 + a7) >> 11
      const b2 = ((Math.imul(A4, a5) >> 11) - b0 + b1) | 0
      const b3 = ((Math.imul(A1, a6 - a4) >> 11) - b2) | 0
      const b4 = ((Math.imul(A2, a7) >> 11) + b3 - b1) | 0
      temp[i] = a0 + a2 + b0
      temp[i + 8] = a1 + a3 - a2 + b2
      temp[i + 16] = a1 - a3 + a2 + b3
      temp[i + 24] = a0 - a2 - b4
      temp[i + 32] = a0 - a2 + b4
      temp[i + 40] = a1 - a3 + a2 - b3
      temp[i + 48] = a1 + a3 - a2 - b2
      temp[i + 56] = a0 + a2 - b0
    }
    for (let i = 0; i < 64; i += 8) {
      const s0 = temp[i]!
      const s2 = temp[i + 2]!
      const s4 = temp[i + 4]!
      const s6 = temp[i + 6]!
      const a0 = (s0 + s4) | 0
      const a1 = (s0 - s4) | 0
      const a2 = (s2 + s6) | 0
      const a3 = Math.imul(A1, s2 - s6) >> 11
      const a4 = (temp[i + 5]! + temp[i + 3]!) | 0
      const a5 = (temp[i + 5]! - temp[i + 3]!) | 0
      const a6 = (temp[i + 1]! + temp[i + 7]!) | 0
      const a7 = (temp[i + 1]! - temp[i + 7]!) | 0
      const b0 = (a4 + a6) | 0
      const b1 = Math.imul(A3, a5 + a7) >> 11
      const b2 = ((Math.imul(A4, a5) >> 11) - b0 + b1) | 0
      const b3 = ((Math.imul(A1, a6 - a4) >> 11) - b2) | 0
      const b4 = ((Math.imul(A2, a7) >> 11) + b3 - b1) | 0
      block[i] = (a0 + a2 + b0 + 0x7f) >> 8
      block[i + 1] = (a1 + a3 - a2 + b2 + 0x7f) >> 8
      block[i + 2] = (a1 - a3 + a2 + b3 + 0x7f) >> 8
      block[i + 3] = (a0 - a2 - b4 + 0x7f) >> 8
      block[i + 4] = (a0 - a2 + b4 + 0x7f) >> 8
      block[i + 5] = (a1 - a3 + a2 - b3 + 0x7f) >> 8
      block[i + 6] = (a1 + a3 - a2 - b2 + 0x7f) >> 8
      block[i + 7] = (a0 + a2 - b0 + 0x7f) >> 8
    }
  }

  private putBlock(to: Uint8Array, at: number, stride: number): void {
    const { block } = this
    for (let i = 0; i < 64; i += 8, at += stride) for (let j = 0; j < 8; j++) to[at + j] = block[i + j]!
  }

  private addBlock(to: Uint8Array, at: number, stride: number): void {
    const { block } = this
    for (let i = 0; i < 64; i += 8, at += stride) for (let j = 0; j < 8; j++) to[at + j]! += block[i + j]!
  }

  private patternBlock(to: Uint8Array, at: number, stride: number): void {
    const colors = this.bundles[COLORS]!
    const pattern = this.bundles[PATTERN]!
    const zero = colors.data[colors.ptr++]!
    const one = colors.data[colors.ptr++]!
    for (let i = 0; i < 8; i++, at += stride) {
      const v = pattern.data[pattern.ptr++]!
      for (let j = 0; j < 8; j++) to[at + j] = (v >> j) & 1 ? one : zero
    }
  }

  private rawBlock(to: Uint8Array, at: number, stride: number): void {
    const colors = this.bundles[COLORS]!
    for (let i = 0; i < 8; i++, at += stride) for (let j = 0; j < 8; j++) to[at + j] = colors.data[colors.ptr++]!
  }

  private runBlock(to: Uint8Array, at: number, stride: number): void {
    const { bits } = this
    const colors = this.bundles[COLORS]!
    const runs = this.bundles[RUN]!
    const scan = bits.get(4) << 6
    let i = 0
    do {
      const run = runs.data[runs.ptr++]! + 1
      if (!(i + run <= 64)) throw new Damaged()
      const one = bits.bit() === 1
      for (const end = i + run; i < end; i++) {
        const place = bink_patterns[scan + i]!
        to[at + (place >> 3) * stride + (place & 7)] = colors.data[colors.ptr]!
        if (!one) colors.ptr++
      }
      if (one) colors.ptr++
    } while (i < 63)
    if (i === 63) {
      const place = bink_patterns[scan + 63]!
      to[at + (place >> 3) * stride + (place & 7)] = colors.data[colors.ptr++]!
    }
  }

  private decodePlane(index: number, chroma: boolean): void {
    const { bits, bundles, ublock } = this
    const { bytes, words, stride } = this.planes[index]!
    const prev = this.last[index]!.bytes
    const prevWords = this.last[index]!.words
    const bw = chroma ? (this.width + 15) >> 4 : (this.width + 7) >> 3
    const bh = chroma ? (this.height + 15) >> 4 : (this.height + 7) >> 3
    this.initLengths(Math.max(chroma ? this.width >> 1 : this.width, 8), bw)
    for (let i = 0; i < NB_SRC; i++) {
      if (i === COLORS) {
        for (let j = 0; j < 16; j++) this.readTree(COL_HIGH + j)
        this.col_lastval = 0
      }
      if (i !== INTRA_DC && i !== INTER_DC) this.readTree(i)
    }
    const types = bundles[BLOCK_TYPES]!
    const subTypes = bundles[SUB_BLOCK_TYPES]!
    const colors = bundles[COLORS]!
    const xOff = bundles[X_OFF]!
    const yOff = bundles[Y_OFF]!
    const intraDc = bundles[INTRA_DC]!
    const interDc = bundles[INTER_DC]!
    const refEnd = (bw - 1 + stride * (bh - 1)) * 8

    for (let by = 0; by < bh; by++) {
      this.readBlockTypes(types, BLOCK_TYPES)
      this.readBlockTypes(subTypes, SUB_BLOCK_TYPES)
      this.readColors(colors)
      this.readPatterns(bundles[PATTERN]!)
      this.readMotionValues(xOff, X_OFF)
      this.readMotionValues(yOff, Y_OFF)
      this.readDcs(intraDc, false)
      this.readDcs(interDc, true)
      this.readRuns(bundles[RUN]!)
      if (bits.left() < 0) throw new Damaged()

      let dst = 8 * by * stride
      for (let bx = 0; bx < bw; bx++, dst += 8) {
        const blk = types.data[types.ptr++]
        // On an odd row a 16x16 block is the lower half of one that is decoded already.
        if (blk === SCALED_BLOCK && (by & 1 || bx & 1)) {
          bx++
          dst += 8
          continue
        }
        if (blk === MOTION_BLOCK || blk === RESIDUE_BLOCK || blk === INTER_BLOCK) {
          const xoff = xOff.data[xOff.ptr++]!
          let ref = dst + xoff + yOff.data[yOff.ptr++]! * stride
          if (!(ref >= 0 && ref <= refEnd)) throw new Damaged()
          for (let i = 0, at = dst; i < 8; i++, at += stride, ref += stride) {
            bytes[at] = prev[ref]!
            bytes[at + 1] = prev[ref + 1]!
            bytes[at + 2] = prev[ref + 2]!
            bytes[at + 3] = prev[ref + 3]!
            bytes[at + 4] = prev[ref + 4]!
            bytes[at + 5] = prev[ref + 5]!
            bytes[at + 6] = prev[ref + 6]!
            bytes[at + 7] = prev[ref + 7]!
          }
        }
        switch (blk) {
          case SKIP_BLOCK:
            for (let i = 0, at = dst >> 2; i < 8; i++, at += stride >> 2) {
              words[at] = prevWords[at]!
              words[at + 1] = prevWords[at + 1]!
            }
            break
          case SCALED_BLOCK: {
            const sub = subTypes.data[subTypes.ptr++]
            if (sub === FILL_BLOCK) {
              const v = colors.data[colors.ptr++]!
              for (let i = 0, at = dst; i < 16; i++, at += stride) bytes.fill(v, at, at + 16)
            } else {
              if (sub === RUN_BLOCK) this.runBlock(ublock, 0, 8)
              else if (sub === INTRA_BLOCK) {
                this.readDctCoeffs(intraDc.data[intraDc.ptr++]!, bink_intra_quant)
                this.idct()
                this.putBlock(ublock, 0, 8)
              } else if (sub === PATTERN_BLOCK) this.patternBlock(ublock, 0, 8)
              else if (sub === RAW_BLOCK) this.rawBlock(ublock, 0, 8)
              else throw new Damaged()
              for (let i = 0, at = dst; i < 64; i += 8, at += 2 * stride) {
                for (let j = 0; j < 8; j++) {
                  const v = ublock[i + j]!
                  bytes[at + 2 * j] = v
                  bytes[at + 2 * j + 1] = v
                  bytes[at + stride + 2 * j] = v
                  bytes[at + stride + 2 * j + 1] = v
                }
              }
            }
            bx++
            dst += 8
            break
          }
          case MOTION_BLOCK:
            break
          case RUN_BLOCK:
            this.runBlock(bytes, dst, stride)
            break
          case RESIDUE_BLOCK:
            this.readResidue()
            this.addBlock(bytes, dst, stride)
            break
          case INTRA_BLOCK:
            this.readDctCoeffs(intraDc.data[intraDc.ptr++]!, bink_intra_quant)
            this.idct()
            this.putBlock(bytes, dst, stride)
            break
          case FILL_BLOCK: {
            const v = Math.imul(colors.data[colors.ptr++]!, 0x01010101)
            for (let i = 0, at = dst >> 2; i < 8; i++, at += stride >> 2) words[at] = words[at + 1] = v
            break
          }
          case INTER_BLOCK:
            this.readDctCoeffs(interDc.data[interDc.ptr++]!, bink_inter_quant)
            this.idct()
            this.addBlock(bytes, dst, stride)
            break
          case PATTERN_BLOCK:
            this.patternBlock(bytes, dst, stride)
            break
          case RAW_BLOCK:
            this.rawBlock(bytes, dst, stride)
            break
          default:
            throw new Damaged()
        }
      }
    }
    bits.align32()
  }
}

/** The upper ends of the bands of hearing, in Hertz. */
const ff_wma_critical_freqs = [100, 200, 300, 400, 510, 630, 770, 920, 1080, 1270, 1480, 1720, 2000, 2320, 2700, 3150, 3700, 4400, 5300, 6400, 7700, 9500, 12000, 15500, 24500]

const rle_length_tab = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 32, 64]

export class BinkAudio {
  /** Samples from -1 to 1 for each channel, `blockLength` of them after each block. */
  declare readonly out: Float32Array[]
  declare readonly blockLength: number
  private readonly bits: Bits = new Bits()
  private declare readonly dct: boolean
  /** Two channels are one signal of twice the rate where the transform is not a cosine one. */
  private declare readonly channels: number
  private declare readonly frame_len: number
  private declare readonly overlap_len: number
  private declare readonly root: number
  private declare readonly bands: number[]
  private declare readonly previous: Float64Array[]
  private first: boolean = true
  private declare readonly coeffs: Float64Array
  private declare readonly re: Float64Array
  private declare readonly im: Float64Array
  /** cosine and sine of a quarter of a turn, in steps of a `4 * frame_len`th of a whole one */
  private declare readonly cos: Float64Array
  private readonly quant: Float64Array = new Float64Array(26)

  constructor(track: BinkTrack) {
    this.dct = track.dct
    const interleaved = track.dct ? 1 : track.channels
    const rate = track.rate * interleaved
    this.channels = track.dct ? track.channels : 1
    this.frame_len = (track.rate < 22050 ? 512 : track.rate < 44100 ? 1024 : 2048) * interleaved
    this.overlap_len = this.frame_len / 16
    this.blockLength = (this.frame_len - this.overlap_len) / interleaved
    this.root = 2 / (Math.sqrt(this.frame_len) * 32768)

    const half = Math.floor((rate + 1) / 2)
    this.bands = [2]
    for (const frequency of ff_wma_critical_freqs) {
      if (this.bands.length >= 25 || half <= frequency) break
      this.bands.push(Math.floor((frequency * this.frame_len) / half) & ~1)
    }
    this.bands.push(this.frame_len)

    this.out = Array.from({ length: track.channels }, () => new Float32Array(this.blockLength))
    this.previous = Array.from({ length: this.channels }, () => new Float64Array(this.overlap_len))
    this.coeffs = new Float64Array(this.frame_len + 2)
    this.re = new Float64Array(this.frame_len)
    this.im = new Float64Array(this.frame_len)
    this.cos = Float64Array.from({ length: this.frame_len + 1 }, (_, i) => Math.cos((Math.PI * i) / (2 * this.frame_len)))
  }

  /** Begins with the sound of a frame, between two bytes: the first number is the size of what comes out. */
  begin(words: Uint32Array, start: number, end: number): void {
    this.bits.set(words, start, end)
    this.bits.pos += 32
  }

  /** Decodes the next block into `out`. False when there is none left. */
  next(): boolean {
    const { bits, frame_len, overlap_len, channels, re } = this
    if (bits.left() < 64) return false
    if (this.dct) bits.pos += 2
    for (let ch = 0; ch < channels; ch++) {
      this.readCoeffs()
      if (this.dct) this.idct()
      else this.irdft()

      const previous = this.previous[ch]!
      if (!this.first) {
        const count = overlap_len * channels
        for (let i = 0, j = ch; i < overlap_len; i++, j += channels) re[i] = (previous[i]! * (count - j) + re[i]! * j) / count
      }
      const kept = frame_len - overlap_len
      for (let i = 0; i < overlap_len; i++) previous[i] = re[kept + i]!
      if (this.dct) {
        const out = this.out[ch]!
        for (let i = 0; i < kept; i++) out[i] = re[i]!
      } else {
        for (let i = 0; i < kept; i++) this.out[i % this.out.length]![Math.floor(i / this.out.length)] = re[i]!
      }
    }
    this.first = false
    bits.align32()
    return bits.left() >= 0
  }

  private readCoeffs(): void {
    const { bits, bands, coeffs, frame_len, quant } = this
    coeffs[0] = bits.float() * this.root
    coeffs[1] = bits.float() * this.root
    // the constant is the result of 0.066399999/log10(M_E)
    for (let i = 0; i < bands.length - 1; i++) quant[i] = Math.exp(Math.min(bits.get(8), 95) * 0.15289164787221953823) * this.root

    let k = 0
    let q = quant[0]!
    for (let i = 2; i < frame_len; ) {
      const j = Math.min(i + (bits.bit() ? rle_length_tab[bits.get(4)]! : 1) * 8, frame_len)
      const width = bits.get(4)
      if (width === 0) {
        coeffs.fill(0, i, j)
        i = j
        while (bands[k]! < i) q = quant[k++]!
      } else {
        for (; i < j; i++) {
          if (bands[k] === i) q = quant[k++]!
          const coeff = bits.get(width)
          coeffs[i] = coeff ? bits.signed(coeff) * q : 0
        }
      }
    }
  }

  /** `re[n]` becomes the sum of `coeffs[k] * cos(pi * k * (2n + 1) / 2N)`. */
  private idct(): void {
    const { coeffs, re, im, cos, frame_len: n } = this
    re[0] = coeffs[0]!
    im[0] = 0
    for (let k = 1; k < n; k++) {
      const c = cos[k]!
      const s = cos[n - k]!
      const a = coeffs[k]!
      const b = coeffs[n - k]!
      re[k] = (a * c + b * s) / 2
      im[k] = (a * s - b * c) / 2
    }
    this.fft()
    for (let i = 0; i < n / 2; i++) {
      im[2 * i] = re[i]!
      im[2 * i + 1] = re[n - 1 - i]!
    }
    re.set(im)
  }

  /** The signal whose spectrum `coeffs` is: the real numbers for 0 and for the highest frequency, then pairs. */
  private irdft(): void {
    const { coeffs, re, im, frame_len: n } = this
    re[0] = coeffs[0]! / 2
    re[n / 2] = coeffs[1]! / 2
    im[0] = im[n / 2] = 0
    for (let k = 1; k < n / 2; k++) {
      re[k] = re[n - k] = coeffs[2 * k]! / 2
      im[n - k] = coeffs[2 * k + 1]! / 2
      im[k] = -im[n - k]!
    }
    this.fft()
  }

  /** `sum of (re + i*im)[k] * e^(2*pi*i*k*n/N)`, in place. */
  private fft(): void {
    const { re, im, cos, frame_len: n } = this
    const shift = Math.clz32(n) + 1
    for (let i = 0; i < n; i++) {
      let j = i
      j = ((j >> 1) & 0x55555555) | ((j & 0x55555555) << 1)
      j = ((j >> 2) & 0x33333333) | ((j & 0x33333333) << 2)
      j = ((j >> 4) & 0x0f0f0f0f) | ((j & 0x0f0f0f0f) << 4)
      j = ((j >> 8) & 0x00ff00ff) | ((j & 0x00ff00ff) << 8)
      j = ((j >>> 16) | (j << 16)) >>> shift
      if (j > i) {
        const r = re[i]!
        const m = im[i]!
        re[i] = re[j]!
        im[i] = im[j]!
        re[j] = r
        im[j] = m
      }
    }
    for (let half = 1; half < n; half *= 2) {
      // a step is 2*pi / (2 * half), and `cos` has 4 * n steps in a whole turn
      const step = (2 * n) / half
      for (let k = 0; k < half; k++) {
        const angle = k * step
        const c = angle <= n ? cos[angle]! : -cos[2 * n - angle]!
        const s = angle <= n ? cos[n - angle]! : cos[angle - n]!
        for (let a = k; a < n; a += 2 * half) {
          const b = a + half
          const r = re[b]! * c - im[b]! * s
          const m = re[b]! * s + im[b]! * c
          re[b] = re[a]! - r
          im[b] = im[a]! - m
          re[a]! += r
          im[a]! += m
        }
      }
    }
  }
}

/** A film with the piece of its file that was read last. */
export class BinkFilm {
  declare readonly head: BinkHead
  declare readonly video: BinkVideo
  /** One for each track of sound, made when it is first heard. */
  private declare readonly read: BinkRead
  private declare readonly piece: Uint8Array
  private declare readonly words: Uint32Array
  private pieceStart: number = 0
  private pieceEnd: number = 0

  constructor(head: BinkHead, read: BinkRead, pieceSize: number = 1 << 18) {
    this.head = head
    this.read = read
    this.video = new BinkVideo(head)
    // with a few zeros behind it, since bits are taken from whole words
    this.words = new Uint32Array((Math.max(pieceSize, head.largestFrame) >> 2) + 4)
    this.piece = new Uint8Array(this.words.buffer, 0, this.words.byteLength - 12)
  }

  /** Decodes a frame. `sound` gets the sound of a track that is wanted, and the picture is left out on demand. */
  decode(frame: number, picture: boolean, sound?: (track: number, words: Uint32Array, start: number, end: number) => void): boolean {
    const { offsets, tracks } = this.head
    const start = offsets[frame]!
    const end = offsets[frame + 1]!
    if (start < this.pieceStart || end > this.pieceEnd) {
      this.pieceStart = start
      this.pieceEnd = start + this.read(start, this.piece)
      this.piece.fill(0, this.pieceEnd - start)
      if (end > this.pieceEnd) return false
    }
    const last = end - this.pieceStart
    let at = start - this.pieceStart
    for (let track = 0; track < tracks.length; track++) {
      const size = (this.piece[at]! | (this.piece[at + 1]! << 8) | (this.piece[at + 2]! << 16) | (this.piece[at + 3]! << 24)) >>> 0
      at += 4
      if (size > last - at) return false
      if (size >= 4) sound?.(track, this.words, at, at + size)
      at += size
    }
    return !picture || this.video.decode(this.words, at, last)
  }
}
