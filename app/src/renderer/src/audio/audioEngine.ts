import {
  EQ_BAND_FREQUENCIES,
  normalizeEqBands
} from '../../../shared/audioDsp'
import {
  DEFAULT_AUDIO_DSP,
  type AudioDspSettings,
  type Track,
  type VinylSfxSettings
} from '../../../shared/types'

export interface AudioEngineCallbacks {
  onTimeUpdate: (currentTime: number, duration: number) => void
  onEnded: () => void
  onPlayStateChange: (playing: boolean) => void
  onError: (message: string) => void
  onRemotePlay?: () => void
  onRemotePause?: () => void
  onRemotePrev: () => void
  onRemoteNext: () => void
  onPlayThresholdReached: (track: Track) => void
  onCrossfadeApproach?: (remainingSec: number) => void
}

export interface AudioReactiveLevels {
  bass: number
  mid: number
  treble: number
  beat: number
  energy: number
  active: boolean
}

export interface AudioOutputDeviceInfo {
  deviceId: string
  label: string
}

interface DeckNodes {
  audio: HTMLAudioElement
  source: MediaElementAudioSourceNode | null
  gain: GainNode | null
}

type SinkCapableElement = HTMLAudioElement & {
  setSinkId?: (sinkId: string) => Promise<void>
}

type SinkCapableAudioContext = AudioContext & {
  setSinkId?: (sinkId: string) => Promise<void>
}

/**
 * Audiophile Web Audio API playback engine:
 * - Dual-deck HTMLAudioElement A/B engine for true seamless Crossfade
 * - 10-band graphic EQ (BiquadFilterNode chain) + smart Loudness Normalization (DynamicsCompressor)
 * - Live AnalyserNode feeding beat-reactive FluidBackdrop
 * - Audio output device selection via setSinkId (both HTMLAudioElement & AudioContext)
 * - Procedural warm vinyl crackle, needle-drop & Side A/B flip SFX
 * - Independent sleep-timer fade multiplier & Windows SMTC integration
 */
export class VinylAudioEngine {
  private decks: [DeckNodes, DeckNodes]
  private activeDeckIdx: 0 | 1 = 0
  private ctx: AudioContext | null = null
  private eqFilters: BiquadFilterNode[] = []
  private dspBusInput: GainNode | null = null
  private dryBypassGain: GainNode | null = null
  private compressorNode: DynamicsCompressorNode | null = null
  private normWetGain: GainNode | null = null
  private masterGain: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private freqBins: Uint8Array<ArrayBuffer> | null = null
  private bassRunningAvg = 0.14
  private beatImpulse = 0
  private lastSampleTs = 0
  private crackleGain: GainNode | null = null
  private crackleFilter: BiquadFilterNode | null = null
  private crackleSource: AudioBufferSourceNode | null = null
  private crackleBuffer: AudioBuffer | null = null
  private masterVolume = 0.85
  private sleepFadeMultiplier = 1
  private crossfadeCleanupTimer: ReturnType<typeof setTimeout> | null = null
  private crossfadeTriggeredForCurrent = false
  private dsp: AudioDspSettings = { ...DEFAULT_AUDIO_DSP }
  private sfx: VinylSfxSettings = {
    crackleEnabled: false,
    crackleVolume: 0.25,
    needleDropEnabled: true,
    needleDropVolume: 0.45
  }
  private currentTrack: Track | null = null
  private playRecordedForCurrent = false
  private switchingTrack = false
  private appleMode = false
  private applePlaying = false
  private appleTime = 0
  private appleDuration = 0
  private appleLastSyncPerf = 0
  private appleSeekTarget = 0
  private appleSeekGuardUntil = 0
  private appleEndedFired = false
  private unsubAppleState: (() => void) | null = null
  private mediaSessionSeq = 0
  private lastPositionStateSyncMs = 0
  private smtcArtworkCache = new Map<string, MediaImage[]>()
  private readonly isWindowsHost =
    typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent || '')
  private callbacks: AudioEngineCallbacks

  constructor(callbacks: AudioEngineCallbacks) {
    this.callbacks = callbacks
    this.decks = [this.createDeck(0), this.createDeck(1)]
    if (!this.isWindowsHost) {
      this.setupMediaSession()
    }
    if (typeof window !== 'undefined' && window.vinylAPI?.onApplePlaybackState) {
      this.unsubAppleState = window.vinylAPI.onApplePlaybackState((ev) => {
        if (!this.appleMode || this.switchingTrack) return
        const dur = ev.duration > 0 ? ev.duration : this.currentTrack?.duration ?? this.appleDuration
        this.appleDuration = dur
        const now = performance.now()
        if (this.appleSeekGuardUntil > 0) {
          if (Math.abs(ev.currentTime - this.appleSeekTarget) <= 4) {
            this.appleSeekGuardUntil = 0
            this.appleTime = Math.max(0, ev.currentTime)
            this.appleLastSyncPerf = now
          } else if (now < this.appleSeekGuardUntil) {
            // Ignore stale pre-seek poll tick while MusicKit/WebView2 locks onto the new HLS segment
            return
          } else {
            this.appleSeekGuardUntil = 0
            this.appleTime = Math.max(0, ev.currentTime)
            this.appleLastSyncPerf = now
          }
        } else {
          this.appleTime = Math.max(0, ev.currentTime)
          this.appleLastSyncPerf = now
        }
        if (this.applePlaying !== ev.isPlaying) {
          this.applePlaying = ev.isPlaying
          this.callbacks.onPlayStateChange(ev.isPlaying)
          this.updateMediaSessionPlaybackState(ev.isPlaying ? 'playing' : 'paused')
          this.syncCrackleState()
        }
        this.callbacks.onTimeUpdate(this.appleTime, dur)
        if (!this.playRecordedForCurrent && this.appleTime >= 25 && this.currentTrack) {
          this.playRecordedForCurrent = true
          this.callbacks.onPlayThresholdReached(this.currentTrack)
        }
        if (ev.ended && !this.appleEndedFired) {
          this.appleEndedFired = true
          this.applePlaying = false
          this.callbacks.onPlayStateChange(false)
          this.callbacks.onEnded()
        }
      })
    }
  }

  private get activeDeck(): DeckNodes {
    return this.decks[this.activeDeckIdx]
  }

  private get standbyDeck(): DeckNodes {
    return this.decks[this.activeDeckIdx === 0 ? 1 : 0]
  }

  private createDeck(index: 0 | 1): DeckNodes {
    const audio = new Audio()
    audio.crossOrigin = 'anonymous'
    audio.preload = 'auto'
    audio.volume = this.masterVolume
    audio.style.display = 'none'
    audio.setAttribute('aria-hidden', 'true')
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(audio)
    }

    audio.addEventListener('timeupdate', () => {
      if (this.activeDeckIdx !== index || this.switchingTrack || !this.currentTrack) return
      const ct = audio.currentTime || 0
      const dur = Number.isFinite(audio.duration) ? audio.duration : this.currentTrack?.duration ?? 0
      this.callbacks.onTimeUpdate(ct, dur)
      this.updateMediaSessionPositionState(false)

      if (!this.playRecordedForCurrent && dur > 0) {
        const threshold = Math.min(30, dur * 0.5)
        if (ct >= threshold) {
          this.playRecordedForCurrent = true
          this.callbacks.onPlayThresholdReached(this.currentTrack)
        }
      }

      if (
        !this.crossfadeTriggeredForCurrent &&
        this.dsp.crossfadeEnabled &&
        this.dsp.crossfadeDurationSec > 0.2 &&
        dur > this.dsp.crossfadeDurationSec + 4 &&
        dur - ct <= this.dsp.crossfadeDurationSec &&
        dur - ct > 0.25
      ) {
        this.crossfadeTriggeredForCurrent = true
        this.callbacks.onCrossfadeApproach?.(dur - ct)
      }
    })

    audio.addEventListener('loadedmetadata', () => {
      if (this.activeDeckIdx !== index) return
      this.updateMediaSessionPositionState(true)
    })

    audio.addEventListener('durationchange', () => {
      if (this.activeDeckIdx !== index) return
      this.updateMediaSessionPositionState(true)
    })

    audio.addEventListener('seeked', () => {
      if (this.activeDeckIdx !== index) return
      this.updateMediaSessionPositionState(true)
    })

    audio.addEventListener('ended', () => {
      if (this.activeDeckIdx !== index) return
      this.stopCrackle()
      this.callbacks.onEnded()
    })

    audio.addEventListener('play', () => {
      if (this.activeDeckIdx !== index) return
      this.callbacks.onPlayStateChange(true)
      this.syncCrackleState()
      this.updateMediaSessionPlaybackState('playing')
      this.updateMediaSessionPositionState(true)
    })

    audio.addEventListener('playing', () => {
      if (this.activeDeckIdx !== index) return
      this.updateMediaSessionPlaybackState('playing')
      this.updateMediaSessionPositionState(true)
    })

    audio.addEventListener('pause', () => {
      if (this.activeDeckIdx !== index) return
      this.callbacks.onPlayStateChange(false)
      this.stopCrackle()
      this.updateMediaSessionPlaybackState('paused')
      this.updateMediaSessionPositionState(true)
    })

    audio.addEventListener('error', () => {
      if (this.activeDeckIdx !== index) return
      this.stopCrackle()
      this.callbacks.onError('音频流加载失败，请检查网络连接、本地文件或切换音质后重试')
    })

    return { audio, source: null, gain: null }
  }

  private ensureAudioContext(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext()
      if (this.dsp.outputDeviceId && this.dsp.outputDeviceId !== 'default') {
        void this.applySinkIdToContext(this.ctx, this.dsp.outputDeviceId)
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
    return this.ctx
  }

  private ensureMasterBus(): void {
    const ctx = this.ensureAudioContext()
    if (this.dspBusInput) return

    const input = ctx.createGain()
    input.gain.value = 1

    // 10-band graphic EQ chain
    const filters: BiquadFilterNode[] = EQ_BAND_FREQUENCIES.map((freq, idx) => {
      const f = ctx.createBiquadFilter()
      if (idx === 0) f.type = 'lowshelf'
      else if (idx === EQ_BAND_FREQUENCIES.length - 1) f.type = 'highshelf'
      else {
        f.type = 'peaking'
        f.Q.value = 1.4
      }
      f.frequency.value = freq
      f.gain.value = 0
      return f
    })

    let prev: AudioNode = input
    for (const filter of filters) {
      prev.connect(filter)
      prev = filter
    }

    // Parallel Dry/Wet Loudness Normalization stage (zero glitch switching)
    const dryBypass = ctx.createGain()
    dryBypass.gain.value = 1

    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -19
    compressor.knee.value = 18
    compressor.ratio.value = 3.2
    compressor.attack.value = 0.008
    compressor.release.value = 0.22

    const normWet = ctx.createGain()
    normWet.gain.value = 0

    const masterGain = ctx.createGain()
    masterGain.gain.value = this.masterVolume * this.sleepFadeMultiplier

    const analyser = ctx.createAnalyser()
    analyser.fftSize = 512
    analyser.smoothingTimeConstant = 0.72

    prev.connect(dryBypass)
    dryBypass.connect(masterGain)

    prev.connect(compressor)
    compressor.connect(normWet)
    normWet.connect(masterGain)

    masterGain.connect(analyser)
    analyser.connect(ctx.destination)

    this.dspBusInput = input
    this.eqFilters = filters
    this.dryBypassGain = dryBypass
    this.compressorNode = compressor
    this.normWetGain = normWet
    this.masterGain = masterGain
    this.analyser = analyser
    this.freqBins = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount))

    this.applyDspNodes()
  }

  private ensureDeckRouted(deck: DeckNodes): void {
    this.ensureMasterBus()
    if (deck.source || !this.ctx || !this.dspBusInput) return
    try {
      const src = this.ctx.createMediaElementSource(deck.audio)
      const deckGain = this.ctx.createGain()
      deckGain.gain.value = 1
      src.connect(deckGain)
      deckGain.connect(this.dspBusInput)
      deck.source = src
      deck.gain = deckGain
      // When routed via Web Audio, keep element volume at 1.0 and control via masterGain
      deck.audio.volume = 1
    } catch {
      // Keep native HTMLAudioElement playback uninterrupted if routing fails
    }
  }

  private applyDspNodes(): void {
    if (!this.ctx) return
    const now = this.ctx.currentTime
    const bands = normalizeEqBands(this.dsp.eqBands)
    for (let i = 0; i < this.eqFilters.length; i++) {
      const targetGain = this.dsp.eqEnabled ? bands[i] : 0
      this.eqFilters[i].gain.setTargetAtTime(targetGain, now, 0.03)
    }
    if (this.dryBypassGain && this.normWetGain) {
      if (this.dsp.loudnessNormalization) {
        this.dryBypassGain.gain.setTargetAtTime(0, now, 0.04)
        // Subtle makeup gain to match perceived loudness cleanly
        this.normWetGain.gain.setTargetAtTime(1.28, now, 0.04)
      } else {
        this.dryBypassGain.gain.setTargetAtTime(1, now, 0.04)
        this.normWetGain.gain.setTargetAtTime(0, now, 0.04)
      }
    }
    this.syncMasterGain()
  }

  private syncMasterGain(): void {
    const effective = Math.max(0, Math.min(1, this.masterVolume * this.sleepFadeMultiplier))
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(effective, this.ctx.currentTime, 0.03)
    }
    for (const d of this.decks) {
      if (!d.source) {
        d.audio.volume = effective
      }
    }
  }

  updateDspSettings(dsp: AudioDspSettings): void {
    const prevDevice = this.dsp.outputDeviceId
    this.dsp = {
      ...DEFAULT_AUDIO_DSP,
      ...dsp,
      eqBands: normalizeEqBands(dsp.eqBands)
    }
    this.applyDspNodes()
    if (this.dsp.outputDeviceId !== prevDevice) {
      void this.setOutputDevice(this.dsp.outputDeviceId)
    }
  }

  setSleepFadeMultiplier(factor: number): void {
    this.sleepFadeMultiplier = Math.max(0, Math.min(1, factor))
    this.syncMasterGain()
    if (this.appleMode) {
      void window.vinylAPI?.applePlaybackSetVolume(this.masterVolume * this.sleepFadeMultiplier)
    }
  }

  private async applySinkIdToContext(ctx: AudioContext, deviceId: string): Promise<void> {
    const sinkCtx = ctx as SinkCapableAudioContext
    if (typeof sinkCtx.setSinkId === 'function') {
      try {
        await sinkCtx.setSinkId(deviceId === 'default' ? '' : deviceId)
      } catch {
        // Fallback silently if OS device disappeared
      }
    }
  }

  async setOutputDevice(deviceId: string): Promise<boolean> {
    const targetId = deviceId || 'default'
    this.dsp.outputDeviceId = targetId
    let ok = true
    for (const d of this.decks) {
      const el = d.audio as SinkCapableElement
      if (typeof el.setSinkId === 'function') {
        try {
          await el.setSinkId(targetId)
        } catch {
          ok = false
        }
      }
    }
    if (this.ctx) {
      await this.applySinkIdToContext(this.ctx, targetId)
    }
    return ok
  }

  static async listOutputDevices(): Promise<AudioOutputDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) {
      return [{ deviceId: 'default', label: '系统默认音频输出' }]
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const outputs = devices.filter((d) => d.kind === 'audiooutput')
      if (outputs.length === 0) {
        return [{ deviceId: 'default', label: '系统默认音频输出' }]
      }
      const seen = new Set<string>()
      const list: AudioOutputDeviceInfo[] = []
      for (const dev of outputs) {
        if (seen.has(dev.deviceId)) continue
        seen.add(dev.deviceId)
        const rawLabel = dev.label?.trim()
        const label =
          dev.deviceId === 'default'
            ? rawLabel
              ? `系统默认 (${rawLabel.replace(/^Default\s*-\s*/i, '')})`
              : '系统默认音频输出'
            : rawLabel || `音频输出设备 ${list.length + 1}`
        list.push({ deviceId: dev.deviceId, label })
      }
      return list
    } catch {
      return [{ deviceId: 'default', label: '系统默认音频输出' }]
    }
  }

  /** Samples live bass/mid/treble energy and adaptive kick-beat impulse at 60fps with zero GC */
  getReactiveLevels(now: number): AudioReactiveLevels {
    const dt =
      this.lastSampleTs > 0 ? Math.min(0.08, Math.max(0.001, (now - this.lastSampleTs) / 1000)) : 0.016
    this.lastSampleTs = now

    if (this.appleMode) {
      if (!this.applePlaying) {
        this.beatImpulse *= Math.exp(-8.0 * dt)
        return { bass: 0, mid: 0, treble: 0, beat: this.beatImpulse, energy: 0, active: false }
      }
      // Smooth organic simulated pulse for DRM-protected Apple MusicKit playback
      const s = now * 0.001
      const bass = 0.24 + 0.14 * Math.sin(s * 2.15) * Math.sin(s * 2.15)
      const mid = 0.22 + 0.12 * (0.5 + 0.5 * Math.sin(s * 1.45 + 1.1))
      const treble = 0.16 + 0.09 * (0.5 + 0.5 * Math.sin(s * 3.1 + 0.6))
      const beat = 0.12 + 0.10 * Math.pow(0.5 + 0.5 * Math.sin(s * 4.3), 3)
      const energy = Math.min(1, bass * 0.52 + mid * 0.34 + treble * 0.14)
      return { bass, mid, treble, beat, energy, active: true }
    }

    const activeAudio = this.activeDeck.audio
    if (!this.analyser || !this.freqBins || activeAudio.paused || activeAudio.ended) {
      this.beatImpulse *= Math.exp(-8.0 * dt)
      return { bass: 0, mid: 0, treble: 0, beat: this.beatImpulse, energy: 0, active: false }
    }

    this.analyser.getByteFrequencyData(this.freqBins)
    const bins = this.freqBins

    let bassSum = 0
    for (let i = 1; i <= 6; i++) bassSum += bins[i]
    const bass = Math.min(1, bassSum / (6 * 255))

    let midSum = 0
    for (let i = 7; i <= 34; i++) midSum += bins[i]
    const mid = Math.min(1, midSum / (28 * 255))

    let trebleSum = 0
    for (let i = 35; i <= 112; i++) trebleSum += bins[i]
    const treble = Math.min(1, trebleSum / (78 * 255))

    const delta = bass - this.bassRunningAvg
    this.bassRunningAvg = this.bassRunningAvg * 0.92 + bass * 0.08
    this.beatImpulse *= Math.exp(-6.2 * dt)
    if (delta > 0.055 && bass > 0.22) {
      this.beatImpulse = Math.min(1, Math.max(this.beatImpulse, delta * 3.8 + bass * 0.32))
    }

    const energy = Math.min(1, bass * 0.52 + mid * 0.34 + treble * 0.14)
    return { bass, mid, treble, beat: this.beatImpulse, energy, active: energy > 0.004 }
  }

  updateSfxSettings(sfx: VinylSfxSettings): void {
    this.sfx = sfx
    if (this.crackleGain && this.ctx) {
      this.crackleGain.gain.setTargetAtTime(
        sfx.crackleEnabled && !this.activeDeck.audio.paused ? sfx.crackleVolume * 0.22 : 0,
        this.ctx.currentTime,
        0.08
      )
    }
    this.syncCrackleState()
  }

  setVolume(vol: number): void {
    this.masterVolume = Math.max(0, Math.min(1, vol))
    this.syncMasterGain()
    if (this.appleMode) {
      void window.vinylAPI?.applePlaybackSetVolume(this.masterVolume * this.sleepFadeMultiplier)
    }
  }

  getVolume(): number {
    return this.masterVolume
  }

  private releaseDeckBuffer(deck: DeckNodes): void {
    try {
      deck.audio.pause()
      if (deck.audio.hasAttribute('src') || deck.audio.src) {
        deck.audio.removeAttribute('src')
        deck.audio.load()
      }
    } catch {
      // ignore
    }
  }

  private clearCrossfadeTimer(): void {
    if (this.crossfadeCleanupTimer) {
      clearTimeout(this.crossfadeCleanupTimer)
      this.crossfadeCleanupTimer = null
    }
  }

  /** Immediately halts outgoing track playback & releases standby demuxer/PCM buffers */
  stopForTrackSwitch(keepOutgoingForCrossfade = false): void {
    this.switchingTrack = true
    this.currentTrack = null
    this.crossfadeTriggeredForCurrent = false
    if (this.appleMode) {
      this.appleMode = false
      this.applePlaying = false
      this.appleSeekGuardUntil = 0
      void window.vinylAPI?.applePlaybackStop()
    }
    if (keepOutgoingForCrossfade) {
      return
    }
    this.clearCrossfadeTimer()
    this.stopCrackle()
    for (const d of this.decks) {
      this.releaseDeckBuffer(d)
    }
  }

  /** Hardware-accurate real-time playback clock directly from active HTMLAudioElement + WebAudio output latency */
  getPreciseClock(): {
    time: number
    paused: boolean
    buffering: boolean
    switching: boolean
    outputLatency: number
  } {
    if (this.appleMode) {
      const elapsed =
        this.applePlaying && this.appleLastSyncPerf > 0
          ? Math.max(0, Math.min(1.2, (performance.now() - this.appleLastSyncPerf) / 1000))
          : 0
      const dur = this.appleDuration > 0 ? this.appleDuration : this.currentTrack?.duration ?? 0
      const interpolated = dur > 0 ? Math.min(dur, this.appleTime + elapsed) : this.appleTime + elapsed
      return {
        time: Math.max(0, interpolated),
        paused: !this.applePlaying || !this.currentTrack,
        buffering: this.switchingTrack,
        switching: this.switchingTrack,
        outputLatency: 0
      }
    }

    const audio = this.activeDeck.audio
    const rawTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
    const paused = audio.paused || audio.ended || !this.currentTrack
    const buffering = this.switchingTrack || (!paused && audio.readyState < 3)
    let outputLatency = 0
    if (this.activeDeck.source && this.ctx) {
      const lat =
        (typeof this.ctx.outputLatency === 'number' && this.ctx.outputLatency > 0
          ? this.ctx.outputLatency
          : this.ctx.baseLatency) || 0
      outputLatency = Math.min(0.15, Math.max(0, lat))
    }
    return {
      time: Math.max(0, rawTime - outputLatency),
      paused,
      buffering,
      switching: this.switchingTrack,
      outputLatency
    }
  }

  async loadAndPlay(
    track: Track,
    url: string,
    options?: { crossfadeSec?: number; suppressNeedleSfx?: boolean }
  ): Promise<void> {
    if (url === 'apple-musickit://play' && window.vinylAPI?.applePlaybackPlay) {
      this.clearCrossfadeTimer()
      this.stopCrackle()
      for (const d of this.decks) {
        this.releaseDeckBuffer(d)
      }
      this.switchingTrack = true
      this.currentTrack = track
      this.playRecordedForCurrent = false
      this.crossfadeTriggeredForCurrent = false
      this.appleMode = true
      this.applePlaying = false
      this.appleTime = 0
      this.appleDuration = track.duration || 0
      this.appleLastSyncPerf = performance.now()
      this.appleSeekGuardUntil = 0
      this.appleEndedFired = false
      this.updateMediaSessionMetadata(track)

      if (this.sfx.needleDropEnabled && !options?.suppressNeedleSfx) {
        this.playNeedleDropSfx()
      }

      const res = await window.vinylAPI.applePlaybackPlay(
        track,
        this.masterVolume * this.sleepFadeMultiplier
      )
      if (!res?.ok) {
        this.appleMode = false
        this.switchingTrack = false
        throw new Error(res?.error || 'Apple MusicKit 播放不可用')
      }

      this.switchingTrack = false
      this.applePlaying = true
      if (res.duration && res.duration > 0) {
        this.appleDuration = res.duration
      }
      this.appleLastSyncPerf = performance.now()
      this.callbacks.onPlayStateChange(true)
      this.callbacks.onTimeUpdate(0, this.appleDuration)
      this.updateMediaSessionPlaybackState('playing')
      this.syncCrackleState()
      return
    }

    if (this.appleMode) {
      this.appleMode = false
      this.applePlaying = false
      this.appleSeekGuardUntil = 0
      void window.vinylAPI?.applePlaybackStop()
    }

    const requestedFade = Math.max(0, Math.min(8, options?.crossfadeSec ?? 0))
    const outgoingDeck = this.activeDeck
    const canCrossfade =
      requestedFade > 0.15 &&
      !outgoingDeck.audio.paused &&
      !outgoingDeck.audio.ended &&
      Boolean(outgoingDeck.audio.src)

    this.switchingTrack = true
    this.currentTrack = track
    this.playRecordedForCurrent = false
    this.crossfadeTriggeredForCurrent = false
    this.clearCrossfadeTimer()

    if (canCrossfade) {
      // Swap to standby deck for true overlapping A/B crossfade
      this.activeDeckIdx = this.activeDeckIdx === 0 ? 1 : 0
    } else {
      // Ensure standby deck is completely silent & demuxer memory released
      this.releaseDeckBuffer(this.standbyDeck)
    }

    const incomingDeck = this.activeDeck
    if (url.startsWith('vinyl-local://')) {
      incomingDeck.audio.crossOrigin = 'anonymous'
      this.ensureDeckRouted(incomingDeck)
      if (canCrossfade) this.ensureDeckRouted(outgoingDeck)
    } else if (!incomingDeck.source) {
      incomingDeck.audio.removeAttribute('crossorigin')
    }

    incomingDeck.audio.src = url
    incomingDeck.audio.load()
    this.switchingTrack = false
    this.updateMediaSessionMetadata(track)

    if (this.sfx.needleDropEnabled && !canCrossfade && !options?.suppressNeedleSfx) {
      this.playNeedleDropSfx()
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }

    if (canCrossfade && this.ctx && incomingDeck.gain && outgoingDeck.gain) {
      const now = this.ctx.currentTime
      incomingDeck.gain.gain.cancelScheduledValues(now)
      incomingDeck.gain.gain.setValueAtTime(0.001, now)
      incomingDeck.gain.gain.linearRampToValueAtTime(1, now + requestedFade)

      outgoingDeck.gain.gain.cancelScheduledValues(now)
      outgoingDeck.gain.gain.setValueAtTime(Math.max(0.001, outgoingDeck.gain.gain.value), now)
      outgoingDeck.gain.gain.linearRampToValueAtTime(0.0001, now + requestedFade)

      await incomingDeck.audio.play()

      this.crossfadeCleanupTimer = setTimeout(() => {
        this.releaseDeckBuffer(outgoingDeck)
        try {
          if (outgoingDeck.gain && this.ctx) {
            outgoingDeck.gain.gain.setValueAtTime(1, this.ctx.currentTime)
          }
        } catch {
          // ignore
        }
        this.crossfadeCleanupTimer = null
      }, Math.round(requestedFade * 1000) + 120)
    } else {
      if (incomingDeck.gain && this.ctx) {
        incomingDeck.gain.gain.cancelScheduledValues(this.ctx.currentTime)
        incomingDeck.gain.gain.setValueAtTime(1, this.ctx.currentTime)
      }
      if (canCrossfade) {
        try {
          outgoingDeck.audio.pause()
        } catch {
          // ignore
        }
      }
      await incomingDeck.audio.play()
    }
  }

  async play(): Promise<void> {
    if (this.appleMode) {
      if (this.sfx.needleDropEnabled && !this.applePlaying) {
        this.playNeedleDropSfx()
      }
      await window.vinylAPI?.applePlaybackResume()
      this.applePlaying = true
      this.appleLastSyncPerf = performance.now()
      this.callbacks.onPlayStateChange(true)
      this.syncCrackleState()
      return
    }
    const deck = this.activeDeck
    if (!deck.audio.src) return
    if (deck.audio.src.startsWith('vinyl-local://')) {
      this.ensureDeckRouted(deck)
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      await this.ctx.resume()
    }
    if (this.sfx.needleDropEnabled && deck.audio.paused) {
      this.playNeedleDropSfx()
    }
    await deck.audio.play()
  }

  pause(): void {
    if (this.appleMode) {
      this.applePlaying = false
      void window.vinylAPI?.applePlaybackPause()
      this.callbacks.onPlayStateChange(false)
      this.syncCrackleState()
      return
    }
    this.clearCrossfadeTimer()
    for (const d of this.decks) {
      try {
        d.audio.pause()
      } catch {
        // ignore
      }
    }
  }

  seek(timeSec: number): void {
    if (this.appleMode) {
      const dur = this.appleDuration > 0 ? this.appleDuration : this.currentTrack?.duration ?? 0
      const clamped = dur > 0 ? Math.max(0, Math.min(dur - 0.1, timeSec)) : Math.max(0, timeSec)
      this.appleTime = clamped
      this.appleSeekTarget = clamped
      this.appleSeekGuardUntil = performance.now() + 2800
      this.appleLastSyncPerf = performance.now()
      void window.vinylAPI?.applePlaybackSeek(clamped)
      this.callbacks.onTimeUpdate(clamped, dur)
      return
    }
    const audio = this.activeDeck.audio
    const dur = Number.isFinite(audio.duration) ? audio.duration : this.currentTrack?.duration ?? 0
    if (dur <= 0) return
    audio.currentTime = Math.max(0, Math.min(dur - 0.05, timeSec))
    this.crossfadeTriggeredForCurrent = false
  }

  private syncCrackleState(): void {
    const isActuallyPlaying = this.appleMode ? this.applePlaying : !this.activeDeck.audio.paused
    if (!this.sfx.crackleEnabled || !isActuallyPlaying) {
      this.stopCrackle()
      return
    }
    if (this.crackleSource) return

    try {
      const ctx = this.ensureAudioContext()
      const sampleRate = ctx.sampleRate
      if (!this.crackleBuffer || this.crackleBuffer.sampleRate !== sampleRate) {
        const length = sampleRate * 2
        const buffer = ctx.createBuffer(1, length, sampleRate)
        const data = buffer.getChannelData(0)

        let lastOut = 0
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1
          lastOut = (lastOut + 0.04 * white) / 1.04
          let sample = lastOut * 0.18
          if (Math.random() < 0.00045) {
            sample += (Math.random() * 2 - 1) * (0.25 + Math.random() * 0.45)
          }
          data[i] = sample
        }
        this.crackleBuffer = buffer
      }

      const source = ctx.createBufferSource()
      source.buffer = this.crackleBuffer
      source.loop = true

      const bandpass = ctx.createBiquadFilter()
      bandpass.type = 'bandpass'
      bandpass.frequency.value = 1850
      bandpass.Q.value = 0.7

      const gain = ctx.createGain()
      gain.gain.value = this.sfx.crackleVolume * 0.22

      source.connect(bandpass)
      bandpass.connect(gain)
      gain.connect(ctx.destination)
      source.start()

      this.crackleSource = source
      this.crackleFilter = bandpass
      this.crackleGain = gain
    } catch {
      // ignore AudioContext restriction errors
    }
  }

  private stopCrackle(): void {
    if (this.crackleSource) {
      try {
        this.crackleSource.stop()
        this.crackleSource.disconnect()
      } catch {
        // ignore
      }
      this.crackleSource = null
    }
    if (this.crackleFilter) {
      try {
        this.crackleFilter.disconnect()
      } catch {
        // ignore
      }
      this.crackleFilter = null
    }
    if (this.crackleGain) {
      try {
        this.crackleGain.disconnect()
      } catch {
        // ignore
      }
      this.crackleGain = null
    }
  }

  playNeedleDropSfx(): void {
    try {
      const ctx = this.ensureAudioContext()
      const now = ctx.currentTime
      const vol = this.sfx.needleDropVolume

      const osc = ctx.createOscillator()
      const oscGain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.setValueAtTime(115, now)
      osc.frequency.exponentialRampToValueAtTime(38, now + 0.09)
      oscGain.gain.setValueAtTime(vol * 0.28, now)
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11)
      osc.connect(oscGain)
      oscGain.connect(ctx.destination)
      osc.start(now)
      osc.stop(now + 0.12)

      const len = Math.floor(ctx.sampleRate * 0.14)
      const buf = ctx.createBuffer(1, len, ctx.sampleRate)
      const ch = buf.getChannelData(0)
      for (let i = 0; i < len; i++) {
        const env = Math.sin((i / len) * Math.PI)
        ch[i] = (Math.random() * 2 - 1) * env * 0.22
      }
      const noise = ctx.createBufferSource()
      noise.buffer = buf
      const hp = ctx.createBiquadFilter()
      hp.type = 'highpass'
      hp.frequency.value = 1400
      const nGain = ctx.createGain()
      nGain.gain.setValueAtTime(vol * 0.18, now)
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14)
      noise.connect(hp)
      hp.connect(nGain)
      nGain.connect(ctx.destination)
      noise.start(now)
    } catch {
      // ignore
    }
  }

  /** Subtle organic platter lift + record flip swoosh for Side A <-> Side B ceremony */
  playVinylFlipSfx(): void {
    if (!this.sfx.needleDropEnabled) return
    try {
      const ctx = this.ensureAudioContext()
      const now = ctx.currentTime
      const vol = Math.max(0.15, this.sfx.needleDropVolume)

      const len = Math.floor(ctx.sampleRate * 0.28)
      const buf = ctx.createBuffer(1, len, ctx.sampleRate)
      const ch = buf.getChannelData(0)
      for (let i = 0; i < len; i++) {
        const env = Math.sin((i / len) * Math.PI)
        ch[i] = (Math.random() * 2 - 1) * env * 0.26
      }
      const noise = ctx.createBufferSource()
      noise.buffer = buf
      const bp = ctx.createBiquadFilter()
      bp.type = 'bandpass'
      bp.frequency.setValueAtTime(420, now)
      bp.frequency.exponentialRampToValueAtTime(1150, now + 0.14)
      bp.frequency.exponentialRampToValueAtTime(340, now + 0.28)
      bp.Q.value = 1.2
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(vol * 0.22, now)
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28)
      noise.connect(bp)
      bp.connect(gain)
      gain.connect(ctx.destination)
      noise.start(now)
    } catch {
      // ignore
    }
  }

  private setupMediaSession(): void {
    if (!('mediaSession' in navigator)) return
    const safeSet = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
      } catch {
        // ignore unsupported mediaSession actions
      }
    }

    safeSet('play', () => {
      if (this.callbacks.onRemotePlay) {
        this.callbacks.onRemotePlay()
      } else {
        void this.play()
      }
    })
    safeSet('pause', () => {
      if (this.callbacks.onRemotePause) {
        this.callbacks.onRemotePause()
      } else {
        this.pause()
      }
    })
    safeSet('stop', () => {
      if (this.callbacks.onRemotePause) {
        this.callbacks.onRemotePause()
      } else {
        this.pause()
      }
    })
    safeSet('previoustrack', () => {
      this.callbacks.onRemotePrev()
    })
    safeSet('nexttrack', () => {
      this.callbacks.onRemoteNext()
    })
    safeSet('seekto', (details) => {
      if (details.seekTime != null) {
        this.seek(details.seekTime)
      }
    })
    safeSet('seekbackward', (details) => {
      const offset = details.seekOffset || 10
      const cur = Number.isFinite(this.activeDeck.audio.currentTime)
        ? this.activeDeck.audio.currentTime
        : 0
      this.seek(Math.max(0, cur - offset))
    })
    safeSet('seekforward', (details) => {
      const offset = details.seekOffset || 10
      const cur = Number.isFinite(this.activeDeck.audio.currentTime)
        ? this.activeDeck.audio.currentTime
        : 0
      this.seek(cur + offset)
    })
  }

  private buildHdCoverCandidates(coverUrl: string): string[] {
    const out: string[] = []
    if (coverUrl.includes('y.gtimg.cn/music/photo_new/T002R')) {
      out.push(coverUrl.replace(/T002R\d+x\d+M000/, 'T002R1200x1200M000'))
      out.push(coverUrl.replace(/T002R\d+x\d+M000/, 'T002R800x800M000'))
      out.push(coverUrl.replace(/T002R\d+x\d+M000/, 'T002R500x500M000'))
    } else if (coverUrl.includes('music.126.net')) {
      if (coverUrl.includes('?param=')) {
        out.push(coverUrl.replace(/\?param=\d+y\d+/, '?param=1400y1400'))
        out.push(coverUrl.replace(/\?param=\d+y\d+/, '?param=800y800'))
      } else {
        out.push(`${coverUrl}?param=1400y1400`)
      }
    } else if (coverUrl.includes('{size}')) {
      out.push(coverUrl.replace('{size}', '480'))
    } else if (/\/\d+x\d+bb\./i.test(coverUrl)) {
      out.push(coverUrl.replace(/\/\d+x\d+bb\./i, '/1000x1000bb.'))
    }
    out.push(coverUrl)
    return Array.from(new Set(out))
  }

  private renderCrispSquareCover(
    img: HTMLImageElement,
    targetSize: number,
    sharpenAmount = 0.22
  ): string | null {
    try {
      const sw = img.naturalWidth || img.width
      const sh = img.naturalHeight || img.height
      if (sw <= 0 || sh <= 0) return null
      const side = Math.min(sw, sh)
      const sx = Math.max(0, (sw - side) / 2)
      const sy = Math.max(0, (sh - side) / 2)

      // Two-step downsampling when shrinking > 2x avoids bilinear aliasing blur
      let srcCanvas: HTMLCanvasElement | HTMLImageElement = img
      let curSx = sx
      let curSy = sy
      let curSide = side

      if (side > targetSize * 2) {
        const mid = targetSize * 2
        const step = document.createElement('canvas')
        step.width = mid
        step.height = mid
        const sctx = step.getContext('2d')
        if (sctx) {
          sctx.imageSmoothingEnabled = true
          sctx.imageSmoothingQuality = 'high'
          sctx.drawImage(img, sx, sy, side, side, 0, 0, mid, mid)
          srcCanvas = step
          curSx = 0
          curSy = 0
          curSide = mid
        }
      }

      const canvas = document.createElement('canvas')
      canvas.width = targetSize
      canvas.height = targetSize
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(srcCanvas, curSx, curSy, curSide, curSide, 0, 0, targetSize, targetSize)

      // Subtle 3x3 unsharp mask to counteract Windows 11 DWM / SMTC downscale softening
      if (sharpenAmount > 0 && targetSize <= 640) {
        const imgData = ctx.getImageData(0, 0, targetSize, targetSize)
        const src = new Uint8ClampedArray(imgData.data)
        const dst = imgData.data
        const w = targetSize
        const h = targetSize
        const k = sharpenAmount
        for (let y = 1; y < h - 1; y++) {
          const row = y * w
          for (let x = 1; x < w - 1; x++) {
            const idx = (row + x) * 4
            const up = ((y - 1) * w + x) * 4
            const dn = ((y + 1) * w + x) * 4
            const lt = (row + x - 1) * 4
            const rt = (row + x + 1) * 4
            for (let c = 0; c < 3; c++) {
              const center = src[idx + c]
              const avg = (src[up + c] + src[dn + c] + src[lt + c] + src[rt + c]) * 0.25
              const v = center + (center - avg) * (k * 4)
              dst[idx + c] = v < 0 ? 0 : v > 255 ? 255 : Math.round(v)
            }
          }
        }
        ctx.putImageData(imgData, 0, 0)
      }

      return targetSize <= 512
        ? canvas.toDataURL('image/png')
        : canvas.toDataURL('image/jpeg', 0.97)
    } catch {
      return null
    }
  }

  private loadImageElement(url: string): Promise<HTMLImageElement | null> {
    return new Promise((resolve) => {
      const img = new Image()
      img.crossOrigin = 'anonymous'
      img.onload = () => {
        if ((img.naturalWidth || img.width) > 0) resolve(img)
        else resolve(null)
      }
      img.onerror = () => resolve(null)
      img.src = url
    })
  }

  private async encodeCoverForSmtc(coverUrl: string): Promise<MediaImage[] | null> {
    const cached = this.smtcArtworkCache.get(coverUrl)
    if (cached) return cached
    if (coverUrl.startsWith('data:')) {
      return [{ src: coverUrl, sizes: '512x512', type: 'image/png' }]
    }

    try {
      const candidates = this.buildHdCoverCandidates(coverUrl)
      let loadedImg: HTMLImageElement | null = null

      for (const candidate of candidates) {
        let loadableUrl = candidate
        if (
          (candidate.startsWith('http://') || candidate.startsWith('https://')) &&
          typeof window !== 'undefined' &&
          window.vinylAPI?.cacheRemoteCover
        ) {
          const localUrl = await window.vinylAPI.cacheRemoteCover(candidate).catch(() => '')
          if (localUrl) loadableUrl = localUrl
        }
        const img = await this.loadImageElement(loadableUrl)
        if (img && (img.naturalWidth || img.width) >= 240) {
          loadedImg = img
          break
        }
        if (img && !loadedImg) {
          loadedImg = img
        }
      }

      if (!loadedImg) return null

      const ladder: MediaImage[] = []
      const jpg512 = this.renderCrispSquareCover(loadedImg, 512, 0.18)
      if (jpg512) ladder.push({ src: jpg512, sizes: '512x512', type: 'image/jpeg' })

      if (ladder.length === 0) return null

      if (this.smtcArtworkCache.size >= 4) {
        const oldest = this.smtcArtworkCache.keys().next().value
        if (oldest) this.smtcArtworkCache.delete(oldest)
      }
      this.smtcArtworkCache.set(coverUrl, ladder)
      return ladder
    } catch {
      return null
    }
  }

  private updateMediaSessionMetadata(track: Track): void {
    if (this.isWindowsHost || !('mediaSession' in navigator)) return
    const seq = ++this.mediaSessionSeq
    const coverUrl = track.coverUrl?.trim() || ''
    const cachedArtwork = coverUrl ? this.smtcArtworkCache.get(coverUrl) : undefined
    const hdDirectUrl = coverUrl ? this.buildHdCoverCandidates(coverUrl)[0] : ''

    const initialArtwork: MediaImage[] = cachedArtwork
      ? cachedArtwork
      : hdDirectUrl && (hdDirectUrl.startsWith('https://') || hdDirectUrl.startsWith('data:'))
        ? [{ src: hdDirectUrl, sizes: '1024x1024', type: 'image/jpeg' }]
        : []

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || 'Vinyl',
      artist: track.artist || '未知艺人',
      album: track.albumTitle || '',
      artwork: initialArtwork
    })

    // Resolve crisp pre-sharpened multi-resolution artwork so Windows 11 Control Center renders razor-sharp covers
    if (coverUrl && !cachedArtwork) {
      void this.encodeCoverForSmtc(coverUrl).then((artworkLadder) => {
        if (!artworkLadder || this.mediaSessionSeq !== seq) return
        navigator.mediaSession.metadata = new MediaMetadata({
          title: track.title || 'Vinyl',
          artist: track.artist || '未知艺人',
          album: track.albumTitle || '',
          artwork: artworkLadder
        })
      })
    }
  }

  private updateMediaSessionPositionState(force: boolean): void {
    if (
      this.isWindowsHost ||
      !('mediaSession' in navigator) ||
      typeof navigator.mediaSession.setPositionState !== 'function'
    ) {
      return
    }
    const now = performance.now()
    if (!force && now - this.lastPositionStateSyncMs < 950) return

    const audio = this.activeDeck.audio
    const rawDur = Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.duration
      : this.currentTrack?.duration ?? 0
    if (!Number.isFinite(rawDur) || rawDur <= 0) return

    const rawPos = Number.isFinite(audio.currentTime) ? audio.currentTime : 0
    const position = Math.max(0, Math.min(rawDur, rawPos))
    this.lastPositionStateSyncMs = now

    try {
      navigator.mediaSession.setPositionState({
        duration: rawDur,
        playbackRate: audio.playbackRate || 1,
        position
      })
    } catch {
      // ignore transient invalid position state
    }
  }

  private updateMediaSessionPlaybackState(state: MediaSessionPlaybackState): void {
    if (this.isWindowsHost || !('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = state
  }

  dispose(): void {
    this.clearCrossfadeTimer()
    this.stopCrackle()
    this.unsubAppleState?.()
    this.unsubAppleState = null
    if (this.appleMode) {
      this.appleMode = false
      void window.vinylAPI?.applePlaybackStop()
    }
    this.crackleBuffer = null
    this.smtcArtworkCache.clear()
    for (const d of this.decks) {
      this.releaseDeckBuffer(d)
      d.audio.remove()
    }
    if (this.ctx) {
      void this.ctx.close()
      this.ctx = null
    }
  }
}
