# Sensor Dashboard

Next.js analytics dashboard for the
([sensor-data-pipeline](https://github.com/Maaadhavq/sensor-data-pipeline)).
Live sensor cards (poll every 10s) + hourly trend charts (poll every 60s)
built from `GET /insights/summary` and `GET /insights/hourly`.

## How it talks to the API

The browser never calls the EC2 API directly: Vercel pages are https and
the API is http, so direct calls would be blocked as mixed content. The
client fetches `/api/*`, which Next.js rewrites server-side to the real
API (see `next.config.mjs`). This also sidesteps CORS entirely.

| Environment | `API_PROXY_TARGET` |
|-------------|--------------------|
| local dev   | (unset) → `http://localhost:8001` |
| Vercel      | `http://<ec2-ip>:8001` |

## Run locally

```bash
npm install
npm run dev          # http://localhost:3000
```

Expects the pipeline API on port 8001. To have chart history locally, run
the pipeline repo's seeder first: `python -m scripts.seed_demo_data`.

## Deploy to Vercel

1. Push this repo to GitHub.
2. vercel.com → Add New Project → import `sensor-dashboard` (defaults are fine).
3. Project Settings → Environment Variables → add
   `API_PROXY_TARGET = http://<ec2-ip>:8001`.
4. Deploy. The deployment URL is your live dashboard.
