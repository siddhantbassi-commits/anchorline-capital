# Environment variables

Names only. Values live in `.env.local` (never committed), Vercel (production) and GitHub Actions secrets.

| Name | Purpose | Secret | Default |
|---|---|---|---|
| `DATABASE_URL` | Supabase Postgres (pooler). All tables live in the `anchor` schema. | yes | none (production refuses to run without it) |
| `GEMINI_API_KEY` | Reads news and committee emails into structured data. | yes | none |
| `ALPACA_KEY_ID`, `ALPACA_SECRET_KEY` | Alpaca **paper** account key pair. | yes | none |
| `ALPACA_BASE_URL` | Must be `https://paper-api.alpaca.markets`. Anything else makes the app refuse to start trading (`assertPaperBase`). | no | paper host |
| `ALPACA_DATA_URL` | Market data and news host. | no | `https://data.alpaca.markets` |
| `SMTP_USER`, `SMTP_APP_PASSWORD` | The dedicated Gmail the system sends from and reads. | password: yes | none |
| `REPORT_TO` | Recipient of the daily reports. | no | `squad_1@pg27.mesaschool.co` |
| `AUTHORIZED_SENDER` | The only address whose emails can change the conditions. | no | `squad_1@pg27.mesaschool.co` |
| `MAIL_MODE` | `sandbox` stores mail and sends nothing. | no | `live` |
| `CRON_SECRET` | Shared secret for `POST /api/worker/tick`. | yes | none (endpoint answers 401) |
| `APP_URL` | Public address, used for links in emails. | no | none |
| `PILOT_START_DATE`, `PILOT_END_DATE` | Window in which new plans are made. Positions still open after the end are sold on schedule. | no | 2026-12-15, 2026-12-21 |
| `TRADING_KILL_SWITCH` | `1` stops all new buying immediately. Exits continue. | no | off |
| `TRADING_MODE` | `live-paper` or `dry-run`. | no | `live-paper` |
