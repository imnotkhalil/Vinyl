import React, { useEffect, useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Disc3, Download, Menu, Sparkles, X } from 'lucide-react'
import { cn } from '../lib/utils'

interface NavbarProps {
  onOpenDownload: () => void
}

const NAV_ITEMS = [
  { label: '交互舞台', href: '#hero-stage' },
  { label: '实机画廊', href: '#real-showcase' },
  { label: '核心特性', href: '#bento-features' },
  { label: '声学工作流', href: '#workflow' },
  { label: '赞赏支持', href: '#sponsor' }
]

export const Navbar: React.FC<NavbarProps> = ({ onOpenDownload }) => {
  const [scrolled, setScrolled] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    const handleScroll = () => {
      setScrolled(window.scrollY > 50)
    }
    handleScroll()
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  const scrollToAnchor = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    e.preventDefault()
    setMobileOpen(false)
    const target = document.querySelector(href)
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  return (
    <header className="fixed inset-x-0 top-0 z-50 flex justify-center px-4 pt-3 sm:pt-4 pointer-events-none">
      <motion.nav
        initial={{ y: -24, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
        className={cn(
          'pointer-events-auto relative flex items-center justify-between transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]',
          scrolled
            ? 'w-full max-w-[780px] rounded-full border border-white/[0.14] bg-[#08080D]/78 px-4 py-2.5 shadow-[0_18px_50px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.18)] backdrop-blur-2xl'
            : 'w-full max-w-[1200px] rounded-2xl border border-transparent bg-transparent px-3 py-2.5 backdrop-blur-sm'
        )}
      >
        {/* Specular top highlight when morphed into Pill Navbar */}
        <div
          className={cn(
            'pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-[#FDBA74]/45 to-transparent transition-opacity duration-500',
            scrolled ? 'opacity-100' : 'opacity-0'
          )}
          aria-hidden="true"
        />

        {/* Brand Mark */}
        <a
          href="#"
          onClick={(e) => {
            e.preventDefault()
            window.scrollTo({ top: 0, behavior: 'smooth' })
          }}
          className="group flex items-center gap-2.5 focus:outline-none"
        >
          <span className="relative flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.15] bg-gradient-to-br from-white/[0.1] to-white/[0.02] shadow-inner">
            <Disc3 className="h-4 w-4 text-[#F97316] transition-transform duration-700 group-hover:rotate-180" />
            <span className="absolute h-1.5 w-1.5 rounded-full bg-[#FDBA74] shadow-[0_0_8px_#F97316]" />
          </span>
          <span className="text-[15px] font-semibold tracking-tight text-white">Vinyl</span>
          <span className="hidden sm:inline-flex items-center rounded-full border border-[#F97316]/25 bg-[#F97316]/10 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#FDBA74]">
            AUDIO
          </span>
        </a>

        {/* Desktop Links */}
        <div className="hidden md:flex items-center gap-1">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.href}
              href={item.href}
              onClick={(e) => scrollToAnchor(e, item.href)}
              className="rounded-full px-3.5 py-1.5 text-[13px] font-medium text-zinc-400 transition-colors duration-200 hover:bg-white/[0.05] hover:text-white"
            >
              {item.label}
            </a>
          ))}
        </div>

        {/* Right CTA & Mobile Menu Trigger */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenDownload}
            className="group relative inline-flex items-center gap-1.5 rounded-full border border-[#F97316]/40 bg-gradient-to-b from-[#F97316]/25 to-[#F97316]/10 px-4 py-1.5 text-xs font-medium text-orange-50 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition-all duration-200 hover:border-[#FDBA74]/70 hover:from-[#F97316]/35 hover:to-[#F97316]/20 hover:shadow-[0_0_24px_rgba(249,115,22,0.4)]"
          >
            <Download className="h-3.5 w-3.5 text-[#FDBA74] transition-transform duration-200 group-hover:translate-y-0.5" />
            <span>下载</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="切换导航菜单"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/[0.1] bg-white/[0.04] text-zinc-300 md:hidden"
          >
            {mobileOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>

        {/* Mobile Dropdown Drawer */}
        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ opacity: 0, y: -8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              className="absolute inset-x-0 top-[calc(100%+10px)] rounded-2xl border border-white/[0.12] bg-[#09090F]/95 p-3 shadow-2xl backdrop-blur-2xl md:hidden"
            >
              <div className="flex flex-col gap-1">
                {NAV_ITEMS.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={(e) => scrollToAnchor(e, item.href)}
                    className="flex items-center justify-between rounded-xl px-3.5 py-2.5 text-sm text-zinc-300 hover:bg-white/[0.06] hover:text-white"
                  >
                    <span>{item.label}</span>
                    <Sparkles className="h-3.5 w-3.5 text-[#F97316]/70" />
                  </a>
                ))}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.nav>
    </header>
  )
}
