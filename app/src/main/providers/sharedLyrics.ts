import { parseLrc } from '../../shared/lrcParser'
import type { LyricResult, Track } from '../../shared/types'

/**
 * Lightweight public LRCLIB fallback for platforms that do not expose raw timed LRC
 * (e.g. Spotify, Apple Music, self-hosted Subsonic servers without embedded lyrics).
 */
export async function fetchLrclibLyrics(track: Track): Promise<LyricResult> {
  const title = track.title?.trim()
  const artist = track.artist?.split(/[/、,&]/)[0]?.trim() || ''
  if (!title) return { lines: [], source: 'none' }

  try {
    const qs = new URLSearchParams({
      track_name: title,
      artist_name: artist
    })
    if (track.albumTitle && track.albumTitle !== '未知专辑') {
      qs.set('album_name', track.albumTitle)
    }
    if (track.duration > 0) {
      qs.set('duration', String(Math.round(track.duration)))
    }
    const res = await fetch(`https://lrclib.net/api/get?${qs.toString()}`, {
      headers: { 'User-Agent': 'VinylDesktopPlayer/1.4 (https://vinyl.local)' }
    })
    if (res.ok) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const json = (await res.json()) as any
      const syncedRaw = String(json?.syncedLyrics ?? '')
      if (syncedRaw.trim()) {
        const lines = parseLrc(syncedRaw)
        if (lines.length > 0) return { lines, raw: syncedRaw, source: 'online' }
      }
      const plainRaw = String(json?.plainLyrics ?? '')
      if (plainRaw.trim()) {
        const lines = plainRaw
          .split(/\r?\n/)
          .map((t) => t.trim())
          .filter(Boolean)
          .map((text, idx) => ({ time: idx * 3, text }))
        return { lines, raw: plainRaw, source: 'online' }
      }
    }
  } catch {
    // fall through to search endpoint
  }

  try {
    const res = await fetch(
      `https://lrclib.net/api/search?q=${encodeURIComponent(`${title} ${artist}`.trim())}`,
      { headers: { 'User-Agent': 'VinylDesktopPlayer/1.4 (https://vinyl.local)' } }
    )
    if (!res.ok) return { lines: [], source: 'none' }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const list = (await res.json()) as any[]
    if (!Array.isArray(list) || list.length === 0) return { lines: [], source: 'none' }
    const best = list.find((it) => Boolean(it?.syncedLyrics)) ?? list[0]
    if (best?.syncedLyrics) {
      const lines = parseLrc(String(best.syncedLyrics))
      if (lines.length > 0) return { lines, raw: String(best.syncedLyrics), source: 'online' }
    }
    if (best?.plainLyrics) {
      const lines = String(best.plainLyrics)
        .split(/\r?\n/)
        .map((t) => t.trim())
        .filter(Boolean)
        .map((text, idx) => ({ time: idx * 3, text }))
      return { lines, raw: String(best.plainLyrics), source: 'online' }
    }
  } catch {
    // ignore
  }

  return { lines: [], source: 'none' }
}
