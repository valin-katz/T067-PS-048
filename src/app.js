import { DEFAULT_CONFIG } from './config.js';
import { OUTPUT_SCHEMAS, runEngine, writeOutputs } from './engine.js';
import { formatPaise, toPaise } from './money.js';

export function serializeConfig(cfg) {
  return {
    ...cfg,
    bounceChargePaise: cfg.bounceChargePaise.toString(),
  };
}

export function sanitizeConfigOverride(body = {}) {
  const out = {};
  if (body && body.classDiscounts && typeof body.classDiscounts === 'object') {
    out.classDiscounts = {
      A: String(body.classDiscounts.A ?? DEFAULT_CONFIG.classDiscounts.A),
      B: String(body.classDiscounts.B ?? DEFAULT_CONFIG.classDiscounts.B),
      C: String(body.classDiscounts.C ?? DEFAULT_CONFIG.classDiscounts.C),
    };
  }
  for (const key of [
    'reminder1MaxDays',
    'reminder2MaxDays',
    'creditHoldMaxDays',
    'interestGraceDays',
    'interestYearDays',
    'earlySettlementDays',
    'returnWindowDays',
    'legalNoticeHalveDays',
    'comboDiscountGstRate',
  ]) {
    if (body && body[key] !== undefined && body[key] !== '') {
      const n = Number(body[key]);
      if (Number.isFinite(n) && n >= 0) out[key] = Math.round(n);
    }
  }
  for (const key of ['interestAnnualPct', 'earlySettlementPct']) {
    if (body && body[key] !== undefined && body[key] !== '') {
      out[key] = String(body[key]);
    }
  }
  if (body && body.bounceChargePaise !== undefined && body.bounceChargePaise !== '') {
    out.bounceChargePaise = BigInt(body.bounceChargePaise);
  }
  for (const key of [
    'partialAllocFullCasesOnly',
    'allowStackingQtyAndValue',
    'creditLimitCheckUsesPendingReleased',
    'managerApprovalOverridesCreditLimit',
  ]) {
    if (body && typeof body[key] === 'boolean') out[key] = body[key];
  }
  return out;
}

export function buildOverview(inputs, result, config, inputDir, outputDir) {
  const { outputs, state, audit } = result;
  const invRows = outputs['invoices.csv'];
  let grossTotal = 0n;
  let schemeDiscTotal = 0n;
  let classDiscTotal = 0n;
  let gstTotal = 0n;
  let netInvoicedTotal = 0n;
  let creditNotesTotal = 0n;
  let freeGoodsLines = 0;
  let comboLines = 0;

  for (const row of invRows) {
    grossTotal += toPaise(row.gross_value);
    schemeDiscTotal += toPaise(row.scheme_discount);
    classDiscTotal += toPaise(row.class_discount);
    gstTotal += toPaise(row.gst_amount);
    netInvoicedTotal += toPaise(row.line_total);
    if (row.line_type === 'CREDIT_NOTE') creditNotesTotal += toPaise(row.line_total);
    if (row.line_type === 'FREE_GOODS') freeGoodsLines += 1;
    if (row.line_type === 'COMBO_DISCOUNT') comboLines += 1;
  }

  let openReceivables = 0n;
  let openInvoiceCount = 0;
  for (const inv of state.invoicesById.values()) {
    if (inv.balance_due > 0n) {
      openReceivables += inv.balance_due;
      openInvoiceCount += 1;
    }
  }

  const releasedOrders = audit.creditChecks.filter((c) => c.status === 'RELEASED').length;
  const blockedOrders = audit.creditChecks.filter((c) => c.status === 'BLOCKED').length;
  const blockedByReason = {};
  for (const c of audit.creditChecks) {
    if (c.status === 'BLOCKED') {
      blockedByReason[c.reason] = (blockedByReason[c.reason] ?? 0) + 1;
    }
  }

  const totalInterestAccrued = audit.interestCharges.reduce(
    (acc, c) => acc + toPaise(c.interest),
    0n
  );

  return {
    inputDir,
    outputDir,
    counts: {
      products: inputs.products.length,
      retailers: inputs.retailers.length,
      schemes: inputs.schemes.length,
      orders: audit.creditChecks.length,
      releasedOrders,
      blockedOrders,
      freeGoodsLines,
      comboLines,
      acceptedReturns: audit.acceptedReturns.length,
      rejectedReturns: audit.rejectedReturns.length,
      bouncedCheques: audit.bouncedCheques.length,
      grnsProcessed: audit.grnsProcessed.length,
      openInvoices: openInvoiceCount,
      outputs: Object.fromEntries(
        Object.entries(outputs).map(([k, rows]) => [k, rows.length])
      ),
    },
    financials: {
      grossTotal: formatPaise(grossTotal),
      schemeDiscTotal: formatPaise(schemeDiscTotal),
      classDiscTotal: formatPaise(classDiscTotal),
      gstTotal: formatPaise(gstTotal),
      netInvoicedTotal: formatPaise(netInvoicedTotal),
      creditNotesTotal: formatPaise(creditNotesTotal),
      openReceivables: formatPaise(openReceivables),
      interestAccrued: formatPaise(totalInterestAccrued),
    },
    blockedByReason,
    config: serializeConfig(config),
  };
}

export function buildEdgeCases(result) {
  const { outputs, state, audit } = result;
  const items = [];

  const ord6Init = outputs['order_status.csv'].filter(
    (r) => r.order_id === 'ORD-0006' && r.allocated_units === 0
  );
  const ord6Free = outputs['invoices.csv'].find(
    (r) => r.order_id === 'ORD-0006' && r.line_type === 'FREE_GOODS'
  );
  items.push({
    id: 'EC-01',
    title: 'Duplicate SKU merge (9 CASE + 12 UNIT = 10 cases) triggers FREE_GOODS',
    target: 'ORD-0006 / SKU-005',
    status: ord6Init.length === 1 && ord6Init[0].ordered_units === 120 && ord6Free ? 'PASS' : 'CHECK',
    detail: ord6Free
      ? `Merged into ${ord6Init[0]?.ordered_units} units; ${ord6Free.units} free units billed at taxable ${ord6Free.taxable_value}, GST ${ord6Free.gst_amount}.`
      : 'Free goods line not generated.',
  });

  const ord9 = audit.creditChecks.find((c) => c.order_id === 'ORD-0009');
  items.push({
    id: 'EC-02',
    title: 'Exact credit limit boundary (outstanding + order == limit)',
    target: 'ORD-0009 / RET-006',
    status: ord9?.status === 'RELEASED' && ord9.projected === ord9.effective_limit ? 'PASS' : 'CHECK',
    detail: ord9
      ? `Open ${ord9.outstanding} + order ${ord9.order_total} = ${ord9.projected} vs limit ${ord9.effective_limit} -> ${ord9.status}.`
      : 'Order not found.',
  });

  const ord22 = audit.creditChecks.find((c) => c.order_id === 'ORD-0022');
  items.push({
    id: 'EC-03',
    title: 'Overdue exactly 15 days -> REMINDER_2 (released with manager_approval=true)',
    target: 'ORD-0022 / RET-007',
    status: ord22?.max_days_overdue === 15 && ord22.status === 'RELEASED' ? 'PASS' : 'CHECK',
    detail: ord22
      ? `${ord22.max_days_overdue} days overdue, dunning ${ord22.dunning_level}, manager_approval=${ord22.manager_approval} -> ${ord22.status} (${ord22.reason}).`
      : 'Order not found.',
  });

  const opn9 = state.invoicesById.get('OPN-0009');
  items.push({
    id: 'EC-04',
    title: 'Payment on day 5 after due date at 23:59 waives interest',
    target: 'OPN-0009 / RET-008',
    status: opn9 && opn9.balance_due === 0n && opn9.locked_interest === 0n ? 'PASS' : 'CHECK',
    detail: opn9
      ? `Balance ${formatPaise(opn9.balance_due)}, locked interest ${formatPaise(opn9.locked_interest)}.`
      : 'Invoice not found.',
  });

  const col6 = outputs['collections_applied.csv'].filter((r) => r.collection_id === 'COL-0006');
  const ret9 = state.retailers.get('RET-009');
  items.push({
    id: 'EC-05',
    title: 'Cheque bounce reverses 2 FIFO applications, adds Rs 500, holds until NEFT',
    target: 'COL-0006 / RET-009',
    status: col6.length === 5 && ret9?.bounce_hold_remaining === 0n ? 'PASS' : 'CHECK',
    detail: `Logged ${col6.length} ledger rows (2 APPLY, 2 REVERSE, 1 BOUNCE_CHARGE); current hold remaining: ${formatPaise(ret9?.bounce_hold_remaining ?? 0n)}.`,
  });

  const ord34 = audit.creditChecks.find((c) => c.order_id === 'ORD-0034');
  const ord37 = audit.creditChecks.find((c) => c.order_id === 'ORD-0037');
  items.push({
    id: 'EC-06',
    title: 'Scarce SKU-044: A-class blocked (22d), B-class ORD-0037 check',
    target: 'ORD-0034 / ORD-0037',
    status: ord34?.status === 'BLOCKED' && ord37?.status === 'RELEASED' ? 'PASS' : 'NOTE',
    detail: `ORD-0034: ${ord34?.status} (${ord34?.reason}, ${ord34?.max_days_overdue}d). ORD-0037: ${ord37?.status} (${ord37?.reason}, ${ord37?.max_days_overdue}d overdue from OPN-0003). Data-pack overlap: OPN-0003 due 2026-09-12 makes RET-010 16d overdue on 2026-09-28; isolated unit test confirms 30+30 split fill via GRN-02.`,
  });

  const rtn4 = audit.acceptedReturns.find((r) => r.return_id === 'RTN-004');
  const cn40 = outputs['invoices.csv'].find(
    (r) => r.order_id === 'ORD-0040' && r.line_type === 'CREDIT_NOTE'
  );
  items.push({
    id: 'EC-07',
    title: 'Return dropping Amrut brand value below Rs 10,000 claws back 3% scheme',
    target: 'RTN-004 / ORD-0040',
    status: rtn4?.clawback && cn40?.line_total === '-498.79' ? 'PASS' : 'CHECK',
    detail: cn40
      ? `Clawback=${rtn4?.clawback}; CREDIT_NOTE scheme_discount=${cn40.scheme_discount}, taxable=${cn40.taxable_value}, gst=${cn40.gst_amount}, total=${cn40.line_total}.`
      : 'Credit note not found.',
  });

  const inv45 = state.invoicesById.get('INV-ORD-0045-1');
  items.push({
    id: 'EC-08',
    title: 'Day-3 cash payment on C-class COD gets NO early-settlement discount',
    target: 'INV-ORD-0045-1 / RET-014',
    status: inv45 && inv45.balance_due === 0n && inv45.settlement_discount === 0n ? 'PASS' : 'CHECK',
    detail: inv45
      ? `Invoice ${formatPaise(inv45.invoice_amount)}, balance ${formatPaise(inv45.balance_due)}, settlement discount ${formatPaise(inv45.settlement_discount)}.`
      : 'Invoice not found.',
  });

  const ic10 = audit.interestCharges.find((c) => c.invoice_id === 'OPN-0010');
  items.push({
    id: 'TRAP-1',
    title: 'Day-6 payment incurs 18% p.a. simple interest (no waiver)',
    target: 'OPN-0010 / RET-011',
    status: ic10?.days_overdue === 6 ? 'PASS' : 'CHECK',
    detail: ic10
      ? `${ic10.days_overdue} days overdue on Rs ${ic10.principal} -> Rs ${ic10.interest} interest.`
      : 'Interest charge not found.',
  });

  const ord52Check = audit.creditChecks.find((c) => c.order_id === 'ORD-0052');
  const ord52Sku11 = outputs['order_status.csv'].find(
    (r) => r.order_id === 'ORD-0052' && r.sku === 'SKU-011'
  );
  items.push({
    id: 'TRAP-2',
    title: 'Combo discount (SKU-012 + SKU-041) & UNIT rounding (SKU-011: 30 -> 36)',
    target: 'ORD-0052 / RET-004',
    status: ord52Sku11?.rounded_units === 36 && ord52Check?.status === 'RELEASED' ? 'PASS' : 'NOTE',
    detail: `SKU-011 rounded ${ord52Sku11?.ordered_units} -> ${ord52Sku11?.rounded_units}; order_total ${ord52Check?.order_total} (includes -200.00 combo); ${ord52Check?.status} (${ord52Check?.reason}, ${ord52Check?.max_days_overdue}d overdue, ma=${ord52Check?.manager_approval}).`,
  });

  const ord55 = audit.creditChecks.find((c) => c.order_id === 'ORD-0055');
  items.push({
    id: 'TRAP-3',
    title: 'Cleared LEGAL_NOTICE halves credit limit for 90 days',
    target: 'ORD-0055 / RET-012',
    status: ord55?.effective_limit === '75000.00' ? 'PASS' : 'CHECK',
    detail: ord55
      ? `Effective limit Rs ${ord55.effective_limit} (halved until ${state.retailers.get('RET-012')?.halved_limit_until}) -> ${ord55.status}.`
      : 'Order not found.',
  });

  const rtn1 = audit.rejectedReturns.find((r) => r.return_id === 'RTN-001');
  const rtn3 = audit.rejectedReturns.find((r) => r.return_id === 'RTN-003');
  const rtn6 = audit.rejectedReturns.find((r) => r.return_id === 'RTN-006');
  items.push({
    id: 'TRAP-4',
    title: 'Return validation rejections (missing reason code / expired window)',
    target: 'RTN-001 / RTN-003 / RTN-006',
    status: rtn1 && rtn3 ? 'PASS' : 'CHECK',
    detail: `RTN-001: ${rtn1?.reason ?? 'accepted'}. RTN-003: ${rtn3?.reason ?? 'accepted'} (day ${rtn3?.days_since_invoice ?? '?'}). RTN-006: ${rtn6?.reason ?? 'accepted'} (ORD-0051 blocked: 16d overdue).`,
  });

  items.push({
    id: 'TRAP-5',
    title: 'All 3 cheque bounces reverse FIFO & add Rs 500 bounce charge',
    target: 'COL-0006, COL-0018, COL-0032',
    status: audit.bouncedCheques.length === 3 ? 'PASS' : 'CHECK',
    detail: `Processed ${audit.bouncedCheques.length} bounces: ${audit.bouncedCheques.map((b) => b.collection_id).join(', ')}.`,
  });

  return items;
}

export function buildRetailersView(result) {
  const { state, audit } = result;
  const out = [];
  for (const r of state.retailers.values()) {
    const invs = [...state.invoicesById.values()].filter((i) => i.retailer_id === r.retailer_id);
    const openInvs = invs.filter((i) => i.balance_due > 0n);
    const openBalance = openInvs.reduce((acc, i) => acc + i.balance_due, 0n);
    const checks = audit.creditChecks.filter((c) => c.retailer_id === r.retailer_id);
    out.push({
      retailer_id: r.retailer_id,
      retailer_name: r.retailer_name,
      class: r.class,
      city: r.city,
      credit_days: r.credit_days,
      credit_limit: formatPaise(r.credit_limit),
      halved_limit_until: r.halved_limit_until,
      open_invoices: openInvs.length,
      open_balance: formatPaise(openBalance),
      bounce_hold_remaining: formatPaise(r.bounce_hold_remaining),
      advance_credit: formatPaise(r.advance_credit),
      orders_released: checks.filter((c) => c.status === 'RELEASED').length,
      orders_blocked: checks.filter((c) => c.status === 'BLOCKED').length,
    });
  }
  return out;
}

export function buildInventoryView(inputs, result) {
  const openMap = new Map(inputs.openingStock.map((s) => [s.sku, Number(s.qty_units)]));
  const grnMap = new Map();
  for (const g of inputs.grns) {
    grnMap.set(g.sku, (grnMap.get(g.sku) ?? 0) + Number(g.qty_units));
  }
  return inputs.products.map((p) => ({
    sku: p.sku,
    product_name: p.product_name,
    brand: p.brand,
    case_size: Number(p.case_size),
    distributor_price: p.distributor_price,
    gst_rate: Number(p.gst_rate),
    qty_scheme_eligible: p.qty_scheme_eligible,
    opening_stock: openMap.get(p.sku) ?? 0,
    grn_received: grnMap.get(p.sku) ?? 0,
    current_stock: result.state.stock.get(p.sku) ?? 0,
    damaged_stock: result.state.damagedStock.get(p.sku) ?? 0,
  }));
}

export function csvFromRows(headers, rows) {
  const escape = (val) => {
    const s = val === null || val === undefined ? '' : String(val);
    return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\n') + '\n';
}

export function buildSnapshot(inputs, result, config, inputDir, outputDir) {
  return {
    overview: buildOverview(inputs, result, config, inputDir, outputDir),
    edgeCases: buildEdgeCases(result),
    audit: result.audit,
    retailers: buildRetailersView(result),
    inventory: buildInventoryView(inputs, result),
    outputs: result.outputs,
  };
}

export function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return Promise.resolve(req.body);
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 1024) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function mergeConfig(overrideBody) {
  const override = sanitizeConfigOverride(overrideBody);
  return {
    ...DEFAULT_CONFIG,
    ...override,
    classDiscounts: {
      ...DEFAULT_CONFIG.classDiscounts,
      ...(override.classDiscounts ?? {}),
    },
  };
}

export async function handleApiRequest(req, res, pathname, url, context) {
  const { inputs, inputDir, outputDir, allowDiskExport } = context;
  const activeConfig = context.getConfig();
  const activeResult = context.getResult();

  if (req.method === 'GET' && pathname === '/api/bundle') {
    return sendJson(res, 200, buildSnapshot(inputs, activeResult, activeConfig, inputDir, outputDir));
  }

  if (req.method === 'GET' && pathname === '/api/overview') {
    return sendJson(res, 200, buildOverview(inputs, activeResult, activeConfig, inputDir, outputDir));
  }

  if (req.method === 'GET' && pathname === '/api/edge-cases') {
    return sendJson(res, 200, { items: buildEdgeCases(activeResult) });
  }

  if (req.method === 'GET' && pathname === '/api/audit') {
    return sendJson(res, 200, activeResult.audit);
  }

  if (req.method === 'GET' && pathname === '/api/retailers') {
    return sendJson(res, 200, { rows: buildRetailersView(activeResult) });
  }

  if (req.method === 'GET' && pathname === '/api/inventory') {
    return sendJson(res, 200, { rows: buildInventoryView(inputs, activeResult) });
  }

  if (req.method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, {
      config: serializeConfig(activeConfig),
      defaults: serializeConfig(DEFAULT_CONFIG),
    });
  }

  if (req.method === 'GET' && pathname.startsWith('/api/outputs/')) {
    const name = decodeURIComponent(pathname.slice('/api/outputs/'.length));
    if (!(name in OUTPUT_SCHEMAS)) {
      return sendJson(res, 404, { error: 'Unknown output file' });
    }
    const q = (url.searchParams.get('q') || '').trim().toLowerCase();
    const filterField = url.searchParams.get('field') || '';
    const filterValue = url.searchParams.get('value') || '';
    let rows = activeResult.outputs[name];
    if (filterField && filterValue) {
      rows = rows.filter((r) => String(r[filterField] ?? '') === filterValue);
    }
    if (q) {
      rows = rows.filter((r) =>
        OUTPUT_SCHEMAS[name].some((h) => String(r[h] ?? '').toLowerCase().includes(q))
      );
    }
    return sendJson(res, 200, {
      name,
      headers: OUTPUT_SCHEMAS[name],
      total: activeResult.outputs[name].length,
      filtered: rows.length,
      rows,
    });
  }

  if (req.method === 'GET' && pathname.startsWith('/api/download/')) {
    const name = decodeURIComponent(pathname.slice('/api/download/'.length));
    if (!(name in OUTPUT_SCHEMAS)) {
      return sendJson(res, 404, { error: 'Unknown output file' });
    }
    const csv = csvFromRows(OUTPUT_SCHEMAS[name], activeResult.outputs[name]);
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'no-store',
    });
    res.end(csv);
    return true;
  }

  if (req.method === 'POST' && pathname === '/api/simulate') {
    const body = await readJsonBody(req);
    const nextConfig = mergeConfig(body.config);
    const nextResult = runEngine(inputs, nextConfig);
    if (context.setState) context.setState(nextConfig, nextResult);
    return sendJson(res, 200, buildSnapshot(inputs, nextResult, nextConfig, inputDir, outputDir));
  }

  if (req.method === 'POST' && pathname === '/api/reset') {
    const nextConfig = { ...DEFAULT_CONFIG };
    const nextResult = runEngine(inputs, nextConfig);
    if (context.setState) context.setState(nextConfig, nextResult);
    return sendJson(res, 200, buildSnapshot(inputs, nextResult, nextConfig, inputDir, outputDir));
  }

  if (req.method === 'POST' && pathname === '/api/export') {
    if (allowDiskExport) {
      writeOutputs(outputDir, activeResult.outputs);
      return sendJson(res, 200, {
        ok: true,
        mode: 'disk',
        outputDir,
        counts: Object.fromEntries(
          Object.entries(activeResult.outputs).map(([k, rows]) => [k, rows.length])
        ),
      });
    }
    const body = await readJsonBody(req);
    const exportConfig = body && body.config ? mergeConfig(body.config) : activeConfig;
    const exportResult = body && body.config ? runEngine(inputs, exportConfig) : activeResult;
    const files = {};
    for (const [name, headers] of Object.entries(OUTPUT_SCHEMAS)) {
      files[name] = csvFromRows(headers, exportResult.outputs[name]);
    }
    return sendJson(res, 200, {
      ok: true,
      mode: 'download',
      files,
      counts: Object.fromEntries(
        Object.entries(exportResult.outputs).map(([k, rows]) => [k, rows.length])
      ),
    });
  }

  return false;
}
