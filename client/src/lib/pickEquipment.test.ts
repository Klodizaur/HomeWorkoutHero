import { describe, expect, it } from 'vitest';
import { pickEquipment } from './equipment';

describe('pickEquipment', () => {
  it('"No equipment" clears other kit but keeps the mat', () => {
    expect(pickEquipment(['dumbbells', 'mat', 'chair'], ['dumbbells', 'mat', 'chair', 'no_equipment'])).toEqual(['mat', 'no_equipment']);
  });
  it('picking kit takes "No equipment" off, the mat never does', () => {
    expect(pickEquipment(['no_equipment', 'mat'], ['no_equipment', 'mat', 'dumbbells'])).toEqual(['mat', 'dumbbells']);
    expect(pickEquipment(['no_equipment'], ['no_equipment', 'mat'])).toEqual(['no_equipment', 'mat']);
  });
  it('taking things off just takes them off', () => {
    expect(pickEquipment(['no_equipment', 'mat'], ['mat'])).toEqual(['mat']);
  });
});

import { pickBodyParts } from './metadata';

describe('pickBodyParts', () => {
  it('arms brings upper body, legs and glutes lower body', () => {
    expect(pickBodyParts([], ['arms'])).toEqual(['arms', 'upper_body']);
    expect(pickBodyParts(['arms', 'upper_body'], ['arms', 'upper_body', 'glutes'])).toEqual(['arms', 'upper_body', 'glutes', 'lower_body']);
  });
  it('taking a part off leaves the half', () => {
    expect(pickBodyParts(['arms', 'upper_body'], ['upper_body'])).toEqual(['upper_body']);
  });
});
