import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG } from './config.js';
import { readCsvFile, writeCsvFile } from './csv.js';
import {
  addDays,
  calcInterestPaise,
  ceilToMultiple,
  dateOf,
  daysBetween,
  formatPaise,
  mulPercentRound,
  prorateRound,
  toPaise,
} from './money.js';

export const OUTPUT_SCHEMAS = Object.freeze({
  'order_status.csv': [
    'order_id',
    'line_no',
    'sku',
    'ordered_units',
    'rounded_units',
    'status',
    'allocated_units',
    'backorder_units',
    'reason',
  ],
  'invoices.csv': [
    'invoice_id',
    'order_id',
    'invoice_date',
    'due_date',
    'line_no',
    'sku',
    'units',
    'line_type',
    'gross_value',
    'scheme_discount',
    'class_discount',
    'taxable_value',
    'gst_rate',
    'gst_amount',
    'line_total',
  ],
  'collections_applied.csv': [
    'collection_id',
    'retailer_id',
    'invoice_id',
    'applied_amount',
    'action',
  ],
  'statements.csv': [
    'retailer_id',
    'as_of',
    'invoice_id',
    'due_date',
    'balance_due',
    'days_overdue',
    'interest_accrued',
    'dunning_level',
    'credit_hold',
  ],
  'dispatch_list.csv': [
    'dispatch_date',
    'order_id',
    'retailer_id',
    'class',
    'sku',
    'units',
  ],
});

function isActiveOn(scheme, dateStr) {
  return scheme.valid_from <= dateStr && dateStr <= scheme.valid_to;
}

export function loadInputsFromDir(inputDir) {
  const products = readCsvFile(path.join(inputDir, 'products.csv'));
  const schemes = readCsvFile(path.join(inputDir, 'schemes.csv'));
  const retailers = readCsvFile(path.join(inputDir, 'retailers.csv'));
  const openingStock = readCsvFile(path.join(inputDir, 'opening_stock.csv'));
  const grns = readCsvFile(path.join(inputDir, 'grns.csv'));
  const openingLedger = readCsvFile(path.join(inputDir, 'opening_ledger.csv'));
  const orderLines = readCsvFile(path.join(inputDir, 'order_lines.csv'));
  const commandsText = fs.readFileSync(path.join(inputDir, 'commands.txt'), 'utf8');
  return {
    products,
    schemes,
    retailers,
    openingStock,
    grns,
    openingLedger,
    orderLines,
    commandsText,
  };
}

export function runEngine(inputs, userConfig = {}) {
  const config = {
    ...DEFAULT_CONFIG,
    ...userConfig,
    classDiscounts: { ...DEFAULT_CONFIG.classDiscounts, ...(userConfig.classDiscounts ?? {}) },
    classExtraCreditDays: {
      ...DEFAULT_CONFIG.classExtraCreditDays,
      ...(userConfig.classExtraCreditDays ?? {}),
    },
    classPriority: { ...DEFAULT_CONFIG.classPriority, ...(userConfig.classPriority ?? {}) },
  };

  const products = new Map();
  for (const p of inputs.products) {
    products.set(p.sku, {
      sku: p.sku,
      product_name: p.product_name,
      brand: p.brand,
      case_size: Number(p.case_size),
      mrp: toPaise(p.mrp),
      distributor_price: toPaise(p.distributor_price),
      gst_rate: Number(p.gst_rate),
      qty_scheme_eligible: String(p.qty_scheme_eligible).toLowerCase() === 'true',
    });
  }

  const schemes = inputs.schemes.map((s) => ({
    scheme_id: s.scheme_id,
    scheme_type: s.scheme_type,
    sku: s.sku || '',
    brand: s.brand || '',
    sku_x: s.sku_x || '',
    sku_y: s.sku_y || '',
    buy_cases: s.buy_cases ? Number(s.buy_cases) : 0,
    free_cases: s.free_cases ? Number(s.free_cases) : 0,
    threshold_value: s.threshold_value ? toPaise(s.threshold_value) : 0n,
    discount_pct: s.discount_pct || '0',
    discount_amount: s.discount_amount ? toPaise(s.discount_amount) : 0n,
    valid_from: s.valid_from,
    valid_to: s.valid_to,
  }));

  const retailers = new Map();
  for (const r of inputs.retailers) {
    retailers.set(r.retailer_id, {
      retailer_id: r.retailer_id,
      retailer_name: r.retailer_name,
      class: r.class,
      credit_limit: toPaise(r.credit_limit),
      credit_days: Number(r.credit_days),
      gstin: r.gstin,
      city: r.city,
      mobile: r.mobile,
      bounce_hold_remaining: 0n,
      halved_limit_until: null,
      advance_queue: [],
      advance_credit: 0n,
    });
  }

  const stock = new Map();
  const damagedStock = new Map();
  for (const s of inputs.openingStock) {
    stock.set(s.sku, (stock.get(s.sku) ?? 0) + Number(s.qty_units));
  }

  const grnMap = new Map();
  for (const g of inputs.grns) {
    if (!grnMap.has(g.grn_id)) grnMap.set(g.grn_id, []);
    grnMap.get(g.grn_id).push({
      grn_id: g.grn_id,
      grn_date: g.grn_date,
      sku: g.sku,
      qty_units: Number(g.qty_units),
    });
  }

  const rawOrderLines = new Map();
  for (const ol of inputs.orderLines) {
    if (!rawOrderLines.has(ol.order_id)) rawOrderLines.set(ol.order_id, []);
    rawOrderLines.get(ol.order_id).push({
      order_id: ol.order_id,
      line_no: Number(ol.line_no),
      sku: ol.sku,
      qty: Number(ol.qty),
      uom: ol.uom,
    });
  }

  const invoicesById = new Map();
  const invoicesByRetailer = new Map();
  function addLedgerItem(inv) {
    invoicesById.set(inv.invoice_id, inv);
    if (!invoicesByRetailer.has(inv.retailer_id)) invoicesByRetailer.set(inv.retailer_id, []);
    invoicesByRetailer.get(inv.retailer_id).push(inv);
  }

  for (const o of inputs.openingLedger) {
    addLedgerItem({
      invoice_id: o.invoice_id,
      order_id: null,
      retailer_id: o.retailer_id,
      invoice_date: o.invoice_date,
      due_date: o.due_date,
      invoice_amount: toPaise(o.invoice_amount),
      balance_due: toPaise(o.balance_due),
      is_opening: true,
      is_bounce_charge: false,
      locked_interest: 0n,
      settlement_discount: 0n,
      last_interest_date: null,
      halved_triggered_by: null,
    });
  }

  const orders = new Map();
  const collections = new Map();

  const orderStatusRows = [];
  const invoiceRows = [];
  const collectionsAppliedRows = [];
  const statementRows = [];
  const dispatchListRows = [];

  const audit = {
    rejectedReturns: [],
    acceptedReturns: [],
    bouncedCheques: [],
    interestCharges: [],
    settlementDiscounts: [],
    creditChecks: [],
    grnsProcessed: [],
  };

  function getOpenInvoices(retailerId) {
    const list = invoicesByRetailer.get(retailerId) ?? [];
    return list
      .filter((inv) => inv.balance_due > 0n)
      .sort((a, b) => {
        if (a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
        if (a.invoice_date !== b.invoice_date) return a.invoice_date < b.invoice_date ? -1 : 1;
        return a.invoice_id < b.invoice_id ? -1 : a.invoice_id > b.invoice_id ? 1 : 0;
      });
  }

  function computeDunning(retailerId, asOfDate) {
    const r = retailers.get(retailerId);
    const open = getOpenInvoices(retailerId);
    let maxDaysOverdue = 0;
    for (const inv of open) {
      const d = daysBetween(inv.due_date, asOfDate);
      if (d > maxDaysOverdue) maxDaysOverdue = d;
    }
    const bounceHold = r.bounce_hold_remaining > 0n;
    let level = 'NONE';
    if (maxDaysOverdue > config.creditHoldMaxDays) {
      level = 'LEGAL_NOTICE';
    } else if (maxDaysOverdue > config.reminder2MaxDays || bounceHold) {
      level = 'CREDIT_HOLD';
    } else if (maxDaysOverdue >= config.reminder1MaxDays + 1) {
      level = 'REMINDER_2';
    } else if (maxDaysOverdue >= 1) {
      level = 'REMINDER_1';
    }
    const creditHold = bounceHold || maxDaysOverdue > config.reminder2MaxDays;
    return { maxDaysOverdue, bounceHold, level, creditHold, open };
  }

  function getEffectiveCreditLimit(retailer, asOfDate) {
    if (retailer.halved_limit_until && asOfDate <= retailer.halved_limit_until) {
      return prorateRound(retailer.credit_limit, 1, 2);
    }
    return retailer.credit_limit;
  }

  function getPendingReleasedOrderValue(retailerId) {
    if (!config.creditLimitCheckUsesPendingReleased) return 0n;
    let total = 0n;
    for (const ord of orders.values()) {
      if (ord.retailer_id !== retailerId) continue;
      if (ord.blocked) continue;
      for (const line of ord.lines) {
        if (line.remaining_units > 0 && (line.status === 'RELEASED' || line.status === 'BACKORDER')) {
          total += computeSaleLineTotals(line, line.remaining_units, ord.class_discount_pct).line_total;
        }
        if (line.free_remaining_units > 0) {
          total += computeFreeLineTotals(line, line.free_remaining_units).line_total;
        }
      }
      if (!ord.combo_invoiced && ord.combo_discounts.length > 0) {
        for (const c of ord.combo_discounts) total -= c.discount_amount;
      }
    }
    return total > 0n ? total : 0n;
  }

  function computeSaleLineTotals(line, units, classDiscountPct) {
    const prod = products.get(line.sku);
    const gross = BigInt(units) * prod.distributor_price;
    const schemeDisc = mulPercentRound(gross, line.value_scheme_pct);
    const afterScheme = gross - schemeDisc;
    const classDisc = mulPercentRound(afterScheme, classDiscountPct);
    const taxable = afterScheme - classDisc;
    const gst = mulPercentRound(taxable, prod.gst_rate);
    const lineTotal = taxable + gst;
    return {
      gross,
      scheme_discount: schemeDisc,
      class_discount: classDisc,
      taxable,
      gst_rate: prod.gst_rate,
      gst_amount: gst,
      line_total: lineTotal,
    };
  }

  function computeFreeLineTotals(line, units) {
    const prod = products.get(line.sku);
    const gross = BigInt(units) * prod.distributor_price;
    const gst = mulPercentRound(gross, prod.gst_rate);
    return {
      gross,
      scheme_discount: gross,
      class_discount: 0n,
      taxable: 0n,
      gst_rate: prod.gst_rate,
      gst_amount: gst,
      line_total: gst,
    };
  }

  function emitOrderStatus(line) {
    orderStatusRows.push({
      order_id: line.order_id,
      line_no: line.line_no,
      sku: line.sku,
      ordered_units: line.ordered_units,
      rounded_units: line.rounded_units,
      status: line.status,
      allocated_units: line.allocated_units,
      backorder_units: line.backorder_units,
      reason: line.reason,
    });
  }

  function applyCollectionFifo(col, amountToApply, asOfDate) {
    const r = retailers.get(col.retailer_id);
    const open = getOpenInvoices(col.retailer_id);
    let remaining = amountToApply;

    for (const inv of open) {
      if (remaining <= 0n) break;

      const daysOverdue = daysBetween(inv.due_date, asOfDate);
      let settlementDisc = 0n;
      if (
        !inv.is_opening &&
        !inv.is_bounce_charge &&
        r.class !== 'C' &&
        inv.settlement_discount === 0n
      ) {
        const daysSinceInv = daysBetween(inv.invoice_date, asOfDate);
        if (daysSinceInv >= 0 && daysSinceInv <= config.earlySettlementDays) {
          const candidateDisc = mulPercentRound(inv.invoice_amount, config.earlySettlementPct);
          if (remaining >= inv.balance_due - candidateDisc) {
            settlementDisc = candidateDisc;
          }
        }
      }

      const effectiveDue = inv.balance_due - settlementDisc;
      const apply = remaining < effectiveDue ? remaining : effectiveDue;
      const principalBefore = inv.balance_due;
      const prevLockedInterest = inv.locked_interest;
      const prevLastInterestDate = inv.last_interest_date;
      let interestAdded = 0n;

      if (daysOverdue > config.interestGraceDays && !inv.is_bounce_charge) {
        const prevDate = inv.last_interest_date ?? inv.due_date;
        const deltaDays = daysBetween(prevDate, asOfDate);
        if (deltaDays > 0) {
          const accrued = calcInterestPaise(
            principalBefore,
            config.interestAnnualPct,
            deltaDays,
            config.interestYearDays
          );
          interestAdded = accrued;
          inv.locked_interest += accrued;
          inv.last_interest_date = asOfDate;
          audit.interestCharges.push({
            collection_id: col.collection_id,
            retailer_id: col.retailer_id,
            invoice_id: inv.invoice_id,
            date: asOfDate,
            days_overdue: daysOverdue,
            delta_days: deltaDays,
            principal: formatPaise(principalBefore),
            interest: formatPaise(accrued),
          });
        }
      }

      if (settlementDisc > 0n) {
        inv.settlement_discount = settlementDisc;
        inv.balance_due -= settlementDisc;
        audit.settlementDiscounts.push({
          collection_id: col.collection_id,
          retailer_id: col.retailer_id,
          invoice_id: inv.invoice_id,
          date: asOfDate,
          amount: formatPaise(settlementDisc),
        });
      }

      inv.balance_due -= apply;
      remaining -= apply;

      const appRecord = {
        invoice_id: inv.invoice_id,
        amount: apply,
        date: asOfDate,
        settlement_discount: settlementDisc,
        interest_added: interestAdded,
        prev_locked_interest: prevLockedInterest,
        prev_last_interest_date: prevLastInterestDate,
      };
      col.applications.push(appRecord);
      collectionsAppliedRows.push({
        collection_id: col.collection_id,
        retailer_id: col.retailer_id,
        invoice_id: inv.invoice_id,
        applied_amount: formatPaise(apply),
        action: 'APPLY',
      });

      if (inv.balance_due === 0n && daysOverdue > config.creditHoldMaxDays) {
        const until = addDays(asOfDate, config.legalNoticeHalveDays);
        if (!r.halved_limit_until || until > r.halved_limit_until) {
          inv.prev_halved_limit_until = r.halved_limit_until;
          inv.halved_triggered_by = col.collection_id;
          r.halved_limit_until = until;
        }
      }
    }

    return remaining;
  }

  function applyAdvanceCredits(retailerId, asOfDate) {
    const r = retailers.get(retailerId);
    if (r.advance_credit <= 0n) return;
    const stillQueued = [];
    for (const adv of r.advance_queue) {
      if (adv.remaining <= 0n) continue;
      const col = collections.get(adv.collection_id);
      if (col.bounced) continue;
      const rem = applyCollectionFifo(col, adv.remaining, asOfDate);
      r.advance_credit -= adv.remaining - rem;
      adv.remaining = rem;
      if (rem > 0n) stillQueued.push(adv);
    }
    r.advance_queue = stillQueued;
  }

  function handleOrder(timestamp, orderId, retailerId, managerApprovalRaw) {
    const orderDate = dateOf(timestamp);
    const managerApproval = String(managerApprovalRaw).toLowerCase() === 'true';
    const retailer = retailers.get(retailerId);
    if (!retailer) throw new Error(`Unknown retailer_id: ${retailerId}`);
    const rawLines = rawOrderLines.get(orderId);
    if (!rawLines || rawLines.length === 0) {
      throw new Error(`No order lines found for ${orderId}`);
    }

    const sorted = [...rawLines].sort((a, b) => a.line_no - b.line_no);
    const mergedMap = new Map();
    for (const rl of sorted) {
      const prod = products.get(rl.sku);
      if (!prod) throw new Error(`Unknown SKU: ${rl.sku}`);
      const units = rl.uom === 'CASE' ? rl.qty * prod.case_size : rl.qty;
      if (!mergedMap.has(rl.sku)) {
        mergedMap.set(rl.sku, {
          order_id: orderId,
          line_no: rl.line_no,
          sku: rl.sku,
          brand: prod.brand,
          case_size: prod.case_size,
          ordered_units: 0,
          rounded_units: 0,
          free_units: 0,
          free_remaining_units: 0,
          free_dispatched_units: 0,
          value_scheme_id: null,
          value_scheme_pct: '0',
          value_scheme_threshold: 0n,
          status: 'RELEASED',
          allocated_units: 0,
          remaining_units: 0,
          backorder_units: 0,
          returned_units: 0,
          reason: 'OK',
          invoiced_sale_lines: [],
        });
      }
      mergedMap.get(rl.sku).ordered_units += units;
    }

    const lines = [...mergedMap.values()].sort((a, b) => a.line_no - b.line_no);
    const brandGross = new Map();
    const skuSet = new Set();

    for (const line of lines) {
      line.rounded_units = ceilToMultiple(line.ordered_units, line.case_size);
      line.remaining_units = line.rounded_units;
      skuSet.add(line.sku);
      const prod = products.get(line.sku);
      brandGross.set(
        prod.brand,
        (brandGross.get(prod.brand) ?? 0n) + BigInt(line.rounded_units) * prod.distributor_price
      );
    }

    for (const line of lines) {
      const prod = products.get(line.sku);
      const qSchemes = schemes.filter(
        (s) => s.scheme_type === 'QUANTITY' && s.sku === line.sku && isActiveOn(s, orderDate)
      );
      if (qSchemes.length > 0 && prod.qty_scheme_eligible !== false) {
        const s = qSchemes[0];
        const cases = Math.floor(line.rounded_units / prod.case_size);
        const freeCases = Math.floor(cases / s.buy_cases) * s.free_cases;
        line.free_units = freeCases * prod.case_size;
        line.free_remaining_units = line.free_units;
      }
    }

    const brandValueSchemes = new Map();
    for (const [brand, gross] of brandGross.entries()) {
      const eligible = schemes
        .filter(
          (s) =>
            s.scheme_type === 'VALUE' &&
            s.brand === brand &&
            isActiveOn(s, orderDate) &&
            gross >= s.threshold_value
        )
        .sort((a, b) => (b.threshold_value > a.threshold_value ? 1 : -1));
      if (eligible.length > 0) {
        const chosen = eligible[0];
        brandValueSchemes.set(brand, {
          scheme_id: chosen.scheme_id,
          brand,
          threshold_value: chosen.threshold_value,
          discount_pct: chosen.discount_pct,
          initial_gross: gross,
          remaining_gross: gross,
          granted_discount_total: 0n,
          clawed_back: false,
        });
        for (const line of lines) {
          if (line.brand !== brand) continue;
          if (!config.allowStackingQtyAndValue && line.free_units > 0) continue;
          line.value_scheme_id = chosen.scheme_id;
          line.value_scheme_pct = chosen.discount_pct;
          line.value_scheme_threshold = chosen.threshold_value;
        }
      }
    }

    const comboDiscounts = [];
    for (const s of schemes) {
      if (s.scheme_type !== 'COMBO' || !isActiveOn(s, orderDate)) continue;
      if (skuSet.has(s.sku_x) && skuSet.has(s.sku_y)) {
        comboDiscounts.push({
          scheme_id: s.scheme_id,
          sku_x: s.sku_x,
          sku_y: s.sku_y,
          discount_amount: s.discount_amount,
        });
      }
    }

    const classDiscountPct = config.classDiscounts[retailer.class] ?? '0';
    let orderTotal = 0n;
    for (const line of lines) {
      orderTotal += computeSaleLineTotals(line, line.rounded_units, classDiscountPct).line_total;
      if (line.free_units > 0) {
        orderTotal += computeFreeLineTotals(line, line.free_units).line_total;
      }
    }
    for (const c of comboDiscounts) {
      orderTotal -= c.discount_amount;
    }
    if (orderTotal < 0n) orderTotal = 0n;

    const dunning = computeDunning(retailerId, orderDate);
    const openOutstanding = dunning.open.reduce((acc, inv) => acc + inv.balance_due, 0n);
    const pendingReleased = getPendingReleasedOrderValue(retailerId);
    const outstanding = openOutstanding + pendingReleased - retailer.advance_credit;
    const effectiveLimit = getEffectiveCreditLimit(retailer, orderDate);
    const projectedExposure = (outstanding > 0n ? outstanding : 0n) + orderTotal;

    let blocked = false;
    let reason = 'OK';
    if (dunning.bounceHold) {
      blocked = true;
      reason = 'BOUNCE_HOLD';
    } else if (dunning.maxDaysOverdue > config.creditHoldMaxDays) {
      blocked = true;
      reason = 'LEGAL_NOTICE';
    } else if (dunning.maxDaysOverdue > config.reminder2MaxDays) {
      blocked = true;
      reason = 'OVERDUE_GT_15D';
    } else if (projectedExposure > effectiveLimit) {
      if (config.managerApprovalOverridesCreditLimit && managerApproval) {
        blocked = false;
        reason = 'MANAGER_APPROVED_LIMIT';
      } else {
        blocked = true;
        reason = 'CREDIT_LIMIT_EXCEEDED';
      }
    } else if (dunning.maxDaysOverdue >= config.reminder1MaxDays + 1 && !managerApproval) {
      blocked = true;
      reason = 'REMINDER_2_NEEDS_APPROVAL';
    } else if (dunning.maxDaysOverdue >= config.reminder1MaxDays + 1 && managerApproval) {
      blocked = false;
      reason = 'MANAGER_APPROVED';
    } else {
      blocked = false;
      reason = 'OK';
    }

    const status = blocked ? 'BLOCKED' : 'RELEASED';
    for (const line of lines) {
      line.status = status;
      line.reason = reason;
      emitOrderStatus(line);
    }

    const ord = {
      order_id: orderId,
      retailer_id: retailerId,
      retailer_class: retailer.class,
      class_discount_pct: classDiscountPct,
      order_ts: timestamp,
      order_date: orderDate,
      manager_approval: managerApproval,
      blocked,
      reason,
      order_total: orderTotal,
      lines,
      brand_value_schemes: brandValueSchemes,
      combo_discounts: comboDiscounts,
      combo_invoiced: false,
      invoice_seq: 0,
      first_invoice_date: null,
      invoice_ids: [],
    };
    orders.set(orderId, ord);

    audit.creditChecks.push({
      order_id: orderId,
      retailer_id: retailerId,
      date: orderDate,
      dunning_level: dunning.level,
      max_days_overdue: dunning.maxDaysOverdue,
      manager_approval: managerApproval,
      effective_limit: formatPaise(effectiveLimit),
      outstanding: formatPaise(outstanding),
      order_total: formatPaise(orderTotal),
      projected: formatPaise(projectedExposure),
      status,
      reason,
    });
  }

  function handleCollection(timestamp, collectionId, retailerId, mode, amountStr, instrumentRef) {
    const colDate = dateOf(timestamp);
    const r = retailers.get(retailerId);
    if (!r) throw new Error(`Unknown retailer_id: ${retailerId}`);
    const amount = toPaise(amountStr);
    const col = {
      collection_id: collectionId,
      retailer_id: retailerId,
      timestamp,
      date: colDate,
      mode,
      amount,
      instrument_ref: instrumentRef || '',
      bounced: false,
      applications: [],
    };
    collections.set(collectionId, col);

    if (mode !== 'CHEQUE' && r.bounce_hold_remaining > 0n) {
      r.bounce_hold_remaining = r.bounce_hold_remaining > amount ? r.bounce_hold_remaining - amount : 0n;
    }

    const leftover = applyCollectionFifo(col, amount, colDate);
    if (leftover > 0n) {
      r.advance_queue.push({ collection_id: collectionId, remaining: leftover, mode, date: colDate });
      r.advance_credit += leftover;
    }
  }

  function handleChequeBounce(timestamp, collectionId) {
    const bounceDate = dateOf(timestamp);
    const col = collections.get(collectionId);
    if (!col) throw new Error(`Unknown collection_id for bounce: ${collectionId}`);
    if (col.mode !== 'CHEQUE') throw new Error(`Cannot bounce non-CHEQUE collection: ${collectionId}`);
    if (col.bounced) return;

    col.bounced = true;
    const r = retailers.get(col.retailer_id);

    for (const app of col.applications) {
      const inv = invoicesById.get(app.invoice_id);
      inv.balance_due += app.amount + (app.settlement_discount ?? 0n);
      if (app.settlement_discount) inv.settlement_discount = 0n;
      if (app.interest_added && app.interest_added > 0n && inv.last_interest_date === app.date) {
        inv.locked_interest = app.prev_locked_interest;
        inv.last_interest_date = app.prev_last_interest_date;
      }
      if (inv.halved_triggered_by === collectionId) {
        r.halved_limit_until = inv.prev_halved_limit_until ?? null;
        inv.halved_triggered_by = null;
      }
      collectionsAppliedRows.push({
        collection_id: collectionId,
        retailer_id: col.retailer_id,
        invoice_id: app.invoice_id,
        applied_amount: formatPaise(app.amount),
        action: 'REVERSE',
      });
    }

    const remainingAdvQueue = [];
    for (const adv of r.advance_queue) {
      if (adv.collection_id === collectionId) {
        r.advance_credit -= adv.remaining;
      } else {
        remainingAdvQueue.push(adv);
      }
    }
    r.advance_queue = remainingAdvQueue;

    const chargeId = `CHG-${collectionId}`;
    const chargeAmt = config.bounceChargePaise;
    addLedgerItem({
      invoice_id: chargeId,
      order_id: null,
      retailer_id: col.retailer_id,
      invoice_date: bounceDate,
      due_date: bounceDate,
      invoice_amount: chargeAmt,
      balance_due: chargeAmt,
      is_opening: false,
      is_bounce_charge: true,
      locked_interest: 0n,
      settlement_discount: 0n,
      last_interest_date: null,
      halved_triggered_by: null,
    });
    collectionsAppliedRows.push({
      collection_id: collectionId,
      retailer_id: col.retailer_id,
      invoice_id: chargeId,
      applied_amount: formatPaise(chargeAmt),
      action: 'BOUNCE_CHARGE',
    });

    r.bounce_hold_remaining += col.amount + chargeAmt;
    audit.bouncedCheques.push({
      collection_id: collectionId,
      retailer_id: col.retailer_id,
      date: bounceDate,
      cheque_amount: formatPaise(col.amount),
      bounce_charge: formatPaise(chargeAmt),
      reversed_count: col.applications.length,
    });
  }

  function handleReturn(timestamp, returnId, orderId, sku, qtyUnitsStr, returnType, reasonCode) {
    const returnDate = dateOf(timestamp);
    const qtyUnits = Number(qtyUnitsStr);
    const reasonTrim = (reasonCode ?? '').trim();

    if (returnType === 'DAMAGED' && reasonTrim === '') {
      audit.rejectedReturns.push({
        return_id: returnId,
        order_id: orderId,
        sku,
        qty_units: qtyUnits,
        return_type: returnType,
        reason: 'MISSING_REASON_CODE',
      });
      return;
    }

    const ord = orders.get(orderId);
    if (!ord || !ord.first_invoice_date) {
      audit.rejectedReturns.push({
        return_id: returnId,
        order_id: orderId,
        sku,
        qty_units: qtyUnits,
        return_type: returnType,
        reason: 'ORDER_NOT_DISPATCHED',
      });
      return;
    }

    const daysSince = daysBetween(ord.first_invoice_date, returnDate);
    if (daysSince > config.returnWindowDays) {
      audit.rejectedReturns.push({
        return_id: returnId,
        order_id: orderId,
        sku,
        qty_units: qtyUnits,
        return_type: returnType,
        days_since_invoice: daysSince,
        reason: 'RETURN_WINDOW_EXPIRED',
      });
      return;
    }

    const line = ord.lines.find((l) => l.sku === sku);
    const returnable = line ? line.allocated_units - line.returned_units : 0;
    if (!line || qtyUnits <= 0 || qtyUnits > returnable) {
      audit.rejectedReturns.push({
        return_id: returnId,
        order_id: orderId,
        sku,
        qty_units: qtyUnits,
        return_type: returnType,
        reason: 'INVALID_QTY',
      });
      return;
    }

    line.returned_units += qtyUnits;
    if (returnType === 'SALEABLE') {
      stock.set(sku, (stock.get(sku) ?? 0) + qtyUnits);
    } else {
      damagedStock.set(sku, (damagedStock.get(sku) ?? 0) + qtyUnits);
    }

    const prod = products.get(sku);
    const grossRet = BigInt(qtyUnits) * prod.distributor_price;
    const baseSchemeDisc = mulPercentRound(grossRet, line.value_scheme_pct);
    const baseAfterScheme = grossRet - baseSchemeDisc;
    const baseClassDisc = mulPercentRound(baseAfterScheme, ord.class_discount_pct);
    const baseTaxable = baseAfterScheme - baseClassDisc;

    const bvs = ord.brand_value_schemes.get(prod.brand);
    let clawback = false;
    let cnGross = -grossRet;
    let cnSchemeDisc = -baseSchemeDisc;
    let cnClassDisc = -baseClassDisc;
    let cnTaxable = -baseTaxable;
    let cnGst = -mulPercentRound(baseTaxable, prod.gst_rate);
    let cnTotal = cnTaxable + cnGst;

    if (bvs) {
      bvs.remaining_gross -= grossRet;
      if (!bvs.clawed_back && bvs.remaining_gross < bvs.threshold_value) {
        bvs.clawed_back = true;
        clawback = true;
        const netAfterClawback = grossRet - bvs.granted_discount_total;
        const adjClassDisc = mulPercentRound(netAfterClawback, ord.class_discount_pct);
        const adjTaxable = netAfterClawback - adjClassDisc;
        const adjGst = mulPercentRound(adjTaxable, prod.gst_rate);
        cnGross = -grossRet;
        cnSchemeDisc = -bvs.granted_discount_total;
        cnClassDisc = -adjClassDisc;
        cnTaxable = -adjTaxable;
        cnGst = -adjGst;
        cnTotal = cnTaxable + cnGst;
      }
    }

    const targetInvId = ord.invoice_ids[ord.invoice_ids.length - 1];
    const targetInv = invoicesById.get(targetInvId);
    invoiceRows.push({
      invoice_id: targetInvId,
      order_id: orderId,
      invoice_date: returnDate,
      due_date: targetInv.due_date,
      line_no: line.line_no,
      sku,
      units: -qtyUnits,
      line_type: 'CREDIT_NOTE',
      gross_value: formatPaise(cnGross),
      scheme_discount: formatPaise(cnSchemeDisc),
      class_discount: formatPaise(cnClassDisc),
      taxable_value: formatPaise(cnTaxable),
      gst_rate: prod.gst_rate,
      gst_amount: formatPaise(cnGst),
      line_total: formatPaise(cnTotal),
    });

    let creditRem = -cnTotal;
    if (creditRem > 0n) {
      for (const invId of ord.invoice_ids) {
        if (creditRem <= 0n) break;
        const inv = invoicesById.get(invId);
        if (inv.balance_due <= 0n) continue;
        const offset = creditRem < inv.balance_due ? creditRem : inv.balance_due;
        inv.balance_due -= offset;
        creditRem -= offset;
      }
      if (creditRem > 0n) {
        const r = retailers.get(ord.retailer_id);
        r.advance_queue.push({
          collection_id: returnId,
          remaining: creditRem,
          mode: 'CREDIT_NOTE',
          date: returnDate,
        });
        r.advance_credit += creditRem;
        collections.set(returnId, {
          collection_id: returnId,
          retailer_id: ord.retailer_id,
          timestamp,
          date: returnDate,
          mode: 'CREDIT_NOTE',
          amount: creditRem,
          instrument_ref: '',
          bounced: false,
          applications: [],
        });
      }
    }

    audit.acceptedReturns.push({
      return_id: returnId,
      order_id: orderId,
      sku,
      qty_units: qtyUnits,
      return_type: returnType,
      reason_code: reasonTrim,
      clawback,
      credit_total: formatPaise(-cnTotal),
    });
  }

  function handleGrn(timestamp, grnId) {
    const rows = grnMap.get(grnId) ?? [];
    for (const row of rows) {
      stock.set(row.sku, (stock.get(row.sku) ?? 0) + row.qty_units);
    }
    audit.grnsProcessed.push({
      grn_id: grnId,
      date: dateOf(timestamp),
      lines: rows.length,
    });
  }

  function handleRunDispatch(timestamp, dispatchDate) {
    const candidates = [];
    for (const ord of orders.values()) {
      if (ord.blocked) continue;
      for (const line of ord.lines) {
        if (
          (line.remaining_units > 0 || line.free_remaining_units > 0) &&
          (line.status === 'RELEASED' || line.status === 'BACKORDER')
        ) {
          candidates.push({ ord, line });
        }
      }
    }

    candidates.sort((a, b) => {
      const pa = config.classPriority[a.ord.retailer_class] ?? 99;
      const pb = config.classPriority[b.ord.retailer_class] ?? 99;
      if (pa !== pb) return pa - pb;
      if (a.ord.order_ts !== b.ord.order_ts) return a.ord.order_ts < b.ord.order_ts ? -1 : 1;
      if (a.ord.order_id !== b.ord.order_id) return a.ord.order_id < b.ord.order_id ? -1 : 1;
      return a.line.line_no - b.line.line_no;
    });

    const dispatchedByOrder = new Map();

    for (const { ord, line } of candidates) {
      const avail = stock.get(line.sku) ?? 0;
      const prevStatus = line.status;
      const prevAlloc = line.allocated_units;
      const prevBack = line.backorder_units;
      const wasBackorder = prevStatus === 'BACKORDER';

      let alloc = 0;
      if (line.remaining_units > 0) {
        const cap = config.partialAllocFullCasesOnly
          ? Math.floor(avail / line.case_size) * line.case_size
          : avail;
        alloc = Math.min(line.remaining_units, cap);
        stock.set(line.sku, avail - alloc);
        line.allocated_units += alloc;
        line.remaining_units -= alloc;
        line.backorder_units = line.remaining_units;
      }

      let freeAlloc = 0;
      if (line.free_remaining_units > 0 && line.remaining_units === 0) {
        const remStock = stock.get(line.sku) ?? 0;
        freeAlloc = Math.min(line.free_remaining_units, remStock);
        stock.set(line.sku, remStock - freeAlloc);
        line.free_dispatched_units += freeAlloc;
        line.free_remaining_units -= freeAlloc;
      }

      if (alloc > 0 || freeAlloc > 0) {
        if (!dispatchedByOrder.has(ord.order_id)) dispatchedByOrder.set(ord.order_id, []);
        dispatchedByOrder.get(ord.order_id).push({ line, alloc, freeAlloc });
      }

      if (line.remaining_units === 0 && line.free_remaining_units === 0) {
        line.status = 'RELEASED';
        line.reason = wasBackorder ? 'BACKORDER_FILLED' : 'DISPATCHED';
      } else {
        line.status = 'BACKORDER';
        line.reason = alloc > 0 ? 'PARTIAL_STOCK' : 'OUT_OF_STOCK';
      }

      if (
        line.status !== prevStatus ||
        line.allocated_units !== prevAlloc ||
        line.backorder_units !== prevBack ||
        alloc > 0
      ) {
        emitOrderStatus(line);
      }
    }

    const ordersToInvoice = [...dispatchedByOrder.keys()]
      .map((oid) => orders.get(oid))
      .sort((a, b) => {
        const pa = config.classPriority[a.retailer_class] ?? 99;
        const pb = config.classPriority[b.retailer_class] ?? 99;
        if (pa !== pb) return pa - pb;
        if (a.order_ts !== b.order_ts) return a.order_ts < b.order_ts ? -1 : 1;
        return a.order_id < b.order_id ? -1 : 1;
      });

    for (const ord of ordersToInvoice) {
      const r = retailers.get(ord.retailer_id);
      const extraDays = config.classExtraCreditDays[r.class] ?? 0;
      const dueDate = addDays(dispatchDate, r.credit_days + extraDays);
      ord.invoice_seq += 1;
      const invoiceId = `INV-${ord.order_id}-${ord.invoice_seq}`;
      if (!ord.first_invoice_date) ord.first_invoice_date = dispatchDate;
      ord.invoice_ids.push(invoiceId);

      const items = dispatchedByOrder.get(ord.order_id).sort((a, b) => a.line.line_no - b.line.line_no);
      let invTotal = 0n;

      for (const { line, alloc, freeAlloc } of items) {
        if (alloc > 0) {
          dispatchListRows.push({
            dispatch_date: dispatchDate,
            order_id: ord.order_id,
            retailer_id: ord.retailer_id,
            class: ord.retailer_class,
            sku: line.sku,
            units: alloc,
          });
          const calc = computeSaleLineTotals(line, alloc, ord.class_discount_pct);
          if (calc.scheme_discount > 0n) {
            const bvs = ord.brand_value_schemes.get(line.brand);
            if (bvs) bvs.granted_discount_total += calc.scheme_discount;
          }
          invTotal += calc.line_total;
          invoiceRows.push({
            invoice_id: invoiceId,
            order_id: ord.order_id,
            invoice_date: dispatchDate,
            due_date: dueDate,
            line_no: line.line_no,
            sku: line.sku,
            units: alloc,
            line_type: 'SALE',
            gross_value: formatPaise(calc.gross),
            scheme_discount: formatPaise(calc.scheme_discount),
            class_discount: formatPaise(calc.class_discount),
            taxable_value: formatPaise(calc.taxable),
            gst_rate: calc.gst_rate,
            gst_amount: formatPaise(calc.gst_amount),
            line_total: formatPaise(calc.line_total),
          });
        }

        if (freeAlloc > 0) {
          dispatchListRows.push({
            dispatch_date: dispatchDate,
            order_id: ord.order_id,
            retailer_id: ord.retailer_id,
            class: ord.retailer_class,
            sku: line.sku,
            units: freeAlloc,
          });
          const calc = computeFreeLineTotals(line, freeAlloc);
          invTotal += calc.line_total;
          invoiceRows.push({
            invoice_id: invoiceId,
            order_id: ord.order_id,
            invoice_date: dispatchDate,
            due_date: dueDate,
            line_no: line.line_no,
            sku: line.sku,
            units: freeAlloc,
            line_type: 'FREE_GOODS',
            gross_value: formatPaise(calc.gross),
            scheme_discount: formatPaise(calc.scheme_discount),
            class_discount: formatPaise(calc.class_discount),
            taxable_value: formatPaise(calc.taxable),
            gst_rate: calc.gst_rate,
            gst_amount: formatPaise(calc.gst_amount),
            line_total: formatPaise(calc.line_total),
          });
        }
      }

      if (!ord.combo_invoiced && ord.combo_discounts.length > 0) {
        ord.combo_invoiced = true;
        let comboLineNo = Math.max(...ord.lines.map((l) => l.line_no)) + 1;
        for (const c of ord.combo_discounts) {
          const disc = c.discount_amount;
          invTotal -= disc;
          invoiceRows.push({
            invoice_id: invoiceId,
            order_id: ord.order_id,
            invoice_date: dispatchDate,
            due_date: dueDate,
            line_no: comboLineNo++,
            sku: '',
            units: 0,
            line_type: 'COMBO_DISCOUNT',
            gross_value: '0.00',
            scheme_discount: formatPaise(disc),
            class_discount: '0.00',
            taxable_value: formatPaise(-disc),
            gst_rate: config.comboDiscountGstRate,
            gst_amount: '0.00',
            line_total: formatPaise(-disc),
          });
        }
      }

      if (invTotal < 0n) invTotal = 0n;

      addLedgerItem({
        invoice_id: invoiceId,
        order_id: ord.order_id,
        retailer_id: ord.retailer_id,
        invoice_date: dispatchDate,
        due_date: dueDate,
        invoice_amount: invTotal,
        balance_due: invTotal,
        is_opening: false,
        is_bounce_charge: false,
        locked_interest: 0n,
        settlement_discount: 0n,
        last_interest_date: null,
        halved_triggered_by: null,
      });

      applyAdvanceCredits(ord.retailer_id, dispatchDate);
    }
  }

  function handlePrintStatement(timestamp, retailerId) {
    const asOf = dateOf(timestamp);
    const dunning = computeDunning(retailerId, asOf);
    for (const inv of dunning.open) {
      const daysOverdue = Math.max(0, daysBetween(inv.due_date, asOf));
      let interest = inv.locked_interest;
      if (daysOverdue > config.interestGraceDays && !inv.is_bounce_charge) {
        const start = inv.last_interest_date ?? inv.due_date;
        const deltaDays = Math.max(0, daysBetween(start, asOf));
        interest += calcInterestPaise(
          inv.balance_due,
          config.interestAnnualPct,
          deltaDays,
          config.interestYearDays
        );
      }
      statementRows.push({
        retailer_id: retailerId,
        as_of: asOf,
        invoice_id: inv.invoice_id,
        due_date: inv.due_date,
        balance_due: formatPaise(inv.balance_due),
        days_overdue: daysOverdue,
        interest_accrued: formatPaise(interest),
        dunning_level: dunning.level,
        credit_hold: dunning.creditHold ? 'true' : 'false',
      });
    }
  }

  const commandLines = inputs.commandsText.split(/\r?\n/);
  for (let i = 0; i < commandLines.length; i++) {
    const raw = commandLines[i].trim();
    if (!raw || raw.startsWith('#')) continue;
    const parts = raw.split('|');
    const cmd = parts[0];
    switch (cmd) {
      case 'ORDER':
        handleOrder(parts[1], parts[2], parts[3], parts[4]);
        break;
      case 'COLLECTION':
        handleCollection(parts[1], parts[2], parts[3], parts[4], parts[5], parts[6] ?? '');
        break;
      case 'CHEQUE_BOUNCE':
        handleChequeBounce(parts[1], parts[2]);
        break;
      case 'RETURN':
        handleReturn(parts[1], parts[2], parts[3], parts[4], parts[5], parts[6], parts[7] ?? '');
        break;
      case 'GRN':
        handleGrn(parts[1], parts[2]);
        break;
      case 'RUN_DISPATCH':
        handleRunDispatch(parts[1], parts[2]);
        break;
      case 'PRINT_STATEMENT':
        handlePrintStatement(parts[1], parts[2]);
        break;
      default:
        throw new Error(`Unknown command at line ${i + 1}: "${cmd}"`);
    }
  }

  return {
    outputs: {
      'order_status.csv': orderStatusRows,
      'invoices.csv': invoiceRows,
      'collections_applied.csv': collectionsAppliedRows,
      'statements.csv': statementRows,
      'dispatch_list.csv': dispatchListRows,
    },
    state: {
      stock,
      damagedStock,
      retailers,
      invoicesById,
      orders,
      collections,
    },
    audit,
  };
}

export function writeOutputs(outputDir, outputs) {
  for (const [fileName, headers] of Object.entries(OUTPUT_SCHEMAS)) {
    writeCsvFile(path.join(outputDir, fileName), headers, outputs[fileName] ?? []);
  }
}
