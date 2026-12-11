/** Placeholder wordmark in Enviro colours. Swap for the official logo file when supplied. */
export function Logo({ inverse = false, size = 'md' }: { inverse?: boolean; size?: 'md' | 'lg' }) {
  const box = size === 'lg' ? 'h-11 w-11' : 'h-9 w-9';
  return (
    <div className="flex items-center gap-3">
      <svg viewBox="0 0 32 32" className={box} aria-hidden>
        <rect width="32" height="32" rx="7" fill={inverse ? '#ffffff' : '#396032'} />
        <path
          d="M9 22c0-8 5-13 15-13-1 9-6 14-13 14l-2 2"
          fill="none"
          stroke={inverse ? '#396032' : '#ffffff'}
          strokeWidth="2.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M11 21c3-4 6-6 9-8" stroke={inverse ? '#5e8f55' : '#B6DEC3'} strokeWidth="2" strokeLinecap="round" />
      </svg>
      <div className="leading-tight">
        <div className={`font-bold tracking-tight ${size === 'lg' ? 'text-xl' : 'text-base'} ${inverse ? 'text-white' : 'text-ink'}`}>
          Enviro <span className={inverse ? 'text-brand-200' : 'text-brand-600'}>Team Connect</span>
        </div>
        <div className={`text-xs ${inverse ? 'text-brand-100/80' : 'text-neutral-500'}`}>Enviro Facility Services</div>
      </div>
    </div>
  );
}
