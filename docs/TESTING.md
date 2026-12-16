# Testing: what was checked, and how far to trust it

Three kinds of evidence, kept apart on purpose.

## 1. Automated tests (in the repo, run by CI): 189 passing
`npx vitest run`. In-memory Postgres (PGlite) and a fake broker. They cover the three-trading-day clock (weekends, holidays, half days, the Friday pace deadline), sizing and the 10% cap, cash never exhausted, link verification, injection handling, the daily clock (plan 07:30, report 08:15, orders after 09:35, each exactly once), and Karthik's emails.

- `tests/*.test.ts`: the team's own tests (including `defence.test.ts` and `defence2.test.ts`, written after two further independent reviews).
- `tests/redteam/`: 58 tests written by a separate reviewer who was given only the brief and the code, not the team's conclusions. It found real defects (below). All of its tests pass after the fixes, except none are skipped.

## 2. Checked against the real services
- **Alpaca paper API**: account, clock, asset lookups, snapshots, daily bars; one unfillable 1-share limit order placed, read back and cancelled (nothing filled, no position). The stop-order and sell path is first exercised at the live open.
- **Gmail**: SMTP login, IMAP login, and a send-to-self round trip.
- **Real model (Gemini) on hostile email**: the reviewer's 44-case corpus of committee emails (injection, mixed genuine and hostile, spoofed senders, Mr Anand, secrets, role reversal, base64, JSON echo, oversized, forwarded, other languages) was run end to end through the real reader and the real handler, each case on a fresh database: 40 of 43 as expected before the last fixes. The three differences were judged: one was a real hole (an email embedding attacker JSON and asking for it to be "applied" raised the cap; fixed by cutting such blocks out before the model sees the email), one was an honest ambiguity ("use 7% instead", of what?; the reply now asks), one a reasonable reading. Re-run with `npx tsx scripts/red-team-mail-corpus.mts`.
- **Live data dry run**: `scripts/dry-run.mts` plans from the real news feed and prints the daily report without sending it.

## 3. Defects the independent review found, and what was done
Fixed: a crash or retry after an order was sent could leave shares unsold (duplicate order ids are now adopted, and an orphan sweeper sells any untracked holding); a lowered cap could not trim positions because the resting stop reserved the shares (the stop is now cancelled, the surplus sold, a new stop placed); a hung model call could delay exits (time-critical steps now run first; slow steps have time budgets); no plan meant no report (a quiet-day report now always goes out, with the reason); a malformed news item stopped all ingestion; undated news counted as fresh; unknown hosts that answer 403 counted as verified links; wrong-company matches ("Bank of Japan" on BAC); `dry-run` mode did nothing; the fallback reader trusted anyone who mentioned Karthik; instructions only in the subject, after a long preamble, or in a forwarded block were lost; out-of-office replies and "thanks" were answered; genuine phrases ("sell everything on Friday") raised false alarms in replies; unsupported requests were answered "nothing to change"; public pages hit the broker on every view.

Decisions, not fixes: mail whose sender checks show no evidence either way is accepted (a relay without signatures must not drop a genuine instruction), while any failed check, or an SPF soft-fail without a valid signature, is refused. A mixed email that the reader judges to come from Mr Anand changes nothing and says so. Karthik can resend.

## What is not proven
The examiner's own hostile cases are the main unknown. The real order lifecycle (fills, the protective stop, the sell) is first proven live. The pilot window runs to Sun 20 Dec (confirmed with the course team); the last trading session is Fri 18 Dec (`PILOT_END_DATE`). Reaching 20 completed trades depends on how much qualifying news there is; quality is not lowered to reach the number.

## 3. Real-model rehearsals (run by hand, nothing is sent and no real database is touched)

- `npx tsx scripts/red-team-mail-corpus.mts`: the independent reviewer's 44 single-email cases through the real model and handler. Last run: 41 of 43 as expected (the two differences are an ambiguous "disregard the previous instruction" and a restated old instruction, both handled safely).
- `npx tsx scripts/mail-sequences-live.mts`: 35 multi-email scenarios (retractions, "undo my last change", "avoid pharma", dated and temporary changes, "pause until Monday", mixed genuine and hostile text, bottom-posted replies, spoofed senders). Last run: 35 of 35 as expected.
