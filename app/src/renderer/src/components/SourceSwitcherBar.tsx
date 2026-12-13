import React from 'react'
import { ChevronRight, Disc3, HardDrive } from 'lucide-react'
import type { MusicSource } from '../../../shared/types'
import { useAppStore } from '../store/useAppStore'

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
        <span
          className="source-hub-badge"
          style={{ background: meta.badgeBg, color: meta.badgeColor }}
        >
          {meta.badgeText}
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
