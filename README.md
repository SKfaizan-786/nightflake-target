# Inventory & order sync

A small Node.js 22+ / TypeScript service that reserves stock, queues order notifications, and sends them over HTTP. All state is in memory and resets on restart. The service binds to loopback and has no authentication; it is a testing fixture, not a production deployment template.

> **NightFlake Target Fixture:** This repository is the target fixture for [NightFlake](https://github.com/SKfaizan-786/nightflake).
> - **Overnight Auto-Promoted PR #2:** [SKfaizan-786/nightflake-target#2](https://github.com/SKfaizan-786/nightflake-target/pull/2)
> - **Live Morning Report:** [skfaizan-786.github.io/nightflake/report/](https://skfaizan-786.github.io/nightflake/report/)

## Run locally

```sh
npm ci
npm run typecheck
npm run build
ORDER_WEBHOOK_URL=http://127.0.0.1:4000/orders npm start
```

In PowerShell, set `$env:ORDER_WEBHOOK_URL = 'http://127.0.0.1:4000/orders'` before `npm start`. `PORT` defaults to `3000`. The webhook must accept JSON order notifications and return a 2xx status to acknowledge delivery.

| Endpoint | Behavior |
| --- | --- |
| `GET /health` | Reports process health. |
| `PUT /inventory/:sku` | Sets the available stock using `{ "quantity": 7 }`. |
| `GET /inventory/:sku` | Reads available stock through the TTL cache. |
| `POST /orders` | Accepts `{ "orderId": "order-42", "sku": "widget", "quantity": 2 }`, reserves stock, and queues a notification. Identical replays do not reserve stock twice. |
| `POST /sync` | Attempts one pending delivery. On failure, returns `502` and requeues the order. The webhook receives the order ID as its `Idempotency-Key`. |
| `POST /billing/:account/debits` | Attempts a debit with `{ "cents": 60 }`. The local `warehouse` account starts with 10,000 cents. |

## Tests and known failure modes

```sh
npm test
npm run test:shuffle
npm run test:shuffle -- --sequence.seed=1 # Reproduces the queue failure
```

There are 25 tests across four suites. The following failures are intentional; retries are not enabled to hide them:

| Suite | What can fail |
| --- | --- |
| TTL cache | A real `setTimeout` follow-up races a `Date.now()` deadline. Injected arrival jitter puts roughly 15% of observations at or beyond expiry before scheduler overhead. CPU load and timer granularity can change the rate. |
| Job queue | One test leaves an order in the shared module singleton. The empty-queue assertion fails if shuffle runs the producer first. |
| Webhook client | A test starts delivery but inspects its callback before awaiting completion. A slower transport timer can lose the race to the assertion. The test drains the promise afterward. |
| Billing ledger | **Production-code defect.** Concurrent debits can read the same balance and both succeed even when funds cover only one. The regression test fails deterministically. Escalate to a human for a fix that makes the balance check and write atomic; do not treat it as a flaky test or relax the assertion. |

The build and typecheck should pass, but the full test run and CI intentionally exit nonzero while the billing defect remains.

## CI and SonarQube Cloud

GitHub Actions installs from the npm lockfile, typechecks, builds, and runs Vitest with coverage. Pushes to `main` and same-repository pull requests (including drafts) upload `coverage/lcov.info` for SonarQube Cloud even when Vitest assertions fail. The test job still reports the failure. Fork pull requests run verification without the Sonar job.

Configure repository variables `SONAR_ORGANIZATION` and `SONAR_PROJECT_KEY` and the `SONAR_TOKEN` secret. `SONAR_HOST_URL` is optional and defaults to `https://sonarcloud.io`. After submitting PR analysis, the workflow posts `NightFlake / Sonar task` on the analyzed PR head commit. That status links to the Compute Engine task; it does not mean the quality gate passed.
