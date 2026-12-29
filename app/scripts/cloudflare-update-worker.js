/**
 * Cloudflare Worker script for Vinyl Player update acceleration (https://update.vinylplayer.top).
 *
 * - Strictly whitelisted to https://github.com/imnotkhalil/Vinyl
 * - /latest caches GitHub Releases API JSON for 5 minutes (prevents 60 req/hr rate limits)
 * - /download/<tag>/<filename> disables caching (cacheTtl: 0) and streams directly from
 *   GitHub's official releases/download URL so every download still counts toward GitHub download_count.
 */
const OWNER = 'imnotkhalil'
const REPO = 'Vinyl'

export default {
  async fetch(request) {
    const url = new URL(request.url)

    if (url.pathname === '/latest') {
      const apiUrl = `https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`
      const resp = await fetch(apiUrl, {
        headers: {
          'User-Agent': 'Vinyl-Player-Updater',
          Accept: 'application/vnd.github+json'
        },
        cf: { cacheTtl: 300, cacheEverything: true }
      })
      return new Response(resp.body, {
        status: resp.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Access-Control-Allow-Origin': '*'
        }
      })
    }

    if (url.pathname.startsWith('/download/')) {
      const rest = url.pathname.slice('/download/'.length)
      const parts = rest.split('/').filter(Boolean)
      if (parts.length !== 2) {
        return new Response('Bad Request', { status: 400 })
      }
      const [tag, filename] = parts
      const ghDownloadUrl = `https://github.com/${OWNER}/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`

      const fwdHeaders = new Headers({
        'User-Agent': 'Vinyl-Player-Updater'
      })
      const range = request.headers.get('Range')
      if (range) fwdHeaders.set('Range', range)

      const resp = await fetch(ghDownloadUrl, {
        method: request.method,
        headers: fwdHeaders,
        redirect: 'follow',
        cf: { cacheTtl: 0, cacheEverything: false }
      })

      const outHeaders = new Headers()
      for (const key of [
        'content-type',
        'content-length',
        'content-disposition',
        'accept-ranges',
        'content-range',
        'etag'
      ]) {
        const val = resp.headers.get(key)
        if (val) outHeaders.set(key, val)
      }
      outHeaders.set('Cache-Control', 'no-store')

      return new Response(resp.body, {
        status: resp.status,
        headers: outHeaders
      })
    }

    return new Response('Vinyl Updater Proxy OK', { status: 200 })
  }
}
