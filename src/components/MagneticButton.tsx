import React, { useRef } from 'react'
import { motion, useMotionValue, useSpring } from 'framer-motion'
import { cn } from '../lib/utils'

interface MagneticButtonProps {
  children: React.ReactNode
  onClick?: () => void
  className?: string
  innerClassName?: string
  conicBeam?: boolean
  strength?: number
  ariaLabel?: string
}

export const MagneticButton: React.FC<MagneticButtonProps> = ({
  children,
  onClick,
  className,
  innerClassName,
  conicBeam = false,
  strength = 0.28,
  ariaLabel
}) => {
  const ref = useRef<HTMLButtonElement | null>(null)
  const x = useMotionValue(0)
  const y = useMotionValue(0)

  const springX = useSpring(x, { stiffness: 260, damping: 18, mass: 0.45 })
  const springY = useSpring(y, { stiffness: 260, damping: 18, mass: 0.45 })

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const el = ref.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    x.set((e.clientX - centerX) * strength)
    y.set((e.clientY - centerY) * strength)
  }

  const handleMouseLeave = () => {
    x.set(0)
    y.set(0)
  }

  if (conicBeam) {
    return (
      <motion.button
        ref={ref}
        type="button"
        aria-label={ariaLabel}
        onClick={onClick}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        style={{ x: springX, y: springY }}
        whileTap={{ scale: 0.965 }}
        className={cn(
          'group relative inline-flex items-center justify-center rounded-full p-[1.5px] overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316]/70 shadow-[0_0_40px_-8px_rgba(249,115,22,0.55)] hover:shadow-[0_0_56px_-4px_rgba(249,115,22,0.78)] transition-shadow duration-300',
          className
        )}
      >
        {/* Animated Conic Border Beam */}
        <span className="conic-beam-spinner" aria-hidden="true" />

        {/* Inner Obsidian + Liquid Glass Capsule */}
        <span
          className={cn(
            'relative z-10 inline-flex items-center justify-center gap-2.5 rounded-full bg-[#0A0A0F]/95 px-7 py-3.5 text-sm font-medium text-white backdrop-blur-xl transition-colors duration-200 group-hover:bg-[#111118]/90',
            innerClassName
          )}
        >
          <span
            className="pointer-events-none absolute inset-0 rounded-full bg-gradient-to-b from-white/[0.12] via-transparent to-[#F97316]/[0.08]"
            aria-hidden="true"
          />
          {children}
        </span>
      </motion.button>
    )
  }

  return (
    <motion.button
      ref={ref}
      type="button"
      aria-label={ariaLabel}
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={{ x: springX, y: springY }}
      whileTap={{ scale: 0.965 }}
      className={cn(
        'relative inline-flex items-center justify-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.035] px-6 py-3.5 text-sm font-medium text-zinc-200 backdrop-blur-xl transition-colors duration-200 hover:border-white/[0.22] hover:bg-white/[0.07] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-[#F97316]/60',
        className
      )}
    >
      {children}
    </motion.button>
  )
}
