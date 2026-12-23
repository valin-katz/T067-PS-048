# PS-048 — B2B Distributor Order, Scheme & Credit Limit Engine with Dunning (Team T067)

Zero-dependency Node.js (`>=20`) deterministic order-to-cash engine with exact `BigInt` integer-paise arithmetic (round-half-up) and a `node:test` test suite covering the planted scenarios (`EC-01` .. `EC-08`), extra traps, and synthetic rule checks.

## Project Structure

- `src/cli.js` — CLI runner (`--input <dir> --output <dir>`)
- `src/engine.js` — Core deterministic command processor & CSV schema definitions
- `src/config.js` — Centralized business-rule constants and toggles
- `src/money.js` — Exact integer-paise arithmetic, percentage/proration rounding, UTC date helpers
- `src/csv.js` — RFC-4180 CSV parser & writer
- `tests/engine.test.js` — Test suite (`node:test`)
- `sample-data/T067-PS-048-sample-data/` — Extracted Team T067 sample pack
- `outputs/` — Generated evaluation CSVs for the sample pack

## Usage

Run on the sample pack and write CSVs to `outputs/`:

```bash
npm run run:sample
```

Run on any hidden evaluation pack with the same schema:

```bash
node src/cli.js --input <path-to-input-dir> --output <path-to-output-dir>
```

Run the test suite:

```bash
npm test
```

## Outputs Generated

Exact column order and enums follow `sample-data/T067-PS-048-sample-data/README.md`:

- `order_status.csv` — `order_id,line_no,sku,ordered_units,rounded_units,status,allocated_units,backorder_units,reason` (`RELEASED`, `BLOCKED`, `BACKORDER`)
- `invoices.csv` — `invoice_id,order_id,invoice_date,due_date,line_no,sku,units,line_type,gross_value,scheme_discount,class_discount,taxable_value,gst_rate,gst_amount,line_total` (`SALE`, `FREE_GOODS`, `COMBO_DISCOUNT`, `CREDIT_NOTE`)
- `collections_applied.csv` — `collection_id,retailer_id,invoice_id,applied_amount,action` (`APPLY`, `REVERSE`, `BOUNCE_CHARGE`)
- `statements.csv` — `retailer_id,as_of,invoice_id,due_date,balance_due,days_overdue,interest_accrued,dunning_level,credit_hold` (`NONE`, `REMINDER_1`, `REMINDER_2`, `CREDIT_HOLD`, `LEGAL_NOTICE`)
- `dispatch_list.csv` — `dispatch_date,order_id,retailer_id,class,sku,units`

## Business Rules & Assumptions (`src/config.js`)

Confirmed directly from the sample pack files:
- **Credit days:** Class `A` = `credit_days + 7`, Class `B` = `credit_days`, Class `C` = `0` (COD).
- **Class discounts:** `B = 1%` (`EC-02`), `C = 0%` (`EC-08`).
- **Dunning ladder:** `0` days `NONE`, `1–7` `REMINDER_1`, `8–15` `REMINDER_2` (requires `manager_approval=true`), `16–30` `CREDIT_HOLD` (auto-blocked), `>30` `LEGAL_NOTICE` (auto-blocked; clearing halves credit limit for 90 days).
- **Interest:** `18% p.a.` simple interest, waived if `days_overdue <= 5` (including day 5 at `23:59:00`); charged in full from day 6 onward.
- **Cheque bounce:** Reverses FIFO applications, adds `CHG-<collection_id>` of `Rs 500.00`, and places retailer on credit hold until replaced by non-cheque payment covering cheque + bounce charge.
- **Returns:** `DAMAGED` requires non-empty `reason_code`; `15`-day inclusive window from first invoice date; `VALUE` scheme clawback when remaining brand value drops below threshold.

Inferred defaults to double-check against your PS-048 brief (`BR-01 … BR-nn`):
- `classDiscounts.A = '2'` (2%)
- `earlySettlementDays = 7`, `earlySettlementPct = '1'` (A/B only; never C/COD)
- `interestYearDays = 365`
- `partialAllocFullCasesOnly = false` (since `SKU-044` opening stock is `30` with `case_size = 12`)
- `allowStackingQtyAndValue = true`
- `creditLimitCheckUsesPendingReleased = true`
- `comboDiscountGstRate = 0`

## Sample Data Pack Anomalies Observed

Notable data overlaps in the provided sample pack:
1. **EC-06 (`ORD-0037`, `RET-010`):** The README expects `ORD-0037` on `2026-09-28` to be `RELEASED`, but `opening_ledger.csv` row `OPN-0003` (`RET-010`, due `2026-09-12`) is **16 days overdue** (`> 15`), so our engine strictly blocks it (`OVERDUE_GT_15D`). Removing `OPN-0003` in the isolated EC-06 test confirms partial allocation of 30 units + backorder fill of 30 units from `GRN-02`.
2. **`ORD-0052` (`RET-004`):** Planted for combo discount + unit rounding, but `OPN-0005` (due `2026-09-20`) is **13 days overdue** (`REMINDER_2`) on `2026-10-03` and `manager_approval` is `false`. Our engine rounds `SKU-011` (`30 -> 36`), deducts the `Rs 200.00` combo discount in `order_total` (`8944.81`), and blocks it (`REMINDER_2_NEEDS_APPROVAL`). Setting `manager_approval=true` emits the `COMBO_DISCOUNT` `-200.00` invoice row.
3. **`ORD-0051` / `RTN-006` (`RET-018`, class C):** `ORD-0051` on `2026-10-02` is blocked because `ORD-0003` (due `2026-09-16`) is 16 days overdue, so `RTN-006` on `2026-10-12` is rejected as `ORDER_NOT_DISPATCHED`.
