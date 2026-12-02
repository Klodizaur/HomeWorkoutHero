import { Leaf, Snowflake, Thermometer } from 'lucide-react';
import ButterflyIcon from './icons/ButterflyIcon';

/** The icon for a paused day: a break's reason (easy, unwell, period), or a plain freeze. */
export default function PausedIcon({ reason, size }: { reason: string | null | undefined; size: number }) {
  if (reason === 'easy') return <Leaf size={size} />;
  if (reason === 'unwell') return <Thermometer size={size} />;
  if (reason === 'period') return <ButterflyIcon size={size} />;
  return <Snowflake size={size} />;
}
