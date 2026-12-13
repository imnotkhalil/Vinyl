import type { MusicSource, OnlineSource } from '../../shared/types'
import { KugouProvider } from './kugouProvider'
import { LocalProvider } from './localProvider'
import { NeteaseProvider } from './neteaseProvider'
import { QQMusicProvider } from './qqMusicProvider'
import type { MusicProvider, OnlineMusicProvider, ProviderContext } from './types'

export class ProviderRegistry {
  readonly local: LocalProvider
  readonly netease: NeteaseProvider
  readonly qq: QQMusicProvider
  readonly kugou: KugouProvider

  constructor(ctx: ProviderContext) {
    this.local = new LocalProvider(ctx)
    this.netease = new NeteaseProvider(ctx)
    this.qq = new QQMusicProvider(ctx)
    this.kugou = new KugouProvider(ctx)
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
    }
  }

  dispose(): void {
    this.local.dispose()
  }
}
