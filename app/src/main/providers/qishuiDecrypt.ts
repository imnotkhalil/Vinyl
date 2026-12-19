import { createDecipheriv } from 'crypto'

const ENCRYPTED_BOX_TYPES = new Set(['senc', 'saio', 'saiz', 'sinf', 'schi', 'tenc', 'schm', 'frma'])
const CONTAINER_BOX_TYPES = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'stsd'])
const MAX_SAMPLE_COUNT = 200_000
const MAX_CHUNK_COUNT = 200_000
const MAX_STSC_ENTRY_COUNT = 20_000

function decodeBase36(codePoint: number): number {
  if (codePoint >= 48 && codePoint <= 57) return codePoint - 48
  if (codePoint >= 97 && codePoint <= 122) return codePoint - 97 + 10
  return 0xff
}

function bitCount(n: number): number {
  let value = n - ((n >> 1) & 0x55555555)
  value = (value & 0x33333333) + ((value >> 2) & 0x33333333)
  return (((value + (value >> 4)) & 0x0f0f0f0f) * 0x01010101) >> 24
}

function decryptSpadeInner(spadeKey: Uint8Array): Uint8Array {
  const result = new Uint8Array(spadeKey)
  const buffer = new Uint8Array(2 + spadeKey.length)
  buffer.set([0xfa, 0x55], 0)
  buffer.set(spadeKey, 2)

  for (let i = 0; i < result.length; i += 1) {
    let value = (spadeKey[i] ^ buffer[i]) - bitCount(i) - 21
    while (value < 0) value += 0xff
    result[i] = value
  }
  return result
}

function decryptSpade(spadeKeyBytes: Uint8Array): string {
  const len = spadeKeyBytes.length
  if (len < 3) return ''
  const paddingLength = (spadeKeyBytes[0] ^ spadeKeyBytes[1] ^ spadeKeyBytes[2]) - 48
  if (len < paddingLength + 2) return ''
  const innerInput = spadeKeyBytes.slice(1, len - paddingLength)
  const decoded = decryptSpadeInner(innerInput)
  if (decoded.length === 0) return ''
  const skipBytes = decodeBase36(decoded[0])
  const decodedMessageLength = len - paddingLength - 2
  const endIndex = 1 + decodedMessageLength - skipBytes
  if (endIndex > decoded.length || endIndex < 1) return ''
  return Buffer.from(decoded.slice(1, endIndex)).toString('utf8')
}

export function decryptSpadeA(spadeA: string): string {
  try {
    const raw = Buffer.from(String(spadeA || '').trim(), 'base64')
    const decoded = decryptSpade(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)).trim()
    return /^[a-f0-9]{32}$/i.test(decoded) ? decoded.toLowerCase() : ''
  } catch {
    return ''
  }
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, arr) => sum + arr.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const arr of arrays) {
    out.set(arr, offset)
    offset += arr.length
  }
  return out
}

function readUint32BE(data: Uint8Array, offset: number): number {
  if (!Number.isInteger(offset) || offset < 0 || offset + 4 > data.length) {
    throw new Error('Invalid MP4 container offset')
  }
  return new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(offset, false)
}

function writeUint32BE(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value, false)
  return out
}

function readAscii(data: Uint8Array, start: number, end: number): string {
  return Buffer.from(data.subarray(start, end)).toString('ascii')
}

interface Mp4Box {
  offset: number
  size: number
  type: string
  data: Uint8Array
}

function findBox(data: Uint8Array, boxType: string, offset = 0, end: number | null = null): Mp4Box | null {
  const searchEnd = end === null ? data.length : end
  let pos = offset
  while (pos + 8 <= searchEnd) {
    const boxSize = readUint32BE(data, pos)
    if (boxSize < 8 || boxSize > searchEnd - pos) break
    const type = readAscii(data, pos + 4, pos + 8)
    if (type === boxType) {
      return {
        offset: pos,
        size: boxSize,
        type,
        data: data.subarray(pos + 8, pos + boxSize)
      }
    }
    pos += boxSize
  }
  return null
}

function requireBox(box: Mp4Box | null, name: string): Mp4Box {
  if (!box) throw new Error(`Missing MP4 box: ${name}`)
  return box
}

function parseStsz(stszData: Uint8Array): number[] {
  const sampleSize = readUint32BE(stszData, 4)
  const sampleCount = readUint32BE(stszData, 8)
  if (sampleCount > MAX_SAMPLE_COUNT) throw new Error('Too many audio samples')
  if (sampleSize !== 0) return new Array<number>(sampleCount).fill(sampleSize)
  if (12 + sampleCount * 4 > stszData.length) throw new Error('Incomplete stsz box')
  const sizes: number[] = []
  for (let i = 0; i < sampleCount; i += 1) {
    sizes.push(readUint32BE(stszData, 12 + i * 4))
  }
  return sizes
}

interface StscEntry {
  firstChunk: number
  samplesPerChunk: number
  id: number
}

function parseStsc(stscData: Uint8Array): StscEntry[] {
  const count = readUint32BE(stscData, 4)
  if (count > MAX_STSC_ENTRY_COUNT) throw new Error('Too many stsc entries')
  if (8 + count * 12 > stscData.length) throw new Error('Incomplete stsc box')
  const entries: StscEntry[] = []
  for (let i = 0; i < count; i += 1) {
    const base = 8 + i * 12
    entries.push({
      firstChunk: readUint32BE(stscData, base),
      samplesPerChunk: readUint32BE(stscData, base + 4),
      id: readUint32BE(stscData, base + 8)
    })
  }
  return entries
}

function parseSenc(sencData: Uint8Array): Uint8Array[] {
  const sampleCount = readUint32BE(sencData, 4)
  if (sampleCount > MAX_SAMPLE_COUNT) throw new Error('Too many senc samples')
  if (8 + sampleCount * 8 > sencData.length) throw new Error('Incomplete senc box')
  const ivs: Uint8Array[] = []
  let pos = 8
  for (let i = 0; i < sampleCount; i += 1) {
    const iv = new Uint8Array(16)
    iv.set(sencData.subarray(pos, pos + 8))
    ivs.push(iv)
    pos += 8
  }
  return ivs
}

function calculateChunkOffsets(
  sampleSizes: number[],
  stscEntries: StscEntry[],
  chunkCount: number,
  baseOffset: number
): number[] {
  const offsets: number[] = []
  let currentOffset = baseOffset
  let sampleIdx = 0
  for (let chunk = 1; chunk <= chunkCount; chunk += 1) {
    offsets.push(currentOffset)
    let samplesPerChunk = 0
    for (let i = 0; i < stscEntries.length; i += 1) {
      const cur = stscEntries[i]
      const next = stscEntries[i + 1]
      if (chunk >= cur.firstChunk && (!next || chunk < next.firstChunk)) {
        samplesPerChunk = cur.samplesPerChunk
        break
      }
    }
    for (let s = 0; s < samplesPerChunk; s += 1) {
      if (sampleIdx < sampleSizes.length) currentOffset += sampleSizes[sampleIdx]
      sampleIdx += 1
    }
  }
  return offsets
}

function updateStco(stcoData: Uint8Array, offsets: number[]): Uint8Array {
  const chunkCount = readUint32BE(stcoData, 4)
  if (offsets.length < chunkCount) throw new Error('Not enough stco offsets')
  const header = stcoData.subarray(0, 8)
  const body = new Uint8Array(chunkCount * 4)
  const view = new DataView(body.buffer)
  for (let i = 0; i < chunkCount; i += 1) view.setUint32(i * 4, offsets[i], false)
  return concatUint8Arrays([header, body])
}

function processBoxTree(
  fileData: Uint8Array,
  offset: number,
  size: number,
  newMdatOffset: number,
  ctx: { sampleSizes: number[]; stscEntries: StscEntry[]; chunkCount: number }
): Uint8Array {
  const parts: Uint8Array[] = []
  let pos = offset + 8
  const end = offset + size

  while (pos < end) {
    if (pos + 8 > end) {
      parts.push(fileData.subarray(pos, end))
      break
    }
    const boxSize = readUint32BE(fileData, pos)
    if (boxSize < 8 || boxSize > end - pos) {
      parts.push(fileData.subarray(pos, end))
      break
    }
    const type = readAscii(fileData, pos + 4, pos + 8)
    if (ENCRYPTED_BOX_TYPES.has(type)) {
      pos += boxSize
      continue
    }
    if (type === 'enca') {
      const inner = processBoxTree(fileData, pos, boxSize, newMdatOffset, ctx)
      parts.push(writeUint32BE(inner.length + 8), Buffer.from('mp4a'), inner)
      pos += boxSize
      continue
    }
    if (type === 'stco') {
      const offsets = calculateChunkOffsets(ctx.sampleSizes, ctx.stscEntries, ctx.chunkCount, newMdatOffset)
      const updated = updateStco(fileData.subarray(pos + 8, pos + boxSize), offsets)
      parts.push(writeUint32BE(updated.length + 8), Buffer.from('stco'), updated)
      pos += boxSize
      continue
    }
    if (CONTAINER_BOX_TYPES.has(type)) {
      const inner = processBoxTree(fileData, pos, boxSize, newMdatOffset, ctx)
      parts.push(writeUint32BE(inner.length + 8), Buffer.from(type), inner)
      pos += boxSize
      continue
    }
    parts.push(fileData.subarray(pos, pos + boxSize))
    pos += boxSize
  }

  return concatUint8Arrays(parts)
}

function scanForFlacMetadata(stsdData: Uint8Array): Uint8Array | null {
  for (let i = 4; i < stsdData.length - 4; i += 1) {
    if (
      stsdData[i] === 0x64 &&
      stsdData[i + 1] === 0x66 &&
      stsdData[i + 2] === 0x4c &&
      stsdData[i + 3] === 0x61
    ) {
      const boxSize = readUint32BE(stsdData, i - 4)
      if (boxSize >= 8 && i - 4 + boxSize <= stsdData.length) {
        return stsdData.subarray(i + 4, i - 4 + boxSize)
      }
    }
  }
  return null
}

function decryptCtr(sample: Uint8Array, keyBytes: Buffer, iv: Uint8Array): Buffer {
  const decipher = createDecipheriv(`aes-${keyBytes.length * 8}-ctr`, keyBytes, Buffer.from(iv))
  decipher.setAutoPadding(false)
  return Buffer.concat([decipher.update(Buffer.from(sample)), decipher.final()])
}

export function decryptQishuiAudioBuffer(
  input: Uint8Array,
  hexKey: string
): { buffer: Buffer; mimeType: string; format: 'flac' | 'm4a' } {
  const keyBytes = Buffer.from(hexKey, 'hex')
  const ftyp = findBox(input, 'ftyp')
  const moov = requireBox(findBox(input, 'moov'), 'moov')
  const trak = requireBox(findBox(input, 'trak', moov.offset + 8, moov.offset + moov.size), 'trak')
  const mdia = requireBox(findBox(input, 'mdia', trak.offset + 8, trak.offset + trak.size), 'mdia')
  const minf = requireBox(findBox(input, 'minf', mdia.offset + 8, mdia.offset + mdia.size), 'minf')
  const stbl = requireBox(findBox(input, 'stbl', minf.offset + 8, minf.offset + minf.size), 'stbl')
  const stsd = requireBox(findBox(input, 'stsd', stbl.offset + 8, stbl.offset + stbl.size), 'stsd')
  const stsz = requireBox(findBox(input, 'stsz', stbl.offset + 8, stbl.offset + stbl.size), 'stsz')
  const stsc = requireBox(findBox(input, 'stsc', stbl.offset + 8, stbl.offset + stbl.size), 'stsc')
  const stco = requireBox(findBox(input, 'stco', stbl.offset + 8, stbl.offset + stbl.size), 'stco')
  const mdat = requireBox(findBox(input, 'mdat'), 'mdat')

  const senc = requireBox(
    findBox(input, 'senc', stbl.offset + 8, stbl.offset + stbl.size) ??
      findBox(input, 'senc', moov.offset + 8, moov.offset + moov.size),
    'senc'
  )

  const sampleSizes = parseStsz(stsz.data)
  const stscEntries = parseStsc(stsc.data)
  const chunkCount = readUint32BE(stco.data, 4)
  if (chunkCount > MAX_CHUNK_COUNT || 8 + chunkCount * 4 > stco.data.length) {
    throw new Error('Invalid stco box')
  }
  const ivs = parseSenc(senc.data)
  if (ivs.length < sampleSizes.length) throw new Error('Insufficient senc IVs')

  const decryptedSamples: Buffer[] = []
  let sampleOffset = mdat.offset + 8
  for (let i = 0; i < sampleSizes.length; i += 1) {
    const sampleSize = sampleSizes[i]
    if (sampleOffset + sampleSize > input.length) throw new Error('Incomplete sample payload')
    decryptedSamples.push(decryptCtr(input.subarray(sampleOffset, sampleOffset + sampleSize), keyBytes, ivs[i]))
    sampleOffset += sampleSize
  }

  const flacMeta = scanForFlacMetadata(stsd.data)
  if (flacMeta) {
    const metaStart = flacMeta.length > 4 ? 4 : 0
    return {
      buffer: Buffer.from(concatUint8Arrays([Buffer.from('fLaC'), flacMeta.subarray(metaStart), ...decryptedSamples])),
      mimeType: 'audio/flac',
      format: 'flac'
    }
  }

  const ctx = { sampleSizes, stscEntries, chunkCount }
  const ftypSize = ftyp ? ftyp.size : 0
  const dummyMoov = processBoxTree(input, moov.offset, moov.size, 0, ctx)
  const newMdatOffset = ftypSize + dummyMoov.length + 16
  const cleanMoovData = processBoxTree(input, moov.offset, moov.size, newMdatOffset, ctx)
  const cleanMoov = concatUint8Arrays([writeUint32BE(cleanMoovData.length + 8), Buffer.from('moov'), cleanMoovData])
  const mdatData = concatUint8Arrays(decryptedSamples)
  const newMdat = concatUint8Arrays([writeUint32BE(mdatData.length + 8), Buffer.from('mdat'), mdatData])
  const finalParts: Uint8Array[] = []
  if (ftyp) finalParts.push(input.subarray(ftyp.offset, ftyp.offset + ftyp.size))
  finalParts.push(cleanMoov, newMdat)

  return {
    buffer: Buffer.from(concatUint8Arrays(finalParts)),
    mimeType: 'audio/mp4',
    format: 'm4a'
  }
}
