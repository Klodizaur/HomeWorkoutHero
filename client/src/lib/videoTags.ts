import { useMetaLabels } from './labels';
import { Video } from '../types/video';

/**
 * A video's metadata as the read-only tags the redesign shows on every card.
 *
 * The design gives each kind of tag its own colour — that pairing is what lets
 * you read a row of tags at a glance rather than reading every word — so the
 * category travels with the label instead of being guessed at the call site.
 *
 * Order matters and is fixed: intensity, then training type, then body parts,
 * then equipment, then theme. Cards cap the row with max-height rather than slicing, so
 * the most useful tags are the ones that survive.
 */
export type TagCategory = 'intensity' | 'type' | 'theme' | 'body' | 'gear';

export interface VideoTag {
  key: string;
  label: string;
  category: TagCategory;
}

export function useVideoTags() {
  const labels = useMetaLabels();

  return (video: Video): VideoTag[] => {
    const tags: VideoTag[] = [];

    if (video.intensity) {
      tags.push({
        key: `int:${video.intensity}`,
        label: labels.intensity(video.intensity),
        category: 'intensity',
      });
    }
    for (const value of video.training_type || []) {
      tags.push({ key: `type:${value}`, label: labels.trainingType(value), category: 'type' });
    }
    for (const value of video.body_parts || []) {
      tags.push({ key: `body:${value}`, label: labels.bodyPart(value), category: 'body' });
    }
    for (const value of video.equipment || []) {
      tags.push({ key: `eq:${value}`, label: labels.equipment(value), category: 'gear' });
    }
    // Last: what a video is dressed up as matters less than what it is, so
    // on a full card it's the first to give way.
    for (const value of video.themes || []) {
      tags.push({ key: `theme:${value}`, label: labels.theme(value), category: 'theme' });
    }

    // Never the same word twice on one card: "Treadmill" is both a workout type
    // and a machine, and an old tag may be both a training type and a theme.
    // The first (more useful) one stays.
    const seen = new Set<string>();
    return tags.filter(tag => {
      const word = tag.label.toLowerCase();
      if (seen.has(word)) return false;
      seen.add(word);
      return true;
    });
  };
}

/** Seconds to the m:ss shown on a thumbnail's duration badge. */
export function formatDuration(seconds?: number | null): string | null {
  if (!seconds || seconds <= 0) return null;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
}

/** Filenames are shown without their extension everywhere in the redesign. */
export function stripVideoExt(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '');
}
