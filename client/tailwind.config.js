/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './index.tsx',
    './App.tsx',
    './pages/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './context/**/*.{ts,tsx}',
    // The floating buttons and notices live here: a class used only in this folder was never generated.
    './shell/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
    // shared/ui is outside this folder and was outside this list, so every
    // class that appears only there was never generated. Modal composes its
    // width and height from lookup tables — sm:max-w-2xl, max-h-[95vh] — so
    // none of them existed in the stylesheet and every dialog in the panel
    // rendered full-bleed with no height cap. 92 admin files import from here.
    '../shared/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Twemoji Country Flags', 'Tajawal', 'sans-serif'],
      },
      colors: {
        primary: {
          50: '#fff1f2',
          100: '#ffe4e6',
          200: '#fecdd3',
          300: '#fda4af',
          400: '#fb7185',
          500: '#e11d48', // Calm Red (Rose 600)
          600: '#be123c',
          700: '#9f1239',
          800: '#881337',
          900: '#4c0519',
        },
        secondary: {
          400: '#fbbf24',
          500: '#f59e0b',
          600: '#d97706',
        },
        // The site's own palette: warm paper, deep ink, burgundy (primary) and gold.
        ink: '#1a0f12',
        paper: '#fbf7f2',
        sand: '#f4ebe3',
        line: { DEFAULT: '#ecdfd6', strong: '#e6d8cf', deep: '#d9c7bf' },
        gold: { DEFAULT: '#c8962e', light: '#e3b65a', pale: '#f3c969', deep: '#a87a1c' },
        muted: { DEFAULT: '#7a6a64', strong: '#5b4b46', body: '#6b5b55', soft: '#8f7f79', faint: '#a99891' },
        glass: {
          light: 'rgba(255, 255, 255, 0.7)',
          dark: 'rgba(17, 24, 39, 0.7)',
        }
      },
      animation: {
        'fade-in': 'fadeIn 0.6s cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in-up': 'fadeInUp 0.8s cubic-bezier(0.16, 1, 0.3, 1)',
        'bounce-slow': 'bounce 3s infinite',
        'float': 'float 4s ease-in-out infinite',
        'slide-up': 'slideUp 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-in-from-bottom-2': 'slideInFromBottom 0.2s ease-out',
        'pulse-glow': 'pulseGlow 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'shimmer': 'shimmer 2s linear infinite',
        'float-slow': 'float 7s ease-in-out infinite',
        'gradient-bg': 'gradientBg 18s ease infinite',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        fadeInUp: {
          '0%': { opacity: '0', transform: 'translateY(20px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        float: {
          '0%, 100%': { transform: 'translateY(0)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(20px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        slideInFromBottom: {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        pulseGlow: {
          '0%, 100%': { opacity: '1', filter: 'drop-shadow(0 0 8px rgba(239,68,68,0.5))' },
          '50%': { opacity: '.7', filter: 'drop-shadow(0 0 16px rgba(239,68,68,0.8))' },
        },
        shimmer: {
          from: { backgroundPosition: '200% 0' },
          to: { backgroundPosition: '-200% 0' },
        },
        gradientBg: {
          '0%, 100%': { backgroundPosition: '0% 50%' },
          '50%': { backgroundPosition: '100% 50%' },
        },
      },
      backdropBlur: {
        xs: '2px',
      }
    },
  },
  plugins: [],
};
