import { beforeEach, describe, expect, it } from 'vitest';
import { Ledger, MemoryBalanceStore } from '../src/billing/ledgerLock.js';

describe('Ledger', () => {
  let ledger: Ledger;

  beforeEach(() => {
    ledger = new Ledger(new MemoryBalanceStore(new Map([['warehouse', 100], ['retail', 200]])));
  });

  it('debits an account in integer cents', async () => {
    await expect(ledger.debit('warehouse', 30)).resolves.toBe(true);
    await expect(ledger.balance('warehouse')).resolves.toBe(70);
  });

  it('allows a debit equal to the balance', async () => {
    await expect(ledger.debit('warehouse', 100)).resolves.toBe(true);
    await expect(ledger.balance('warehouse')).resolves.toBe(0);
  });

  it('does not overdraw on a single debit', async () => {
    await expect(ledger.debit('warehouse', 101)).resolves.toBe(false);
    await expect(ledger.balance('warehouse')).resolves.toBe(100);
  });

  it('treats unknown accounts as having no funds', async () => {
    await expect(ledger.balance('unknown')).resolves.toBe(0);
    await expect(ledger.debit('unknown', 1)).resolves.toBe(false);
  });

  it('rejects non-positive or non-integer amounts', async () => {
    for (const cents of [0, -5, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(ledger.debit('warehouse', cents)).rejects.toThrow(RangeError);
    }
    await expect(ledger.balance('warehouse')).resolves.toBe(100);
  });

  it('handles concurrent debits against different accounts independently', async () => {
    await expect(Promise.all([
      ledger.debit('warehouse', 60),
      ledger.debit('retail', 60),
    ])).resolves.toEqual([true, true]);
    await expect(ledger.balance('warehouse')).resolves.toBe(40);
    await expect(ledger.balance('retail')).resolves.toBe(140);
  });

  it('accepts only one concurrent debit when funds cover only one', async () => {
    const results = await Promise.all([
      ledger.debit('warehouse', 60),
      ledger.debit('warehouse', 60),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    await expect(ledger.balance('warehouse')).resolves.toBe(40);
  });
});
