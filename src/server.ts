import { Buffer } from 'node:buffer';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { TtlCache } from './cache/ttlCache.js';
import type { Ledger } from './billing/ledgerLock.js';
import type { JobQueue, OrderNotification } from './queue/jobQueue.js';
import type { WebhookClient } from './sync/webhookClient.js';

interface Dependencies {
  queue: JobQueue<OrderNotification>;
  webhook: Pick<WebhookClient, 'send'>;
  ledger: Ledger;
}

class RequestError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

function reply(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

async function readObject(request: IncomingMessage): Promise<Record<string, unknown>> {
  let bytes = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false }) as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > 8_192) {
      request.resume();
      throw new RequestError(413, 'Request body exceeds 8 KiB');
    }
    chunks.push(chunk);
  }
  let value: unknown;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, 'Expected a JSON object');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new RequestError(400, 'Expected a JSON object');
  }
  return value as Record<string, unknown>;
}

function isQuantity(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

export function createInventoryServer({ queue, webhook, ledger }: Dependencies) {
  const inventory = new Map<string, number>();
  const orders = new Map<string, OrderNotification>();
  const cache = new TtlCache<string, number>();

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const pathname = (request.url ?? '/').split('?', 1)[0];
    const method = request.method;
    const sku = pathname?.startsWith('/inventory/') ? pathname.slice('/inventory/'.length) : null;
    const account = /^\/billing\/([a-zA-Z0-9_-]{1,80})\/debits$/.exec(pathname ?? '')?.[1];

    if (method === 'GET' && pathname === '/health') {
      return reply(response, 200, { status: 'ok' });
    }
    if (method === 'PUT' && isId(sku)) {
      const { quantity } = await readObject(request);
      if (!isQuantity(quantity)) throw new RequestError(400, 'Invalid quantity');
      inventory.set(sku, quantity);
      cache.delete(sku);
      return reply(response, 200, { sku, quantity });
    }
    if (method === 'GET' && isId(sku)) {
      const quantity = cache.get(sku) ?? inventory.get(sku);
      if (quantity === undefined) throw new RequestError(404, 'Unknown SKU');
      cache.set(sku, quantity, 10_000);
      return reply(response, 200, { sku, quantity });
    }
    if (method === 'POST' && pathname === '/orders') {
      const { orderId, sku, quantity } = await readObject(request);
      if (!isId(orderId) || !isId(sku) || !isQuantity(quantity) || quantity === 0) {
        throw new RequestError(400, 'Expected orderId, sku, and a positive integer quantity');
      }
      const previous = orders.get(orderId);
      if (previous) {
        if (previous.sku !== sku || previous.quantity !== quantity) {
          throw new RequestError(409, 'Order ID already used with different details');
        }
        return reply(response, 200, { orderId });
      }
      const available = inventory.get(sku) ?? 0;
      if (available < quantity) throw new RequestError(409, 'Insufficient inventory');
      const payload = { orderId, sku, quantity };
      if (!queue.enqueue({ id: orderId, payload })) throw new RequestError(409, 'Order already queued');
      inventory.set(sku, available - quantity);
      cache.delete(sku);
      orders.set(orderId, payload);
      return reply(response, 202, { orderId });
    }
    if (method === 'POST' && pathname === '/sync') {
      const job = queue.claim();
      if (!job) return reply(response, 200, { synced: false });
      try {
        await webhook.send(job.payload);
      } catch {
        queue.retry(job.id);
        throw new RequestError(502, 'Webhook delivery failed; order requeued');
      }
      queue.acknowledge(job.id);
      return reply(response, 200, { synced: true, orderId: job.id });
    }
    if (method === 'POST' && account) {
      const { cents } = await readObject(request);
      if (!isQuantity(cents) || cents === 0) throw new RequestError(400, 'Invalid debit amount');
      const accepted = await ledger.debit(account, cents);
      return reply(response, accepted ? 200 : 409, { accepted });
    }
    throw new RequestError(404, 'Route not found');
  }

  return createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      if (error instanceof RequestError) return reply(response, error.status, { error: error.message });
      console.error('Unhandled request error', error);
      if (!response.headersSent) reply(response, 500, { error: 'Internal server error' });
      else response.destroy();
    });
  });
}
