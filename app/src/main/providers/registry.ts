import type { MusicSource, OnlineSource } from '../../shared/types'
import type { AppleMusicCompanion } from './appleMusicCompanion'
import { AppleMusicProvider } from './appleMusicProvider'
import { BodianProvider } from './bodianProvider'
import { CustomSourceProvider } from './customSourceProvider'
import { KugouProvider } from './kugouProvider'
import { LocalProvider } from './localProvider'
import { NeteaseProvider } from './neteaseProvider'
import { QishuiProvider } from './qishuiProvider'
import { QQMusicProvider } from './qqMusicProvider'
import { SpotifyProvider } from './spotifyProvider'
import type { MusicProvider, OnlineMusicProvider, ProviderContext } from './types'

export class ProviderRegistry {
  readonly local: LocalProvider
  readonly netease: NeteaseProvider
  readonly qq: QQMusicProvider
  readonly kugou: KugouProvider
  readonly kugouLite: KugouProvider
  readonly spotify: SpotifyProvider
  readonly qishui: QishuiProvider
  readonly bodian: BodianProvider
  readonly apple: AppleMusicProvider
  readonly custom: CustomSourceProvider

  constructor(ctx: ProviderContext, appleCompanion?: AppleMusicCompanion | null) {
    this.local = new LocalProvider(ctx)
    this.netease = new NeteaseProvider(ctx)
    this.qq = new QQMusicProvider(ctx)
    this.kugou = new KugouProvider(ctx, 'kugou')
    this.kugouLite = new KugouProvider(ctx, 'kugou_lite')
    this.spotify = new SpotifyProvider(ctx)
    this.qishui = new QishuiProvider(ctx)
    this.bodian = new BodianProvider(ctx)
    this.apple = new AppleMusicProvider(ctx, appleCompanion)
    this.custom = new CustomSourceProvider(ctx)
  }

  get(source: MusicSource): MusicProvider {
    switch (source) {
      case 'local':
        return this.local
      case 'netease':
        return this.netease
      case 'qq':
        return this.qq
      case 'kugou':
        return this.kugou
      case 'kugou_lite':
        return this.kugouLite
      case 'spotify':
        return this.spotify
      case 'qishui':
        return this.qishui
      case 'bodian':
        return this.bodian
      case 'apple':
        return this.apple
      case 'custom':
        return this.custom
    }
  }

  getOnline(source: OnlineSource): OnlineMusicProvider {
    switch (source) {
      case 'netease':
        return this.netease
      case 'qq':
        return this.qq
      case 'kugou':
        return this.kugou
      case 'kugou_lite':
        return this.kugouLite
      case 'spotify':
        return this.spotify
      case 'qishui':
        return this.qishui
      case 'bodian':
        return this.bodian
      case 'apple':
        return this.apple
      case 'custom':
        return this.custom
    }
  }

  dispose(): void {
    this.local.dispose()
    this.qq.dispose()
  }
}
