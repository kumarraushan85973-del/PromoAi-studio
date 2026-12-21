import type { Config } from 'tailwindcss';

/**
 * Design system for PromoAI Studio.
 * Premium dark SaaS: deep ink canvas, violet primary, teal accent, soft elevation.
 */
const config: Config = {
  content: ['./app/**/*.{ts,tsx}', './components/**/*.{ts,tsx}', './lib/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: {
          DEFAULT: '#08090F',
          raised: '#0D0F17',
          overlay: '#12141F',
        },
        surface: {
          DEFAULT: '#151824',
          hover: '#1B1F2E',
          border: '#242938',
        },
        ink: {
          DEFAULT: '#F4F5F9',
          muted: '#A0A6BC',
          faint: '#6C7289',
        },
        primary: {
          50: '#F1EEFF',
          100: '#E0D9FF',
          200: '#C4B5FF',
          300: '#A78BFF',
          400: '#8B66FF',
          500: '#7048F5',
          600: '#5A31D9',
          700: '#4523AF',
          800: '#331B85',
          900: '#231264',
        },
        accent: {
          300: '#6EE7D0',
          400: '#2DD4BF',
          500: '#14B8A6',
          600: '#0D9488',
        },
        success: '#34D399',
        warning: '#FBBF24',
        danger: '#F87171',
      },
      fontFamily: {
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        display: ['var(--font-display)', 'var(--font-sans)', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        'display-xl': ['clamp(2.75rem, 6vw, 4.5rem)', { lineHeight: '1.05', letterSpacing: '-0.03em' }],
        'display-lg': ['clamp(2.25rem, 4.5vw, 3.5rem)', { lineHeight: '1.1', letterSpacing: '-0.025em' }],
        'display-md': ['clamp(1.75rem, 3vw, 2.5rem)', { lineHeight: '1.15', letterSpacing: '-0.02em' }],
      },
      borderRadius: {
        xl2: '1.25rem',
      },
      boxShadow: {
        card: '0 1px 0 0 rgba(255,255,255,0.04) inset, 0 12px 32px -12px rgba(0,0,0,0.75)',
        glow: '0 0 0 1px rgba(139,102,255,0.35), 0 18px 48px -18px rgba(112,72,245,0.65)',
      },
      backgroundImage: {
        'grid-faint':
          'linear-gradient(to right, rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.035) 1px, transparent 1px)',
        'brand-radial':
          'radial-gradient(60% 60% at 50% 0%, rgba(112,72,245,0.28) 0%, rgba(8,9,15,0) 70%)',
      },
      backgroundSize: {
        grid: '56px 56px',
      },
      keyframes: {
        'fade-up': {
          from: { opacity: '0', transform: 'translateY(8px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'fade-up': 'fade-up 0.5s ease-out both',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [],
};

export default config;
