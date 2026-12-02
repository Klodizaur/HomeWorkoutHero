/**
 * A butterfly in the same line style as the app's other icons (lucide: 24px
 * grid, 2px round strokes), which has none of its own. Used for period days.
 */
export default function ButterflyIcon({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 8v12" />
      <path d="M12 8 10.5 4.5M12 8l1.5-3.5" />
      <path d="M12 10.5C10.5 6.5 6.5 4 4 5.2 2.3 6 2.6 9.6 5.2 11 7.3 12.1 10.3 11.8 12 11" />
      <path d="M12 10.5c1.5-4 5.5-6.5 8-5.3 1.7.8 1.4 4.4-1.2 5.8-2.1 1.1-5.1.8-6.8 0" />
      <path d="M12 12.5c-2.2-.2-5.2.4-6.3 2.4-.9 1.7.3 3.7 2.2 3.6 2-.1 3.6-2.6 4.1-4.6" />
      <path d="M12 12.5c2.2-.2 5.2.4 6.3 2.4.9 1.7-.3 3.7-2.2 3.6-2-.1-3.6-2.6-4.1-4.6" />
    </svg>
  );
}
