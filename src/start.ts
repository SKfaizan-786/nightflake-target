import { Ledger, MemoryBalanceStore } from './billing/ledgerLock.js';
import { orderQueue } from './queue/jobQueue.js';
import { createInventoryServer } from './server.js';
import { WebhookClient } from './sync/webhookClient.js';

const rawUrl = process.env.ORDER_WEBHOOK_URL;
if (!rawUrl) throw new Error('ORDER_WEBHOOK_URL is required');
const webhookUrl = new URL(rawUrl);
if (webhookUrl.protocol !== 'http:' && webhookUrl.protocol !== 'https:') {
  throw new Error('ORDER_WEBHOOK_URL must use HTTP or HTTPS');
}
const port = Number(process.env.PORT ?? 3000);
if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Invalid PORT');

const server = createInventoryServer({
  queue: orderQueue,
  webhook: new WebhookClient(webhookUrl),
  ledger: new Ledger(new MemoryBalanceStore(new Map([['warehouse', 100_00]]))),
});
server.listen(port, '127.0.0.1', () => console.log(`Inventory service listening on port ${port}`));
