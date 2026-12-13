import type { ExploreTasteProfile, Track } from '../../shared/types'

export function getTodayDateLabel(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function hashString(str: string): number {
  let h = 2166136261 >>> 0
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

export function seededShuffle<T>(items: T[], seedStr: string): T[] {
  const arr = [...items]
  let state = hashString(seedStr) || 1
  const nextRand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0xffffffff
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1))
    const tmp = arr[i]
    arr[i] = arr[j]
    arr[j] = tmp
  }
  return arr
}

export function trackDedupKey(t: Track): string {
  const normTitle = (t.title || '')
    .toLowerCase()
    .replace(/[\s\-_'"`()（）[\]【】·.,!！?？]/g, '')
  const primaryArtist = (t.artist || '')
    .split(/\s*(?:\/|&|,|、|feat\.?|ft\.?)\s*/i)[0]
    .toLowerCase()
    .replace(/[\s\-_'"`()（）[\]【】·.,!！?？]/g, '')
  return `${normTitle}::${primaryArtist}`
}

export function dedupeTracks(tracks: Track[], excludeKeys?: Set<string>): Track[] {
  const seenIds = new Set<string>()
  const seenKeys = new Set<string>(excludeKeys ?? [])
  const out: Track[] = []
  for (const t of tracks) {
    if (!t || !t.id || !t.title) continue
    if (seenIds.has(t.id)) continue
    const k = trackDedupKey(t)
    if (seenKeys.has(k)) continue
    seenIds.add(t.id)
    seenKeys.add(k)
    out.push(t)
  }
  return out
}

const KNOWN_RNB_SOUL_ARTISTS = [
  '方大同',
  '陶喆',
  '周杰伦',
  '王力宏',
  '林俊杰',
  '袁娅维',
  '单依纯',
  'khalil',
  'david tao',
  'the weeknd',
  'frank ocean',
  'sza',
  'bruno mars',
  'daniel caesar',
  'h.e.r',
  'givēon',
  'giveon',
  'alicia keys',
  'john mayer',
  'anderson .paak',
  'kehlani',
  'summer walker',
  'dean',
  'crush',
  'zion.t',
  'gareth.t',
  '汤令山',
  'j.sheon',
  '9m88',
  'Øzi',
  'ozi'
]

const KNOWN_HIPHOP_ARTISTS = [
  'kendrick',
  'drake',
  'travis scott',
  'kanye',
  'ye',
  'eminem',
  'j. cole',
  'tyler',
  'post malone',
  'a$ap',
  'playboi',
  'future',
  '21 savage',
  'metro boomin',
  'higher brothers',
  '马思唯',
  '法老',
  '盛宇',
  '热狗',
  '瘦子',
  '顽童',
  '蛋堡',
  'soft lipa',
  'capper',
  '艾热',
  '王以太',
  '乃万'
]

const KNOWN_KPOP_ARTISTS = [
  'blackpink',
  'newjeans',
  'aespa',
  'ive',
  'le sserafim',
  '(g)i-dle',
  'i-dle',
  'babymonster',
  'twice',
  'bts',
  'exo',
  'red velvet',
  'seventeen',
  'stray kids',
  'itzy',
  'nmixx',
  'illit',
  'kiss of life',
  'iu',
  'taeyeon',
  'g-dragon',
  'bigbang',
  'jennie',
  'rosé',
  'rose',
  'lisa',
  'jisoo',
  'txt',
  'enhypen',
  'riize'
]

const KNOWN_ROCK_INDIE_ARTISTS = [
  '草东',
  '万能青年旅店',
  '落日飞车',
  'sunset rollercoaster',
  '告五人',
  '五月天',
  '苏打绿',
  '鱼丁糸',
  '陈绮贞',
  '安溥',
  '张悬',
  '许巍',
  '朴树',
  '新裤子',
  '痛仰',
  'radiohead',
  'coldplay',
  'oasis',
  'arctic monkeys',
  'the 1975',
  'tame impala',
  'cigarettes after sex',
  'pink floyd',
  'queen',
  'linkin park',
  'nirvana',
  'muse'
]

const KNOWN_JPOP_ARTISTS = [
  '米津玄师',
  'yoasobi',
  '藤井风',
  'fujii kaze',
  '宇多田光',
  'utada',
  '坂本龙一',
  '久石让',
  'aimyon',
  '爱缪',
  'king gnu',
  'official髭男dism',
  'yorushika',
  'radwimps',
  'vaundy',
  'kenshi yonezu',
  'ado',
  'imase',
  '山下达郎',
  '竹内玛利亚'
]

const GENRE_SIMILAR_ARTISTS: Record<string, string[]> = {
  'R&B / Soul': ['方大同', '陶喆', 'J.Sheon', 'Gareth.T', 'Daniel Caesar', 'SZA', 'Crush', '袁娅维'],
  '华语流行': ['林俊杰', '周杰伦', '陈奕迅', '孙燕姿', '梁静茹', '陶喆', '邓紫棋', '李荣浩'],
  'K-Pop': ['NewJeans', 'aespa', 'LE SSERAFIM', 'IVE', 'i-dle', 'BABYMONSTER', 'KISS OF LIFE', 'Red Velvet'],
  '欧美流行': ['Ariana Grande', 'Taylor Swift', 'The Weeknd', 'Dua Lipa', 'Billie Eilish', 'Bruno Mars', 'Sabrina Carpenter'],
  '说唱 / Hip-Hop': ['Kendrick Lamar', 'Travis Scott', 'Drake', '蛋堡', '马思唯', 'J. Cole', 'Tyler, The Creator'],
  '独立 / 摇滚': ['落日飞车', '告五人', '草东没有派对', 'The 1975', 'Arctic Monkeys', 'Tame Impala', 'Coldplay'],
  '日系 / City Pop': ['藤井风', 'YOASOBI', '宇多田光', 'Vaundy', '米津玄师', 'King Gnu', '竹内玛利亚'],
  '爵士 / 轻律动': ['Chet Baker', 'Norah Jones', 'Laufey', 'Robert Glasper', '9m88', 'Tom Misch']
}

export function splitPrimaryArtists(artistStr: string): string[] {
  return (artistStr || '')
    .split(/\s*(?:\/|&|,|、|feat\.?|ft\.?)\s*/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 1 && s.toLowerCase() !== '未知艺术家' && s.toLowerCase() !== 'various artists')
}

/**
 * Analyzes the user's real listening history & liked tracks to construct a rich taste profile:
 * top artists, dominant genres/styles, and smart fallback similar artists.
 */
export function analyzeTasteProfile(
  tracks: Track[],
  playCountMap?: Map<string, number>,
  discoveredSimilarArtists: string[] = []
): ExploreTasteProfile {
  const artistScores = new Map<string, number>()
  const genreScores = new Map<string, number>()

  const bumpGenre = (g: string, w: number) => {
    genreScores.set(g, (genreScores.get(g) ?? 0) + w)
  }

  for (const t of tracks) {
    const plays = Math.max(1, (t.playCount ?? 0) + (playCountMap?.get(t.id) ?? 0))
    const weight = (t.liked ? 2.2 : 1) + Math.min(8, Math.log2(plays + 1) * 1.6)
    const artists = splitPrimaryArtists(t.artist)
    for (const a of artists) {
      artistScores.set(a, (artistScores.get(a) ?? 0) + weight)
    }

    const lowerArtist = (t.artist || '').toLowerCase()
    const lowerTitle = `${t.title || ''} ${t.albumTitle || ''} ${t.genre || ''}`.toLowerCase()

    // Explicit tag hints first
    if (t.genre) {
      const g = t.genre.toLowerCase()
      if (/r&b|rnb|soul|neo-soul|funk/.test(g)) bumpGenre('R&B / Soul', weight * 2.2)
      else if (/hip[\s-]?hop|rap|trap/.test(g)) bumpGenre('说唱 / Hip-Hop', weight * 2.2)
      else if (/k-?pop/.test(g)) bumpGenre('K-Pop', weight * 2.2)
      else if (/j-?pop|city\s*pop|anime/.test(g)) bumpGenre('日系 / City Pop', weight * 2.2)
      else if (/rock|indie|alt|metal|punk/.test(g)) bumpGenre('独立 / 摇滚', weight * 2.2)
      else if (/jazz|blues|bossa|lounge/.test(g)) bumpGenre('爵士 / 轻律动', weight * 2.2)
      else if (/mandopop|cantopop|c-?pop|华语/.test(g)) bumpGenre('华语流行', weight * 1.8)
      else if (/pop/.test(g)) bumpGenre('欧美流行', weight * 1.4)
    }

    // Artist & script style classification
    if (KNOWN_RNB_SOUL_ARTISTS.some((k) => lowerArtist.includes(k))) {
      bumpGenre('R&B / Soul', weight * 1.9)
    }
    if (KNOWN_KPOP_ARTISTS.some((k) => lowerArtist.includes(k)) || /[\uac00-\ud7af]/.test(`${t.artist} ${t.title}`)) {
      bumpGenre('K-Pop', weight * 1.85)
    }
    if (KNOWN_HIPHOP_ARTISTS.some((k) => lowerArtist.includes(k)) || /\brap\b|cypher|freestyle/.test(lowerTitle)) {
      bumpGenre('说唱 / Hip-Hop', weight * 1.8)
    }
    if (KNOWN_ROCK_INDIE_ARTISTS.some((k) => lowerArtist.includes(k))) {
      bumpGenre('独立 / 摇滚', weight * 1.8)
    }
    if (KNOWN_JPOP_ARTISTS.some((k) => lowerArtist.includes(k)) || /[\u3040-\u30ff]/.test(`${t.artist} ${t.title}`)) {
      bumpGenre('日系 / City Pop', weight * 1.85)
    }
    if (/[\u4e00-\u9fff]/.test(`${t.artist} ${t.title}`)) {
      bumpGenre('华语流行', weight * 0.95)
    } else if (/^[a-z0-9\s\-&.'(),!?]+$/i.test((t.artist || '').trim())) {
      bumpGenre('欧美流行', weight * 0.85)
    }
  }

  const topArtists = Array.from(artistScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name]) => name)

  const topGenres = Array.from(genreScores.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([g]) => g)

  if (topGenres.length === 0) {
    topGenres.push('华语流行', 'R&B / Soul')
  }

  // Merge API-discovered similar artists with curated genre-peer artists (excluding user's already-top artists)
  const topArtistSet = new Set(topArtists.map((a) => a.toLowerCase()))
  const similarPool: string[] = []
  const seenSim = new Set<string>()
  const pushSim = (name: string) => {
    const clean = name.trim()
    const low = clean.toLowerCase()
    if (!clean || topArtistSet.has(low) || seenSim.has(low)) return
    seenSim.add(low)
    similarPool.push(clean)
  }

  for (const a of discoveredSimilarArtists) pushSim(a)
  for (const g of topGenres) {
    for (const a of GENRE_SIMILAR_ARTISTS[g] ?? []) pushSim(a)
  }

  const artistSnippet = topArtists.slice(0, 3).join(' · ')
  const genreSnippet = topGenres.slice(0, 2).join(' / ')
  const summary = artistSnippet
    ? `基于你常听的 ${artistSnippet} 与 ${genreSnippet} 风格偏好智能匹配`
    : `基于你的 ${genreSnippet} 听歌偏好为你定制发现`

  return {
    topArtists,
    topGenres,
    similarArtists: similarPool.slice(0, 8),
    summary
  }
}
