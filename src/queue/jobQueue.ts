export interface Job<T> {
  readonly id: string;
  readonly payload: T;
}

export interface OrderNotification {
  orderId: string;
  sku: string;
  quantity: number;
}

/** Process-local FIFO; claimed IDs stay reserved until acknowledged or retried. */
export class JobQueue<T> {
  private readonly pending = new Map<string, Job<T>>();
  private readonly inFlight = new Map<string, Job<T>>();

  get size(): number {
    return this.pending.size;
  }

  enqueue(job: Job<T>): boolean {
    if (this.pending.has(job.id) || this.inFlight.has(job.id)) return false;
    this.pending.set(job.id, job);
    return true;
  }

  claim(): Job<T> | undefined {
    const job = this.pending.values().next().value;
    if (!job) return undefined;
    this.pending.delete(job.id);
    this.inFlight.set(job.id, job);
    return job;
  }

  acknowledge(id: string): boolean {
    return this.inFlight.delete(id);
  }

  retry(id: string): boolean {
    const job = this.inFlight.get(id);
    if (!job) return false;
    this.inFlight.delete(id);
    this.pending.set(id, job);
    return true;
  }
}

export const orderQueue = new JobQueue<OrderNotification>();
