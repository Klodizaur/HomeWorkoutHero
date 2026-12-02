import { useTranslation } from 'react-i18next';
import { getEquipmentItem } from './equipment';
import { prettyLabel } from './metadata';

/**
 * Translated, human-readable labels for the canonical metadata values
 * (equipment ids, training types, body parts, intensities).
 *
 * Values are stored canonically (e.g. 'dumbbells', 'HIIT', 'full_body', 'low').
 * Each label falls back to the existing English rendering when a translation
 * key is missing, so only the non-English locales need `metadata.*` entries.
 *
 * Uses useTranslation() so labels re-render when the language changes.
 */
const LEVEL_NAMES: Record<string, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
  all: 'All levels',
};

const THEME_NAMES: Record<string, string> = {
  christmas: 'Christmas',
  halloween: 'Halloween',
  easter: 'Easter',
  valentines: "Valentine's Day",
  new_year: 'New Year',
  summer: 'Summer',
  winter: 'Winter',
  movies: 'Movies & cartoons',
  video_games: 'Video games',
};

const TYPE_GROUP_NAMES: Record<string, string> = {
  type: 'Workout type',
  part: 'Session part',
  suits: 'Suits',
};

export function useMetaLabels() {
  const { t } = useTranslation();
  return {
    equipment: (id: string) =>
      t(`metadata.equipment.${id}`, { defaultValue: getEquipmentItem(id)?.label ?? id }),
    trainingType: (value: string) =>
      t(`metadata.training_type.${value}`, { defaultValue: value }),
    bodyPart: (value: string) =>
      t(`metadata.body_part.${value}`, { defaultValue: prettyLabel(value) }),
    // Built-in themes are ids; one a profile added is shown as typed.
    theme: (value: string) =>
      t(`metadata.theme.${value}`, { defaultValue: THEME_NAMES[value] ?? value }),
    intensity: (value: string) =>
      t(`metadata.intensity.${value}`, { defaultValue: prettyLabel(value) }),
    level: (value: string) =>
      t(`metadata.level.${value}`, { defaultValue: LEVEL_NAMES[value] ?? prettyLabel(value) }),
    typeGroup: (group: string) =>
      t(`metadata.type_group.${group}`, { defaultValue: TYPE_GROUP_NAMES[group] ?? group }),
    // Section headings shown above the metadata groups (e.g. in the player).
    sections: {
      equipment: t('metadata.sections.equipment', { defaultValue: 'Equipment' }),
      trainingType: t('metadata.sections.training_type', { defaultValue: 'Training Type' }),
      bodyParts: t('metadata.sections.body_parts', { defaultValue: 'Body Parts' }),
      themes: t('metadata.sections.themes', { defaultValue: 'Theme' }),
      intensity: t('metadata.sections.intensity', { defaultValue: 'Intensity' }),
      level: t('metadata.sections.level', { defaultValue: 'Level' }),
    },
    noDescription: t('metadata.no_description', { defaultValue: 'No description.' }),
  };
}
