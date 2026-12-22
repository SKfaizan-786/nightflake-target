export interface BalanceStore {
  read(accountId: string): Promise<number>;
  write(accountId: string, cents: number): Promise<void>;
}

export class MemoryBalanceStore implements BalanceStore {
  constructor(private readonly balances = new Map<string, number>()) {}

  async read(accountId: string): Promise<number> {
    return this.balances.get(accountId) ?? 0;
  }

  async write(accountId: string, cents: number): Promise<void> {
    this.balances.set(accountId, cents);
  }
}

export class Ledger {
  constructor(private readonly store: BalanceStore) {}

  balance(accountId: string): Promise<number> {
    return this.store.read(accountId);
  }

  async debit(accountId: string, cents: number): Promise<boolean> {
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      throw new RangeError('Debit must be a positive integer number of cents');
    }

    const balance = await this.store.read(accountId);
    if (balance < cents) return false;
    await this.store.write(accountId, balance - cents);
    return true;
  }
}
