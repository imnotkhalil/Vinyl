import React, { useEffect, useState } from 'react'
import Lenis from 'lenis'
import { Navbar } from './components/Navbar'
import { Hero } from './components/Hero'
import { LogoMarquee } from './components/LogoMarquee'
import { RealShowcaseGallery } from './components/RealShowcaseGallery'
import { BentoFeatures } from './components/BentoFeatures'
import { InteractiveWorkflow } from './components/InteractiveWorkflow'
import { CTASection } from './components/CTASection'
import { SponsorSection } from './components/SponsorSection'
import { Footer } from './components/Footer'
import { DownloadModal } from './components/DownloadModal'

export const App: React.FC = () => {
  const [downloadOpen, setDownloadOpen] = useState(false)

  // Global Lenis Smooth Inertia Scrolling
  useEffect(() => {
    const lenis = new Lenis({
      duration: 1.15,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true
    })

    let rafId = 0
    const raf = (time: number) => {
      lenis.raf(time)
      rafId = window.requestAnimationFrame(raf)
    }
    rafId = window.requestAnimationFrame(raf)

    return () => {
      window.cancelAnimationFrame(rafId)
      lenis.destroy()
    }
  }, [])

  return (
    <div className="relative min-h-screen bg-[#030305] text-zinc-100 selection:bg-[#F97316]/30 selection:text-orange-100">
      {/* Subtle Film-Grain Noise Texture Overlay */}
      <div className="noise-overlay" aria-hidden="true" />

      {/* Morphing Frosted-Glass Pill Navbar */}
      <Navbar onOpenDownload={() => setDownloadOpen(true)} />

      {/* Main Content Sections */}
      <main>
        <Hero onOpenDownload={() => setDownloadOpen(true)} />
        <LogoMarquee />
        <RealShowcaseGallery />
        <BentoFeatures />
        <InteractiveWorkflow />
        <CTASection onOpenDownload={() => setDownloadOpen(true)} />
        <SponsorSection />
      </main>

      <Footer onOpenDownload={() => setDownloadOpen(true)} />

      {/* High-Clarity Liquid Glass Download Modal */}
      <DownloadModal open={downloadOpen} onClose={() => setDownloadOpen(false)} />
    </div>
  )
}

export default App
