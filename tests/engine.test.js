import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import path from 'node:path';
import { loadInputsFromDir, OUTPUT_SCHEMAS, runEngine } from '../src/engine.js';
import { toPaise } from '../src/money.js';

const SAMPLE_DIR = path.resolve('sample-data/T067-PS-048-sample-data');
const sampleInputs = loadInputsFromDir(SAMPLE_DIR);
const sampleResult = runEngine(sampleInputs);
const { outputs, state, audit } = sampleResult;

function makeMiniInputs(overrides = {}) {
  return {
    products: [
      {
        sku: 'SKU-001',
        product_name: 'Test Item A',
        brand: 'Alpha',
        case_size: '10',
        mrp: '150.00',
        distributor_price: '100.00',
        gst_rate: '10',
        qty_scheme_eligible: 'true',
      },
    ],
    schemes: [],
    retailers: [
      {
        retailer_id: 'RET-A',
        retailer_name: 'Class A Retailer',
        class: 'A',
        credit_limit: '100000.00',
        credit_days: '21',
        gstin: '29AAAAA0000A1Z5',
        city: 'Bengaluru',
        mobile: '9000000001',
      },
      {
        retailer_id: 'RET-B',
        retailer_name: 'Class B Retailer',
        class: 'B',
        credit_limit: '100000.00',
        credit_days: '14',
        gstin: '29BBBBB0000B1Z5',
        city: 'Bengaluru',
        mobile: '9000000002',
      },
      {
        retailer_id: 'RET-C',
        retailer_name: 'Class C Retailer',
        class: 'C',
        credit_limit: '100000.00',
        credit_days: '0',
        gstin: '29CCCCC0000C1Z5',
        city: 'Bengaluru',
        mobile: '9000000003',
      },
    ],
    openingStock: [{ sku: 'SKU-001', stock_date: '2026-09-15', qty_units: '1000' }],
    grns: [],
    openingLedger: [],
    orderLines: [],
    commandsText: '',
    ...overrides,
  };
}

describe('PS-048 Sample Data Pack — Planted Edge Cases (EC-01 .. EC-08)', () => {
  it('EC-01: merges duplicate SKUs (9 CASE + 12 UNIT = 120) and triggers free goods with GST', () => {
    const initial = outputs['order_status.csv'].filter(
      (r) => r.order_id === 'ORD-0006' && r.allocated_units === 0
    );
    assert.equal(initial.length, 1, 'SKU-005 duplicate lines should merge into 1 line');
    assert.equal(initial[0].ordered_units, 120);
    assert.equal(initial[0].rounded_units, 120);
    assert.equal(initial[0].status, 'RELEASED');

    const invRows = outputs['invoices.csv'].filter((r) => r.order_id === 'ORD-0006');
    const sale = invRows.find((r) => r.line_type === 'SALE');
    const free = invRows.find((r) => r.line_type === 'FREE_GOODS');
    assert.ok(sale, 'SALE line must exist');
    assert.ok(free, 'FREE_GOODS line must exist');
    assert.equal(sale.units, 120);
    assert.equal(free.units, 12);
    assert.equal(free.taxable_value, '0.00');
    assert.equal(free.gross_value, '1980.00');
    assert.equal(free.scheme_discount, '1980.00');
    assert.equal(free.gst_amount, '356.40');
    assert.equal(free.line_total, '356.40');
  });

  it('EC-02: exact credit limit boundary (outstanding + order == limit) is RELEASED', () => {
    const check = audit.creditChecks.find((c) => c.order_id === 'ORD-0009');
    assert.ok(check);
    assert.equal(check.outstanding, '138503.96');
    assert.equal(check.order_total, '11496.04');
    assert.equal(check.projected, '150000.00');
    assert.equal(check.effective_limit, '150000.00');
    assert.equal(check.status, 'RELEASED');
  });

  it('EC-03: invoice overdue by exactly 15 days is REMINDER_2 (released with manager_approval=true)', () => {
    const check = audit.creditChecks.find((c) => c.order_id === 'ORD-0022');
    assert.ok(check);
    assert.equal(check.max_days_overdue, 15);
    assert.equal(check.dunning_level, 'REMINDER_2');
    assert.equal(check.manager_approval, true);
    assert.equal(check.status, 'RELEASED');
    assert.equal(check.reason, 'MANAGER_APPROVED');
  });

  it('EC-04: collection on day 5 after due date at 23:59 waives interest', () => {
    const inv = state.invoicesById.get('OPN-0009');
    assert.equal(inv.balance_due, 0n);
    assert.equal(inv.locked_interest, 0n);
    const interest = audit.interestCharges.filter((c) => c.invoice_id === 'OPN-0009');
    assert.equal(interest.length, 0);
  });

  it('EC-05: cheque bounce reverses FIFO applications across two invoices, adds Rs 500, and lifts hold on replacement NEFT', () => {
    const colRows = outputs['collections_applied.csv'].filter((r) => r.collection_id === 'COL-0006');
    assert.deepEqual(
      colRows.map((r) => [r.invoice_id, r.applied_amount, r.action]),
      [
        ['OPN-0007', '18400.00', 'APPLY'],
        ['OPN-0013', '6600.00', 'APPLY'],
        ['OPN-0007', '18400.00', 'REVERSE'],
        ['OPN-0013', '6600.00', 'REVERSE'],
        ['CHG-COL-0006', '500.00', 'BOUNCE_CHARGE'],
      ]
    );
    const ord35 = audit.creditChecks.find((c) => c.order_id === 'ORD-0035');
    assert.equal(ord35.status, 'BLOCKED');
    assert.equal(ord35.reason, 'BOUNCE_HOLD');

    const ret9 = state.retailers.get('RET-009');
    assert.equal(ret9.bounce_hold_remaining, 0n);
    assert.equal(state.invoicesById.get('OPN-0007').balance_due, 0n);
    assert.equal(state.invoicesById.get('CHG-COL-0006').balance_due, 0n);
    assert.equal(state.invoicesById.get('OPN-0013').balance_due, toPaise('5700.00'));
  });

  it('EC-06 (raw pack): flags ORD-0034 blocked (22d overdue) and ORD-0037 blocked (OPN-0003 is 16d overdue on 2026-09-28)', () => {
    const ord34 = audit.creditChecks.find((c) => c.order_id === 'ORD-0034');
    assert.equal(ord34.status, 'BLOCKED');
    assert.equal(ord34.max_days_overdue, 22);
    assert.equal(ord34.reason, 'OVERDUE_GT_15D');

    const ord37 = audit.creditChecks.find((c) => c.order_id === 'ORD-0037');
    assert.equal(ord37.status, 'BLOCKED');
    assert.equal(ord37.max_days_overdue, 16);
    assert.equal(ord37.reason, 'OVERDUE_GT_15D');
  });

  it('EC-06 (isolated, non-overdue B-class): allocates 30 units to B-class, backorders 30, and auto-fills on GRN-02', () => {
    const res = runEngine({
      ...sampleInputs,
      openingLedger: sampleInputs.openingLedger.filter((o) => o.invoice_id !== 'OPN-0003'),
    });
    const ord34 = res.audit.creditChecks.find((c) => c.order_id === 'ORD-0034');
    assert.equal(ord34.status, 'BLOCKED');
    assert.equal(ord34.reason, 'OVERDUE_GT_15D');

    const ord37History = res.outputs['order_status.csv'].filter((r) => r.order_id === 'ORD-0037');
    assert.deepEqual(
      ord37History.map((r) => [r.status, r.allocated_units, r.backorder_units]),
      [
        ['RELEASED', 0, 0],
        ['BACKORDER', 30, 30],
        ['RELEASED', 60, 0],
      ]
    );
    const inv1 = res.outputs['invoices.csv'].find((r) => r.invoice_id === 'INV-ORD-0037-1');
    const inv2 = res.outputs['invoices.csv'].find((r) => r.invoice_id === 'INV-ORD-0037-2');
    assert.ok(inv1 && inv2, 'Split invoices INV-ORD-0037-1 and INV-ORD-0037-2 must exist');
    assert.equal(inv1.invoice_date, '2026-09-28');
    assert.equal(inv1.units, 30);
    assert.equal(inv2.invoice_date, '2026-09-30');
    assert.equal(inv2.units, 30);
  });

  it('EC-07: saleable return dropping Amrut brand value below Rs 10,000 claws back the entire 3% scheme benefit', () => {
    const ret = audit.acceptedReturns.find((r) => r.return_id === 'RTN-004');
    assert.ok(ret);
    assert.equal(ret.clawback, true);

    const cn = outputs['invoices.csv'].find(
      (r) => r.order_id === 'ORD-0040' && r.line_type === 'CREDIT_NOTE'
    );
    assert.ok(cn);
    assert.equal(cn.sku, 'SKU-027');
    assert.equal(cn.units, -6);
    assert.equal(cn.gross_value, '-768.00');
    assert.equal(cn.scheme_discount, '-313.56');
    assert.equal(cn.class_discount, '-9.09');
    assert.equal(cn.taxable_value, '-445.35');
    assert.equal(cn.gst_amount, '-53.44');
    assert.equal(cn.line_total, '-498.79');

    const ord40Sales = outputs['invoices.csv'].filter(
      (r) => r.order_id === 'ORD-0040' && r.line_type === 'SALE'
    );
    const origTotal = ord40Sales.reduce((acc, r) => acc + toPaise(r.line_total), 0n);
    const netTotal = origTotal + toPaise(cn.line_total);
    assert.equal(netTotal, toPaise('10629.16'));
  });

  it('EC-08: C-class COD retailer receives NO early-settlement discount when paying on day 3', () => {
    const inv = state.invoicesById.get('INV-ORD-0045-1');
    assert.equal(inv.invoice_amount, toPaise('6854.40'));
    assert.equal(inv.balance_due, 0n);
    assert.equal(inv.settlement_discount, 0n);
    const sd = audit.settlementDiscounts.filter((d) => d.invoice_id === 'INV-ORD-0045-1');
    assert.equal(sd.length, 0);
  });
});

describe('PS-048 Sample Data Pack — Extra Traps & Global Invariants', () => {
  it('RET-011 payment on day 6 accrues 18% p.a. simple interest with no waiver', () => {
    const ic = audit.interestCharges.find((c) => c.invoice_id === 'OPN-0010');
    assert.ok(ic);
    assert.equal(ic.days_overdue, 6);
    assert.equal(ic.interest, '121.91');
  });

  it('ORD-0052 (raw pack): rounds 30 UNIT of SKU-011 up to 36 and deducts Rs 200 combo discount in credit check (blocked: 13d overdue, ma=false)', () => {
    const sku11 = outputs['order_status.csv'].find(
      (r) => r.order_id === 'ORD-0052' && r.sku === 'SKU-011'
    );
    assert.equal(sku11.ordered_units, 30);
    assert.equal(sku11.rounded_units, 36);

    const check = audit.creditChecks.find((c) => c.order_id === 'ORD-0052');
    assert.equal(check.order_total, '8944.81');
    assert.equal(check.max_days_overdue, 13);
    assert.equal(check.status, 'BLOCKED');
    assert.equal(check.reason, 'REMINDER_2_NEEDS_APPROVAL');
  });

  it('ORD-0052 (with manager approval): emits COMBO_DISCOUNT -200.00 line and bills 36 units of SKU-011', () => {
    const patchedCmds = sampleInputs.commandsText.replace(
      'ORDER|2026-10-03 10:00:28|ORD-0052|RET-004|false',
      'ORDER|2026-10-03 10:00:28|ORD-0052|RET-004|true'
    );
    const res = runEngine({ ...sampleInputs, commandsText: patchedCmds });
    const combo = res.outputs['invoices.csv'].find(
      (r) => r.order_id === 'ORD-0052' && r.line_type === 'COMBO_DISCOUNT'
    );
    assert.ok(combo);
    assert.equal(combo.line_total, '-200.00');
    const sku11 = res.outputs['invoices.csv'].find(
      (r) => r.order_id === 'ORD-0052' && r.sku === 'SKU-011'
    );
    assert.equal(sku11.units, 36);
  });

  it('RET-012 cleared LEGAL_NOTICE halves credit limit to Rs 75,000.00 for 90 days', () => {
    const check = audit.creditChecks.find((c) => c.order_id === 'ORD-0055');
    assert.ok(check);
    assert.equal(check.effective_limit, '75000.00');
    assert.equal(check.status, 'RELEASED');
    assert.equal(state.retailers.get('RET-012').halved_limit_until, '2026-12-17');
  });

  it('rejects DAMAGED return without reason code (RTN-001) and day-16 return (RTN-003)', () => {
    const r1 = audit.rejectedReturns.find((r) => r.return_id === 'RTN-001');
    assert.ok(r1);
    assert.equal(r1.reason, 'MISSING_REASON_CODE');

    const r3 = audit.rejectedReturns.find((r) => r.return_id === 'RTN-003');
    assert.ok(r3);
    assert.equal(r3.reason, 'RETURN_WINDOW_EXPIRED');
    assert.equal(r3.days_since_invoice, 16);
  });

  it('processes all 3 bounced cheques with Rs 500 charge and reversals', () => {
    assert.equal(audit.bouncedCheques.length, 3);
    assert.deepEqual(
      audit.bouncedCheques.map((b) => b.collection_id),
      ['COL-0006', 'COL-0018', 'COL-0032']
    );
    for (const id of ['COL-0006', 'COL-0018', 'COL-0032']) {
      const chg = outputs['collections_applied.csv'].find(
        (r) => r.collection_id === id && r.action === 'BOUNCE_CHARGE'
      );
      assert.ok(chg);
      assert.equal(chg.applied_amount, '500.00');
    }
  });

  it('satisfies exact output schemas, enums, accounting identities, and non-negative stock', () => {
    const validStatus = new Set(['RELEASED', 'BLOCKED', 'BACKORDER']);
    const validLineType = new Set(['SALE', 'FREE_GOODS', 'COMBO_DISCOUNT', 'CREDIT_NOTE']);
    const validAction = new Set(['APPLY', 'REVERSE', 'BOUNCE_CHARGE']);
    const validDunning = new Set(['NONE', 'REMINDER_1', 'REMINDER_2', 'CREDIT_HOLD', 'LEGAL_NOTICE']);

    for (const [file, headers] of Object.entries(OUTPUT_SCHEMAS)) {
      for (const row of outputs[file]) {
        for (const h of headers) {
          assert.ok(h in row, `Missing column ${h} in ${file}`);
        }
      }
    }
    for (const r of outputs['order_status.csv']) {
      assert.ok(validStatus.has(r.status), `Invalid status: ${r.status}`);
    }
    for (const r of outputs['invoices.csv']) {
      assert.ok(validLineType.has(r.line_type), `Invalid line_type: ${r.line_type}`);
      const gross = toPaise(r.gross_value);
      const sd = toPaise(r.scheme_discount);
      const cd = toPaise(r.class_discount);
      const tax = toPaise(r.taxable_value);
      const gst = toPaise(r.gst_amount);
      const total = toPaise(r.line_total);
      assert.equal(gross - sd - cd, tax, `Taxable identity failed on ${r.invoice_id} ${r.line_type}`);
      assert.equal(tax + gst, total, `Line total identity failed on ${r.invoice_id} ${r.line_type}`);
    }
    for (const r of outputs['collections_applied.csv']) {
      assert.ok(validAction.has(r.action), `Invalid action: ${r.action}`);
    }
    for (const r of outputs['statements.csv']) {
      assert.ok(validDunning.has(r.dunning_level), `Invalid dunning_level: ${r.dunning_level}`);
      assert.ok(r.credit_hold === 'true' || r.credit_hold === 'false');
    }
    for (const [sku, qty] of state.stock.entries()) {
      assert.ok(qty >= 0, `Negative stock on ${sku}: ${qty}`);
    }
  });
});

describe('PS-048 Synthetic Rule Unit Tests', () => {
  it('blocks >15d overdue even when manager_approval=true', () => {
    const res = runEngine(
      makeMiniInputs({
        openingLedger: [
          {
            invoice_id: 'OPN-1',
            retailer_id: 'RET-B',
            invoice_date: '2026-08-15',
            due_date: '2026-08-29',
            invoice_amount: '1000.00',
            balance_due: '1000.00',
          },
        ],
        orderLines: [{ order_id: 'ORD-1', line_no: '1', sku: 'SKU-001', qty: '1', uom: 'CASE' }],
        commandsText: 'ORDER|2026-09-14 10:00:00|ORD-1|RET-B|true\n',
      })
    );
    assert.equal(res.audit.creditChecks[0].status, 'BLOCKED');
    assert.equal(res.audit.creditChecks[0].reason, 'OVERDUE_GT_15D');
  });

  it('applies early-settlement discount for Class B within 7 days, never for Class C COD', () => {
    const res = runEngine(
      makeMiniInputs({
        orderLines: [
          { order_id: 'ORD-B', line_no: '1', sku: 'SKU-001', qty: '1', uom: 'CASE' },
          { order_id: 'ORD-C', line_no: '1', sku: 'SKU-001', qty: '1', uom: 'CASE' },
        ],
        commandsText: [
          'ORDER|2026-09-15 10:00:00|ORD-B|RET-B|false',
          'ORDER|2026-09-15 10:05:00|ORD-C|RET-C|false',
          'RUN_DISPATCH|2026-09-15 18:00:00|2026-09-15',
          'COLLECTION|2026-09-18 10:00:00|COL-B|RET-B|NEFT|1078.11|REF1',
          'COLLECTION|2026-09-18 10:05:00|COL-C|RET-C|CASH|1089.00|',
        ].join('\n'),
      })
    );
    assert.equal(res.state.invoicesById.get('INV-ORD-B-1').balance_due, 0n);
    assert.equal(res.state.invoicesById.get('INV-ORD-B-1').settlement_discount, toPaise('10.89'));
    assert.equal(res.state.invoicesById.get('INV-ORD-C-1').balance_due, toPaise('11.00'));
    assert.equal(res.state.invoicesById.get('INV-ORD-C-1').settlement_discount, 0n);
  });

  it('enforces halved credit limit through day 90 after clearing LEGAL_NOTICE and restores on day 91', () => {
    const res = runEngine(
      makeMiniInputs({
        openingLedger: [
          {
            invoice_id: 'OPN-L',
            retailer_id: 'RET-B',
            invoice_date: '2026-07-01',
            due_date: '2026-07-15',
            invoice_amount: '500.00',
            balance_due: '500.00',
          },
        ],
        orderLines: [
          { order_id: 'ORD-1', line_no: '1', sku: 'SKU-001', qty: '60', uom: 'CASE' },
          { order_id: 'ORD-2', line_no: '1', sku: 'SKU-001', qty: '60', uom: 'CASE' },
        ],
        commandsText: [
          'COLLECTION|2026-09-15 10:00:00|COL-1|RET-B|NEFT|500.00|REF1',
          'ORDER|2026-12-14 10:00:00|ORD-1|RET-B|false',
          'ORDER|2026-12-15 10:00:00|ORD-2|RET-B|false',
        ].join('\n'),
      })
    );
    assert.equal(res.audit.creditChecks[0].status, 'BLOCKED');
    assert.equal(res.audit.creditChecks[0].effective_limit, '50000.00');
    assert.equal(res.audit.creditChecks[1].status, 'RELEASED');
    assert.equal(res.audit.creditChecks[1].effective_limit, '100000.00');
  });

  it('rolls back accrued interest when a bounced cheque is reversed before replacement', () => {
    const res = runEngine(
      makeMiniInputs({
        openingLedger: [
          {
            invoice_id: 'OPN-1',
            retailer_id: 'RET-B',
            invoice_date: '2026-08-20',
            due_date: '2026-09-03',
            invoice_amount: '10000.00',
            balance_due: '10000.00',
          },
        ],
        commandsText: [
          'COLLECTION|2026-09-10 10:00:00|COL-1|RET-B|CHEQUE|4000.00|CHQ1',
          'CHEQUE_BOUNCE|2026-09-12 10:00:00|COL-1',
          'PRINT_STATEMENT|2026-09-15 20:00:00|RET-B',
        ].join('\n'),
      })
    );
    const invStmt = res.outputs['statements.csv'].find((r) => r.invoice_id === 'OPN-1');
    assert.equal(invStmt.balance_due, '10000.00');
    assert.equal(invStmt.days_overdue, 12);
    assert.equal(invStmt.interest_accrued, '59.18');
    assert.equal(invStmt.credit_hold, 'true');
  });
});
