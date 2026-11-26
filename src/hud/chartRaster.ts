import type {
  CexSpreadSignal,
  EquityQuoteSignal,
  SessionAccountState,
} from '../../shared/types.js'

/**
 * Even G2 ImageContainerProperty firmware limits:
 *   width: 20..288 px
 *   height: 20..144 px
 *   4-bit monochrome green waveguide (0 = transparent black, 1..15 = luminance levels)
 *
 * Full-width 552x68 visualizations are composed into a Gray4 canvas and sliced seamlessly
 * into two 276x68 SDK-compliant tiles for updateImageRawData.
 */
export interface RenderedImageSlot {
  containerID: number
  containerName: string
  xPosition: number
  yPosition: number
  width: number
  height: number
  pixels: Uint8Array
  pngBytes: Uint8Array
  fingerprint: string
}

const MINI_FONT: Record<string, readonly string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '.': ['000', '000', '000', '000', '010'],
  ':': ['000', '010', '000', '010', '000'],
  '-': ['000', '000', '111', '000', '000'],
  '+': ['000', '010', '111', '010', '000'],
  '%': ['101', '001', '010', '100', '101'],
  '$': ['111', '110', '111', '011', '111'],
  '/': ['001', '001', '010', '100', '100'],
  '<': ['001', '010', '100', '010', '001'],
  '|': ['010', '010', '010', '010', '010'],
  '>': ['100', '010', '001', '010', '100'],
  ' ': ['000', '000', '000', '000', '000'],
  A: ['010', '101', '111', '101', '101'],
  B: ['110', '101', '110', '101', '110'],
  C: ['111', '100', '100', '100', '111'],
  D: ['110', '101', '101', '101', '110'],
  E: ['111', '100', '110', '100', '111'],
  F: ['111', '100', '110', '100', '100'],
  G: ['111', '100', '101', '101', '111'],
  H: ['101', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'],
  K: ['101', '101', '110', '101', '101'],
  L: ['100', '100', '100', '100', '111'],
  M: ['101', '111', '111', '101', '101'],
  N: ['111', '101', '101', '101', '101'],
  O: ['111', '101', '101', '101', '111'],
  P: ['111', '101', '111', '100', '100'],
  Q: ['111', '101', '101', '111', '001'],
  R: ['110', '101', '110', '101', '101'],
  S: ['111', '100', '111', '001', '111'],
  T: ['111', '010', '010', '010', '010'],
  U: ['101', '101', '101', '101', '111'],
  V: ['101', '101', '101', '101', '010'],
  W: ['101', '101', '111', '111', '101'],
  X: ['101', '101', '010', '101', '101'],
  Y: ['101', '101', '010', '010', '010'],
  Z: ['111', '001', '010', '100', '111'],
}

export class Gray4Canvas {
  public readonly width: number
  public readonly height: number
  public readonly pixels: Uint8Array

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    this.pixels = new Uint8Array(width * height)
  }

  public setLevel(x: number, y: number, level: number): void {
    const xi = Math.round(x)
    const yi = Math.round(y)
    if (xi < 0 || yi < 0 || xi >= this.width || yi >= this.height) return
    const clamped = Math.max(0, Math.min(15, Math.round(level)))
    const val = clamped * 17
    const idx = yi * this.width + xi
    if (val > this.pixels[idx]) {
      this.pixels[idx] = val
    }
  }

  public fillRect(x: number, y: number, w: number, h: number, level: number): void {
    const x0 = Math.max(0, Math.round(x))
    const y0 = Math.max(0, Math.round(y))
    const x1 = Math.min(this.width, Math.round(x + w))
    const y1 = Math.min(this.height, Math.round(y + h))
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        this.setLevel(px, py, level)
      }
    }
  }

  public strokeRect(x: number, y: number, w: number, h: number, level: number): void {
    const x0 = Math.round(x)
    const y0 = Math.round(y)
    const x1 = Math.round(x + w - 1)
    const y1 = Math.round(y + h - 1)
    for (let px = x0; px <= x1; px += 1) {
      this.setLevel(px, y0, level)
      this.setLevel(px, y1, level)
    }
    for (let py = y0; py <= y1; py += 1) {
      this.setLevel(x0, py, level)
      this.setLevel(x1, py, level)
    }
  }

  public drawLine(x0: number, y0: number, x1: number, y1: number, level: number): void {
    let ax = Math.round(x0)
    let ay = Math.round(y0)
    const bx = Math.round(x1)
    const by = Math.round(y1)
    const dx = Math.abs(bx - ax)
    const dy = -Math.abs(by - ay)
    const sx = ax < bx ? 1 : -1
    const sy = ay < by ? 1 : -1
    let err = dx + dy
    while (true) {
      this.setLevel(ax, ay, level)
      if (ax === bx && ay === by) break
      const e2 = 2 * err
      if (e2 >= dy) {
        err += dy
        ax += sx
      }
      if (e2 <= dx) {
        err += dx
        ay += sy
      }
    }
  }

  public drawDashedHLine(xStart: number, xEnd: number, y: number, level: number, dashOn = 4, dashOff = 4): void {
    const period = dashOn + dashOff
    const yi = Math.round(y)
    for (let x = Math.round(xStart); x <= Math.round(xEnd); x += 1) {
      if ((x - xStart) % period < dashOn) {
        this.setLevel(x, yi, level)
      }
    }
  }

  public drawDashedVLine(x: number, yStart: number, yEnd: number, level: number, dashOn = 3, dashOff = 3): void {
    const period = dashOn + dashOff
    const xi = Math.round(x)
    for (let y = Math.round(yStart); y <= Math.round(yEnd); y += 1) {
      if ((y - yStart) % period < dashOn) {
        this.setLevel(xi, y, level)
      }
    }
  }

  public drawCircleDot(cx: number, cy: number, radius: number, level: number): void {
    const r2 = radius * radius
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (dx * dx + dy * dy <= r2) {
          this.setLevel(cx + dx, cy + dy, level)
        }
      }
    }
  }

  public drawRingArc(
    cx: number,
    cy: number,
    outerR: number,
    innerR: number,
    fraction: number,
    level: number,
  ): void {
    const clamped = Math.max(0, Math.min(1, fraction))
    const maxAngle = clamped * Math.PI * 2
    const outer2 = outerR * outerR
    const inner2 = innerR * innerR
    for (let py = Math.floor(cy - outerR - 1); py <= Math.ceil(cy + outerR + 1); py += 1) {
      for (let px = Math.floor(cx - outerR - 1); px <= Math.ceil(cx + outerR + 1); px += 1) {
        const dx = px - cx
        const dy = py - cy
        const d2 = dx * dx + dy * dy
        if (d2 > outer2 || d2 < inner2) continue
        let angle = Math.atan2(dy, dx) + Math.PI / 2
        if (angle < 0) angle += Math.PI * 2
        if (angle <= maxAngle + 0.001) {
          this.setLevel(px, py, level)
        }
      }
    }
  }

  public drawMiniText(x: number, y: number, text: string, level: number, scale = 1): void {
    let cursorX = Math.round(x)
    const startY = Math.round(y)
    for (const ch of text) {
      const glyph = MINI_FONT[ch] ?? MINI_FONT[ch.toUpperCase()] ?? MINI_FONT[' ']
      for (let row = 0; row < glyph.length; row += 1) {
        const line = glyph[row]
        for (let col = 0; col < line.length; col += 1) {
          if (line[col] === '1') {
            if (scale === 1) {
              this.setLevel(cursorX + col, startY + row, level)
            } else {
              this.fillRect(cursorX + col * scale, startY + row * scale, scale, scale, level)
            }
          }
        }
      }
      cursorX += 4 * scale
    }
  }

  public sliceRect(x: number, y: number, w: number, h: number): Uint8Array {
    const out = new Uint8Array(w * h)
    for (let row = 0; row < h; row += 1) {
      const srcOffset = (y + row) * this.width + x
      out.set(this.pixels.subarray(srcOffset, srcOffset + w), row * w)
    }
    return out
  }
}

const PNG_CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

function pngCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = PNG_CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function adler32(bytes: Uint8Array): number {
  let a = 1
  let b = 0
  const mod = 65521
  for (let i = 0; i < bytes.length; i += 1) {
    a = (a + bytes[i]) % mod
    b = (b + a) % mod
  }
  return ((b << 16) | a) >>> 0
}

function writeU32BE(buf: Uint8Array, offset: number, value: number): void {
  buf[offset] = (value >>> 24) & 0xff
  buf[offset + 1] = (value >>> 16) & 0xff
  buf[offset + 2] = (value >>> 8) & 0xff
  buf[offset + 3] = value & 0xff
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length)
  writeU32BE(out, 0, data.length)
  out[4] = type.charCodeAt(0)
  out[5] = type.charCodeAt(1)
  out[6] = type.charCodeAt(2)
  out[7] = type.charCodeAt(3)
  out.set(data, 8)
  writeU32BE(out, 8 + data.length, pngCrc32(out.subarray(4, 8 + data.length)))
  return out
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const maxBlock = 65535
  const blockCount = Math.max(1, Math.ceil(raw.length / maxBlock))
  const out = new Uint8Array(2 + raw.length + blockCount * 5 + 4)
  out[0] = 0x78
  out[1] = 0x01
  let srcPos = 0
  let dstPos = 2
  for (let b = 0; b < blockCount; b += 1) {
    const len = Math.min(maxBlock, raw.length - srcPos)
    out[dstPos++] = b === blockCount - 1 ? 1 : 0
    out[dstPos++] = len & 0xff
    out[dstPos++] = (len >>> 8) & 0xff
    const nlen = ~len & 0xffff
    out[dstPos++] = nlen & 0xff
    out[dstPos++] = (nlen >>> 8) & 0xff
    out.set(raw.subarray(srcPos, srcPos + len), dstPos)
    srcPos += len
    dstPos += len
  }
  writeU32BE(out, dstPos, adler32(raw))
  return out
}

export function encodeGray8ToPng(pixels: Uint8Array, width: number, height: number): Uint8Array {
  const stride = width + 1
  const raw = new Uint8Array(stride * height)
  for (let y = 0; y < height; y += 1) {
    const dst = y * stride
    raw[dst] = 0
    raw.set(pixels.subarray(y * width, (y + 1) * width), dst + 1)
  }
  const ihdr = new Uint8Array(13)
  writeU32BE(ihdr, 0, width)
  writeU32BE(ihdr, 4, height)
  ihdr[8] = 8
  ihdr[9] = 0
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdrChunk = buildPngChunk('IHDR', ihdr)
  const idatChunk = buildPngChunk('IDAT', zlibStore(raw))
  const iendChunk = buildPngChunk('IEND', new Uint8Array(0))

  const png = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length)
  let off = 0
  png.set(sig, off)
  off += sig.length
  png.set(ihdrChunk, off)
  off += ihdrChunk.length
  png.set(idatChunk, off)
  off += idatChunk.length
  png.set(iendChunk, off)
  return png
}

function sliceDualChartTiles(
  canvas: Gray4Canvas,
  yPosition: number,
  fingerprintPrefix: string,
): RenderedImageSlot[] {
  const tileW = 276
  const tileH = canvas.height
  const leftPixels = canvas.sliceRect(0, 0, tileW, tileH)
  const rightPixels = canvas.sliceRect(tileW, 0, tileW, tileH)
  return [
    {
      containerID: 5,
      containerName: 'chartL',
      xPosition: 12,
      yPosition,
      width: tileW,
      height: tileH,
      pixels: leftPixels,
      pngBytes: encodeGray8ToPng(leftPixels, tileW, tileH),
      fingerprint: `${fingerprintPrefix}:L`,
    },
    {
      containerID: 6,
      containerName: 'chartR',
      xPosition: 288,
      yPosition,
      width: tileW,
      height: tileH,
      pixels: rightPixels,
      pngBytes: encodeGray8ToPng(rightPixels, tileW, tileH),
      fingerprint: `${fingerprintPrefix}:R`,
    },
  ]
}

/**
 * 1. US Equities 15m Intraday Candlestick + Previous Close Reference Line (552x68 -> dual 276x68 tiles)
 */
export function renderEquityCandlesTiles(
  eq: EquityQuoteSignal,
  yPosition = 166,
): RenderedImageSlot[] {
  const w = 552
  const h = 68
  const canvas = new Gray4Canvas(w, h)
  const bars = eq.candles15m.slice(-26)

  const plotX0 = 6
  const plotX1 = 468
  const plotY0 = 5
  const plotY1 = h - 7
  const plotH = plotY1 - plotY0

  let hi = eq.regularPrice
  let lo = eq.regularPrice
  for (const b of bars) {
    if (b.high > hi) hi = b.high
    if (b.low < lo) lo = b.low
  }
  if (eq.previousClose > 0) {
    hi = Math.max(hi, eq.previousClose)
    lo = Math.min(lo, eq.previousClose)
  }
  const span = Math.max(hi - lo, eq.regularPrice * 0.004, 0.25)
  const pad = span * 0.08
  const maxP = hi + pad
  const minP = lo - pad
  const yOf = (p: number) => plotY0 + ((maxP - p) / Math.max(0.0001, maxP - minP)) * plotH

  // Dashed previous close line
  if (eq.previousClose > 0) {
    const prevY = yOf(eq.previousClose)
    canvas.drawDashedHLine(plotX0, plotX1, prevY, 4, 4, 5)
  }

  // Candlesticks
  if (bars.length > 0) {
    const slotW = (plotX1 - plotX0) / bars.length
    const bodyW = Math.max(5, Math.min(11, Math.floor(slotW * 0.62)))
    for (let i = 0; i < bars.length; i += 1) {
      const b = bars[i]
      const cx = plotX0 + i * slotW + slotW * 0.5
      const yH = yOf(b.high)
      const yL = yOf(b.low)
      const yO = yOf(b.open)
      const yC = yOf(b.close)
      const top = Math.min(yO, yC)
      const bot = Math.max(yO, yC)
      const bodyH = Math.max(2, Math.round(bot - top))
      const bullish = b.close >= b.open

      // Wick
      canvas.drawLine(cx, yH, cx, yL, bullish ? 11 : 7)
      const bx = Math.round(cx - bodyW / 2)
      if (bullish) {
        canvas.strokeRect(bx, top, bodyW, bodyH, 15)
        if (bodyW >= 6 && bodyH >= 4) {
          canvas.fillRect(bx + 1, top + 1, bodyW - 2, bodyH - 2, 3)
        }
      } else {
        canvas.fillRect(bx, top, bodyW, bodyH, 11)
      }
    }
    // Live price terminal dot
    const livePx = eq.extendedPrice ?? eq.regularPrice
    canvas.drawCircleDot(plotX1 + 2, yOf(livePx), 3, 15)
  }

  // Right-rail micro axis labels
  const fmt = (p: number) => (p >= 1000 ? p.toFixed(0) : p.toFixed(1))
  canvas.drawMiniText(478, 5, `HI ${fmt(hi)}`, 12)
  canvas.drawMiniText(478, 28, `PRV ${fmt(eq.previousClose)}`, 7)
  canvas.drawMiniText(478, 52, `LO ${fmt(lo)}`, 10)

  const fp = `eq:${eq.symbol}:${eq.regularPrice}:${eq.extendedPrice ?? ''}:${bars.length}:${bars.at(-1)?.close ?? 0}`
  return sliceDualChartTiles(canvas, yPosition, fp)
}

/**
 * 2. Multi-CEX 4-Venue Dispersion & L2 Orderbook Imbalance Visualizer (552x68 -> dual 276x68 tiles)
 * Left tile (0..275): 4-venue mid-price spread ruler (BN, OK, BY, CB) highlighting arb spread bracket.
 * Right tile (276..551): Mirrored L2 Bid vs Ask depth imbalance bars per venue.
 */
export function renderCexDepthMatrixTiles(
  cex: CexSpreadSignal,
  yPosition = 166,
): RenderedImageSlot[] {
  const w = 552
  const h = 68
  const canvas = new Gray4Canvas(w, h)
  const venues = cex.venues.slice(0, 4)

  // Left half: Cross-venue price ladder
  canvas.drawMiniText(4, 2, 'VENUE MID LADDER', 11)
  const liveMids = venues.filter((v) => v.mid > 0).map((v) => v.mid)
  const minMid = liveMids.length > 0 ? Math.min(...liveMids) : 0
  const maxMid = liveMids.length > 0 ? Math.max(...liveMids) : 1
  const range = Math.max(maxMid - minMid, cex.compositeMid * 0.0002, 0.01)

  const rulerX0 = 32
  const rulerX1 = 258
  canvas.drawDashedHLine(rulerX0, rulerX1, 13, 4, 3, 4)

  for (let i = 0; i < venues.length; i += 1) {
    const v = venues[i]
    const rowY = 17 + i * 12
    canvas.drawMiniText(4, rowY + 1, v.shortCode, v.status === 'live' ? 14 : 5)
    canvas.drawDashedHLine(rulerX0, rulerX1, rowY + 3, 3, 2, 5)
    if (v.mid > 0) {
      const frac = Math.max(0, Math.min(1, (v.mid - minMid) / range))
      const px = Math.round(rulerX0 + frac * (rulerX1 - rulerX0))
      // Highlight best bid/ask venue brighter
      const isEdge = v.venue === cex.highestMidVenue || v.venue === cex.lowestMidVenue
      canvas.fillRect(px - 3, rowY, 7, 7, isEdge ? 15 : 10)
      if (isEdge) {
        canvas.drawLine(px, 13, px, rowY, 7)
      }
    }
  }

  // Center separator
  canvas.drawDashedVLine(275, 2, h - 4, 5, 3, 3)

  // Right half: Mirrored L2 Orderbook Imbalance bars (BID right, ASK left from center axis)
  canvas.drawMiniText(286, 2, 'L2 IMBALANCE  ASK < | > BID', 11)
  const midAxisX = 428
  canvas.drawLine(midAxisX, 12, midAxisX, h - 5, 8)

  for (let i = 0; i < venues.length; i += 1) {
    const v = venues[i]
    const rowY = 17 + i * 12
    canvas.drawMiniText(286, rowY + 1, v.shortCode, 12)
    const maxHalfW = 104
    const barW = Math.max(2, Math.round((Math.abs(v.imbalancePct) / 100) * maxHalfW))
    if (v.imbalancePct >= 0) {
      // Bid-heavy: bright solid bar to the right
      canvas.fillRect(midAxisX + 2, rowY, barW, 7, 14)
    } else {
      // Ask-heavy: outlined hollow bar to the left
      canvas.strokeRect(midAxisX - 2 - barW, rowY, barW, 7, 12)
      if (barW > 4) {
        canvas.fillRect(midAxisX - 1 - barW, rowY + 1, barW - 2, 5, 4)
      }
    }
    const sign = v.imbalancePct >= 0 ? '+' : ''
    canvas.drawMiniText(514, rowY + 1, `${sign}${Math.round(v.imbalancePct)}%`, 11)
  }

  const fp = `cex:${cex.asset}:${cex.arbBps}:${cex.dispersionBps}:${cex.aggregateImbalancePct}:${venues.map((v) => `${v.mid}:${v.imbalancePct}`).join(',')}`
  return sliceDualChartTiles(canvas, yPosition, fp)
}

/**
 * 3. Session Margin Utilization Gauge & Spot/Margin Collateral Split (552x68 -> dual 276x68 tiles)
 */
export function renderMarginGaugeTiles(
  session: SessionAccountState,
  yPosition = 166,
): RenderedImageSlot[] {
  const w = 552
  const h = 68
  const canvas = new Gray4Canvas(w, h)

  // Left half: Margin Utilization Gauge (0..100%) with 75% warning threshold marker
  canvas.drawMiniText(4, 4, `MARGIN UTIL ${session.marginUtilizationPct.toFixed(1)}%`, 14)
  const barX = 4
  const barY = 18
  const barW = 258
  const barH = 22
  canvas.strokeRect(barX, barY, barW, barH, 10)
  const fillFrac = Math.max(0, Math.min(1, session.marginUtilizationPct / 100))
  const fillW = Math.max(3, Math.round((barW - 4) * fillFrac))
  canvas.fillRect(barX + 2, barY + 2, fillW, barH - 4, session.marginUtilizationPct >= 75 ? 15 : 11)

  // 75% threshold tick
  const warnX = barX + Math.round(barW * 0.75)
  canvas.drawLine(warnX, barY - 4, warnX, barY + barH + 4, 15)
  canvas.drawMiniText(warnX - 22, 48, '75% WARN', 11)
  canvas.drawMiniText(4, 48, '0%', 7)
  canvas.drawMiniText(238, 48, '100%', 7)

  // Right half: Spot Cash vs Margin Collateral split
  canvas.drawDashedVLine(275, 4, h - 4, 5, 3, 3)
  const totalCash = Math.max(1, session.spotCashUsd + session.marginCollateralUsd)
  const spotFrac = session.spotCashUsd / totalCash
  canvas.drawMiniText(286, 4, `SPOT $${Math.round(session.spotCashUsd)} / MGN $${Math.round(session.marginCollateralUsd)}`, 13)

  const spX = 286
  const spY = 18
  const spW = 258
  const spH = 22
  const spotW = Math.max(8, Math.min(spW - 8, Math.round(spW * spotFrac)))
  canvas.strokeRect(spX, spY, spotW - 2, spH, 12)
  canvas.fillRect(spX + 2, spY + 2, Math.max(2, spotW - 6), spH - 4, 5)
  canvas.fillRect(spX + spotW + 2, spY, spW - spotW - 2, spH, 13)
  canvas.drawMiniText(spX, 48, `SPOT ${Math.round(spotFrac * 100)}%`, 10)
  canvas.drawMiniText(spX + 148, 48, `EX LIQ $${Math.round(session.excessLiquidityUsd)}`, 12)

  const fp = `mgn:${session.marginUtilizationPct}:${session.spotCashUsd}:${session.marginCollateralUsd}:${session.excessLiquidityUsd}`
  return sliceDualChartTiles(canvas, yPosition, fp)
}

/**
 * 4. Confirm Gate 76x76 2.0-second Commit-Locked Undo Countdown Ring
 */
export function renderUndoCountdownRing(
  remainingMs: number,
  totalMs: number,
  armed: boolean,
  xPosition = 476,
  yPosition = 96,
): RenderedImageSlot {
  const size = 76
  const canvas = new Gray4Canvas(size, size)
  const cx = 38
  const cy = 38

  // Dim static outer track
  canvas.drawRingArc(cx, cy, 34, 27, 1, armed ? 4 : 6)

  if (armed) {
    const frac = Math.max(0, Math.min(1, remainingMs / Math.max(1, totalMs)))
    canvas.drawRingArc(cx, cy, 34, 25, frac, 15)
    const secLabel = `${(remainingMs / 1000).toFixed(1)}S`
    canvas.drawMiniText(22, 33, secLabel, 15, 2)
  } else {
    canvas.drawRingArc(cx, cy, 34, 28, 1, 10)
    canvas.drawMiniText(17, 29, '2.0S', 14, 2)
    canvas.drawMiniText(21, 46, 'SAFE', 9, 1)
  }

  const bucket = armed ? Math.ceil(remainingMs / 100) : -1
  return {
    containerID: 5,
    containerName: 'ring',
    xPosition,
    yPosition,
    width: size,
    height: size,
    pixels: canvas.pixels,
    pngBytes: encodeGray8ToPng(canvas.pixels, size, size),
    fingerprint: `ring:${armed ? 1 : 0}:${bucket}`,
  }
}
