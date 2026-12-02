/**
 * Guess a video's tags from its title.
 *
 * Imported videos arrive with nothing but a title, and tagging dozens of them
 * by hand is the main cost of pulling in a playlist. This fills in the obvious
 * ones so the user is correcting a draft rather than starting from scratch.
 *
 * Deliberately conservative — a wrong tag is worse than a missing one, because
 * a missing tag is visibly missing while a wrong one silently skews filters:
 *   - matches whole words (by stem), never bare substrings, so "mata" doesn't
 *     fire on "automat"
 *   - understands negation, so "bez hantli" / "without dumbbells" doesn't tag
 *     the video as needing dumbbells
 *   - only ever fills fields the user hasn't set
 *
 * Titles only. Descriptions are long, full of sponsor copy and cross-promotion
 * for other workouts, and produce far more false positives than they're worth.
 */
import {
  VALID_BODY_PARTS,
  VALID_EQUIPMENT,
  VALID_INTENSITIES,
  VALID_TRAINING_TYPES,
} from './routes/library.js';
import { VALID_THEMES } from './tags.js';

export interface AutoTags {
  equipment: string[];
  training_type: string[];
  body_parts: string[];
  intensity: string;
  /** Built-in theme ids (christmas, movies…), plus any of the profile's own themes named in the title. */
  themes: string[];
}

/**
 * A tag and the words that imply it.
 *
 * `stems` match any word in the title that *starts with* the stem, which covers
 * Polish inflection cheaply: "hantl" catches hantle / hantli / hantlami.
 * `phrases` match across word boundaries, for things like "cale cialo".
 * Both are written already normalized: lowercase, no diacritics.
 */
interface Rule {
  tag: string;
  stems?: string[];
  phrases?: string[];
  /** Whole words only: "run" but not "runda" (a round, in Polish). */
  words?: string[];
}

/** Words that flip the meaning of a keyword appearing just after them. */
const NEGATIONS = new Set(['bez', 'brak', 'braku', 'nie', 'no', 'without', 'zero']);

/** How many words before a match to scan for a negation. */
const NEGATION_WINDOW = 2;

const EQUIPMENT_RULES: Rule[] = [
  { tag: 'dumbbells', stems: ['hantl', 'hantel', 'dumbbell', 'ciezark'] },
  { tag: 'kettlebell', stems: ['kettlebell', 'kettle', 'odwaznik', 'girya'] },
  { tag: 'resistance_bands', stems: ['guma', 'gumy', 'gumami', 'gumach', 'tasma', 'tasmy'], phrases: ['resistance band'] },
  { tag: 'mini_bands', stems: ['miniband'], phrases: ['mini band', 'mini guma', 'mini gumy', 'loop band'] },
  { tag: 'ankle_weights', phrases: ['ankle weight', 'obciazniki na kostki', 'obciaznikami na kostki', 'obciazniki na nogi'] },
  { tag: 'jump_rope', stems: ['skakank'], phrases: ['jump rope', 'skipping rope'] },
  { tag: 'ab_roller', phrases: ['ab roller', 'ab wheel', 'kolko do brzucha', 'kolkiem do brzucha', 'roller do brzucha', 'kolko do cwiczen'] },
  { tag: 'pull_up_bar', phrases: ['pull up bar', 'drazek do podciagania', 'drazku do podciagania', 'na drazku'] },
  { tag: 'weighted_hula_hoop', phrases: ['hula hop', 'hula hoop', 'hulahop'] },
  { tag: 'trampoline', stems: ['trampolin', 'rebounder'] },
  { tag: 'treadmill', stems: ['biezni', 'treadmill'] },
  { tag: 'exercise_bike', stems: ['spinning'], phrases: ['rower stacjonarny', 'rowerze stacjonarnym', 'stationary bike', 'exercise bike', 'indoor cycling'] },
  { tag: 'rowing_machine', stems: ['wiosl'], phrases: ['rowing machine', 'ergometr wioslarski'] },
  { tag: 'medicine_ball', phrases: ['medicine ball', 'pilka lekarska', 'pilka lekarska', 'slam ball'] },
  { tag: 'yoga_block', phrases: ['yoga block', 'kostka do jogi', 'kostki do jogi', 'klocek do jogi'] },
  { tag: 'foam_roller', stems: ['rolowan'], phrases: ['foam roller', 'foam rolling', 'roller do masazu'] },
  { tag: 'chair', stems: ['krzesl', 'chair'] },
  { tag: 'sliders', stems: ['slider', 'slidery'], phrases: ['dyski slizgowe'] },
  { tag: 'gym_ball', phrases: ['pilka gimnastyczna', 'gym ball', 'swiss ball', 'fitball', 'pilka fitness'] },
  { tag: 'pilates_ball', phrases: ['pilka pilates', 'mala pilka', 'pilates ball', 'soft ball'] },
  { tag: 'pilates_bar', phrases: ['drazek pilates', 'pilates bar'] },
  // "macie" is deliberately absent: it's the locative of "mata" but also the
  // everyday verb "you have", and the verb is far more common in titles.
  { tag: 'mat', stems: ['karimat', 'mata'], phrases: ['yoga mat', 'exercise mat'] },
];

const TRAINING_TYPE_RULES: Rule[] = [
  { tag: 'HIIT', stems: ['hiit', 'tabata', 'interwal', 'interval'] },
  // A kind of HIIT, so a tabata title gets both tags and HIIT filters still find it.
  { tag: 'Tabata', stems: ['tabata'] },
  { tag: 'Circuit', stems: ['obwod', 'circuit'] },
  { tag: 'Bootcamp', stems: ['bootcamp'], phrases: ['boot camp'] },
  { tag: 'Calisthenics', stems: ['kalisteni', 'calisthenic'] },
  // Exercise machines only — "rowerki" are an ab exercise, not a bike.
  // Riding along a route on a bike at home; not "cycle" alone (the menstrual cycle).
  { tag: 'Indoor Cycling', stems: ['spinning', 'cycling', 'riding'], words: ['ride', 'rides', 'bike'], phrases: ['indoor cycling', 'rower stacjonarny', 'rowerze stacjonarnym', 'stationary bike', 'exercise bike', 'ride along'] },
  // Running at home is on a treadmill (see IMPLIED_EQUIPMENT). Whole words for
  // "run": "runda" is a round in Polish.
  { tag: 'Running', stems: ['running', 'jogging', 'biegani', 'biegow', 'c25k'], words: ['run', 'runs', 'jog', 'jogs', 'bieg'], phrases: ['run along', 'couch to 5k', 'couch to 5 k'] },
  { tag: 'Finisher', stems: ['finisher'] },
  { tag: 'Seniors', stems: ['senior'], phrases: ['po 50', 'po 60', 'over 50', 'over 60', '50 plus', '60 plus'] },
  { tag: 'Cardio', stems: ['cardio', 'kardio', 'aerobik', 'aerobic'] },
  { tag: 'Dance', stems: ['dance', 'taniec', 'tance', 'tanecz', 'zumba', 'choreo'] },
  { tag: 'Aerobics', stems: ['aerobik', 'aerobic'], phrases: ['step aerobik', 'step aerobic'] },
  // Kickboxing is its own type; "boxing" as a word start never matches "kickboxing".
  { tag: 'Boxing', stems: ['boks', 'boxing'] },
  { tag: 'Kickboxing', stems: ['kickbox', 'kickboks'], phrases: ['kick box', 'kick boks'] },
  // "walk" as a stem covers walk, walks and walking; "spacer" too (spacerowy, spacerem).
  { tag: 'Walking', stems: ['walk', 'marsz', 'spacer'], phrases: ['walk at home', 'indoor walk'] },
  { tag: 'Barre', stems: ['barre'] },
  // "breathing", not "breath": that's also "Breath of the Wild".
  { tag: 'Body & Mind', stems: ['relaks', 'relax', 'medytac', 'meditat', 'oddech', 'breathing', 'breathwork', 'mindful', 'uwaznosc'], phrases: ['body mind', 'tai chi', 'qi gong', 'body and mind'] },
  { tag: 'Kids', stems: ['dzieci', 'dziecka', 'kids', 'children'], phrases: ['dla dzieci', 'for kids'] },
  { tag: 'Strength', stems: ['silow', 'wzmacniaj', 'wzmocnien', 'strength'] },
  { tag: 'Mobility', stems: ['mobility', 'mobilnosc'] },
  { tag: 'Yoga', stems: ['joga', 'jogi', 'yoga'] },
  { tag: 'Pilates', stems: ['pilates'] },
  { tag: 'Functional Strength Training', stems: ['funkcjonaln', 'functional'] },
  { tag: 'Warmup', stems: ['rozgrzewk', 'rozruch', 'warmup'], phrases: ['warm up'] },
  { tag: 'Cooldown', stems: ['wyciszenie', 'schlodzenie', 'cooldown'], phrases: ['cool down'] },
  { tag: 'Stretching', stems: ['stretching', 'stretch', 'rozciag'] },
  { tag: 'Flexibility', stems: ['flexib', 'elastycz', 'gibkos', 'splits', 'szpagat'] },
  { tag: 'Standing', stems: ['standing'], phrases: ['na stojaco'] },
  { tag: 'No Jumping', phrases: ['bez skakania', 'bez skokow', 'no jumping', 'low impact'] },
  { tag: 'Period-Friendly', stems: ['miesiaczk'], phrases: ['period friendly', 'na okres'] },
  { tag: 'Quiet', phrases: ['quiet workout', 'apartment friendly', 'cichy trening', 'dla sasiadow'] },
  { tag: 'Seated', phrases: ['na krzesle', 'na siedzaco', 'chair workout', 'seated workout'] },
  { tag: 'Prenatal', stems: ['prenatal', 'pregnan'], phrases: ['w ciazy', 'dla kobiet w ciazy'] },
  { tag: 'Postnatal', stems: ['postnatal', 'postpartum'], phrases: ['po porodzie', 'po ciazy'] },
];

/**
 * Training types that bring another with them: a dance, walking or boxing
 * workout is cardio too, and a walking one is low impact (No Jumping), so a Cardio filter finds it even when its title never
 * says "cardio". (Tabata → HIIT and aerobics → Cardio already come from the
 * stems above.)
 */
const IMPLIED_TRAINING_TYPES: Record<string, string[]> = {
  Running: ['Cardio'],
  'Indoor Cycling': ['Cardio'],
  Dance: ['Cardio'],
  // Walking is low impact by nature: no jumping, easy on the joints.
  Walking: ['Cardio', 'No Jumping'],
  Boxing: ['Cardio'],
  Kickboxing: ['Cardio'],
};

/**
 * Equipment a workout type needs at home: a run is on a treadmill, a ride on an
 * exercise bike — this app is for working out at home, in front of a screen.
 */
const IMPLIED_EQUIPMENT: Record<string, string[]> = {
  Running: ['treadmill'],
  'Indoor Cycling': ['exercise_bike'],
};

function withImpliedEquipment(equipment: string[], types: string[]): string[] {
  const out = [...equipment];
  let needsMachine = false;
  for (const type of types) {
    for (const extra of IMPLIED_EQUIPMENT[type] || []) {
      needsMachine = true;
      if (!out.includes(extra)) out.push(extra);
    }
  }
  // A workout that needs a machine isn't "no equipment", whatever the title says.
  return needsMachine ? out.filter(e => e !== 'no_equipment') : out;
}

/** Arms, shoulders and chest are upper body; legs, glutes and hips lower body (mirrors the editor). Not with full body: that already says it all. */
const BODY_PART_HALF: Record<string, string> = {
  arms: 'upper_body', shoulders: 'upper_body', chest: 'upper_body',
  legs: 'lower_body', glutes: 'lower_body', hips: 'lower_body',
};

function withHalves(parts: string[]): string[] {
  if (parts.includes('full_body')) return parts;
  const out = [...parts];
  for (const part of parts) {
    const half = BODY_PART_HALF[part];
    if (half && !out.includes(half)) out.push(half);
  }
  return out;
}

function withImplied(types: string[]): string[] {
  const out = [...types];
  for (const type of types) {
    for (const extra of IMPLIED_TRAINING_TYPES[type] || []) if (!out.includes(extra)) out.push(extra);
  }
  return out;
}

const BODY_PART_RULES: Rule[] = [
  { tag: 'full_body', phrases: ['cale cialo', 'calego ciala', 'full body', 'total body'] },
  { tag: 'upper_body', phrases: ['gora ciala', 'gore ciala', 'gory ciala', 'upper body'] },
  { tag: 'lower_body', phrases: ['dol ciala', 'dolu ciala', 'lower body'] },
  // These are all stems rather than phrases: as phrases they'd substring-match,
  // so "core" would fire on "hardcore" and "back" on "comeback".
  { tag: 'core', stems: ['brzuch', 'brzucha', 'boczki', 'abs', 'abdominal', 'core'] },
  { tag: 'back', stems: ['plecy', 'plecow', 'kregoslup', 'back', 'spine'] },
  // "uda" (thighs) is omitted: it also starts "udalo", "udany" and friends.
  { tag: 'legs', stems: ['nogi', 'nog', 'legs', 'thigh'], phrases: ['leg workout'] },
  { tag: 'glutes', stems: ['posladk', 'glutes', 'booty', 'buttock', 'pupa'] },
  { tag: 'arms', stems: ['rece', 'ramion', 'biceps', 'triceps', 'arms'] },
  { tag: 'shoulders', stems: ['barki', 'barkow', 'shoulders'] },
  { tag: 'chest', stems: ['klatka', 'klatke', 'chest'] },
  { tag: 'hips', stems: ['biodr', 'hips'] },
  { tag: 'pelvic_floor', phrases: ['dna miednicy', 'dno miednicy', 'pelvic floor'] },
  { tag: 'neck', stems: ['szyj', 'kark', 'neck', 'postur'], phrases: ['zdrowa postawa'] },
];

const INTENSITY_RULES: Rule[] = [
  { tag: 'high', stems: ['intensywn', 'intensive', 'intense', 'mocny'], phrases: ['high intensity'] },
  { tag: 'low', stems: ['lagodn', 'spokojn', 'gentle', 'easy'], phrases: ['low intensity'] },
  { tag: 'medium', stems: ['sredni', 'moderate'] },
];

/**
 * Themes: a season or holiday, or a film, show or game the workout is built
 * around. Stems match the start of a word ("swiateczn" → świąteczny,
 * świąteczna…), so a short, common stem is avoided where it would misfire.
 */
const THEME_RULES: Rule[] = [
  // Not "swiat" alone: it's also "the world" ("najlepszy trening na świecie").
  { tag: 'christmas', stems: ['christmas', 'chrismas', 'xmas', 'swiateczn', 'swieta', 'mikolaj', 'grinch', 'santa', 'jingle', 'gwiazdk'], phrases: ['boze narodzenie', 'bozego narodzenia'] },
  { tag: 'halloween', stems: ['halloween', 'spooky', 'pumpkin', 'dyni', 'upior'] },
  { tag: 'easter', stems: ['easter', 'wielkanoc'] },
  { tag: 'valentines', stems: ['valentine', 'walentynk'] },
  { tag: 'new_year', stems: ['sylwester', 'sylwestr', 'noworoczn'], phrases: ['new year', 'nowy rok', 'nowego roku'] },
  { tag: 'summer', stems: ['summer', 'wakacj', 'letni'], phrases: ['na lato', 'przed latem'] },
  { tag: 'winter', stems: ['winter', 'zimow', 'snowman', 'sniezn'], phrases: ['na zime', ' zima '] },
  // Not "frozen" alone ("frozen shoulder" workouts), nor "mario" alone (Mariola).
  { tag: 'movies', stems: ['disney', 'pixar', 'shrek', 'moana', 'vaiana', 'encanto', 'minion', 'marvel', 'avengers', 'barbie', 'trolls', 'elsa', 'hogwarts'], phrases: ['kraina lodu', 'toy story', 'harry potter', 'star wars', 'lion king', 'krol lew', 'inside out', 'ninja turtles', 'lilo and stitch', 'lilo stitch', 'nightmare before christmas', 'lord of the rings', 'wladca pierscieni', 'jurassic', 'spider man', 'spiderman', 'batman', 'superman'] },
  { tag: 'video_games',
    stems: ['zelda', 'hyrule', 'botw', 'totk', 'skyrim', 'cyrodiil', 'minecraft', 'fortnite', 'pokemon', 'baldur', 'roblox', 'witcher', 'ghostwire', 'cyberpunk', 'genshin', 'stardew', 'fallout', 'nintendo', 'playstation', 'xbox'],
    phrases: ['super mario', 'mario kart', 'mario bros', 'video game', 'videogame', 'gry wideo', 'gra wideo', 'sonic the hedgehog', 'breath of the wild', 'tears of the kingdom', 'elder scrolls', 'elden ring', 'gta v', 'gta 5', 'grand theft auto', 'assassin s creed', 'ac origins', 'ac odyssey', 'red dead', 'god of war', 'final fantasy', 'animal crossing', 'outer wilds', 'wuthering waves', 'mass effect', 'dark souls', 'horizon zero dawn', 'oblivion remastered', 'just dance'] },
];

/** Lowercase, strip diacritics, and reduce to space-separated words. */
function normalize(text: string): string {
  return (text || '')
    // "ł" isn't a letter with an accent in Unicode terms, so NFD leaves it
    // whole and the filter below would drop it ("całe" → "ca e").
    .replace(/[łŁ]/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** True when a negation sits just before `index` in `words`. */
function isNegated(words: string[], index: number): boolean {
  const from = Math.max(0, index - NEGATION_WINDOW);
  for (let i = from; i < index; i++) {
    if (NEGATIONS.has(words[i])) return true;
  }
  return false;
}

/** Does the title satisfy this rule, ignoring negated occurrences? */
function ruleMatches(rule: Rule, normalized: string, words: string[]): boolean {
  for (const word of rule.words || []) {
    const index = words.indexOf(word);
    if (index !== -1 && !isNegated(words, index)) return true;
  }
  for (const stem of rule.stems || []) {
    const index = words.findIndex(word => word.startsWith(stem));
    if (index !== -1 && !isNegated(words, index)) return true;
  }

  for (const phrase of rule.phrases || []) {
    const at = normalized.indexOf(phrase);
    if (at === -1) continue;
    // Locate the phrase's first word to reuse the same negation check.
    const wordIndex = normalized.slice(0, at).split(' ').filter(Boolean).length;
    if (!isNegated(words, wordIndex)) return true;
  }

  return false;
}

function applyRules(rules: Rule[], normalized: string, words: string[], allowed: readonly string[]): string[] {
  const matched: string[] = [];
  for (const rule of rules) {
    if (!allowed.includes(rule.tag)) continue; // guards against a renamed tag
    if (ruleMatches(rule, normalized, words) && !matched.includes(rule.tag)) {
      matched.push(rule.tag);
    }
  }
  return matched;
}

/** Tags implied by a video title. Empty arrays when nothing is recognised. */
export function autoTagFromTitle(title: string, ownThemes: readonly string[] = []): AutoTags {
  const normalized = normalize(title);
  const words = normalized.split(' ').filter(Boolean);

  // Only one intensity can apply; the first matching rule wins, ordered
  // high → low → medium so an explicit "intensywny" beats a vaguer word.
  const intensities = applyRules(INTENSITY_RULES, normalized, words, VALID_INTENSITIES);

  const equipment = withoutOverlaps(applyRules(EQUIPMENT_RULES, normalized, words, VALID_EQUIPMENT));
  const found = applyRules(TRAINING_TYPE_RULES, normalized, words, VALID_TRAINING_TYPES);
  // A treadmill is equipment; what you do on it is a run, unless it's a walk.
  if (equipment.includes('treadmill') && !found.includes('Walking') && !found.includes('Running')) found.push('Running');
  const trainingTypes = withImplied(found);
  return {
    equipment: withImpliedEquipment(equipment, trainingTypes),
    training_type: trainingTypes,
    body_parts: withHalves(applyRules(BODY_PART_RULES, normalized, words, VALID_BODY_PARTS)),
    intensity: intensities[0] || '',
    themes: themesFromTitle(title, ownThemes),
  };
}

/**
 * The themes a title names: built-in ones by their words, and a profile's own
 * ("Shrek") when the title has its name as whole words. Never negated: "no
 * christmas music" is still about Christmas.
 */
/**
 * Themes a YouTube channel's name says outright — "Video Game Run Club",
 * "Disney Fitness" — from whole phrases only: a single word in a channel's
 * name ("Zelda's Lounge") says too little about each of its videos.
 */
export function themesFromChannel(channel: string | null | undefined): string[] {
  const normalized = normalize(channel || '');
  if (!normalized) return [];
  const words = normalized.split(' ').filter(Boolean);
  const phraseRules = THEME_RULES.map(r => ({ tag: r.tag, phrases: r.phrases }));
  const found = applyRules(phraseRules, normalized, words, VALID_THEMES);
  // "Disney …", "Pixar …" as a channel is about films all the same.
  if (/^(disney|pixar|marvel)\b/.test(normalized) && !found.includes('movies')) found.push('movies');
  return found;
}

export function themesFromTitle(title: string, ownThemes: readonly string[] = []): string[] {
  // "X-mas", "X mas", "Xmass" are all Christmas: joined into one word first.
  const normalized = normalize((title || '').replace(/\bx[\s._-]*mass?\b/gi, 'xmas'));
  const words = normalized.split(' ').filter(Boolean);
  const found = applyRules(THEME_RULES, normalized, words, VALID_THEMES);
  const padded = ` ${normalized} `;
  for (const theme of ownThemes) {
    const name = normalize(theme);
    if (name && padded.includes(` ${name} `) && !found.includes(theme)) found.push(theme);
  }
  return found;
}

/**
 * "Mini guma" matches both the generic band stems and the mini-band phrase.
 * The specific tag is the right one, so the generic one goes.
 */
function withoutOverlaps(equipment: string[]): string[] {
  return equipment.includes('mini_bands') ? equipment.filter(item => item !== 'resistance_bands') : equipment;
}
