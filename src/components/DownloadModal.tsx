import React, { useEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  Check,
  Copy,
  Disc3,
  Download,
  HardDrive,
  Info,
  Monitor,
  ShieldCheck,
  X
} from 'lucide-react'
import { SITE_CONFIG, type DownloadEdition } from '../config/siteConfig'
import { cn } from '../lib/utils'

interface DownloadModalProps {
  open: boolean
  onClose: () => void
}

export const DownloadModal: React.FC<DownloadModalProps> = ({ open, onClose }) => {
  const [selectedId, setSelectedId] = useState<DownloadEdition['id']>('installer')
  const [copied, setCopied] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const edition =
    SITE_CONFIG.editions.find((e) => e.id === selectedId) ?? SITE_CONFIG.editions[0]

  useEffect(() => {
    if (!open) {
      setNotice(null)
      setCopied(false)
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const handleCopySha = async () => {
    try {
      await navigator.clipboard.writeText(edition.sha256)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const handleTriggerDownload = () => {
    if (edition.downloadUrl.trim()) {
      window.open(edition.downloadUrl, '_blank', 'noopener,noreferrer')
      return
    }
    setNotice(
      '当前为本地预览环境，尚未配置公网安装包直链。发布时只需在 src/config/siteConfig.ts 中填入 downloadUrl 即可一键直连下载。'
    )
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onClick={onClose}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-md"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.95, y: 12 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="获取 Vinyl Windows 客户端"
            className="relative w-full max-w-lg overflow-hidden rounded-[28px] border border-white/[0.16] bg-[#0B0C13]/95 p-6 sm:p-7 shadow-[0_32px_96px_rgba(0,0,0,0.88),inset_0_1px_0.8px_rgba(255,255,255,0.3)] backdrop-blur-2xl"
          >
            {/* Ambient top glow */}
            <div
              className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 h-48 w-80 rounded-full bg-[#F97316]/25 blur-[80px]"
              aria-hidden="true"
            />

            {/* Header */}
            <div className="relative z-10 flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-2xl border border-[#F97316]/40 bg-[#F97316]/15">
                  <Disc3 className="h-5 w-5 text-[#FDBA74]" />
                </span>
                <div>
                  <h3 className="text-lg font-bold tracking-tight text-white">
                    获取 Vinyl 桌面版
                  </h3>
                  <p className="text-xs text-zinc-400">{SITE_CONFIG.platform}</p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="关闭下载窗口"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 hover:bg-white/10 hover:text-white transition"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Edition Switcher (Installer vs Portable — NO version numbers!) */}
            <div className="relative z-10 mt-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {SITE_CONFIG.editions.map((item) => {
                const active = item.id === selectedId
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id)
                      setNotice(null)
                    }}
                    className={cn(
                      'rounded-2xl border p-4 text-left transition-all',
                      active
                        ? 'border-[#F97316]/60 bg-[#F97316]/[0.12] shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]'
                        : 'border-white/10 bg-white/[0.025] hover:border-white/20 hover:bg-white/[0.04]'
                    )}
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 font-mono text-[10px]',
                          active
                            ? 'bg-[#F97316]/25 text-[#FDBA74]'
                            : 'bg-white/[0.06] text-zinc-400'
                        )}
                      >
                        {item.badge}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400">{item.size}</span>
                    </div>
                    <div className="mt-2.5 text-sm font-bold text-white">{item.title}</div>
                    <p className="mt-1 text-xs leading-relaxed text-zinc-400">{item.subtitle}</p>
                  </button>
                )
              })}
            </div>

            {/* File Metadata & SHA-256 Checksum */}
            <div className="relative z-10 mt-5 rounded-2xl border border-white/[0.08] bg-black/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 text-zinc-300">
                  <HardDrive className="h-3.5 w-3.5 text-[#F97316]" />
                  安装包文件名：<strong className="font-mono text-white">{edition.fileName}</strong>
                </span>
                <span className="inline-flex items-center gap-1 text-emerald-400 font-mono text-[11px]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  完整性校验就绪
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                    SHA-256 CHECKSUM
                  </div>
                  <div className="truncate font-mono text-[11px] text-zinc-300">
                    {edition.sha256}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopySha()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.06] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 hover:bg-white/10 transition flex-shrink-0"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>复制</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-zinc-400">
                <Monitor className="h-3.5 w-3.5 text-zinc-500 flex-shrink-0" />
                <span>运行环境：Windows 10 / Windows 11 64 位，支持核显与独显硬件加速渲染</span>
              </div>
            </div>

            {/* Optional Local Preview Configuration Notice */}
            {notice && (
              <motion.div
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                className="relative z-10 mt-4 flex items-start gap-2.5 rounded-xl border border-[#F97316]/35 bg-[#F97316]/10 p-3 text-xs leading-relaxed text-orange-100"
              >
                <Info className="h-4 w-4 text-[#FDBA74] flex-shrink-0 mt-0.5" />
                <span>{notice}</span>
              </motion.div>
            )}

            {/* Primary Download Action */}
            <div className="relative z-10 mt-6 space-y-2.5">
              <button
                type="button"
                onClick={handleTriggerDownload}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-[#F97316] via-[#FB923C] to-[#F59E0B] py-3.5 text-sm font-semibold text-zinc-950 shadow-[0_12px_32px_rgba(249,115,22,0.45)] hover:brightness-110 active:scale-[0.99] transition"
              >
                <Download className="h-4 w-4" />
                <span>立即下载 {edition.title}</span>
              </button>
              {edition.downloadUrl.trim() && (
                <p className="text-center text-[11px] text-zinc-500">
                  夸克网盘高速下载通道 · 点击后将在新标签页打开获取安装包
                </p>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
