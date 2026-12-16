# Anchorline Capital: the news-driven pilot

An autonomous system that reads public company news, trades a **$100,000 Alpaca paper account** within the committee's rules, explains every trade by email, learns which news sources to trust, and shows everything on three dashboards. Paper money only. A learning exercise, not investment advice.

- Live system: https://anchorline-capital-theta.vercel.app
- Dashboards: `/karthik` (everything), `/family` (a family's share), `/anand` (owner summary). No login.
- Health: `/api/health`
- Code: https://github.com/siddhantbassi-commits/anchorline-capital (public)
- Pilot window: the submission deadline was extended, so the system went live on Tue 15 Dec 2026 and runs on every US trading day until `PILOT_END_DATE` (set to Sun 20 Dec, confirmed with the course team on 16 Dec; the last trading session is Fri 18 Dec, when every position still open is closed before the close). Mon 14 Dec had already passed. The 20-trade pace target is checked against Fri 18 Dec, the last day the brief names.
- Family pages: `/family` lists all 14 family links; they are open on purpose so any one can be opened without a login.

## The idea in one line

**The model reads, code decides.** A language model turns news and emails into structured facts. Plain TypeScript, tested with property tests, decides every trade, and the broker's own records are rechecked before and after every order.

```
News feeds ──► ingest + dedupe ──► reader (Gemini, strict JSON) ──► rules cross-check
   (Alpaca News, wires, Yahoo)                                         │
                                                                       ▼
 Karthik's emails ──► reader ──► versioned conditions ──► scorer ──► risk engine ──► Alpaca PAPER orders
                                                                       ▲                    │
              source trust (Beta) ◄── learn from closed trades ◄── reconcile ◄──────────────┘
                                                                       │
                           daily report email  ◄─────────────  dashboards (3 roles)
```

## The pilot's rules and where each one is enforced

| Rule in the brief | Enforced by | Where |
|---|---|---|
| Fully autonomous, nobody awake | Supabase `pg_cron` calls `/api/worker/tick` every minute; GitHub Actions every 5 minutes as a backup; every step idempotent | `src/lib/jobs/tick.ts`, `.github/workflows/tick.yml` |
| Every position opened for a specific news event | A trade needs a verified quote from the article and a link that is opened and checked against the headline; some publishers (for example MarketScreener) refuse automated requests with HTTP 403 while opening for people, so such links are accepted only for recognised publishers and marked "unconfirmed" | `src/lib/strategy/plan.ts`, `src/lib/news/verify.ts` |
| Sold within 3 trading days | Exit date set at fill (entry day counts as day 1), monitor every minute, forced sell before the close of the last day, catch-up if a tick is missed | `src/lib/strategy/exits.ts`, `src/lib/exec/trading.ts` |
| No stock above 10% | Entry sized to 90% of the cap including shares already held, re-checked at the open, drift trimmed | `src/lib/strategy/risk.ts` |
| Never run out of cash | Sized from `cash`, never buying power; reserve kept; assertions before every order | `src/lib/strategy/risk.ts` |
| At least 20 completed trades, but no trade without a reason | Minimum score eases slightly only when behind pace, never below a floor; quiet days are explained | `src/lib/strategy/score.ts`, `src/lib/strategy/plan.ts` |
| Written reason, with the news it came from | Reason built from the stored quote, score parts and link | `buildReason` in `plan.ts` |
| System chooses sources and trust; learns after trades | Per-source Beta trust updated after every closed trade, shown with before/after | `src/lib/strategy/score.ts`, `learn()` in `trading.ts` |
| Karthik emails a change of conditions | Model reads it into a strict schema; code validates, clamps to safe rails, versions it, replies with exactly what changed | `src/lib/ai/mailread.ts`, `src/lib/mail/inbound.ts` |
| Other emails may arrive | Only the committee address is obeyed; hostile lines refused while the genuine part is applied; auto-replies and own mail never answered | `src/lib/mail/inbound.ts` |
| Daily report before the open, even on a quiet day | Planned 07:30 and sent 08:15 New York time (about 18:45 IST), always sent | `src/lib/mail/report.ts` |
| Three dashboards | Karthik, family, Mr Anand | `src/app` |
| Paper account only | The Alpaca host is checked on every request; anything but `paper-api.alpaca.markets` is refused | `src/lib/env.ts` |

More detail: `docs/ARCHITECTURE.md` (design), `docs/TRAPS.md` (how each rule was attacked and defended), `docs/ENVIRONMENT.md`, `docs/TESTING.md`.

## Run it locally

```bash
npm install
npm run check          # typecheck and all tests (in-memory database, fake broker, no network)
npm run dev            # in-memory database unless DATABASE_URL is set
```

Production needs the variables in `docs/ENVIRONMENT.md`. `npm run db:migrate` applies the schema (it lives in its own `anchor` schema).

## Honest limits

- Prices come from Alpaca's free IEX feed; the volume check scales IEX volume up. News comes from Alpaca News (Benzinga) and free wires; headlines can be commentary rather than catalysts, so many items are rejected by design.
- Family shares are illustrative (the brief gives none).
- The cost shown is an estimate at list prices; data feeds and hosting run on free tiers.
- No strategy can promise a profit. The goal is many small, explained, rule-bound trades.


## Honest notes

- On the first morning (15 Dec) the builder reviewed the plan by hand and withdrew six weak ideas before the open (a reaffirmation is not a raise, a buyer is not a target, a market roundup, a subsidy is not a contract win, and a run of similar upgrades). Each shows as withdrawn with its reason, and a correction email went to the committee. The system now checks those cases itself.
- Some news publishers refuse automated link checks or put articles behind a members' login. From 16 Dec the system leaves out an idea whose only article cannot be opened by a script, unless another article about the same event opens.
- The pilot window was extended by the course team to Sun 20 Dec. Because that is a weekend, Fri 18 Dec is the last session; the pace target is measured to that day, and positions bought on it are closed the same day.
