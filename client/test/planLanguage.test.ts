import { describe, expect, it } from 'vitest';
import { appLangCode, inLanguageFirst } from '../src/lib/planLanguage';

const plans = [
  { slug: 'pl-new', languages: ['pl'] },
  { slug: 'none' },
  { slug: 'en-old', languages: ['en'] },
  { slug: 'both', languages: ['pl', 'en'] },
  { slug: 'pl-old', languages: ['pl'] },
];

describe('free plans in the app language first', () => {
  it('puts English plans first in an English app, keeping the feed order', () => {
    expect(inLanguageFirst(plans, 'en').map(p => p.slug)).toEqual(['en-old', 'both', 'none', 'pl-new', 'pl-old']);
  });
  it('puts Polish plans first in a Polish app', () => {
    expect(inLanguageFirst(plans, 'pl').map(p => p.slug)).toEqual(['pl-new', 'both', 'pl-old', 'none', 'en-old']);
  });
  it('reads the app language as pl or en', () => {
    expect(appLangCode('pl-PL')).toBe('pl');
    expect(appLangCode('en-US')).toBe('en');
    expect(appLangCode(undefined)).toBe('en');
  });
});
