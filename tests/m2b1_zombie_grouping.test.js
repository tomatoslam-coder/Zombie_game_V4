/**
 * Zombicide V4 — M2B-1 Unit Test for `groupZombiesForRendering()`
 *
 * Verifies exact 5-to-1 standee grouping rules, colored base halos
 * (Gold = 5x Walker, Orange = 5x Runner, Purple = 5x Fatty, Red-Black = Abomination),
 * and strictly zero numeric count badges.
 */

import assert from 'node:assert/strict';
import { groupZombiesForRendering } from '../src/ui/MapRenderer.js';

function makeZombies(type, count, prefix = type) {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}_${i + 1}`,
    type,
    zone_id: 'test_zone',
  }));
}

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`[PASS] ${name}`);
}

test('4 walkers -> 0 big + 4 small (no numeric badges)', () => {
  const res = groupZombiesForRendering(makeZombies('walker', 4));
  const big = res.filter((x) => x.kind === 'big');
  const small = res.filter((x) => x.kind === 'small');
  console.log('  4 walkers output:', JSON.stringify(res.map((r) => ({ kind: r.kind, type: r.type, unitCount: r.unitCount, halo: r.haloColor, hasNumericBadge: r.hasNumericBadge }))));
  assert.equal(big.length, 0);
  assert.equal(small.length, 4);
  assert.ok(res.every((r) => r.hasNumericBadge === false));
});

test('5 walkers -> 1 big (gold halo) + 0 small (no numeric badges)', () => {
  const res = groupZombiesForRendering(makeZombies('walker', 5));
  const big = res.filter((x) => x.kind === 'big');
  const small = res.filter((x) => x.kind === 'small');
  console.log('  5 walkers output:', JSON.stringify(res));
  assert.equal(big.length, 1);
  assert.equal(small.length, 0);
  assert.equal(big[0].type, 'walker');
  assert.equal(big[0].unitCount, 5);
  assert.equal(big[0].haloColor, 'gold');
  assert.equal(big[0].memberIds.length, 5);
  assert.equal(big[0].hasNumericBadge, false);
});

test('7 walkers + 6 runners + 1 abomination -> 1 big W + 2 small W + 1 big R + 1 small R + 1 abomination', () => {
  const horde = [
    ...makeZombies('walker', 7, 'w'),
    ...makeZombies('runner', 6, 'r'),
    ...makeZombies('abomination', 1, 'a'),
  ];
  const res = groupZombiesForRendering(horde);
  const summary = res.map((r) => `${r.kind}:${r.type}:${r.haloColor ?? 'none'}:badge=${r.hasNumericBadge}`);
  console.log('  Mixed horde output:', JSON.stringify(summary));

  const bigWalkers = res.filter((x) => x.kind === 'big' && x.type === 'walker');
  const smallWalkers = res.filter((x) => x.kind === 'small' && x.type === 'walker');
  const bigRunners = res.filter((x) => x.kind === 'big' && x.type === 'runner');
  const smallRunners = res.filter((x) => x.kind === 'small' && x.type === 'runner');
  const aboms = res.filter((x) => x.kind === 'abomination' && x.type === 'abomination');

  assert.equal(bigWalkers.length, 1);
  assert.equal(bigWalkers[0].haloColor, 'gold');
  assert.equal(smallWalkers.length, 2);
  assert.equal(bigRunners.length, 1);
  assert.equal(bigRunners[0].haloColor, 'orange');
  assert.equal(smallRunners.length, 1);
  assert.equal(aboms.length, 1);
  assert.equal(aboms[0].haloColor, 'red-black');
  assert.equal(res.length, 6);
  assert.ok(res.every((r) => r.hasNumericBadge === false));
});

test('5 fatties -> 1 big fatty (purple halo) + 0 small', () => {
  const res = groupZombiesForRendering(makeZombies('fatty', 5));
  console.log('  5 fatties output:', JSON.stringify(res));
  assert.equal(res.length, 1);
  assert.equal(res[0].kind, 'big');
  assert.equal(res[0].type, 'fatty');
  assert.equal(res[0].haloColor, 'purple');
  assert.equal(res[0].hasNumericBadge, false);
});

console.log(`\nALL ${passed}/${passed} M2B-1 ZOMBIE GROUPING TESTS PASSED`);
