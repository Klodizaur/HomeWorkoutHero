import { describe, expect, it } from 'vitest';
import { autoTagFromTitle, themesFromChannel } from '../src/autoTag.js';

describe('autoTagFromTitle', () => {
  it('reads tags from Polish and English titles', () => {
    expect(autoTagFromTitle('Pośladki i brzuch z hantlami – intensywny trening')).toEqual({
      equipment: ['dumbbells'],
      training_type: [],
      body_parts: ['core', 'glutes', 'lower_body'],
      intensity: 'high',
      themes: [],
    });
    expect(autoTagFromTitle('Gentle yoga for back and shoulders')).toEqual({
      equipment: [],
      training_type: ['Yoga'],
      body_parts: ['back', 'shoulders', 'upper_body'],
      intensity: 'low',
      themes: [],
    });
  });

  // "ł" has no Unicode decomposition, so stripping accents alone loses it.
  it('reads words spelled with ł', () => {
    expect(autoTagFromTitle('Całe ciało').body_parts).toEqual(['full_body']);
    expect(autoTagFromTitle('Trening całego ciała').body_parts).toEqual(['full_body']);
    expect(autoTagFromTitle('Góra ciała').body_parts).toEqual(['upper_body']);
    expect(autoTagFromTitle('Dół ciała').body_parts).toEqual(['lower_body']);
    expect(autoTagFromTitle('Zdrowy kręgosłup').body_parts).toEqual(['back']);
    expect(autoTagFromTitle('Trening siłowy').training_type).toEqual(['Strength']);
    expect(autoTagFromTitle('Piłka gimnastyczna').equipment).toEqual(['gym_ball']);
    expect(autoTagFromTitle('Mała piłka').equipment).toEqual(['pilates_ball']);
    expect(autoTagFromTitle('ŁAGODNY STRETCHING').intensity).toBe('low');
  });

  it('reads the newer tags', () => {
    expect(autoTagFromTitle('SZYBKA TABATA 2 x 4 MINUTY').training_type).toEqual(['HIIT', 'Tabata']);
    expect(autoTagFromTitle('NEW HALLOWEEN Zumba | Halloween Dance Workout').training_type).toEqual(['Dance', 'Cardio']);
    expect(autoTagFromTitle('Zadbaj o kręgosłup dziecka').training_type).toEqual(['Kids']);
    expect(autoTagFromTitle('Szybki trening mięśni dna miednicy').body_parts).toEqual(['pelvic_floor']);
    expect(autoTagFromTitle('Trening z kółkiem do brzucha').equipment).toEqual(['ab_roller']);
    expect(autoTagFromTitle('Trening na rowerze stacjonarnym').equipment).toEqual(['exercise_bike']);
    // "Rowerki" are an ab exercise, not a bike.
    expect(autoTagFromTitle('Rowerki na brzuch').equipment).toEqual([]);
    expect(autoTagFromTitle('Trening obwodowy dla seniorów').training_type).toEqual(['Circuit', 'Seniors']);
    // The specific band wins over the generic one.
    expect(autoTagFromTitle('Trening z mini gumą na pośladki').equipment).toEqual(['mini_bands']);
  });

  it('adds Cardio to dance, walking and boxing workouts, and No Jumping to walking', () => {
    expect(autoTagFromTitle('20 MIN SHREK DANCE WORKOUT').training_type).toEqual(['Dance', 'Cardio']);
    expect(autoTagFromTitle('Marsz w domu 5000 kroków').training_type).toEqual(['Walking', 'Cardio', 'No Jumping']);
    expect(autoTagFromTitle('Kickboxing at home').training_type).toEqual(['Kickboxing', 'Cardio']);
    expect(autoTagFromTitle('Boxing cardio at home').training_type).toEqual(['Cardio', 'Boxing']);
    expect(autoTagFromTitle('30 MIN KICKBOXING CARDIO WORKOUT').training_type).not.toContain('Boxing');
    expect(autoTagFromTitle('WALK to the Beat and BURN CALORIES with this 1000 Steps').training_type).toEqual(['Walking', 'Cardio', 'No Jumping']);
    // Not twice, when the title says cardio as well.
    expect(autoTagFromTitle('Cardio dance party').training_type).toEqual(['Cardio', 'Dance']);
    // Nothing added to a workout that isn't one of them.
    expect(autoTagFromTitle('Joga na dobry sen').training_type).toEqual(['Yoga']);
  });

  it('recognises themes in titles', () => {
    expect(autoTagFromTitle('🎄25 Min CHRISTMAS DANCE WORKOUT🎄').themes).toEqual(['christmas']);
    expect(autoTagFromTitle('Świąteczny trening na brzuch').themes).toEqual(['christmas']);
    for (const title of ['XMAS HIIT', 'Xmass cardio', 'X-mas dance', 'X mas workout', 'x.mas party', 'Chrismas walk']) {
      expect(autoTagFromTitle(title).themes, title).toEqual(['christmas']);
    }
    // …but not a word that only happens to contain those letters.
    expect(autoTagFromTitle('Box mash-up workout').themes).toEqual([]);
    expect(autoTagFromTitle('20 MIN HALLOWEEN HIIT Workout').themes).toEqual(['halloween']);
    expect(autoTagFromTitle('20 MIN SHREK DANCE WORKOUT').themes).toEqual(['movies']);
    expect(autoTagFromTitle('MOANA vs LILO AND STITCH WALKING WORKOUT').themes).toEqual(['movies']);
    expect(autoTagFromTitle('Super Mario Yoga | Cosmic Kids').themes).toEqual(['video_games']);
    expect(autoTagFromTitle('Trening na lato – płaski brzuch').themes).toEqual(['summer']);
    // Not fooled by look-alikes.
    expect(autoTagFromTitle('Najlepszy trening na świecie').themes).toEqual([]);
    expect(autoTagFromTitle('Frozen shoulder exercises').themes).toEqual([]);
    expect(autoTagFromTitle('Trening z Mariolą').themes).toEqual([]);
  });

  it('recognises games and films by name', () => {
    for (const title of [
      'Run Across Hyrule - 40 Minute - BotW Treadmill Run Along',
      'Kakariko to Satori Mountain in First Person - Breath of the Wild',
      'Run Around Toussaint - The Witcher 3 - Treadmill Run Along',
      'Castle Morne to Miquella\'s Haligtree - Elden Ring Treadmill Run Along',
      'Vespucci Beach to Vinewood Hills - GTA V - Treadmill Run Along',
      'Run Across Cyrodiil - Oblivion Remastered - Treadmill Run Along',
      'Tokyo Long Run - Ghostwire: Tokyo - Treadmill Virtual Run Along',
      'Run Around Egypt - Treadmill Run Along - AC: Origins',
    ]) expect(autoTagFromTitle(title).themes, title).toEqual(['video_games']);
    expect(autoTagFromTitle('The Nightmare Before Christmas - Oogie Boogie').themes).toEqual(expect.arrayContaining(['movies', 'christmas']));
  });

  it("reads a channel's name only for whole phrases", () => {
    expect(themesFromChannel('Video Game Run Club')).toEqual(['video_games']);
    expect(themesFromChannel('Disney Fitness')).toEqual(['movies']);
    expect(themesFromChannel("Zelda's Lounge (Tiffany)")).toEqual([]);
    expect(themesFromChannel('FitnessBlender')).toEqual([]);
  });

  it("recognises a profile's own themes by name", () => {
    expect(autoTagFromTitle('20 MIN SHREK DANCE WORKOUT', ['Shrek']).themes).toEqual(['movies', 'Shrek']);
    expect(autoTagFromTitle('Shreksy dance', ['Shrek']).themes).not.toContain('Shrek');
  });

  it('tags runs and rides at home, with their machine', () => {
    for (const title of [
      '10 Minute Warm Up - Breath of the Wild - Treadmill Run Along',
      'Couch To 5K with Link - Guided Treadmill Workout - Week 1 - Virtual Run Along',
      '20 Minute Easy Run - Tarrey Town Loop - BotW Treadmill Virtual Run Along',
      'Great Plateau Run Along - Breath of the Wild - 4K Virtual Run',
      'Bieganie w domu – 20 minut',
    ]) {
      const tags = autoTagFromTitle(title);
      expect(tags.training_type, title).toEqual(expect.arrayContaining(['Running', 'Cardio']));
      expect(tags.equipment, title).toContain('treadmill');
      // "Breath of the Wild" is a game, not a breathing exercise.
      expect(tags.training_type, title).not.toContain('Body & Mind');
    }
    const ride = autoTagFromTitle('Riding to Every Stable in Hyrule - Breath of the Wild - Ambient Ride Along');
    expect(ride.training_type).toEqual(expect.arrayContaining(['Indoor Cycling', 'Cardio']));
    expect(ride.equipment).toEqual(['exercise_bike']);
    // "Runda" is a round, not a run; a period "cycle" isn't a bike.
    expect(autoTagFromTitle('3 rundy brzuch').training_type).not.toContain('Running');
    expect(autoTagFromTitle('Cycle syncing workout').training_type).not.toContain('Indoor Cycling');
    // Breathing exercises still are Body & Mind.
    expect(autoTagFromTitle('Breathing exercises for stress').training_type).toContain('Body & Mind');
    // A run that says "no equipment" still needs the treadmill.
    expect(autoTagFromTitle('No equipment treadmill run').equipment).toEqual(['treadmill']);
  });

  it('adds the half of the body a part belongs to', () => {
    expect(autoTagFromTitle('Ręce i barki z hantlami').body_parts).toEqual(['arms', 'shoulders', 'upper_body']);
    expect(autoTagFromTitle('Nogi i pośladki 20 minut').body_parts).toEqual(['legs', 'glutes', 'lower_body']);
    // Full body already covers both halves.
    expect(autoTagFromTitle('Full body: arms and legs').body_parts).toEqual(['full_body', 'legs', 'arms']);
  });

  it('matches stems across Polish inflection', () => {
    for (const title of ['Hantle', 'Trening z hantlami', 'Ćwiczenia z hantelkami']) {
      expect(autoTagFromTitle(title).equipment, title).toEqual(['dumbbells']);
    }
  });

  describe('matches whole words, never bare substrings', () => {
    it.each([
      ['Automata challenge', 'equipment', 'mat'],
      ['Hardcore cardio', 'body_parts', 'core'],
      ['Comeback workout', 'body_parts', 'back'],
      ['Udany dzień', 'body_parts', 'legs'],
    ] as const)('%s', (title, field, tag) => {
      expect(autoTagFromTitle(title)[field]).not.toContain(tag);
    });

    it('still finds the word when it stands on its own', () => {
      expect(autoTagFromTitle('Hardcore core').body_parts).toEqual(['core']);
      expect(autoTagFromTitle('Ćwiczenia na macie, mata obowiązkowa').equipment).toEqual(['mat']);
    });
  });

  describe('understands negation', () => {
    it.each([
      'Trening bez hantli',
      'Full body without dumbbells',
      'Bez użycia hantli',
      'Zero dumbbells needed',
    ])('%s → no dumbbells', title => {
      expect(autoTagFromTitle(title).equipment).not.toContain('dumbbells');
    });

    it('only looks a couple of words back', () => {
      // "bez" is three words before "hantle", outside the window.
      expect(autoTagFromTitle('Bez sprzętu, potem hantle').equipment).toEqual(['dumbbells']);
    });

    it('keeps tags whose own phrase starts with a negation', () => {
      expect(autoTagFromTitle('Cardio bez skakania').training_type).toEqual(['Cardio', 'No Jumping']);
      expect(autoTagFromTitle('Low impact cardio, no jumping').training_type).toEqual(['Cardio', 'No Jumping']);
    });
  });

  it('picks a single intensity, preferring the explicit one', () => {
    expect(autoTagFromTitle('Łagodny, ale intensywny').intensity).toBe('high');
    expect(autoTagFromTitle('Średnio zaawansowany').intensity).toBe('medium');
  });

  it('returns empty tags when nothing is recognised', () => {
    const empty = { equipment: [], training_type: [], body_parts: [], intensity: '', themes: [] };
    expect(autoTagFromTitle('')).toEqual(empty);
    expect(autoTagFromTitle('Sesja 12')).toEqual(empty);
  });
});
