// A voice pack's icon, as the game shows it in its AddOns list: the TGA the channel's index names
// by hash, fetched from blobs/ and handed to the window as a PNG, which it can draw.
import { createHash } from 'node:crypto'
import zlib from 'node:zlib'
import type { ChannelOptions } from './packs-remote'
import { PACKS_BASE_URL } from './packs-key'

const SHA = /^[0-9a-f]{64}$/
// The game's icons are 64 pixels; a bigger file is no icon of a pack's.
const MAX_SIDE = 256
const MAX_BYTES = 18 + 255 + MAX_SIDE * MAX_SIDE * 4

export interface Pixels {
  width: number
  height: number
  /** Top row first. */
  rgba: Uint8Array
}

/** An uncompressed true-colour TGA, 24 or 32 bits, which is what the client loads; null for anything else. */
export function decodeTga(bytes: Uint8Array): Pixels | null {
  if (bytes.length < 18) return null
  const idLength = bytes[0]!
  const colourMap = bytes[1]!
  const type = bytes[2]!
  const width = bytes[12]! | (bytes[13]! << 8)
  const height = bytes[14]! | (bytes[15]! << 8)
  const depth = bytes[16]!
  const descriptor = bytes[17]!
  if (colourMap !== 0 || type !== 2 || (depth !== 24 && depth !== 32)) return null
  if (width === 0 || height === 0 || width > MAX_SIDE || height > MAX_SIDE) return null
  const size = depth / 8
  const start = 18 + idLength
  if (bytes.length < start + width * height * size) return null
  const topDown = (descriptor & 0x20) !== 0
  const rightToLeft = (descriptor & 0x10) !== 0
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const row = topDown ? y : height - 1 - y
    for (let x = 0; x < width; x++) {
      const column = rightToLeft ? width - 1 - x : x
      const from = start + (y * width + x) * size
      const to = (row * width + column) * 4
      rgba[to] = bytes[from + 2]!
      rgba[to + 1] = bytes[from + 1]!
      rgba[to + 2] = bytes[from]!
      rgba[to + 3] = size === 4 ? bytes[from + 3]! : 255
    }
  }
  return { width, height, rgba }
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(zlib.crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

export function encodePng({ width, height, rgba }: Pixels): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  // 8 bits a channel, RGBA, deflate, standard filtering, not interlaced.
  header.set([8, 6, 0, 0, 0], 8)
  const raw = Buffer.alloc(height * (width * 4 + 1))
  for (let y = 0; y < height; y++) raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', new Uint8Array(0))
  ])
}

// By hash, so an icon is fetched once a run whichever packs share it. A file that is no icon is
// kept as null; one that could not be fetched is asked for again the next time a row is drawn.
const icons = new Map<string, Promise<string | null>>()

/** The icon with this hash as a PNG data URL; null when it cannot be fetched or is no icon. */
export function packIcon(sha256: string, opts: ChannelOptions = {}): Promise<string | null> {
  if (!SHA.test(sha256)) return Promise.resolve(null)
  let icon = icons.get(sha256)
  if (!icon) {
    icon = fetchIcon(sha256, opts).catch(() => {
      icons.delete(sha256)
      return null
    })
    icons.set(sha256, icon)
  }
  return icon
}

async function fetchIcon(sha256: string, opts: ChannelOptions): Promise<string | null> {
  const res = await (opts.fetchImpl ?? fetch)(`${opts.baseUrl ?? PACKS_BASE_URL}blobs/${sha256}`, {
    headers: opts.userAgent ? { 'User-Agent': opts.userAgent } : {},
    ...(opts.signal ? { signal: opts.signal } : {})
  })
  if (!res.ok) throw new Error(`blobs/${sha256}: ${res.status}`)
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return null
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.length > MAX_BYTES || createHash('sha256').update(bytes).digest('hex') !== sha256) return null
  const pixels = decodeTga(bytes)
  return pixels ? `data:image/png;base64,${encodePng(pixels).toString('base64')}` : null
}

/** For tests: forget every icon fetched. */
export function forgetPackIcons(): void {
  icons.clear()
}
