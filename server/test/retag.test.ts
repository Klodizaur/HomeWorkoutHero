import { beforeAll, describe, expect, it } from 'vitest';
import db, { FIRST_PROFILE_ID } from '../src/db.js';
import { retagOnce } from '../src/retag.js';
import { forgetCustomTags } from '../src/tags.js';
import { seedVideo } from './helpers.js';

/**
 * The one-off re-tag adds what the rules have learned to existing videos.
 * It never takes away a tag someone set themselves.
 */
const shared = (id: string) => db.prepare('SELECT training_type, equipment, themes FROM videos WHERE id = ?').get(id) as Record<string, string>;
const own = (id: string) => db.prepare('SELECT training_type, equipment, themes, body_parts FROM profile_videos WHERE profile_id = ? AND video_id = ?').get(FIRST_PROFILE_ID, id) as Record<string, string>;
const list = (raw: string | null) => JSON.parse(raw || '[]');

beforeAll(() => {
  // Never edited: auto tags from the old rules, with the old "breath" mistake.
  seedVideo({ id: 'botw', filename: 'Great Plateau Run Along - Breath of the Wild - 4K Virtual Run', source: 'youtube', externalId: 'a', trainingType: ['Body & Mind'] });
  // Edited by the profile: its own choices, some the rules would never make.
  seedVideo({ id: 'dance', filename: '25 Min CHRISTMAS DANCE WORKOUT', source: 'youtube', externalId: 'b', trainingType: ['Dance'] });
  db.prepare("UPDATE profile_videos SET training_type = ?, equipment = ?, themes = ?, body_parts = ? WHERE profile_id = ? AND video_id = 'dance'")
    .run('["Dance","Seniors"]', '["no_equipment"]', '["Spooky cardio"]', '["legs"]', FIRST_PROFILE_ID);
  // Edited, and a run marked "no equipment".
  seedVideo({ id: 'run', filename: '20 Minute Easy Run - Treadmill Run Along', source: 'youtube', externalId: 'c' });
  db.prepare("UPDATE profile_videos SET equipment = ? WHERE profile_id = ? AND video_id = 'run'").run('["no_equipment","mat"]', FIRST_PROFILE_ID);
  // An older row: the training type stored as a bare value, not a list.
  seedVideo({ id: 'legacy', filename: 'Pilates Bar - Full body workout 35 min' });
  db.prepare("UPDATE videos SET training_type = 'Strength' WHERE id = 'legacy'").run();
  db.prepare("DELETE FROM settings WHERE key = 'autotag_rules_version'").run();
});

describe('re-tagging existing videos', () => {
  it('fixes the automatic tags of videos no one edited', () => {
    retagOnce();
    const botw = shared('botw');
    expect(list(botw.training_type)).toEqual(expect.arrayContaining(['Running', 'Cardio']));
    expect(list(botw.training_type)).not.toContain('Body & Mind');
    expect(list(botw.equipment)).toEqual(['treadmill']);
    expect(list(botw.themes)).toContain('video_games');
  });

  it("adds to a profile's own tags and takes none away", () => {
    const dance = own('dance');
    expect(list(dance.training_type)).toEqual(['Dance', 'Seniors', 'Cardio']);
    expect(list(dance.themes)).toEqual(['Spooky cardio', 'christmas']);
    expect(list(dance.equipment)).toEqual(['no_equipment']);
    // Body parts are left as the person set them.
    expect(list(dance.body_parts)).toEqual(['legs']);
  });

  it('keeps an old bare-value tag', () => {
    expect(list(shared('legacy').training_type)).toEqual(['Strength', 'Pilates']);
  });

  it('a machine replaces "no equipment", and nothing else goes', () => {
    expect(list(own('run').equipment)).toEqual(['mat', 'treadmill']);
  });

  it("gives a profile's own themes to its videos it never edited", () => {
    db.prepare("INSERT OR IGNORE INTO custom_tags (profile_id, kind, value) VALUES (?, 'theme', 'Plateau')").run(FIRST_PROFILE_ID);
    forgetCustomTags();
    db.prepare("DELETE FROM settings WHERE key = 'autotag_rules_version'").run();
    retagOnce();
    expect(list(own('botw').themes)).toEqual(expect.arrayContaining(['video_games', 'Plateau']));
  });

  it('runs once per version of the rules', () => {
    db.prepare("UPDATE profile_videos SET training_type = ? WHERE profile_id = ? AND video_id = 'dance'").run('["Seniors"]', FIRST_PROFILE_ID);
    expect(retagOnce()).toEqual({ shared: 0, own: 0 });
    // Someone who later took Dance off keeps it off.
    expect(list(own('dance').training_type)).toEqual(['Seniors']);
  });
});
