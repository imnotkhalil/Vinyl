/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        obsidian: '#030305',
        accent: {
          DEFAULT: '#F97316',
          glow: '#FB923C',
          gold: '#F59E0B',
          soft: '#FDBA74'
        }
      },
      fontFamily: {
        sans: [
          'Inter',
          'PingFang SC',
          'HarmonyOS Sans SC',
          'Noto Sans SC',
          'Microsoft YaHei',
          'system-ui',
          'sans-serif'
        ],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace']
      },
      animation: {
        'pulse-slow': 'pulseGlow 8s ease-in-out infinite',
        'spin-vinyl': 'spin 5.5s linear infinite',
        shimmer: 'shimmerSweep 3.2s linear infinite'
      },
      keyframes: {
        pulseGlow: {
          '0%, 100%': { opacity: '0.42', transform: 'scale(1)' },
          '50%': { opacity: '0.72', transform: 'scale(1.08)' }
        },
        shimmerSweep: {
          '0%': { transform: 'translateX(-140%) skewX(-18deg)' },
          '100%': { transform: 'translateX(240%) skewX(-18deg)' }
        }
      }
    }
  },
  plugins: []
}
