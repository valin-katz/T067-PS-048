# PS-048 – B2B Distributor Order, Scheme and Credit Limit Engine with Dunning — Sample Data Pack

Prepared by 10 SECONDS for Team T067.

## Files

| File | What it holds | Row count |
|---|---|---|
| `products.csv` | 60 SKUs with case size, MRP, distributor price, GST and quantity-scheme eligibility | 60 data rows |
| `schemes.csv` | Quantity, value and combo schemes | 16 data rows |
| `retailers.csv` | 20 retailers (5 A, 8 B, 7 C) with credit limit and credit days | 20 data rows |
| `opening_stock.csv` | Opening stock by SKU | 60 data rows |
| `grns.csv` | 2 goods receipts (lines) | 28 data rows |
| `opening_ledger.csv` | Unpaid invoices brought forward at period start | 18 data rows |
| `order_lines.csv` | Lines of the 100 orders | 407 data rows |
| `commands.txt` | Orders, collections, 3 cheque bounces, 6 returns, GRNs, dispatch runs and statements over 45 days | 206 command lines (excluding comments) |

Row numbers quoted below are 1-based data-row numbers (the header is row 0). Line numbers for `commands.txt` are physical line numbers including comment lines.

## Column reference

Conventions: dates `YYYY-MM-DD`; timestamps `YYYY-MM-DD HH:MM:SS` (24h, IST, no timezone suffix); money in Rs as plain decimals with 2 places (no commas, no symbol); percentages as plain numbers (12.5 means 12.5%); booleans `true`/`false`; IDs uppercase with a fixed prefix.

### `products.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `sku` | string | SKU-nnn | — | — |
| `product_name` | string | — | — | — |
| `brand` | string | — | — | value scheme is per brand |
| `case_size` | int | units per case | — | 1 = not case-packed |
| `mrp` | decimal | Rs per unit | — | — |
| `distributor_price` | decimal | Rs per unit | — | pre-GST price to retailer |
| `gst_rate` | int | percent | 5, 12, 18 | — |
| `qty_scheme_eligible` | bool | — | — | true = a QUANTITY scheme row exists |

### `schemes.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `scheme_id` | string | SCH-nn | — | — |
| `scheme_type` | enum | — | QUANTITY, VALUE, COMBO | — |
| `sku` | string | — | products.csv | QUANTITY only; may be blank |
| `brand` | string | — | — | VALUE only; may be blank |
| `sku_x` | string | — | products.csv | COMBO only; may be blank |
| `sku_y` | string | — | products.csv | COMBO only; may be blank |
| `buy_cases` | int | cases | — | QUANTITY; may be blank |
| `free_cases` | int | cases | — | QUANTITY; may be blank |
| `threshold_value` | decimal | Rs | — | VALUE: brand value pre-scheme, pre-GST; may be blank |
| `discount_pct` | decimal | percent | — | VALUE; may be blank |
| `discount_amount` | decimal | Rs | — | COMBO, per order; may be blank |
| `valid_from` | date | — | — | — |
| `valid_to` | date | — | — | inclusive |

### `retailers.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `retailer_id` | string | RET-nnn | — | — |
| `retailer_name` | string | — | — | — |
| `class` | enum | — | A, B, C | C = cash on delivery |
| `credit_limit` | decimal | Rs | — | compared with outstanding + order value incl. GST |
| `credit_days` | int | days | — | A retailers get +7 on top |
| `gstin` | string | 15 chars | — | fake but well-formed |
| `city` | string | — | — | — |
| `mobile` | string | 10 digits | — | — |

### `opening_stock.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `sku` | string | — | products.csv | — |
| `stock_date` | date | — | — | period start |
| `qty_units` | int | units | — | — |

### `grns.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `grn_id` | string | GRN-nn | — | receipt applied by the GRN command |
| `grn_date` | date | — | — | — |
| `sku` | string | — | products.csv | — |
| `qty_units` | int | units | — | — |

### `opening_ledger.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `invoice_id` | string | OPN-nnnn | — | brought-forward invoice |
| `retailer_id` | string | — | retailers.csv | — |
| `invoice_date` | date | — | — | — |
| `due_date` | date | — | — | already includes credit days |
| `invoice_amount` | decimal | Rs | — | incl. GST |
| `balance_due` | decimal | Rs | — | unpaid at period start |

### `order_lines.csv`

| Column | Type | Units / format | Allowed values | Notes |
|---|---|---|---|---|
| `order_id` | string | ORD-nnnn | — | header comes from the ORDER command |
| `line_no` | int | — | — | — |
| `sku` | string | — | products.csv | the same SKU may appear on two lines (merge them) |
| `qty` | int | — | — | in the uom |
| `uom` | enum | — | CASE, UNIT | UNIT orders round up to full cases |

## Command file format

`commands.txt` holds one command per line in the form `COMMAND_NAME|arg1|arg2|...`. Commands must be processed strictly in file order. Lines starting with `#` are comments and blank lines are ignored. Empty optional arguments are written as nothing between the pipes. Every command used in this pack:

| Command | Arguments (in order) | Meaning |
|---|---|---|
| `ORDER` | `timestamp|order_id|retailer_id|manager_approval` | New order (lines in order_lines.csv); credit check at this time; manager_approval true/false |
| `COLLECTION` | `timestamp|collection_id|retailer_id|mode|amount|instrument_ref` | mode CASH, CHEQUE, NEFT, UPI; applied FIFO to oldest invoices; cheques applied provisionally |
| `CHEQUE_BOUNCE` | `timestamp|collection_id` | Reverse the cheque's applications, add Rs 500 bounce charge, credit hold until replaced |
| `RETURN` | `timestamp|return_id|order_id|sku|qty_units|return_type|reason_code` | return_type SALEABLE or DAMAGED; DAMAGED needs a reason code |
| `GRN` | `timestamp|grn_id` | Receive all grns.csv lines of that GRN; auto-fill backorders |
| `RUN_DISPATCH` | `timestamp|dispatch_date` | Allocate stock to RELEASED lines (A, B, C, then order time), raise invoices, print dispatch list |
| `PRINT_STATEMENT` | `timestamp|retailer_id` | Retailer statement as of the timestamp: invoices, collections, interest, dunning level |

## Planted scenarios

Every edge case in the brief, mapped to the exact record where it occurs, followed by extra traps.

- **EC-01 Order of 9 cases plus 12 units when case size is 12 (becomes 10 cases, scheme triggers)**
  - ORD-0006 (RET-001): SKU-005 (case 12, buy-10-get-1) ordered as 9 CASE + 12 UNIT = 120 units = 10 cases -> quantity scheme triggers, 1 free case as zero-value line (GST on its distributor price) — `commands.txt line 11; order_lines.csv ORD-0006 lines 1-2`
- **EC-02 Outstanding + order exactly equal to credit limit**
  - ORD-0009 (RET-006, class B, limit Rs 1,50,000.00): opening outstanding Rs 138503.96 + order value Rs 11496.04 (6 cases SKU-004, 1% class discount, 12% GST) = exactly Rs 150000.00 -> RELEASED (<=) — `commands.txt line 18`
- **EC-03 Invoice overdue by exactly 15 days at order time**
  - ORD-0022 (RET-007) on 2026-09-24: opening invoice due 2026-09-09 is overdue exactly 15 days -> not '> 15', so not auto-BLOCKED; dunning REMINDER_2 so manager_approval=true is supplied — `commands.txt line 40; opening_ledger.csv OPN-0006 (row 6)`
- **EC-04 Collection on day 5 after due date at 23:59 (interest waiver)**
  - RET-008: opening invoice Rs 23415.60 due 2026-09-21; COLLECTION of the full amount at 2026-09-26 23:59:00 = day 5 after due -> interest waived — `opening_ledger.csv OPN-0009 (row 9); commands.txt line 60`
- **EC-05 Cheque bounce after it was applied to two invoices**
  - RET-009: two opening invoices Rs 18,400.00 and Rs 12,300.00; CHEQUE Rs 25,000.00 (COL-0006) applied FIFO = 18,400 + 6,600; CHEQUE_BOUNCE 4 days later reverses both applications and adds Rs 500 bounce charge; credit hold until the replacement NEFT — `commands.txt line 26; commands.txt line 50; commands.txt line 62; commands.txt line 78`
- **EC-06 Scarce stock with A-class BLOCKED and B-class RELEASED**
  - SKU-044 has only 30 units in opening stock (case 12) until GRN-02; on 2026-09-28 A-class RET-003 orders 5 cases first (ORD-0034, BLOCKED: invoice overdue 22 days) and B-class RET-010 orders 5 cases later (ORD-0037, RELEASED) — B gets the stock, partial allocation + BACKORDER auto-filled by GRN-02 — `commands.txt line 61; commands.txt line 64`
- **EC-07 Return that drops brand value below Rs 10,000**
  - ORD-0040 (RET-002): Amrut brand value Rs 10452.00 (1 case each of SKU-021, SKU-027, SKU-026) — >= 10,000 so 3% value scheme; saleable RETURN of 6 x SKU-027 (Rs 768.00) drops brand value below 10,000 — claw back the scheme benefit from the credit — `commands.txt line 70; commands.txt line 98`
- **EC-08 Payment on day 3 after invoice for a C-class COD retailer**
  - ORD-0045 (RET-014, class C, COD): invoice dated 2026-09-30 for Rs 6854.40; CASH collection of the full amount on day 3 (2026-10-03) — settlement discount does NOT apply to COD — `commands.txt line 77; commands.txt line 91`
- **Extra traps (not in the brief, but realistic):**
  - RET-011: invoice Rs 41200.00 due 2026-09-23 paid in full on day 6 (2026-09-29 10:05) — no waiver, 18% p.a. simple interest for the overdue days — `commands.txt line 68`
  - ORD-0052: both combo SKUs SKU-012 and SKU-041 present -> Rs 200 combo discount; also SKU-011 ordered as 30 UNIT with case 12 -> round up to full cases on the acknowledgement — `commands.txt line 90`
  - RET-012: opening invoice already > 30 days overdue at period start (LEGAL_NOTICE); cleared on 2026-09-18 -> credit limit 150000.00 halved for 90 days, so ORD-0055 is credit-checked against 50% — `opening_ledger.csv OPN-0001 (row 1); commands.txt line 100`
  - DAMAGED return of 2 x SKU-005 against ORD-0006 with an empty reason code — reject (damage credit needs a reason code) — `commands.txt line 30`
  - SALEABLE return against ORD-0009 on day 16 after the order/invoice — outside the 15-day window, reject — `commands.txt line 95`
  - Bounced cheques (3 in total, two more besides EC-05) — each reverses its FIFO applications, adds Rs 500 and puts the retailer on credit hold — `commands.txt CHEQUE_BOUNCE lines 50, 116, 160`

## What is NOT in this pack

Expected outputs are not provided for this set. Validate your engine with your own test suite against the rules in your brief (BR-01 … BR-nn). A separate hidden input set with the same schema will be used at final evaluation; outputs are compared field-for-field, so follow the column formats above exactly in your own output.

## Output format expected at evaluation

Produce these CSV files (header row, same conventions as above, rows sorted as stated). Where the brief is silent on a format detail the choice below is binding for evaluation.

### `order_status.csv`

One row per order line after each ORDER and each RUN_DISPATCH that changes it.

Columns, in order: `order_id`, `line_no`, `sku`, `ordered_units`, `rounded_units`, `status`, `allocated_units`, `backorder_units`, `reason`

### `invoices.csv`

One row per invoice line (invoice_id = INV-<order_id>-<n>, n = 1 for the first dispatch, 2 for a backorder fill...).

Columns, in order: `invoice_id`, `order_id`, `invoice_date`, `due_date`, `line_no`, `sku`, `units`, `line_type`, `gross_value`, `scheme_discount`, `class_discount`, `taxable_value`, `gst_rate`, `gst_amount`, `line_total`

### `collections_applied.csv`

One row per application or reversal, in command order.

Columns, in order: `collection_id`, `retailer_id`, `invoice_id`, `applied_amount`, `action`

### `statements.csv`

One row per open item per PRINT_STATEMENT.

Columns, in order: `retailer_id`, `as_of`, `invoice_id`, `due_date`, `balance_due`, `days_overdue`, `interest_accrued`, `dunning_level`, `credit_hold`

### `dispatch_list.csv`

One row per dispatched line per RUN_DISPATCH.

Columns, in order: `dispatch_date`, `order_id`, `retailer_id`, `class`, `sku`, `units`

Binding choices: order line `status` is RELEASED, BLOCKED or BACKORDER; `line_type` is SALE, FREE_GOODS, COMBO_DISCOUNT or CREDIT_NOTE; `action` is APPLY, REVERSE or BOUNCE_CHARGE; `dunning_level` is NONE, REMINDER_1, REMINDER_2, CREDIT_HOLD or LEGAL_NOTICE; the order value for the credit check is the post-scheme, post-class-discount value including GST.
