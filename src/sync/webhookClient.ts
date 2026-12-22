import type { OrderNotification } from '../queue/jobQueue.js';

export class WebhookResponseError extends Error {
  constructor(readonly status: number) {
    super(`Order webhook returned HTTP ${status}`);
    this.name = 'WebhookResponseError';
  }
}

export class WebhookClient {
  constructor(
    private readonly url: URL,
    private readonly request: typeof fetch = fetch,
    private readonly timeoutMs = 5_000,
  ) {}

  async send(order: OrderNotification): Promise<void> {
    const response = await this.request(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': order.orderId,
      },
      body: JSON.stringify(order),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'error',
    });
    await response.body?.cancel();
    if (!response.ok) throw new WebhookResponseError(response.status);
  }
}
