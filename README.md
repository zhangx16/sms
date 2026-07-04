# Provider Order Lab

[中文说明](README.zh-CN.md)

Provider Order Lab is a small Node.js learning app for country-based product pricing,
one-time access cards, mock supplier orders, and optional GrizzlySMS `handler_api`
integration.

The project is designed to run safely in mock mode by default. Real provider keys,
admin tokens, and runtime order data stay in local ignored files.

## Features

- Country and product catalog management
- Per-country cost, sell price, lead time, failure rate, and provider country code
- One-time access card creation, bulk generation, export, and lifecycle tracking
- Public card entry page for users
- Admin page for catalog, card, order, provider, and worker operations
- Mock supplier mode for local demos
- Optional GrizzlySMS mode for real upstream order allocation and polling
- Polling worker for order status, timeout cancellation, refund state, and sync logs
- Resettable demo data seeded from `data/initial-store.json`

## Requirements

- Node.js 18 or newer
- npm

No third-party npm dependencies are required.

## Quick Start

```bash
git clone <your-repo-url>
cd provider-order-lab
cp .env.example .env
npm start
```

Default local URLs:

- Public page: `http://127.0.0.1:32080/`
- Admin page: `http://127.0.0.1:32080/admin`

The admin password is the `ADMIN_TOKEN` value in your local `.env` file.

## Configuration

Copy `.env.example` to `.env` before running locally.

Important variables:

- `HOST`: bind address. Use `127.0.0.1` behind nginx, or `0.0.0.0` for direct LAN/server access.
- `PORT`: HTTP port, default `32080`.
- `ADMIN_TOKEN`: admin page token. Change this before exposing the app.
- `POLL_INTERVAL_MS`: background order sync interval.
- `PROVIDER_MODE`: `mock` or `grizzly`.
- `GRIZZLY_BASE_URL`: GrizzlySMS handler API URL.
- `GRIZZLY_API_KEY`: your GrizzlySMS API key. Keep it only in `.env`.
- `GRIZZLY_SERVICE_CODE`: service code, for example `acz`.
- `GRIZZLY_COUNTRY_CODE`: fallback provider country code. Country settings can override it.
- `GRIZZLY_PRICE_CEILING`: max accepted upstream route price.
- `GRIZZLY_ORDER_TIMEOUT_SEC`: local timeout before an activation is cancelled/refunded.
- `GRIZZLY_CANCEL_STATUS`: provider status used to cancel an activation.
- `GRIZZLY_FINISH_STATUS`: provider status used to finish an activation after a code is received.

## Data Files

- `data/initial-store.json` is the committed demo seed.
- `data/store.json` is generated at runtime and ignored by git.
- `.env` is ignored by git because it can contain real admin tokens and provider API keys.

If you need a clean demo state, use the admin reset action or remove `data/store.json`
while the app is stopped.

## GrizzlySMS Mode

Set these values in `.env`:

```env
PROVIDER_MODE=grizzly
GRIZZLY_API_KEY=your-real-api-key
GRIZZLY_SERVICE_CODE=acz
GRIZZLY_COUNTRY_CODE=151
```

When Grizzly mode is enabled, the app allocates numbers through `getNumber`, polls
status through `getStatus`, and calls `setStatus` when cancelling or finishing an
activation.

The admin page includes provider tools for:

- Balance checks
- Service and country list checks
- Active activation checks
- `getStatus`, `getStatusV2`, and `setStatus` tests
- `getPrices`, `getPricesV2`, and `getPricesV3` tests
- Manual sync runs and recent sync logs

## Development Checks

```bash
npm run check
```

This runs Node syntax checks over the server, library files, and browser scripts.

## Deployment

The `deploy/` directory contains reusable `systemd` and nginx templates.

Typical production layout:

- App directory: `/opt/provider-order-lab`
- Environment file: `/etc/provider-order-lab/provider-order-lab.env`
- Reverse proxy: nginx to `http://127.0.0.1:32080`

Keep real domain-specific nginx files, TLS certificate paths, `.env`, and runtime data
outside git.

## Security Notes

- Do not commit `.env`.
- Do not commit `data/store.json`.
- Rotate `ADMIN_TOKEN` and `GRIZZLY_API_KEY` if they were ever exposed.
- Treat real phone numbers, verification codes, access cards, and order history as
  sensitive runtime data.

## License

No open-source license has been selected yet. Add a license before publishing this as
a public reusable project.
