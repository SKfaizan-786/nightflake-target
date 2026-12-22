import { describe, expect, it } from 'vitest';
import { JobQueue, orderQueue } from '../src/queue/jobQueue.js';

const first = { id: 'first', payload: 'first payload' };
const second = { id: 'second', payload: 'second payload' };

describe('JobQueue', () => {
  it('starts the default order queue empty', () => {
    expect(orderQueue.size).toBe(0);
  });

  it('publishes a notification through the shared queue', () => {
    const job = {
      id: 'order-42',
      payload: { orderId: 'order-42', sku: 'widget', quantity: 2 },
    };
    expect(orderQueue.enqueue(job)).toBe(true);
    expect(orderQueue.size).toBe(1);
  });

  it('claims pending jobs in insertion order', () => {
    const queue = new JobQueue<string>();
    queue.enqueue(first);
    queue.enqueue(second);
    expect(queue.claim()).toEqual(first);
    expect(queue.claim()).toEqual(second);
    expect(queue.claim()).toBeUndefined();
  });

  it('rejects duplicate pending and in-flight IDs', () => {
    const queue = new JobQueue<string>();
    expect(queue.enqueue(first)).toBe(true);
    expect(queue.enqueue(first)).toBe(false);
    queue.claim();
    expect(queue.enqueue(first)).toBe(false);
  });

  it('releases an ID once its claimed job is acknowledged', () => {
    const queue = new JobQueue<string>();
    queue.enqueue(first);
    expect(queue.acknowledge(first.id)).toBe(false);
    queue.claim();
    expect(queue.acknowledge(first.id)).toBe(true);
    expect(queue.enqueue(first)).toBe(true);
  });

  it('retries a claimed job at the back of the queue', () => {
    const queue = new JobQueue<string>();
    queue.enqueue(first);
    queue.enqueue(second);
    queue.claim();
    expect(queue.retry(first.id)).toBe(true);
    expect(queue.retry(first.id)).toBe(false);
    expect(queue.claim()).toEqual(second);
    expect(queue.claim()).toEqual(first);
  });
});
