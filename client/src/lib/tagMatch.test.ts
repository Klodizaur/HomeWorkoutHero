import { describe, expect, it } from 'vitest';
import { matchTags } from './tagMatch';

const equipment = [{ value: 'yoga_block', label: 'Kostka do jogi' }, { value: 'mat', label: 'Mata' }, { value: 'dumbbells', label: 'Hantle' }];
const types = [{ value: 'Yoga', label: 'Joga' }, { value: 'Body & Mind', label: 'Ciało i umysł' }, { value: 'Pilates', label: 'Pilates' }];

describe('matchTags', () => {
  it('finds by shown or stored name, in either language', () => {
    expect(matchTags('yoga', equipment).map(t => t.value)).toEqual(['yoga_block']);
    expect(matchTags('joga', types).map(t => t.value)).toEqual(['Yoga']);
    expect(matchTags('yoga', types).map(t => t.value)).toEqual(['Yoga']);
    expect(matchTags('cialo', types).map(t => t.value)).toEqual(['Body & Mind']);
  });
  it('puts the best match first and finds nothing for nothing', () => {
    expect(matchTags('m', [...equipment, { value: 'medicine_ball', label: 'Piłka lekarska' }])[0].value).toBe('mat');
    expect(matchTags('', equipment)).toEqual([]);
    expect(matchTags('rower', equipment)).toEqual([]);
  });
});
