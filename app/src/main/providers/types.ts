import type { BrowserWindow } from 'electron'
import type {
  Album,
  AlbumShelfResult,
  ArtistDetail,
  AudioQuality,
  AuthStatus,
  CreatePlaylistResult,
  ExploreFeed,
  LyricResult,
  MusicSource,
  OnlineSource,
  Playlist,
  PlaylistMutationResult,
  QrLoginSession,
  QrPollResult,
  ScanProgressEvent,
  SearchResult,
  StreamResolution,
  Track
} from '../../shared/types'
import type { VinylDatabase } from '../storage/database'
import type { CredentialVault } from '../storage/credentialVault'
import type { DiskCache } from '../storage/diskCache'

export interface ProviderContext {
  db: VinylDatabase
  vault: CredentialVault
  cache: DiskCache
  getMainWindow: () => BrowserWindow | null
  emitScanProgress: (event: ScanProgressEvent) => void
  emitLibraryChanged: (source: MusicSource) => void
}

export interface LikeSyncResult {
  ok: boolean
  liked: boolean
  synced: boolean
  message?: string
}

export interface FavoriteSyncResult {
  ok: boolean
  favorited: boolean
  synced: boolean
  message?: string
}

export interface CollectAlbumResult {
  ok: boolean
  collected: boolean
  synced: boolean
  message?: string
}

export interface MusicProvider {
  readonly source: MusicSource
  getAlbumShelf(): Promise<AlbumShelfResult>
  getPlaylists(): Promise<Playlist[]>
  getAlbumDetail(albumId: string, hintAlbum?: Album): Promise<Album | null>
  getPlaylistTracks(playlistId: string): Promise<Track[]>
  getArtistDetail(artistName: string, hintId?: string): Promise<ArtistDetail | null>
  search(keyword: string): Promise<SearchResult>
  resolveStreamUrl(track: Track, quality: AudioQuality): Promise<StreamResolution>
  getLyrics(track: Track): Promise<LyricResult>
  getExploreFeed?(refreshSeed?: number): Promise<ExploreFeed>
  getGuessYouLikeBatch?(excludeSongIds: string[]): Promise<Track[]>
  toggleLikeTrack?(track: Track, targetLiked: boolean): Promise<LikeSyncResult>
  toggleFavoriteTrack?(track: Track, targetFavorited: boolean): Promise<FavoriteSyncResult>
  toggleCollectAlbum?(album: Album, targetCollected: boolean): Promise<CollectAlbumResult>
  addTrackToPlaylist?(playlist: Playlist, track: Track): Promise<PlaylistMutationResult>
  createPlaylist?(title: string): Promise<CreatePlaylistResult>
  scrobblePlay?(track: Track, playedSec: number, sourceId?: string): Promise<boolean>
  resolveTracksByIds?(trackIds: string[]): Promise<Map<string, Track>>
}

export interface OnlineMusicProvider extends MusicProvider {
  readonly source: OnlineSource
  getAuthStatus(): Promise<AuthStatus>
  startQrLogin(variant?: string): Promise<QrLoginSession>
  pollQrLogin(sessionId: string): Promise<QrPollResult>
  openWebLoginFallback(): Promise<AuthStatus>
  logout(): Promise<void>
}
