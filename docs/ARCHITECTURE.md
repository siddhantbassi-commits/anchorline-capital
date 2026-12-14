# Architecture

**The model reads, code decides.** Gemini turns text into structured facts. Every decision that moves money is made by deterministic TypeScript, and Alpaca's own records are the source of truth.

## Layers

| Layer | Files | Does | Never does |
|---|---|---|---|
| Strategy | `src/lib/strategy/*` | Conditions (versioned), scoring, risk sizing, exit rules, the daily plan | I/O inside the pure parts (`risk`, `score`, `exits`, `conditions`) |
| News | `src/lib/news/*` | Feeds, de-duplication, junk and injection filters, link verification | Decide a trade |
| AI | `src/lib/ai/*` | News reader, committee email reader, rules cross-check, cost log | Place orders or hold limits |
| Execution | `src/lib/exec/*` | Broker port (Alpaca paper), order lifecycle, reconcile, monitor, learn | Trust its own memory over the broker |
| Mail | `src/lib/mail/*` | SMTP/IMAP, quote stripping, handling committee emails, the daily report | Send to anyone but the committee address |
| Jobs | `src/lib/jobs/tick.ts` | One idempotent pass of everything, by New York time | |
| Data | `src/lib/db/*`, `src/lib/store.ts` | Postgres (Supabase), PGlite in tests | |
| Views and UI | `src/lib/views.ts`, `src/app/*` | One set of numbers for three dashboards | Compute anything differently per role |

## A trading day (New York time, IST in brackets)

| Time | Step |
|---|---|
| all day | Mail is read each minute; news is ingested about every 8 minutes and read by the model |
| 07:30 (18:00) | Plan: score candidates, size them, verify links, record every candidate with why it was taken or left |
| 08:15 (18:45) | Daily report email, always sent |
| 09:35 (20:05) | Buy: live prices and every risk rule are checked again; orders go to Alpaca paper |
| after each fill | A resting stop is placed at the broker, then stops and targets are also watched each minute |
| 09:30 to 16:00 | Monitor: stop, target, time limit, drift trims; equity snapshots every 5 minutes |
| 15:40 on a position's last day | Sold before the close |
| after 16:05 (02:35) | Learn: closed trades update source trust |

## Data

Everything is in the `anchor` schema of the project's Supabase database: conditions (versioned), sources and a trust log, news items, events (model readings), plans, trades, orders, equity snapshots, emails, model calls, audit, job claims and the 14 client families.
