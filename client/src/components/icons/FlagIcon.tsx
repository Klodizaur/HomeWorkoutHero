import { useId } from 'react';

/** A round flag for a language the app speaks. Drawn here because Windows has no flag emoji. */
export default function FlagIcon({ lang, size = 20 }: { lang: 'en' | 'pl'; size?: number }) {
  const id = useId();
  return (
    <svg className="flag-icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      <clipPath id={id}><circle cx="12" cy="12" r="12" /></clipPath>
      <g clipPath={`url(#${id})`}>
        {lang === 'pl' ? (
          <>
            <path fill="#FFFFFF" d="M0 0h24v12H0z" />
            <path fill="#DC143C" d="M0 12h24v12H0z" />
          </>
        ) : (
          <>
            <path fill="#012169" d="M0 0h24v24H0z" />
            <path stroke="#FFFFFF" strokeWidth="4.6" d="M0 0l24 24M24 0L0 24" />
            <path stroke="#C8102E" strokeWidth="1.8" d="M0 0l24 24M24 0L0 24" />
            <path stroke="#FFFFFF" strokeWidth="7.4" d="M12 0v24M0 12h24" />
            <path stroke="#C8102E" strokeWidth="4.4" d="M12 0v24M0 12h24" />
          </>
        )}
      </g>
      {/* A hairline, or the white half of a flag disappears on a white button. */}
      <circle cx="12" cy="12" r="11.5" fill="none" stroke="#000000" strokeOpacity="0.18" />
    </svg>
  );
}
