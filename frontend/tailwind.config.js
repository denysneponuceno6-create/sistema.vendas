/**
 * Paleta do brief: preto, azul royal, branco, cinza escuro.
 * Verde é reservado — só aparece em estado positivo confirmado (pago, entregue,
 * serviço no ar). Usar verde como cor decorativa destruiria essa leitura, que é
 * a informação mais importante de um painel de operação.
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      colors: {
        royal: {
          50: '#EEF2FF', 100: '#DCE4FF', 200: '#BAC9FF', 300: '#8EA5FF',
          400: '#5C7BFA', 500: '#2B50E2', 600: '#1D3FCC', 700: '#1731A3',
          800: '#142980', 900: '#0F1F5C',
        },
        ink: { 950: '#08090B', 900: '#0D0F13', 850: '#12151B', 800: '#171A21', 700: '#1F232C', 600: '#2A2F3A' },
        steel: { 500: '#6B7383', 400: '#8B93A5', 300: '#AEB5C2' },
        positive: { DEFAULT: '#16A34A', soft: '#22C55E', dim: '#0E3D24' },
        caution: { DEFAULT: '#D9820A', dim: '#3A2609' },
        danger: { DEFAULT: '#DC2626', dim: '#3D1414' },
      },
      boxShadow: {
        soft: '0 1px 2px rgba(8,9,11,.06), 0 6px 20px -6px rgba(8,9,11,.10)',
        lift: '0 2px 4px rgba(8,9,11,.08), 0 16px 40px -12px rgba(8,9,11,.22)',
        glow: '0 0 0 1px rgba(43,80,226,.35), 0 8px 32px -8px rgba(43,80,226,.45)',
      },
      keyframes: {
        'fade-up': { '0%': { opacity: '0', transform: 'translateY(6px)' }, '100%': { opacity: '1', transform: 'none' } },
        'slide-in': { '0%': { opacity: '0', transform: 'translateX(12px)' }, '100%': { opacity: '1', transform: 'none' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      animation: {
        'fade-up': 'fade-up .28s cubic-bezier(.2,.8,.2,1) both',
        'slide-in': 'slide-in .22s cubic-bezier(.2,.8,.2,1) both',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [],
};
