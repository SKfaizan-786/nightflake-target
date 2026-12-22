import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { Ledger, MemoryBalanceStore } from '../src/billing/ledgerLock.js';
import { JobQueue } from '../src/queue/jobQueue.js';
import { createInventoryServer } from '../src/server.js';
import { WebhookClient, WebhookResponseError } from '../src/sync/webhookClient.js';

const endpoint = new URL('https://receiver.example/orders');
const order = { orderId: 'order-42', sku: 'widget', quantity: 2 };

async function listen(server: Server): Promise<URL> {
  const listening = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await listening;
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  return new URL(`http://127.0.0.1:${address.port}`);
}

function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
}

describe('WebhookClient', () => {
  it('posts the order as JSON with a stable idempotency key', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));
    await new WebhookClient(endpoint, request).send(order);
    expect(request).toHaveBeenCalledExactlyOnceWith(endpoint, expect.objectContaining({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': order.orderId },
      body: JSON.stringify(order),
    }));
  });

  it('reports unsuccessful HTTP responses to the caller', async () => {
    const request = vi.fn<typeof fetch>().mockResolvedValue(new Response('unavailable', { status: 503 }));
    await expect(new WebhookClient(endpoint, request).send(order)).rejects.toThrow(WebhookResponseError);
  });

  it('preserves a transport rejection', async () => {
    const error = new TypeError('connection refused');
    const request = vi.fn<typeof fetch>().mockRejectedValue(error);
    await expect(new WebhookClient(endpoint, request).send(order)).rejects.toBe(error);
  });

  it('aborts delivery when the transport exceeds its deadline', async () => {
    const request = vi.fn<typeof fetch>((_url, options) => new Promise((_resolve, reject) => {
      const signal = options?.signal;
      if (!signal) return reject(new Error('Missing timeout signal'));
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }));
    await expect(new WebhookClient(endpoint, request, 15).send(order)).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });

  it('requeues a failed delivery and syncs a reserved order once over HTTP', async () => {
    const deliveries: unknown[] = [];
    const keys: unknown[] = [];
    const receiver = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        deliveries.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        keys.push(request.headers['idempotency-key']);
        response.writeHead(deliveries.length === 1 ? 503 : 204).end();
      });
    });
    const receiverUrl = await listen(receiver);
    const service = createInventoryServer({
      queue: new JobQueue(),
      webhook: new WebhookClient(receiverUrl),
      ledger: new Ledger(new MemoryBalanceStore()),
    });
    try {
      const base = await listen(service);
      const call = (path: string, method = 'GET', data?: unknown) => fetch(new URL(path, base), {
        method,
        ...(data === undefined ? {} : {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(data),
        }),
      });
      await expect((await call('/inventory/widget', 'PUT', { quantity: 7 })).json()).resolves.toEqual({
        sku: 'widget', quantity: 7,
      });
      await (await call('/inventory/widget')).json(); // Prime the cache before reserving stock.
      const accepted = await call('/orders', 'POST', order);
      expect(accepted.status).toBe(202);
      await accepted.json();
      const duplicate = await call('/orders', 'POST', order);
      expect(duplicate.status).toBe(200);
      await duplicate.json();
      await expect((await call('/inventory/widget')).json()).resolves.toEqual({ sku: 'widget', quantity: 5 });
      const failed = await call('/sync', 'POST');
      expect(failed.status).toBe(502);
      await failed.json();
      await expect((await call('/sync', 'POST')).json()).resolves.toEqual({ synced: true, orderId: order.orderId });
      await expect((await call('/sync', 'POST')).json()).resolves.toEqual({ synced: false });
      expect(deliveries).toEqual([order, order]);
      expect(keys).toEqual([order.orderId, order.orderId]);
    } finally {
      await Promise.all([close(service), close(receiver)]);
    }
  });

  it('reports delivery by the next dispatch tick', async () => {
    const delivered = vi.fn();
    const request = vi.fn<typeof fetch>(async () => {
      await sleep(5 + Math.floor(Math.random() * 40));
      return new Response(null, { status: 204 });
    });
    const delivery = new WebhookClient(endpoint, request).send(order).then(delivered);
    try {
      await sleep(35);
      expect(delivered).toHaveBeenCalledOnce();
    } finally {
      await delivery; // Drain the work without synchronizing the earlier assertion.
    }
  });
});
