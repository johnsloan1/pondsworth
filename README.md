# Pondsworth School for Real Cats

Study game for Kate. Live at https://study.pondsworth.com

- `public/` — the game (single `index.html` plus art in `img/`)
- `src/worker.js` — Cloudflare Worker: Boss sign-in, saves (KV `SAVES`), AI lesson reading
- Secrets set in Cloudflare (never in this repo): `ANTHROPIC_API_KEY`, `BOSS_PASSWORD`

Pushing to `main` deploys automatically.
