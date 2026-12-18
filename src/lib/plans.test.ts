import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FREE_LIMITS, PRO_PRICE } from './plans';

// The database trigger, the lifecycle emails and llms.txt can't import
// plans.ts, so these read their source and check the numbers still agree.

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

/** The last migration that defines the function is the one in force. */
function currentGateFunction(): string {
  const dir = 'supabase/migrations';
  const definition = /FUNCTION public\.enforce_pro_event_gates\(\)\s+RETURNS TRIGGER[\s\S]*?\nEND;/g;
  const all = readdirSync(resolve(process.cwd(), dir))
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .flatMap((f) => read(`${dir}/${f}`).match(definition) ?? []);
  expect(all.length).toBeGreaterThan(0);
  return all[all.length - 1];
}

describe('plan facts stay in step', () => {
  it('matches the free limits the database enforces', () => {
    const sql = currentGateFunction();
    expect(sql).toMatch(new RegExp(`v_route_count > ${FREE_LIMITS.routes}\\b`));
    expect(sql).toContain(`limited to ${FREE_LIMITS.routes} routes per event`);
    expect(sql).toMatch(new RegExp(`v_poi_count > ${FREE_LIMITS.markers}\\b`));
    expect(sql).toContain(`limited to ${FREE_LIMITS.markers} markers per event`);
    expect(sql).toContain(`requires Pro upgrade (${PRO_PRICE} per event)`);
  });

  it('matches the price and limits in the lifecycle emails', () => {
    const copy = read('supabase/functions/lifecycle-emails/copy.ts');
    expect(copy).toContain(`const FREE_ROUTES = ${FREE_LIMITS.routes};`);
    expect(copy).toContain(`const FREE_MARKERS = ${FREE_LIMITS.markers};`);
    // Two or more digits: $1 and $2 in the file are regex replacements.
    const prices = copy.match(/\$\d{2,}(\.\d+)?/g) ?? [];
    expect(prices.length).toBeGreaterThan(0);
    expect(new Set(prices)).toEqual(new Set([PRO_PRICE]));
  });

  it('matches the price and limits in llms.txt', () => {
    const txt = read('public/llms.txt');
    expect(txt).toContain(`up to ${FREE_LIMITS.routes} routes and ${FREE_LIMITS.markers} markers per event`);
    const prices = txt.match(/\$[1-9]\d*(\.\d+)?/g) ?? [];
    expect(prices.length).toBeGreaterThan(0);
    expect(new Set(prices)).toEqual(new Set([PRO_PRICE]));
  });
});
