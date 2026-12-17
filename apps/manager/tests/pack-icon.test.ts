import { createHash } from 'node:crypto'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeTga, encodePng, forgetPackIcons, packIcon } from '../src/main/pack-icon'

/** A width x height TGA, rows bottom-up unless `topDown`, its pixel (x, y) from `colour`. */
function tga(width: number, height: number, colour: (x: number, y: number) => number[], { depth = 32, topDown = false } = {}): Buffer {
  const size = depth / 8
  const out = Buffer.alloc(18 + width * height * size)
  out[2] = 2
  out.writeUInt16LE(width, 12)
  out.writeUInt16LE(height, 14)
  out[16] = depth
  out[17] = (depth === 32 ? 8 : 0) | (topDown ? 0x20 : 0)
  for (let row = 0; row < height; row++) {
    const y = topDown ? row : height - 1 - row
    for (let x = 0; x < width; x++) {
      const [r, g, b, a] = colour(x, y)
      out.set(size === 4 ? [b!, g!, r!, a!] : [b!, g!, r!], 18 + (row * width + x) * size)
    }
  }
  return out
}

const corner = (x: number, y: number): number[] => (x === 0 && y === 0 ? [255, 0, 0, 255] : [0, 0, 255, 128])
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')

describe('decodeTga', () => {
  it('reads the bottom-up 32-bit icons the packs ship, top row first', () => {
    const pixels = decodeTga(tga(2, 2, corner))!
    expect(pixels).toMatchObject({ width: 2, height: 2 })
    expect([...pixels.rgba.subarray(0, 8)]).toEqual([255, 0, 0, 255, 0, 0, 255, 128])
  })

  it('reads a top-down or 24-bit one the same, the latter opaque', () => {
    expect(decodeTga(tga(2, 2, corner, { topDown: true }))).toEqual(decodeTga(tga(2, 2, corner)))
    expect([...decodeTga(tga(2, 2, corner, { depth: 24 }))!.rgba.subarray(4, 8)]).toEqual([0, 0, 255, 255])
  })

  it('refuses what the game would not load as an icon', () => {
    const rle = tga(2, 2, corner)
    rle[2] = 10
    expect(decodeTga(rle)).toBeNull()
    expect(decodeTga(tga(2, 2, corner).subarray(0, 20))).toBeNull()
    expect(decodeTga(tga(300, 1, () => [0, 0, 0, 0]))).toBeNull()
  })
})

describe('encodePng', () => {
  it('writes a PNG of the pixels', () => {
    const pixels = decodeTga(tga(2, 2, corner))!
    const png = encodePng(pixels)
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(png.readUInt32BE(16)).toBe(2)
    const length = png.readUInt32BE(33)
    expect(png.subarray(37, 41).toString('latin1')).toBe('IDAT')
    const raw = zlib.inflateSync(png.subarray(41, 41 + length))
    expect([...raw.subarray(0, 9)]).toEqual([0, 255, 0, 0, 255, 0, 0, 255, 128])
  })
})

describe('packIcon', () => {
  afterEach(() => forgetPackIcons())

  const serving = (bytes: Buffer, status = 200) => vi.fn(async () => new Response(new Uint8Array(bytes), { status }))

  it('fetches the blob by its hash once, and hands it on as a PNG', async () => {
    const icon = tga(2, 2, corner)
    const fetchImpl = serving(icon)
    const url = await packIcon(sha(icon), { baseUrl: 'https://packs.test/', fetchImpl })
    expect(url).toMatch(/^data:image\/png;base64,/)
    expect(await packIcon(sha(icon), { baseUrl: 'https://packs.test/', fetchImpl })).toBe(url)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledWith(`https://packs.test/blobs/${sha(icon)}`, expect.anything())
  })

  it('shows nothing for bytes that are not the ones the index names', async () => {
    const icon = tga(2, 2, corner)
    expect(await packIcon('0'.repeat(64), { fetchImpl: serving(icon) })).toBeNull()
  })

  it('asks again after a failed fetch', async () => {
    const icon = tga(2, 2, corner)
    expect(await packIcon(sha(icon), { fetchImpl: serving(icon, 503) })).toBeNull()
    expect(await packIcon(sha(icon), { fetchImpl: serving(icon) })).toMatch(/^data:image\/png/)
  })

  it('asks for nothing that is not a hash', async () => {
    const fetchImpl = serving(Buffer.alloc(0))
    expect(await packIcon('../index.json', { fetchImpl })).toBeNull()
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
