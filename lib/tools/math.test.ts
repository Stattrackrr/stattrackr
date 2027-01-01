import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  arbStakes,
  bonusFlip,
  breakEvenStakes,
  evFraction,
  middleExpected,
  middleStakes,
  middleWindow,
  saneEv,
  saneTwoWay,
  sharpFairProbs,
} from './math';

describe('tools math', () => {
  it('detects a simple arb and splits stakes', () => {
    const s = arbStakes(2.2, 2.2, 100);
    assert.ok(s);
    assert.ok(s!.roi > 0.09);
    assert.equal(s!.stakeA + s!.stakeB, 100);
  });

  it('rejects non-arb prices', () => {
    assert.equal(arbStakes(1.9, 1.9, 100), null);
  });

  it('break-even split puts the whole arb margin on one side', () => {
    const s = breakEvenStakes(2.5, 1.8, 500)!;
    assert.equal(s.evenStake, 277.78);
    assert.equal(s.upsideStake, 222.22);
    assert.ok(s.evenProfit >= 0 && s.evenProfit < 0.02);
    assert.equal(s.upsideProfit, 55.55);
    // On average it pays the same as the equalised arb.
    const arb = arbStakes(2.5, 1.8, 500)!;
    assert.ok(Math.abs(s.upsideChance * s.upsideRoi - arb.roi) < 1e-3);
  });

  it('break-even side never loses after cent rounding, at any stake', () => {
    for (const stake of [10, 37.5, 500, 999.99, 12345]) {
      for (const [a, b] of [[2.08, 2.08], [3.4, 1.47], [1.47, 3.4], [15, 1.1]]) {
        const s = breakEvenStakes(a!, b!, stake)!;
        assert.ok(s, `${a}/${b} at ${stake}`);
        assert.ok(s.evenProfit >= 0);
        assert.ok(Math.abs(s.upsideStake + s.evenStake - stake) < 1e-6);
      }
    }
  });

  it('break-even split needs a real arb and a real stake', () => {
    assert.equal(breakEvenStakes(1.9, 1.9, 500), null);
    assert.equal(breakEvenStakes(2, 2, 500), null);
    assert.equal(breakEvenStakes(2.2, 2.2, 0), null);
    assert.equal(breakEvenStakes(2.2, 2.2, NaN), null);
  });

  it('break-even win % times win chance ranks the same as the arb margin', () => {
    // Upside on the shorter price: chance is never under 50%.
    const pairs = [[1.8, 2.5], [2.08, 2.08], [1.1, 15], [1.5, 3.2]] as const;
    for (const [short, long] of pairs) {
      const s = breakEvenStakes(short, long, 100000)!;
      assert.ok(s.upsideChance >= 0.5);
      assert.ok(Math.abs(s.upsideChance * s.upsideRoi - arbStakes(short, long, 100000)!.roi) < 1e-5);
    }
  });

  it('bonus flip locks cash correctly', () => {
    // B=100, o1=2.0, o2=2.0 → H=50, cash=50
    const f = bonusFlip(100, 2, 2);
    assert.ok(f);
    assert.equal(f!.hedge, 50);
    assert.equal(f!.cashOut, 50);
    assert.equal(f!.retention, 0.5);
  });

  it('EV is fair * odds - 1', () => {
    assert.ok(Math.abs((evFraction(2.1, 0.5) ?? 0) - 0.05) < 1e-9);
  });

  it('rejects flipped-side EV (fair 1.02 with soft 19)', () => {
    const p = 1 / 1.02;
    const edge = evFraction(19, p)!;
    assert.ok(edge > 10);
    assert.equal(saneEv(19, p, edge), false);
    assert.equal(saneEv(2.1, 0.5, 0.05), true);
  });

  it('middle window needs over line below under line', () => {
    assert.deepEqual(middleWindow(224.5, 226.5), { low: 224.5, high: 226.5 });
    assert.equal(middleWindow(226.5, 224.5), null);
  });

  it('middle stakes show risk vs both-win collect on $100', () => {
    const s = middleStakes(1.9, 1.9, 100);
    assert.ok(s);
    assert.equal(s!.stakeA, 50);
    assert.equal(s!.stakeB, 50);
    assert.equal(s!.riskLoss, 5);
    assert.equal(s!.middleCollect, 90);
  });

  it('wider middle outranks tight low-risk when expected is used', () => {
    const tight = middleExpected(1, 2, 95)!;
    const wide = middleExpected(3, 12, 75)!;
    assert.ok(wide.expected > tight.expected);
    assert.ok(wide.hitProb > tight.hitProb);
  });

  it('sharp fair averages de-vigged pairs', () => {
    const fair = sharpFairProbs([
      [1.9, 1.9],
      [1.91, 1.91],
    ]);
    assert.ok(fair);
    assert.ok(Math.abs(fair![0] - 0.5) < 0.02);
  });

  it('saneTwoWay guards mismatched books', () => {
    assert.equal(saneTwoWay(5, 5), false); // inv = 0.4
    assert.equal(saneTwoWay(2.05, 1.95), true);
  });
});
