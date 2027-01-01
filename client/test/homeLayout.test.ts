import { describe, expect, it } from 'vitest';
import { DEFAULT_HOME_LAYOUT, normalizeHomeLayout } from '../src/lib/homeLayout';

describe("Home's layout", () => {
  it("puts today's workout first, whatever was saved", () => {
    const { order } = normalizeHomeLayout({ order: ['upcoming', 'recent', 'today', 'collection'], hidden: [] });
    expect(order.slice(0, 4)).toEqual(['today', 'upcoming', 'recent', 'collection']);
    expect(new Set(order).size).toBe(DEFAULT_HOME_LAYOUT.order.length);
  });

  it("keeps today's workout switched off when it was", () => {
    const { order, hidden } = normalizeHomeLayout({ order: ['upcoming', 'today'], hidden: ['today'] });
    expect(order[0]).toBe('today');
    expect(hidden).toContain('today');
  });

  it('leaves today alone in a layout that never had it', () => {
    const { order, hidden } = normalizeHomeLayout({ order: ['recent'], hidden: [] });
    expect(order.slice(0, 2)).toEqual(['today', 'recent']);
    expect(hidden).not.toContain('today');
  });
});
