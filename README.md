# PS-048 — B2B Distributor Order, Scheme & Credit Limit Engine with Dunning (Team T067)

Deterministic, zero-dependency Node.js (`>=20`) order-to-cash engine with exact `BigInt` integer-paise arithmetic (symmetric round-half-up), automated `node:test` verification suite, local and serverless corporate ERP web console, and CSV evaluation pipeline.

## Submission Links & Deliverables

- **Live Deployed App (Vercel):** https://ps-048-distributor-engine.vercel.app
- **Design Document (PDF):** [docs/T067-PS-048-Design-Document.pdf](docs/T067-PS-048-Design-Document.pdf)
- **Decision Log:** [DECISION_LOG.md](DECISION_LOG.md)
- **Test Suite:** [tests/engine.test.js](tests/engine.test.js) (`npm test` — 20/20 passing)
- **Generated Sample Outputs:** [outputs/](outputs/) (5 evaluation CSVs)
- **5-Minute Demo Video (open link):** https://drive.google.com/file/d/14phjbfP0Ds779kES5mk_rYa0cCzdFLn_/view?usp=sharing

## Project Structure

- `src/engine.js` — Core deterministic command processor & output CSV schemas
- `src/config.js` — Centralized business-rule constants and policy toggles
- `src/money.js` — Exact `BigInt` integer-paise arithmetic, percentages, interest, and UTC dates
- `src/csv.js` — RFC-4180 CSV parser and writer
- `src/http-handlers.js` — Shared stateless HTTP API handlers (used by local server and Vercel)
- `src/cli.js` — CLI runner (`--input <dir> --output <dir>`)
- `src/server.js` — Local HTTP server serving API + dashboard (`public/`)
- `api/index.js` — Vercel Node.js Serverless Function entry point
- `public/` — Flat corporate ERP web console (`Public Sans` + `JetBrains Mono`)
- `tests/engine.test.js` — Automated unit, edge-case, and invariant tests (`node:test`)
- `sample-data/T067-PS-048-sample-data/` — Provided Team T067 input pack
- `outputs/` — Generated evaluation CSVs for the sample pack
- `docs/T067-PS-048-Design-Document.pdf` — System design & architecture PDF
- `DECISION_LOG.md` — Architecture and domain-rule decision log

## How to Run

### Prerequisites
- Node.js `>=20` (no `npm install` needed — zero external dependencies)

### 1. Run on the Sample Pack (Generates 5 CSVs in `outputs/`)

```bash
npm run run:sample
```

### 2. Run on Any Hidden Evaluation Pack

```bash
node src/cli.js --input <path-to-input-dir> --output <path-to-output-dir>
```

### 3. Run the Automated Test Suite

```bash
npm test
```

### 4. Start the Local Web Console

```bash
npm run serve
```

Then open `http://127.0.0.1:3048` (supports `--port <n>`, `--input <dir>`, and `--output <dir>`).

## Output CSV Formats

Exact column order and binding enums:

- `order_status.csv` — `order_id,line_no,sku,ordered_units,rounded_units,status,allocated_units,backorder_units,reason` (`RELEASED`, `BLOCKED`, `BACKORDER`)
- `invoices.csv` — `invoice_id,order_id,invoice_date,due_date,line_no,sku,units,line_type,gross_value,scheme_discount,class_discount,taxable_value,gst_rate,gst_amount,line_total` (`SALE`, `FREE_GOODS`, `COMBO_DISCOUNT`, `CREDIT_NOTE`)
- `collections_applied.csv` — `collection_id,retailer_id,invoice_id,applied_amount,action` (`APPLY`, `REVERSE`, `BOUNCE_CHARGE`)
- `statements.csv` — `retailer_id,as_of,invoice_id,due_date,balance_due,days_overdue,interest_accrued,dunning_level,credit_hold` (`NONE`, `REMINDER_1`, `REMINDER_2`, `CREDIT_HOLD`, `LEGAL_NOTICE`)
- `dispatch_list.csv` — `dispatch_date,order_id,retailer_id,class,sku,units`

## Key Business Rules (`src/config.js`)

Confirmed from the sample pack:
- **Credit days:** Class `A` = `credit_days + 7`, Class `B` = `credit_days`, Class `C` = `0` (COD).
- **Class discounts:** `B = 1%` (`EC-02`), `C = 0%` (`EC-08`).
- **Dunning ladder:** `0d` `NONE`, `1–7d` `REMINDER_1`, `8–15d` `REMINDER_2` (requires `manager_approval=true`), `16–30d` `CREDIT_HOLD` (blocked), `>30d` `LEGAL_NOTICE` (blocked; clearing halves credit limit for 90 days).
- **Interest:** `18% p.a.` simple interest, waived if `days_overdue <= 5` (including day 5 at `23:59:00`); charged in full from day 6 onward.
- **Cheque bounce:** Reverses FIFO applications, rolls back bounce-triggered interest/limit state, adds `CHG-<collection_id>` (`Rs 500.00`), and holds credit until non-cheque payment clears `cheque + Rs 500`.
- **Returns:** `DAMAGED` requires non-empty `reason_code`; `15`-day inclusive window from first invoice date; `VALUE` scheme clawback when remaining brand value drops below threshold.

Configurable defaults (update in `src/config.js` if adjusted by brief):
- `classDiscounts.A = '2'`, `earlySettlementDays = 7`, `earlySettlementPct = '1'` (A/B only), `interestYearDays = 365`, `partialAllocFullCasesOnly = false`, `allowStackingQtyAndValue = true`, `creditLimitCheckUsesPendingReleased = true`, `managerApprovalOverridesCreditLimit = false`, `comboDiscountGstRate = 0`.

## Sample Data Pack Overlaps Noted

See [DECISION_LOG.md](DECISION_LOG.md) for full details:
1. **EC-06 (`ORD-0037`, `RET-010`):** `OPN-0003` (due `2026-09-12`) is 16 days overdue on `2026-09-28` (`> 15`), so the engine strictly blocks it (`OVERDUE_GT_15D`); isolated test without `OPN-0003` verifies `30 + 30` split allocation and `GRN-02` backorder fill.
2. **`ORD-0052` (`RET-004`):** Rounds `SKU-011` (`30 -> 36`) and deducts `Rs 200.00` combo discount (`8944.81`), but `OPN-0005` is 13 days overdue with `manager_approval=false`, so it is blocked (`REMINDER_2_NEEDS_APPROVAL`); isolated test with `manager_approval=true` emits the `-200.00` `COMBO_DISCOUNT` row.
3. **`ORD-0051` / `RTN-006` (`RET-018`):** `ORD-0051` is blocked because `ORD-0003` is 16 days overdue on `2026-10-02`, so `RTN-006` is rejected as `ORDER_NOT_DISPATCHED`.
