import type { Config } from 'tailwindcss';

/**
 * "Arcade Vault" theme: deep violet night sky, candy-bright accents, chunky
 * 3D buttons and tiles. Team colors keep their historical keys
 * (cyan / magenta / yellow / green) so game data didn't have to change.
 */
export default {
  content: ['./index.html', './src/**/*.{vue,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#0a0420',
          900: '#130a33',
          850: '#1a0f44',
          800: '#221455',
          700: '#2e1c6e',
          600: '#3f2894',
          500: '#5b3fc4',
          400: '#7d63e6',
          300: '#a99bf0',
          200: '#cfc6ff',
          100: '#ece8ff',
        },
        arcade: {
          yellow: '#ffd23f',
          gold: '#ffb21e',
          orange: '#ff8a3d',
          pink: '#ff4fa3',
          cyan: '#2ee6ff',
          blue: '#3d8bff',
          lime: '#7cff4f',
          green: '#21d07a',
          red: '#ff3d5a',
          purple: '#a35bff',
        },
      },
      fontFamily: {
        display: ['"Lilita One"', '"Fredoka"', 'system-ui', 'sans-serif'],
        body: ['"Fredoka"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        card: '0 10px 0 0 rgba(10,4,32,0.55), 0 18px 40px -10px rgba(10,4,32,0.8)',
        'glow-yellow': '0 0 0 3px rgba(255,210,63,0.35), 0 0 30px rgba(255,210,63,0.45)',
        'glow-pink': '0 0 0 3px rgba(255,79,163,0.35), 0 0 30px rgba(255,79,163,0.45)',
        'glow-cyan': '0 0 0 3px rgba(46,230,255,0.35), 0 0 30px rgba(46,230,255,0.45)',
        'glow-lime': '0 0 0 3px rgba(124,255,79,0.35), 0 0 30px rgba(124,255,79,0.45)',
        'glow-red': '0 0 0 3px rgba(255,61,90,0.4), 0 0 30px rgba(255,61,90,0.5)',
      },
      keyframes: {
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%': { transform: 'translateX(-10px) rotate(-1deg)' },
          '40%': { transform: 'translateX(10px) rotate(1deg)' },
          '60%': { transform: 'translateX(-6px)' },
          '80%': { transform: 'translateX(6px)' },
        },
        pop: {
          '0%': { transform: 'scale(0.6)', opacity: '0' },
          '60%': { transform: 'scale(1.12)', opacity: '1' },
          '100%': { transform: 'scale(1)' },
        },
        lockIn: {
          '0%': { transform: 'scale(1)' },
          '40%': { transform: 'scale(1.25) rotate(-4deg)' },
          '100%': { transform: 'scale(1)' },
        },
        flipIn: {
          '0%': { transform: 'rotateX(90deg)', opacity: '0' },
          '100%': { transform: 'rotateX(0)', opacity: '1' },
        },
        bob: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-8px)' },
        },
        wiggle: {
          '0%, 100%': { transform: 'rotate(-6deg)' },
          '50%': { transform: 'rotate(6deg)' },
        },
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.5' },
        },
        heartbeat: {
          '0%, 100%': { transform: 'scale(1)' },
          '15%': { transform: 'scale(1.08)' },
          '30%': { transform: 'scale(1)' },
        },
        slam: {
          '0%': { transform: 'scale(3) rotate(-8deg)', opacity: '0' },
          '60%': { transform: 'scale(0.92) rotate(2deg)', opacity: '1' },
          '100%': { transform: 'scale(1) rotate(0)' },
        },
        drift: {
          '0%': { transform: 'translateY(0) rotate(0deg)' },
          '100%': { transform: 'translateY(-110vh) rotate(360deg)' },
        },
        shine: {
          '0%': { transform: 'translateX(-120%) skewX(-20deg)' },
          '60%, 100%': { transform: 'translateX(220%) skewX(-20deg)' },
        },
      },
      animation: {
        shake: 'shake 0.45s ease-in-out',
        pop: 'pop 0.45s cubic-bezier(0.34,1.56,0.64,1) both',
        lockIn: 'lockIn 0.5s ease-out',
        flipIn: 'flipIn 0.4s ease-out both',
        bob: 'bob 2.6s ease-in-out infinite',
        wiggle: 'wiggle 1.2s ease-in-out infinite',
        pulseSoft: 'pulseSoft 1.4s ease-in-out infinite',
        heartbeat: 'heartbeat 1s ease-in-out infinite',
        slam: 'slam 0.55s cubic-bezier(0.34,1.56,0.64,1) both',
        shine: 'shine 3.5s ease-in-out infinite',
      },
    },
  },
  plugins: [],
} satisfies Config;
