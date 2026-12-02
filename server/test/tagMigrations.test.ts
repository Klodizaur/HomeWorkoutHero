import { describe, expect, it } from 'vitest';
import db, { FIRST_PROFILE_ID } from '../src/db.js';
import { convertTreadmill, migrateRetiredTags } from '../src/tagMigrations.js';
import { autoTagFromTitle } from '../src/autoTag.js';
import { seedVideo } from './helpers.js';

/** "Treadmill" is equipment only now: old workout-type tags become the treadmill plus a run (or a walk). */
describe('the old Treadmill workout type', () => {
  it('becomes treadmill equipment and a run', () => {
    expect(convertTreadmill(['Treadmill', 'HIIT'], ['no_equipment'])).toEqual({ types: ['HIIT', 'Running', 'Cardio'], equipment: ['treadmill'] });
    // A treadmill walk stays a walk.
    expect(convertTreadmill(['Walking', 'Treadmill'], [])).toEqual({ types: ['Walking', 'Cardio'], equipment: ['treadmill'] });
    expect(convertTreadmill(['Yoga'], [])).toBeNull();
  });

  it('is converted in the library, in profiles and nowhere else', () => {
    seedVideo({ id: 'tm-old', filename: 'Old treadmill run', trainingType: ['Treadmill'], equipment: ['treadmill'] });
    seedVideo({ id: 'tm-yoga', filename: 'Yoga', trainingType: ['Yoga'] });
    db.prepare("UPDATE profile_videos SET training_type = ? WHERE profile_id = ? AND video_id = 'tm-yoga'").run('["Treadmill","Walking"]', FIRST_PROFILE_ID);

    migrateRetiredTags();

    const shared = db.prepare("SELECT training_type, equipment FROM videos WHERE id = 'tm-old'").get() as Record<string, string>;
    expect(JSON.parse(shared.training_type)).toEqual(['Running', 'Cardio']);
    expect(JSON.parse(shared.equipment)).toEqual(['treadmill']);
    const own = db.prepare("SELECT training_type, equipment FROM profile_videos WHERE video_id = 'tm-yoga'").get() as Record<string, string>;
    expect(JSON.parse(own.training_type)).toEqual(['Walking', 'Cardio']);
    expect(JSON.parse(own.equipment)).toEqual(['treadmill']);
    // Running it again changes nothing.
    expect(migrateRetiredTags()).toBe(0);
  });

  it('is never added by auto-tagging any more', () => {
    const run = autoTagFromTitle('30 min treadmill workout');
    expect(run.training_type).toEqual(['Running', 'Cardio']);
    expect(run.equipment).toEqual(['treadmill']);
    const walk = autoTagFromTitle('Treadmill walking workout');
    expect(walk.training_type).toContain('Walking');
    expect(walk.training_type).not.toContain('Running');
  });
});
