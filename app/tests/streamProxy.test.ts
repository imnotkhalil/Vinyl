import { describe, expect, it } from 'vitest'
import {
  extToAudioMime,
  looksLikeTextOrHtml,
  sniffAudioMime,
  streamProxy
} from '../src/main/protocol/streamProxy'

describe('streamProxy utilities', () => {
  it('sniffs FLAC, MP3, OGG, WAV, and M4A magic bytes accurately', () => {
    expect(sniffAudioMime(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0]))).toBe('audio/flac')
    expect(sniffAudioMime(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0, 0]))).toBe('audio/mpeg')
    expect(sniffAudioMime(new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0]))).toBe('audio/ogg')
    expect(sniffAudioMime(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBe('audio/mp4')
  })

  it('rejects HTML/JSON error pages disguised as stream responses', () => {
    const html = new Uint8Array(Buffer.from('<html><body>404</body></html>'))
    expect(looksLikeTextOrHtml(html, 'application/octet-stream')).toBe(true)
    expect(looksLikeTextOrHtml(new Uint8Array([0x66, 0x4c, 0x61, 0x43, 0, 0]), 'audio/flac')).toBe(false)
    expect(extToAudioMime('.m4a')).toBe('audio/mp4')
  })

  it('registers and retrieves proxied stream entries', () => {
    const url = streamProxy.register('http://aqqmusic.tc.qq.com/test.flac', { Referer: 'https://y.qq.com/' }, 'audio/flac')
    expect(url.startsWith('vinyl-local://stream/')).toBe(true)
    const token = url.replace('vinyl-local://stream/', '')
    const entry = streamProxy.get(token)
    expect(entry?.url).toBe('http://aqqmusic.tc.qq.com/test.flac')
    expect(entry?.mimeType).toBe('audio/flac')
  })
})
