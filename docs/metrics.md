# Metrics: definitions and formulas

All formulas live in `src/shared/metrics.ts` and are unit-tested in `tests/metrics.test.ts`.
Every ratio goes through `safeDiv(a, b)`: **a zero denominator returns `null`, shown as "–"**,
never `Infinity`, `NaN` or `0%`.

Days are calendar days in the org timezone (default `Africa/Casablanca`). Currency: `settings.currency` (default MAD).

## Where the numbers come from

The cron Worker aggregates raw tabs into **`daily_stats`**: one row per *(day, campaign)*, refreshed
every 30 minutes for the last 35 days. Admins can force it with **Recompute** on the dashboard, or rebuild
everything with `POST /api/stats/rebuild`. KPIs and trends read these small rows. Breakdowns that need
lead-level detail (lost reasons, hour/weekday, agents, sources, funnel) use the cached tabs.

| daily_stats column | Meaning |
|---|---|
| `clicks` | WhatsApp button clicks (KV click codes; **not leads**) |
| `wa_leads` | Leads created from a real inbound WhatsApp message |
| `form_leads` / `manual_leads` | Leads from the website form / added by hand |
| `calls` | Calls logged that day (by call date) |
| `contacts` | Calls whose outcome is not `no_answer` / `wrong_number` |
| `won` | Deals with status `won`, by `won_at` date |
| `booked` | Sum of won deal amounts (by `won_at`) |
| `revenue` | **Cash received**: sum of payments (by `paid_at`) |
| `expenses` | All expenses (by expense date) |
| `ad_spend` | Expenses with category `ads` |

Campaign attribution: leads by `lead.campaign`, calls/payments through their lead, deals by
`deal.campaign` (copied from the lead at creation), expenses by their `campaign` field.
Clicks are kept in KV for 48 h, so only today's and yesterday's click counts are recomputed. Older
days keep the value already stored in the sheet.

## KPIs

| KPI | Formula |
|---|---|
| Leads | `wa_leads + form_leads + manual_leads` |
| WhatsApp clicks | `Σ clicks` |
| Real messages | `Σ wa_leads` |
| **Click → message rate** | `wa_leads / clicks` |
| Calls made | `Σ calls` |
| Contact rate | `contacts / calls` |
| Clients won | `Σ won` |
| Conversion rate | `won / leads` |
| **Revenue (chiffre d'affaires)** | `Σ revenue` (payments received, cash basis) |
| Booked | `Σ booked` (value of deals won, shown separately from cash) |
| **Expenses** | `Σ expenses` (all categories) |
| **Net profit** | `revenue − expenses` |
| Outstanding balance | `Σ over won deals of max(0, amount − Σ payments of that deal)`. All time, not range-bound |
| Avg deal value | `booked / won` |
| Cost per lead (CPL) | `ad_spend / leads` |
| **Cost per client (CAC)** | `ad_spend / won` |
| **ROAS** | `revenue / ad_spend` |
| ROI | `(revenue − ad_spend) / ad_spend` |

Per campaign and per source the same formulas apply to the subset of rows.

## Comparison with the previous period

For a range `[from, to]` of N days, the previous period is the N days ending the day before `from`.
The change is `(current − previous) / |previous| × 100`. It is `null` (not displayed) when the previous value is 0 or null.
For cost KPIs (expenses, CPL, CAC) a decrease is shown in green.

## Funnel (cohort)

Leads **created in the range**: WhatsApp clicks → leads → called at least once → contacted (last outcome is
neither no answer nor wrong number) → won (current stage). Each step shows its % of the previous step.
