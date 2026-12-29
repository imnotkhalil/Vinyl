import React from 'react'
import { ChevronRight, Disc3, HardDrive } from 'lucide-react'
import type { MusicSource } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'
import { SourceBrandLogo } from './SourceBrandLogo'

export const SOURCE_META: Record<
  MusicSource,
  {
    label: string
    englishCode: string
    badgeText: string
    badgeBg: string
    badgeColor: string
    glowColor: string
    ringColor: string
  }
> = {
  qq: {
    label: 'QQ音乐',
    englishCode: 'QQ MUSIC',
    badgeText: 'Q',
    badgeBg: 'linear-gradient(135deg, #2be374 0%, #15a84e 100%)',
    badgeColor: '#041b0d',
    glowColor: 'rgba(38, 217, 108, 0.28)',
    ringColor: 'rgba(38, 217, 108, 0.45)'
  },
  netease: {
    label: '网易云',
    englishCode: 'CLOUD MUSIC',
    badgeText: '云',
    badgeBg: 'linear-gradient(135deg, #ff4b55 0%, #c81d29 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(244, 63, 76, 0.28)',
    ringColor: 'rgba(244, 63, 76, 0.45)'
  },
  kugou: {
    label: '酷狗',
    englishCode: 'KUGOU',
    badgeText: 'K',
    badgeBg: 'linear-gradient(135deg, #4b8bff 0%, #1d57d8 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(59, 130, 246, 0.28)',
    ringColor: 'rgba(59, 130, 246, 0.45)'
  },
  kugou_lite: {
    label: '酷狗概念版',
    englishCode: 'KUGOU CONCEPT',
    badgeText: '概',
    badgeBg: 'linear-gradient(135deg, #14b8a6 0%, #2563eb 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(20, 184, 166, 0.3)',
    ringColor: 'rgba(56, 189, 248, 0.5)'
  },
  spotify: {
    label: 'Spotify',
    englishCode: 'SPOTIFY',
    badgeText: 'S',
    badgeBg: 'linear-gradient(135deg, #22e66b 0%, #169c46 100%)',
    badgeColor: '#041a0c',
    glowColor: 'rgba(29, 185, 84, 0.3)',
    ringColor: 'rgba(29, 185, 84, 0.48)'
  },
  qishui: {
    label: '汽水音乐',
    englishCode: 'QISHUI',
    badgeText: '汽',
    badgeBg: 'linear-gradient(135deg, #2ef2d5 0%, #0ea5e9 100%)',
    badgeColor: '#041b24',
    glowColor: 'rgba(34, 211, 238, 0.28)',
    ringColor: 'rgba(34, 211, 238, 0.48)'
  },
  bodian: {
    label: '波点音乐',
    englishCode: 'BODIAN',
    badgeText: '波',
    badgeBg: 'linear-gradient(135deg, #a855f7 0%, #ec4899 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(168, 85, 247, 0.28)',
    ringColor: 'rgba(236, 72, 153, 0.46)'
  },
  apple: {
    label: 'Apple Music',
    englishCode: 'APPLE MUSIC',
    badgeText: '',
    badgeBg: 'linear-gradient(135deg, #ff5e78 0%, #fa233b 100%)',
    badgeColor: '#ffffff',
    glowColor: 'rgba(250, 35, 59, 0.3)',
    ringColor: 'rgba(250, 35, 59, 0.48)'
  },
  custom: {
    label: '自定义音源',
    englishCode: 'CUSTOM API',
    badgeText: '源',
    badgeBg: 'linear-gradient(135deg, #f59e0b 0%, #d97706 100%)',
    badgeColor: '#1b1204',
    glowColor: 'rgba(245, 158, 11, 0.28)',
    ringColor: 'rgba(245, 158, 11, 0.48)'
  },
  local: {
    label: '本地音乐',
    englishCode: 'LOCAL HI-FI',
    badgeText: '本',
    badgeBg: 'linear-gradient(135deg, #d8b88a 0%, #9b7a4f 100%)',
    badgeColor: '#17130d',
    glowColor: 'rgba(216, 184, 138, 0.24)',
    ringColor: 'rgba(216, 184, 138, 0.45)'
  }
}

interface SourceSwitcherBarProps {
  zenHidden?: boolean
}

export const SourceSwitcherBar: React.FC<SourceSwitcherBarProps> = ({ zenHidden = false }) => {
  const activeSource = useAppStore((s) => s.activeSource)
  const authStatuses = useAppStore((s) => s.authStatuses)
  const localFolders = useAppStore((s) => s.localFolders)
  const openSourceHub = useAppStore((s) => s.openSourceHub)

  const meta = SOURCE_META[activeSource]
  const profile = activeSource === 'local' ? null : authStatuses[activeSource]?.profile
  const connected =
    activeSource === 'local' ? localFolders.length > 0 : Boolean(authStatuses[activeSource]?.loggedIn)

  return (
    <button
      className={`source-hub-pill ${zenHidden ? 'zen-hidden' : ''}`}
      style={{ '--source-glow': meta.glowColor, '--source-ring': meta.ringColor } as React.CSSProperties}
      onClick={() => openSourceHub(activeSource)}
      title={`当前音源：${meta.label}${profile?.nickname ? ` (${profile.nickname})` : ''} — 点击切换或管理账号`}
      aria-label="切换音乐平台与账号管理"
    >
      <div className="source-hub-avatar-wrap">
        <div className="source-hub-avatar-ring">
          {profile?.avatarUrl ? (
            <img src={profile.avatarUrl} alt={profile.nickname} className="source-hub-avatar" />
          ) : (
            <div className="source-hub-avatar source-hub-avatar-fallback">
              {activeSource === 'local' ? <HardDrive size={15} /> : <Disc3 size={16} />}
            </div>
          )}
        </div>
        <span className="source-hub-badge">
          <SourceBrandLogo source={activeSource} size={17} shape="circle" />
        </span>
      </div>

      <div className="source-hub-pill-meta">
        <span className="source-hub-pill-name">{meta.label}</span>
        <span className={`source-hub-pill-sub ${connected ? 'connected' : ''}`}>
          <i className="source-hub-led" />
          {activeSource === 'local'
            ? localFolders.length > 0
              ? `${localFolders.length} 目录`
              : '未关联'
            : profile?.nickname || '未登录'}
        </span>
      </div>

      <span className="source-hub-divider" aria-hidden="true" />
      <ChevronRight size={15} strokeWidth={2.2} className="source-hub-chevron" />
    </button>
  )
}
