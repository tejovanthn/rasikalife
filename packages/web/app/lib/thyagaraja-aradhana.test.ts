import { describe, expect, it } from 'vitest';
import { STATIC_SITEMAP_PAGES } from './sitemap-static';
import { ARADHANA, PANCHARATNA } from './thyagaraja-aradhana';

describe('thyagaraja aradhana page', () => {
  it('lists the five kritis in the order they are sung', () => {
    expect(PANCHARATNA.map(k => k.raga)).toEqual(['Nata', 'Gaula', 'Arabhi', 'Varali', 'Sri']);
  });

  it('has a date label that matches the date', () => {
    const label = new Intl.DateTimeFormat('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(ARADHANA.date));
    expect(label.replace(/,/g, '')).toBe(ARADHANA.dateLabel.replace(/,/g, ''));
  });

  it('is in the sitemap', () => {
    expect(STATIC_SITEMAP_PAGES.map(p => p.path)).toContain('/thyagaraja-aradhana');
  });
});
