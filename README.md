<div align="center">
  <img src="./assets/logo.jpg" alt="OpenWA-SMS Logo" width="80" height="80" />
  <h1>OpenWA-SMS</h1>
  <p>
    <strong>Self-hosted, open-source WhatsApp Custom SMS API &amp; React Console.</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/license-MIT-16a34a?style=flat-square" alt="MIT License" />
    <img src="https://img.shields.io/badge/React-19-0f172a?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
    <img src="https://img.shields.io/badge/TypeScript-Ready-0f172a?style=flat-square&logo=typescript&logoColor=3178C6" alt="TypeScript" />
    <img src="https://img.shields.io/badge/Node.js-20+-0f172a?style=flat-square&logo=node.js&logoColor=22c55e" alt="Node.js" />
  </p>
</div>

> [!WARNING]
> **Baileys** uses the unofficial WhatsApp Web protocol — use a **dedicated secondary number** to avoid bans. For production, switch to `WHATSAPP_PROVIDER=meta` (Official Meta Cloud API). Never expose `wa_live_...` keys in frontend apps or APKs.

---

## Features

- **Custom SMS & Bulk API** — send arbitrary text, templated messages with `{{variables}}`, or bulk broadcasts up to 50 recipients
- **8-Digit Pairing Auth** — link one or more WhatsApp sender numbers directly in the dashboard (no QR scan)
- **Isolated App Endpoints** — per-app `/api/v1/apps/<slug>/send` routes with multiple revocable SHA-256 API keys
- **Anti-Ban Queue & Rotation** — sequential jittered delivery, hourly/daily warm-up caps, spin-tax, and automatic sender failover
- **Live Message Designer** — custom wrapper templates with real-time WhatsApp bubble preview
- **Built-in API Docs** — copyable snippets for cURL, JavaScript, Node.js & Python
- **Dual Provider** — Baileys (free/self-hosted) or Official Meta Cloud API

---

## Quick Start

Requires **Node.js 20+** and **`pnpm`** (or **`npm`**).

```bash
pnpm install
cp .env.example .env
pnpm build && pnpm start
```

Open **`http://localhost:3000`**, link a sender in **Numbers**, create an app in **Apps**, and test in **Test**.

---

## API Usage

Pass your app key in `x-api-key: wa_live_...` (or `Authorization: Bearer ...`).

```bash
# Send Custom SMS
curl -X POST "http://localhost:3000/api/v1/apps/my-app/send" \
  -H "Content-Type: application/json" \
  -H "x-api-key: wa_live_YOUR_KEY" \
  -d '{"phone": "919876543210", "message": "Your order #1042 has shipped!"}'

# Send Bulk SMS
curl -X POST "http://localhost:3000/api/v1/apps/my-app/send-bulk" \
  -H "Content-Type: application/json" \
  -H "x-api-key: wa_live_YOUR_KEY" \
  -d '{"phones": ["919876543210", "919812345678"], "message": "Flash sale starts now!"}'
```

You can also use `POST /api/v1/send` or `POST /api/v1/send-bulk` to auto-detect the app from `x-api-key`. Full **JavaScript**, **Node.js**, and **Python** examples are built into the dashboard's **Docs** tab.

---

## Deploy

- **Docker / Compose:** `docker compose up -d --build`
- **Render:** `render.yaml` included (`pnpm install && pnpm build` → `pnpm start`). Set `ADMIN_PASSWORD` and attach a Persistent Disk for `auth_info/` & `data/`.
- **Meta Cloud API:** Set `WHATSAPP_PROVIDER=meta`, `WHATSAPP_PHONE_NUMBER_ID`, and `WHATSAPP_ACCESS_TOKEN` in `.env`.

---

## License

[MIT](./LICENSE)
