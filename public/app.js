const store = {
  view: 'overview',
  q: '',
  overview: null,
  edgeCases: [],
  audit: null,
  retailers: [],
  inventory: [],
  outputs: {
    'order_status.csv': [],
    'invoices.csv': [],
    'collections_applied.csv': [],
    'statements.csv': [],
    'dispatch_list.csv': [],
  },
  sorts: {},
};

const LABELS = {
  RELEASED: 'Released',
  BLOCKED: 'Blocked',
  BACKORDER: 'Backorder',
  NONE: 'Current',
  REMINDER_1: 'Reminder 1',
  REMINDER_2: 'Reminder 2',
  CREDIT_HOLD: 'Credit hold',
  LEGAL_NOTICE: 'Legal notice',
  SALE: 'Sale',
  FREE_GOODS: 'Free goods',
  COMBO_DISCOUNT: 'Combo discount',
  CREDIT_NOTE: 'Credit note',
  APPLY: 'Apply',
  REVERSE: 'Reverse',
  BOUNCE_CHARGE: 'Bounce charge',
  OK: 'OK',
  DISPATCHED: 'Dispatched',
  BACKORDER_FILLED: 'Backorder filled',
  MANAGER_APPROVED: 'Manager approved',
  PARTIAL_STOCK: 'Partial stock',
  OUT_OF_STOCK: 'Out of stock',
  BOUNCE_HOLD: 'Bounce hold',
  OVERDUE_GT_15D: 'Overdue > 15d',
  CREDIT_LIMIT_EXCEEDED: 'Limit exceeded',
  REMINDER_2_NEEDS_APPROVAL: 'Needs approval',
  MISSING_REASON_CODE: 'Missing reason',
  RETURN_WINDOW_EXPIRED: 'Window expired',
  ORDER_NOT_DISPATCHED: 'Not dispatched',
  PASS: 'Pass',
  NOTE: 'Note',
  CHECK: 'Check',
  ACCEPTED: 'Accepted',
  YES: 'Yes',
};

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function money(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return esc(v);
  const abs = Math.abs(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `−${abs}` : abs;
}

function moneyPaise(p) {
  return money((p / 100).toFixed(2));
}

function toCents(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

function statusMark(val) {
  const s = String(val ?? '');
  const label = LABELS[s] || s;
  let cls = 'status';
  if (['RELEASED', 'PASS', 'APPLY', 'NONE', 'OK', 'DISPATCHED', 'BACKORDER_FILLED', 'MANAGER_APPROVED', 'ACCEPTED', 'YES', 'true'].includes(s)) cls = 'status status-ok';
  else if (['BLOCKED', 'LEGAL_NOTICE', 'CREDIT_HOLD', 'BOUNCE_HOLD', 'OVERDUE_GT_15D', 'CREDIT_LIMIT_EXCEEDED', 'BOUNCE_CHARGE', 'MISSING_REASON_CODE', 'RETURN_WINDOW_EXPIRED', 'ORDER_NOT_DISPATCHED'].includes(s)) cls = 'status status-err';
  else if (['BACKORDER', 'REMINDER_2', 'REMINDER_1', 'NOTE', 'REVERSE', 'REMINDER_2_NEEDS_APPROVAL', 'PARTIAL_STOCK', 'OUT_OF_STOCK'].includes(s)) cls = 'status status-warn';
  else if (['SALE', 'FREE_GOODS', 'COMBO_DISCOUNT', 'CREDIT_NOTE'].includes(s)) cls = 'status status-info';
  return `<span class="${cls}" title="${esc(s)}">${esc(label)}</span>`;
}

function notify(msg, kind = 'ok') {
  const b = document.getElementById('status-banner');
  document.getElementById('status-banner-text').textContent = msg;
  b.className = `notice ${kind}`;
  b.hidden = false;
}

function matchesSearch(obj, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  return Object.values(obj).some((val) => String(val ?? '').toLowerCase().includes(q));
}

function sortRows(rows, tableId) {
  const state = store.sorts[tableId];
  if (!state) return rows;
  const { key, dir } = state;
  const mult = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    const na = Number(va);
    const nb = Number(vb);
    if (va !== '' && vb !== '' && Number.isFinite(na) && Number.isFinite(nb)) {
      return (na - nb) * mult;
    }
    const sa = String(va ?? '');
    const sb = String(vb ?? '');
    return sa < sb ? -mult : sa > sb ? mult : 0;
  });
}

function bindSortableHead(tableId, columns, onSort) {
  const thead = document.querySelector(`#${tableId} thead`);
  if (!thead) return;
  const sort = store.sorts[tableId];
  thead.innerHTML = `<tr>${columns
    .map((c) => {
      const ind = sort && sort.key === c.key ? `<span class="sort-ind">${sort.dir === 'asc' ? '▲' : '▼'}</span>` : '';
      return `<th class="${c.align || ''}" data-sort="${esc(c.key)}">${esc(c.label)}${ind}</th>`;
    })
    .join('')}</tr>`;
  thead.querySelectorAll('th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      const cur = store.sorts[tableId];
      store.sorts[tableId] = {
        key,
        dir: cur && cur.key === key && cur.dir === 'asc' ? 'desc' : 'asc',
      };
      onSort();
    });
  });
}

const VIEW_META = {
  overview: { mod: 'Overview', label: 'Executive Summary' },
  orders: { mod: 'Order-to-Cash', label: 'Order Register' },
  dispatch: { mod: 'Order-to-Cash', label: 'Dispatch Queue' },
  invoices: { mod: 'Order-to-Cash', label: 'Invoices & Notes' },
  retailers: { mod: 'Finance & Credit', label: 'Retailer Accounts' },
  collections: { mod: 'Finance & Credit', label: 'Collections Ledger' },
  statements: { mod: 'Finance & Credit', label: 'Statements & Dunning' },
  inventory: { mod: 'Inventory', label: 'Stock Ledger' },
  edgecases: { mod: 'Governance', label: 'Verification Matrix' },
  audit: { mod: 'Governance', label: 'Exceptions & Audit' },
  config: { mod: 'Governance', label: 'Rule Configuration' },
};

const VIEW_CSV_FILE = {
  orders: 'order_status.csv',
  dispatch: 'dispatch_list.csv',
  invoices: 'invoices.csv',
  collections: 'collections_applied.csv',
  statements: 'statements.csv',
};

function switchView(view) {
  store.view = view;
  const meta = VIEW_META[view] || { mod: 'ERP', label: view };
  document.querySelectorAll('.side-link').forEach((s) => {
    s.classList.toggle('active', s.dataset.view === view);
  });
  document.getElementById('cmd-breadcrumb').innerHTML =
    `<span class="crumb-mod">${esc(meta.mod)}</span><span class="crumb-sep">/</span><strong>${esc(meta.label)}</strong>`;

  const csvFile = VIEW_CSV_FILE[view];
  const csvBtn = document.getElementById('cmd-view-csv');
  const csvSep = document.getElementById('cmd-csv-sep');
  if (csvFile) {
    csvBtn.href = `/api/download/${encodeURIComponent(csvFile)}`;
    document.getElementById('cmd-view-csv-label').textContent = `Download ${csvFile}`;
    csvBtn.hidden = false;
    csvSep.hidden = false;
  } else {
    csvBtn.hidden = true;
    csvSep.hidden = true;
  }

  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
  renderActiveView();
}

function populateSelect(id, values, placeholder) {
  const el = document.getElementById(id);
  const prev = el.value;
  el.innerHTML = `<option value="">${placeholder}</option>` + values.map((v) => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
  if (values.includes(prev)) el.value = prev;
}

function applyDensity(compact) {
  document.body.classList.toggle('compact', compact);
  document.getElementById('density-label').textContent = compact ? 'Compact' : 'Normal';
  try { localStorage.setItem('ps048_compact', compact ? '1' : '0'); } catch {}
}

function renderOverview() {
  const ov = store.overview;
  if (!ov) return;

  const baseName = ov.inputDir.split(/[/\\]/).filter(Boolean).pop() || 'dataset';
  document.getElementById('masthead-dataset').textContent = `T067 · Sep 15 – Oct 29`;

  document.getElementById('nc-orders').textContent = ov.counts.outputs['order_status.csv'] ?? 0;
  document.getElementById('nc-dispatch').textContent = ov.counts.outputs['dispatch_list.csv'] ?? 0;
  document.getElementById('nc-invoices').textContent = ov.counts.outputs['invoices.csv'] ?? 0;
  document.getElementById('nc-collections').textContent = ov.counts.outputs['collections_applied.csv'] ?? 0;
  document.getElementById('nc-statements').textContent = ov.counts.outputs['statements.csv'] ?? 0;
  document.getElementById('nc-retailers').textContent = ov.counts.retailers;
  document.getElementById('nc-inventory').textContent = ov.counts.products;
  document.getElementById('nc-ec').textContent = store.edgeCases.length;
  document.getElementById('nc-exceptions').textContent = ov.counts.rejectedReturns + ov.counts.bouncedCheques;

  document.getElementById('hero-net').textContent = `₹${money(ov.financials.netInvoicedTotal)}`;
  document.getElementById('lead-caption').textContent =
    `${ov.counts.releasedOrders} orders released and ${ov.counts.blockedOrders} blocked across ${ov.counts.retailers} retailers, producing ${ov.counts.outputs['invoices.csv']} posted invoice lines and ${ov.counts.outputs['dispatch_list.csv']} dispatch records.`;

  document.getElementById('lead-stack').innerHTML = `
    <div class="lead-stack-row"><dt>Open receivables (${ov.counts.openInvoices} items)</dt><dd>₹${money(ov.financials.openReceivables)}</dd></div>
    <div class="lead-stack-row"><dt>Interest accrued (${ov.config.interestAnnualPct}% p.a., past day ${ov.config.interestGraceDays})</dt><dd>₹${money(ov.financials.interestAccrued)}</dd></div>
    <div class="lead-stack-row"><dt>Bounced cheques (₹${(Number(ov.config.bounceChargePaise) / 100).toFixed(0)} fee each)</dt><dd class="${ov.counts.bouncedCheques ? 'alert' : ''}">${ov.counts.bouncedCheques}</dd></div>
    <div class="lead-stack-row"><dt>Returns accepted / rejected (${ov.config.returnWindowDays}d window)</dt><dd>${ov.counts.acceptedReturns} / ${ov.counts.rejectedReturns}</dd></div>
  `;

  const invs = store.outputs['invoices.csv'];
  const saleCount = invs.filter((r) => r.line_type === 'SALE').length;
  const freeCount = invs.filter((r) => r.line_type === 'FREE_GOODS').length;
  const comboCount = invs.filter((r) => r.line_type === 'COMBO_DISCOUNT').length;
  const cnCount = invs.filter((r) => r.line_type === 'CREDIT_NOTE').length;
  const grossCents = toCents(ov.financials.grossTotal);
  const schemeCents = toCents(ov.financials.schemeDiscTotal);
  const classCents = toCents(ov.financials.classDiscTotal);
  const taxableCents = grossCents - schemeCents - classCents;
  const gstCents = toCents(ov.financials.gstTotal);
  const netCents = toCents(ov.financials.netInvoicedTotal);

  document.querySelector('#fin-table tbody').innerHTML = `
    <tr><td>Gross merchandise value (sale + free goods)</td><td class="r num">${saleCount + freeCount}</td><td class="r num">${moneyPaise(grossCents)}</td></tr>
    <tr><td>Less: scheme discounts (quantity, value, combo)</td><td class="r num">${freeCount + comboCount}</td><td class="r num neg">(${moneyPaise(schemeCents)})</td></tr>
    <tr><td>Less: class discounts (A ${ov.config.classDiscounts.A}% · B ${ov.config.classDiscounts.B}% · C ${ov.config.classDiscounts.C}%)</td><td class="r num">—</td><td class="r num neg">(${moneyPaise(classCents)})</td></tr>
    <tr class="subtotal"><td>Net taxable value</td><td class="r num">—</td><td class="r num">${moneyPaise(taxableCents)}</td></tr>
    <tr><td>Add: output GST (5%, 12%, 18%)</td><td class="r num">—</td><td class="r num">${moneyPaise(gstCents)}</td></tr>
    <tr><td class="muted">Memo: credit notes included in net total</td><td class="r num muted">${cnCount}</td><td class="r num neg">${money(ov.financials.creditNotesTotal)}</td></tr>
    <tr class="grand-total"><td>Net invoiced total (incl. GST)</td><td class="r num">${invs.length}</td><td class="r num">${moneyPaise(netCents)}</td></tr>
  `;

  const blockedEntries = Object.entries(ov.blockedByReason).sort((a, b) => b[1] - a[1]);
  const totalBlocked = ov.counts.blockedOrders || 1;
  document.querySelector('#blocked-table tbody').innerHTML = blockedEntries.length
    ? blockedEntries
        .map(
          ([reason, count]) => `<tr class="clickable" data-block-reason="${esc(reason)}">
            <td>${statusMark(reason)}</td>
            <td class="r num">${count}</td>
            <td class="r num muted">${((count / totalBlocked) * 100).toFixed(0)}%</td>
          </tr>`
        )
        .join('')
    : `<tr><td colspan="3" class="muted">No blocked orders.</td></tr>`;

  document.querySelectorAll('#blocked-table tr[data-block-reason]').forEach((tr) => {
    tr.addEventListener('click', () => {
      document.getElementById('ord-status-filter').value = 'BLOCKED';
      document.getElementById('ord-reason-filter').value = tr.dataset.blockReason;
      switchView('orders');
    });
  });

  const stmts = store.outputs['statements.csv'];
  const latestDate = stmts.reduce((m, r) => (r.as_of > m ? r.as_of : m), '');
  const latestRows = stmts.filter((r) => r.as_of === latestDate);
  const buckets = [
    { key: 'NONE', range: '0', min: 0, max: 0, cls: 'ok' },
    { key: 'REMINDER_1', range: '1–7', min: 1, max: 7, cls: 'warn' },
    { key: 'REMINDER_2', range: '8–15', min: 8, max: 15, cls: 'warn' },
    { key: 'CREDIT_HOLD', range: '16–30', min: 16, max: 30, cls: 'danger' },
    { key: 'LEGAL_NOTICE', range: '> 30', min: 31, max: Infinity, cls: 'danger' },
  ];
  const bucketTotals = buckets.map((b) => {
    const matched = latestRows.filter((r) => Number(r.days_overdue) >= b.min && Number(r.days_overdue) <= b.max);
    return { ...b, cents: matched.reduce((a, r) => a + toCents(r.balance_due), 0) };
  });
  const maxCents = Math.max(1, ...bucketTotals.map((b) => b.cents));
  document.querySelector('#aging-table tbody').innerHTML = bucketTotals
    .map(
      (b) => `<tr>
        <td>${statusMark(b.key)}</td>
        <td class="muted">${b.range}</td>
        <td class="r num">${moneyPaise(b.cents)}</td>
        <td><div class="hair-bar"><div class="hair-bar-fill ${b.cls}" style="width:${Math.round((b.cents / maxCents) * 100)}%"></div></div></td>
      </tr>`
    )
    .join('');

  const flagged = [...store.retailers]
    .filter((r) => Number(r.bounce_hold_remaining) > 0 || r.halved_limit_until || Number(r.open_balance) > 0)
    .sort((a, b) => {
      const sa = (Number(a.bounce_hold_remaining) > 0 ? 1e9 : 0) + (a.halved_limit_until ? 5e8 : 0) + Number(a.open_balance);
      const sb = (Number(b.bounce_hold_remaining) > 0 ? 1e9 : 0) + (b.halved_limit_until ? 5e8 : 0) + Number(b.open_balance);
      return sb - sa;
    })
    .slice(0, 6);
  document.querySelector('#attention-table tbody').innerHTML = flagged
    .map((r) => {
      const cond = Number(r.bounce_hold_remaining) > 0
        ? statusMark('BOUNCE_HOLD')
        : r.halved_limit_until
          ? `<span class="status status-warn">50% till ${esc(r.halved_limit_until)}</span>`
          : `<span class="muted">Class ${esc(r.class)}</span>`;
      return `<tr class="clickable" data-retailer="${esc(r.retailer_id)}">
        <td><span class="cell-link">${esc(r.retailer_id)}</span> <span class="muted">${esc(r.retailer_name)}</span></td>
        <td>${cond}</td>
        <td class="r num">${money(r.open_balance)}</td>
      </tr>`;
    })
    .join('');
  document.querySelectorAll('#attention-table tr[data-retailer]').forEach((tr) => {
    tr.addEventListener('click', () => openRetailerDrawer(tr.dataset.retailer));
  });

  const pass = store.edgeCases.filter((e) => e.status === 'PASS').length;
  const note = store.edgeCases.filter((e) => e.status === 'NOTE').length;
  document.getElementById('ec-chip-summary').textContent = `${pass} pass · ${note} data-pack notes`;
  document.querySelector('#ec-mini-table tbody').innerHTML = store.edgeCases
    .map(
      (e) => `<tr>
        <td class="mono">${esc(e.id)}</td>
        <td class="mono muted">${esc(e.target)}</td>
        <td style="white-space:normal">${esc(e.title)}</td>
        <td>${statusMark(e.status)}</td>
      </tr>`
    )
    .join('');
}

function renderOrders() {
  const cols = [
    { key: 'order_id', label: 'Order ID' },
    { key: 'line_no', label: 'Line', align: 'r' },
    { key: 'sku', label: 'SKU' },
    { key: 'ordered_units', label: 'Ordered', align: 'r' },
    { key: 'rounded_units', label: 'Rounded', align: 'r' },
    { key: 'status', label: 'Status' },
    { key: 'allocated_units', label: 'Allocated', align: 'r' },
    { key: 'backorder_units', label: 'Backorder', align: 'r' },
    { key: 'reason', label: 'Reason' },
  ];
  bindSortableHead('tbl-orders', cols, renderOrders);

  const st = document.getElementById('ord-status-filter').value;
  const rs = document.getElementById('ord-reason-filter').value;
  const rows = sortRows(
    store.outputs['order_status.csv'].filter((r) => {
      if (st && r.status !== st) return false;
      if (rs && r.reason !== rs) return false;
      return matchesSearch(r, store.q);
    }),
    'tbl-orders'
  );
  document.getElementById('ord-count').textContent = `${rows.length} of ${store.outputs['order_status.csv'].length} rows`;

  document.querySelector('#tbl-orders tbody').innerHTML = rows
    .map(
      (r) => `<tr class="clickable" data-order="${esc(r.order_id)}">
        <td><span class="cell-link">${esc(r.order_id)}</span></td>
        <td class="r num">${esc(r.line_no)}</td>
        <td class="mono">${esc(r.sku)}</td>
        <td class="r num">${esc(r.ordered_units)}</td>
        <td class="r num ${r.rounded_units !== r.ordered_units ? 'neg' : ''}">${esc(r.rounded_units)}</td>
        <td>${statusMark(r.status)}</td>
        <td class="r num">${esc(r.allocated_units)}</td>
        <td class="r num ${r.backorder_units > 0 ? 'neg' : ''}">${esc(r.backorder_units)}</td>
        <td>${statusMark(r.reason)}</td>
      </tr>`
    )
    .join('');
  document.querySelectorAll('#tbl-orders tr[data-order]').forEach((tr) => {
    tr.addEventListener('click', () => openOrderDrawer(tr.dataset.order));
  });
}

function renderDispatch() {
  const cols = [
    { key: 'dispatch_date', label: 'Date' },
    { key: 'order_id', label: 'Order ID' },
    { key: 'retailer_id', label: 'Retailer' },
    { key: 'class', label: 'Class', align: 'c' },
    { key: 'sku', label: 'SKU' },
    { key: 'units', label: 'Units dispatched', align: 'r' },
  ];
  bindSortableHead('tbl-dispatch', cols, renderDispatch);
  const cls = document.getElementById('dsp-class-filter').value;
  const dt = document.getElementById('dsp-date-filter').value;
  const rows = sortRows(
    store.outputs['dispatch_list.csv'].filter((r) => {
      if (cls && r.class !== cls) return false;
      if (dt && r.dispatch_date !== dt) return false;
      return matchesSearch(r, store.q);
    }),
    'tbl-dispatch'
  );
  const totalUnits = rows.reduce((a, r) => a + Number(r.units), 0);
  document.getElementById('dsp-count').textContent = `${rows.length} of ${store.outputs['dispatch_list.csv'].length} lines`;
  document.querySelector('#tbl-dispatch tbody').innerHTML = rows
    .map(
      (r) => `<tr>
        <td class="num">${esc(r.dispatch_date)}</td>
        <td><span class="cell-link" data-order="${esc(r.order_id)}">${esc(r.order_id)}</span></td>
        <td><span class="cell-link" data-retailer="${esc(r.retailer_id)}">${esc(r.retailer_id)}</span></td>
        <td class="c">${esc(r.class)}</td>
        <td class="mono">${esc(r.sku)}</td>
        <td class="r num">${Number(r.units).toLocaleString('en-IN')}</td>
      </tr>`
    )
    .join('');
  document.querySelector('#tbl-dispatch tfoot').innerHTML = `<tr><td colspan="5">Total units (${rows.length} lines)</td><td class="r">${totalUnits.toLocaleString('en-IN')}</td></tr>`;
  bindInlineLinks('#tbl-dispatch');
}

function renderInvoices() {
  const cols = [
    { key: 'invoice_id', label: 'Invoice ID' },
    { key: 'order_id', label: 'Order' },
    { key: 'invoice_date', label: 'Date' },
    { key: 'due_date', label: 'Due' },
    { key: 'sku', label: 'SKU' },
    { key: 'units', label: 'Units', align: 'r' },
    { key: 'line_type', label: 'Type' },
    { key: 'gross_value', label: 'Gross', align: 'r' },
    { key: 'scheme_discount', label: 'Scheme', align: 'r' },
    { key: 'class_discount', label: 'Class', align: 'r' },
    { key: 'taxable_value', label: 'Taxable', align: 'r' },
    { key: 'gst_rate', label: 'GST', align: 'r' },
    { key: 'gst_amount', label: 'Tax', align: 'r' },
    { key: 'line_total', label: 'Total (₹)', align: 'r' },
  ];
  bindSortableHead('tbl-invoices', cols, renderInvoices);

  const lt = document.getElementById('inv-type-filter').value;
  const gst = document.getElementById('inv-gst-filter').value;
  const rows = sortRows(
    store.outputs['invoices.csv'].filter((r) => {
      if (lt && r.line_type !== lt) return false;
      if (gst !== '' && String(r.gst_rate) !== gst) return false;
      return matchesSearch(r, store.q);
    }),
    'tbl-invoices'
  );
  const sum = (k) => rows.reduce((a, r) => a + toCents(r[k]), 0);
  document.getElementById('inv-count').textContent = `${rows.length} of ${store.outputs['invoices.csv'].length} lines`;
  document.querySelector('#tbl-invoices tbody').innerHTML = rows
    .map(
      (r) => `<tr>
        <td class="mono">${esc(r.invoice_id)}</td>
        <td><span class="cell-link" data-order="${esc(r.order_id)}">${esc(r.order_id)}</span></td>
        <td class="num">${esc(r.invoice_date)}</td>
        <td class="num">${esc(r.due_date)}</td>
        <td class="mono">${esc(r.sku || '—')}</td>
        <td class="r num">${esc(r.units)}</td>
        <td>${statusMark(r.line_type)}</td>
        <td class="r num ${toCents(r.gross_value) < 0 ? 'neg' : ''}">${money(r.gross_value)}</td>
        <td class="r num ${toCents(r.scheme_discount) < 0 ? 'neg' : ''}">${money(r.scheme_discount)}</td>
        <td class="r num ${toCents(r.class_discount) < 0 ? 'neg' : ''}">${money(r.class_discount)}</td>
        <td class="r num ${toCents(r.taxable_value) < 0 ? 'neg' : ''}">${money(r.taxable_value)}</td>
        <td class="r num muted">${esc(r.gst_rate)}%</td>
        <td class="r num ${toCents(r.gst_amount) < 0 ? 'neg' : ''}">${money(r.gst_amount)}</td>
        <td class="r num ${toCents(r.line_total) < 0 ? 'neg' : ''}"><strong>${money(r.line_total)}</strong></td>
      </tr>`
    )
    .join('');

  document.querySelector('#tbl-invoices tfoot').innerHTML = `<tr>
    <td colspan="7">Totals (${rows.length} lines)</td>
    <td class="r">${moneyPaise(sum('gross_value'))}</td>
    <td class="r">${moneyPaise(sum('scheme_discount'))}</td>
    <td class="r">${moneyPaise(sum('class_discount'))}</td>
    <td class="r">${moneyPaise(sum('taxable_value'))}</td>
    <td></td>
    <td class="r">${moneyPaise(sum('gst_amount'))}</td>
    <td class="r">${moneyPaise(sum('line_total'))}</td>
  </tr>`;
  bindInlineLinks('#tbl-invoices');
}

function renderCollections() {
  const cols = [
    { key: 'collection_id', label: 'Collection ID' },
    { key: 'retailer_id', label: 'Retailer' },
    { key: 'invoice_id', label: 'Invoice / charge' },
    { key: 'applied_amount', label: 'Amount (₹)', align: 'r' },
    { key: 'action', label: 'Action' },
  ];
  bindSortableHead('tbl-collections', cols, renderCollections);

  const act = document.getElementById('col-action-filter').value;
  const rows = sortRows(
    store.outputs['collections_applied.csv'].filter((r) => {
      if (act && r.action !== act) return false;
      return matchesSearch(r, store.q);
    }),
    'tbl-collections'
  );
  const sum = rows.reduce((a, r) => a + toCents(r.applied_amount), 0);
  document.getElementById('col-count').textContent = `${rows.length} of ${store.outputs['collections_applied.csv'].length} entries`;
  document.querySelector('#tbl-collections tbody').innerHTML = rows
    .map(
      (r) => `<tr>
        <td class="mono">${esc(r.collection_id)}</td>
        <td><span class="cell-link" data-retailer="${esc(r.retailer_id)}">${esc(r.retailer_id)}</span></td>
        <td class="mono">${esc(r.invoice_id)}</td>
        <td class="r num">${money(r.applied_amount)}</td>
        <td>${statusMark(r.action)}</td>
      </tr>`
    )
    .join('');
  document.querySelector('#tbl-collections tfoot').innerHTML = `<tr><td colspan="3">Sum of displayed entries (${rows.length})</td><td class="r">${moneyPaise(sum)}</td><td></td></tr>`;
  bindInlineLinks('#tbl-collections');
}

function renderStatements() {
  const cols = [
    { key: 'as_of', label: 'As of' },
    { key: 'retailer_id', label: 'Retailer' },
    { key: 'invoice_id', label: 'Open item' },
    { key: 'due_date', label: 'Due date' },
    { key: 'balance_due', label: 'Balance (₹)', align: 'r' },
    { key: 'days_overdue', label: 'Overdue', align: 'r' },
    { key: 'interest_accrued', label: 'Interest (₹)', align: 'r' },
    { key: 'dunning_level', label: 'Dunning level' },
    { key: 'credit_hold', label: 'Hold', align: 'c' },
  ];
  bindSortableHead('tbl-statements', cols, renderStatements);

  const dt = document.getElementById('stmt-date-filter').value;
  const lvl = document.getElementById('stmt-level-filter').value;
  const hld = document.getElementById('stmt-hold-filter').value;
  const rows = sortRows(
    store.outputs['statements.csv'].filter((r) => {
      if (dt && r.as_of !== dt) return false;
      if (lvl && r.dunning_level !== lvl) return false;
      if (hld && r.credit_hold !== hld) return false;
      return matchesSearch(r, store.q);
    }),
    'tbl-statements'
  );
  const sumBal = rows.reduce((a, r) => a + toCents(r.balance_due), 0);
  const sumInt = rows.reduce((a, r) => a + toCents(r.interest_accrued), 0);
  document.getElementById('stmt-count').textContent = `${rows.length} of ${store.outputs['statements.csv'].length} open items`;
  document.querySelector('#tbl-statements tbody').innerHTML = rows
    .map(
      (r) => `<tr>
        <td class="num">${esc(r.as_of)}</td>
        <td><span class="cell-link" data-retailer="${esc(r.retailer_id)}">${esc(r.retailer_id)}</span></td>
        <td class="mono">${esc(r.invoice_id)}</td>
        <td class="num">${esc(r.due_date)}</td>
        <td class="r num">${money(r.balance_due)}</td>
        <td class="r num ${Number(r.days_overdue) > 15 ? 'neg' : ''}">${esc(r.days_overdue)}d</td>
        <td class="r num">${money(r.interest_accrued)}</td>
        <td>${statusMark(r.dunning_level)}</td>
        <td class="c">${r.credit_hold === 'true' ? '<span class="status status-err">Hold</span>' : '<span class="muted">—</span>'}</td>
      </tr>`
    )
    .join('');
  document.querySelector('#tbl-statements tfoot').innerHTML = `<tr><td colspan="4">Displayed totals (${rows.length} open items)</td><td class="r">${moneyPaise(sumBal)}</td><td></td><td class="r">${moneyPaise(sumInt)}</td><td colspan="2"></td></tr>`;
  bindInlineLinks('#tbl-statements');
}

function renderRetailers() {
  const cols = [
    { key: 'retailer_id', label: 'ID' },
    { key: 'retailer_name', label: 'Account name' },
    { key: 'class', label: 'Class', align: 'c' },
    { key: 'city', label: 'City' },
    { key: 'credit_days', label: 'Terms', align: 'r' },
    { key: 'credit_limit', label: 'Limit (₹)', align: 'r' },
    { key: 'halved_limit_until', label: '50% cap until' },
    { key: 'open_invoices', label: 'Open inv', align: 'r' },
    { key: 'open_balance', label: 'Balance (₹)', align: 'r' },
    { key: 'bounce_hold_remaining', label: 'Bounce hold', align: 'r' },
    { key: 'advance_credit', label: 'Advance', align: 'r' },
    { key: 'orders_released', label: 'Rel', align: 'r' },
    { key: 'orders_blocked', label: 'Blk', align: 'r' },
  ];
  bindSortableHead('tbl-retailers', cols, renderRetailers);

  const cls = document.getElementById('ret-class-filter').value;
  const rows = sortRows(
    store.retailers.filter((r) => {
      if (cls && r.class !== cls) return false;
      return matchesSearch(r, store.q);
    }),
    'tbl-retailers'
  );
  document.getElementById('ret-count').textContent = `${rows.length} accounts`;

  const sumBal = rows.reduce((a, r) => a + toCents(r.open_balance), 0);
  const sumHold = rows.reduce((a, r) => a + toCents(r.bounce_hold_remaining), 0);
  const sumAdv = rows.reduce((a, r) => a + toCents(r.advance_credit), 0);
  document.querySelector('#tbl-retailers tbody').innerHTML = rows
    .map(
      (r) => `<tr class="clickable" data-retailer="${esc(r.retailer_id)}">
        <td><span class="cell-link">${esc(r.retailer_id)}</span></td>
        <td>${esc(r.retailer_name)}</td>
        <td class="c">${esc(r.class)}</td>
        <td class="muted">${esc(r.city)}</td>
        <td class="r num">${r.class === 'A' ? `${r.credit_days}+7` : r.credit_days}d</td>
        <td class="r num">${money(r.credit_limit)}</td>
        <td class="num">${r.halved_limit_until ? `<span class="status status-warn">${esc(r.halved_limit_until)}</span>` : '<span class="muted">—</span>'}</td>
        <td class="r num">${r.open_invoices}</td>
        <td class="r num"><strong>${money(r.open_balance)}</strong></td>
        <td class="r num ${Number(r.bounce_hold_remaining) > 0 ? 'neg' : 'muted'}">${money(r.bounce_hold_remaining)}</td>
        <td class="r num">${money(r.advance_credit)}</td>
        <td class="r num">${r.orders_released}</td>
        <td class="r num ${r.orders_blocked > 0 ? 'neg' : 'muted'}">${r.orders_blocked}</td>
      </tr>`
    )
    .join('');
  document.querySelector('#tbl-retailers tfoot').innerHTML = `<tr><td colspan="8">Totals (${rows.length} accounts)</td><td class="r">${moneyPaise(sumBal)}</td><td class="r">${moneyPaise(sumHold)}</td><td class="r">${moneyPaise(sumAdv)}</td><td colspan="2"></td></tr>`;
  document.querySelectorAll('#tbl-retailers tr[data-retailer]').forEach((tr) => {
    tr.addEventListener('click', () => openRetailerDrawer(tr.dataset.retailer));
  });
}

function renderInventory() {
  const cols = [
    { key: 'sku', label: 'SKU' },
    { key: 'product_name', label: 'Product' },
    { key: 'brand', label: 'Brand' },
    { key: 'case_size', label: 'Case', align: 'r' },
    { key: 'distributor_price', label: 'Dist. price (₹)', align: 'r' },
    { key: 'gst_rate', label: 'GST', align: 'r' },
    { key: 'qty_scheme_eligible', label: 'Qty scheme', align: 'c' },
    { key: 'opening_stock', label: 'Opening', align: 'r' },
    { key: 'grn_received', label: 'GRN in', align: 'r' },
    { key: 'current_stock', label: 'On hand', align: 'r' },
    { key: 'damaged_stock', label: 'Damaged', align: 'r' },
  ];
  bindSortableHead('tbl-inventory', cols, renderInventory);

  const br = document.getElementById('invt-brand-filter').value;
  const sc = document.getElementById('invt-scheme-filter').value;
  const rows = sortRows(
    store.inventory.filter((i) => {
      if (br && i.brand !== br) return false;
      if (sc && String(i.qty_scheme_eligible) !== sc) return false;
      return matchesSearch(i, store.q);
    }),
    'tbl-inventory'
  );
  document.getElementById('invt-count').textContent = `${rows.length} SKUs`;

  const sumOpen = rows.reduce((a, r) => a + r.opening_stock, 0);
  const sumGrn = rows.reduce((a, r) => a + r.grn_received, 0);
  const sumCur = rows.reduce((a, r) => a + r.current_stock, 0);
  const sumDmg = rows.reduce((a, r) => a + r.damaged_stock, 0);
  document.querySelector('#tbl-inventory tbody').innerHTML = rows
    .map(
      (i) => `<tr>
        <td class="mono">${esc(i.sku)}</td>
        <td>${esc(i.product_name)}</td>
        <td class="muted">${esc(i.brand)}</td>
        <td class="r num">${i.case_size}</td>
        <td class="r num">${money(i.distributor_price)}</td>
        <td class="r num muted">${i.gst_rate}%</td>
        <td class="c">${i.qty_scheme_eligible === 'true' ? statusMark('YES') : '<span class="muted">—</span>'}</td>
        <td class="r num">${i.opening_stock.toLocaleString('en-IN')}</td>
        <td class="r num">${i.grn_received.toLocaleString('en-IN')}</td>
        <td class="r num"><strong>${i.current_stock.toLocaleString('en-IN')}</strong></td>
        <td class="r num ${i.damaged_stock > 0 ? 'neg' : 'muted'}">${i.damaged_stock}</td>
      </tr>`
    )
    .join('');
  document.querySelector('#tbl-inventory tfoot').innerHTML = `<tr><td colspan="7">Total units (${rows.length} SKUs)</td><td class="r">${sumOpen.toLocaleString('en-IN')}</td><td class="r">${sumGrn.toLocaleString('en-IN')}</td><td class="r">${sumCur.toLocaleString('en-IN')}</td><td class="r">${sumDmg}</td></tr>`;
}

function renderEdgeCases() {
  const pass = store.edgeCases.filter((e) => e.status === 'PASS').length;
  const note = store.edgeCases.filter((e) => e.status === 'NOTE').length;
  const chk = store.edgeCases.filter((e) => e.status === 'CHECK').length;
  document.getElementById('ec-full-meta').textContent = `${pass} pass · ${note} data-pack notes · ${chk} check`;
  document.querySelector('#tbl-edgecases tbody').innerHTML = store.edgeCases
    .map(
      (e) => `<tr>
        <td class="mono">${esc(e.id)}</td>
        <td class="mono muted">${esc(e.target)}</td>
        <td>${esc(e.title)}</td>
        <td>${statusMark(e.status)}</td>
        <td>${esc(e.detail)}</td>
      </tr>`
    )
    .join('');
}

function renderSimpleTable(id, rows, cols) {
  const thead = document.querySelector(`#${id} thead`);
  const tbody = document.querySelector(`#${id} tbody`);
  thead.innerHTML = `<tr>${cols.map((c) => `<th class="${c.align || ''}">${esc(c.label)}</th>`).join('')}</tr>`;
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="${cols.length}" class="muted">None recorded.</td></tr>`;
    return;
  }
  tbody.innerHTML = rows
    .map(
      (r) =>
        `<tr>${cols
          .map((c) => {
            const v = r[c.key];
            const out = c.fmt ? c.fmt(v, r) : esc(v ?? '—');
            return `<td class="${c.align || ''} ${c.mono ? 'mono' : ''}">${out}</td>`;
          })
          .join('')}</tr>`
    )
    .join('');
}

function renderAudit() {
  const a = store.audit;
  if (!a) return;
  document.getElementById('aud-acc-cnt').textContent = `${a.acceptedReturns.length} records`;
  document.getElementById('aud-rej-cnt').textContent = `${a.rejectedReturns.length} records`;
  document.getElementById('aud-bnc-cnt').textContent = `${a.bouncedCheques.length} records`;
  document.getElementById('aud-grn-cnt').textContent = `${a.grnsProcessed.length} receipts`;
  document.getElementById('aud-int-cnt').textContent = `${a.interestCharges.length} entries`;
  document.getElementById('aud-cc-cnt').textContent = `${a.creditChecks.length} checks`;

  renderSimpleTable('tbl-acc-ret', a.acceptedReturns, [
    { key: 'return_id', label: 'Return', mono: true },
    { key: 'order_id', label: 'Order', fmt: (v) => `<span class="cell-link" data-order="${esc(v)}">${esc(v)}</span>` },
    { key: 'sku', label: 'SKU', mono: true },
    { key: 'qty_units', label: 'Qty', align: 'r' },
    { key: 'clawback', label: 'Clawback', fmt: (v) => (v ? statusMark('YES') : '<span class="muted">No</span>') },
    { key: 'credit_total', label: 'Credit (₹)', align: 'r', fmt: (v) => money(v) },
  ]);
  renderSimpleTable('tbl-rej-ret', a.rejectedReturns, [
    { key: 'return_id', label: 'Return', mono: true },
    { key: 'order_id', label: 'Order', mono: true },
    { key: 'sku', label: 'SKU', mono: true },
    { key: 'qty_units', label: 'Qty', align: 'r' },
    { key: 'reason', label: 'Reason', fmt: (v) => statusMark(v) },
  ]);
  renderSimpleTable('tbl-bounces', a.bouncedCheques, [
    { key: 'collection_id', label: 'Collection', mono: true },
    { key: 'retailer_id', label: 'Retailer', fmt: (v) => `<span class="cell-link" data-retailer="${esc(v)}">${esc(v)}</span>` },
    { key: 'date', label: 'Date' },
    { key: 'cheque_amount', label: 'Cheque (₹)', align: 'r', fmt: (v) => money(v) },
    { key: 'bounce_charge', label: 'Fee (₹)', align: 'r', fmt: (v) => money(v) },
  ]);
  renderSimpleTable('tbl-grns', a.grnsProcessed, [
    { key: 'grn_id', label: 'GRN ID', mono: true },
    { key: 'date', label: 'Date' },
    { key: 'lines', label: 'SKU lines', align: 'r' },
  ]);
  renderSimpleTable('tbl-interest', a.interestCharges, [
    { key: 'collection_id', label: 'Collection', mono: true },
    { key: 'retailer_id', label: 'Retailer', mono: true },
    { key: 'invoice_id', label: 'Invoice', mono: true },
    { key: 'date', label: 'Pay date' },
    { key: 'days_overdue', label: 'Overdue', align: 'r' },
    { key: 'delta_days', label: 'Days billed', align: 'r' },
    { key: 'principal', label: 'Principal (₹)', align: 'r', fmt: (v) => money(v) },
    { key: 'interest', label: 'Interest (₹)', align: 'r', fmt: (v) => money(v) },
  ]);
  const intTotal = a.interestCharges.reduce((acc, r) => acc + toCents(r.interest), 0);
  document.querySelector('#tbl-interest tfoot').innerHTML = `<tr><td colspan="7">Total interest accrued (${a.interestCharges.length} entries)</td><td class="r">${moneyPaise(intTotal)}</td></tr>`;

  const ccCols = [
    { key: 'order_id', label: 'Order' },
    { key: 'retailer_id', label: 'Retailer' },
    { key: 'date', label: 'Date' },
    { key: 'dunning_level', label: 'Dunning' },
    { key: 'max_days_overdue', label: 'Overdue', align: 'r' },
    { key: 'manager_approval', label: 'Approval', align: 'c' },
    { key: 'effective_limit', label: 'Limit (₹)', align: 'r' },
    { key: 'outstanding', label: 'Open (₹)', align: 'r' },
    { key: 'order_total', label: 'Order (₹)', align: 'r' },
    { key: 'projected', label: 'Projected (₹)', align: 'r' },
    { key: 'status', label: 'Decision' },
    { key: 'reason', label: 'Rule' },
  ];
  bindSortableHead('tbl-credit', ccCols, renderAudit);
  const ccRows = sortRows(a.creditChecks.filter((c) => matchesSearch(c, store.q)), 'tbl-credit');
  document.querySelector('#tbl-credit tbody').innerHTML = ccRows
    .map(
      (c) => `<tr class="clickable" data-order="${esc(c.order_id)}">
        <td><span class="cell-link">${esc(c.order_id)}</span></td>
        <td><span class="cell-link" data-retailer="${esc(c.retailer_id)}">${esc(c.retailer_id)}</span></td>
        <td class="num">${esc(c.date)}</td>
        <td>${statusMark(c.dunning_level)}</td>
        <td class="r num">${c.max_days_overdue}d</td>
        <td class="c">${c.manager_approval ? statusMark('YES') : '<span class="muted">—</span>'}</td>
        <td class="r num">${money(c.effective_limit)}</td>
        <td class="r num">${money(c.outstanding)}</td>
        <td class="r num">${money(c.order_total)}</td>
        <td class="r num">${money(c.projected)}</td>
        <td>${statusMark(c.status)}</td>
        <td>${statusMark(c.reason)}</td>
      </tr>`
    )
    .join('');
  bindInlineLinks('#view-audit');
  document.querySelectorAll('#tbl-credit tr[data-order]').forEach((tr) => {
    tr.addEventListener('click', () => openOrderDrawer(tr.dataset.order));
  });
}

function populateConfigForm() {
  const cfg = store.overview?.config;
  if (!cfg) return;
  const f = document.getElementById('config-form');
  f.classA.value = cfg.classDiscounts.A;
  f.classB.value = cfg.classDiscounts.B;
  f.classC.value = cfg.classDiscounts.C;
  f.earlySettlementDays.value = cfg.earlySettlementDays;
  f.earlySettlementPct.value = cfg.earlySettlementPct;
  f.interestAnnualPct.value = cfg.interestAnnualPct;
  f.interestGraceDays.value = cfg.interestGraceDays;
  f.interestYearDays.value = cfg.interestYearDays;
  f.returnWindowDays.value = cfg.returnWindowDays;
  f.bounceChargePaise.value = cfg.bounceChargePaise;
  f.legalNoticeHalveDays.value = cfg.legalNoticeHalveDays;
  f.comboDiscountGstRate.value = cfg.comboDiscountGstRate;
  f.partialAllocFullCasesOnly.checked = Boolean(cfg.partialAllocFullCasesOnly);
  f.allowStackingQtyAndValue.checked = Boolean(cfg.allowStackingQtyAndValue);
  f.creditLimitCheckUsesPendingReleased.checked = Boolean(cfg.creditLimitCheckUsesPendingReleased);
  f.managerApprovalOverridesCreditLimit.checked = Boolean(cfg.managerApprovalOverridesCreditLimit);
}

function renderActiveView() {
  switch (store.view) {
    case 'overview': renderOverview(); break;
    case 'orders': renderOrders(); break;
    case 'dispatch': renderDispatch(); break;
    case 'invoices': renderInvoices(); break;
    case 'collections': renderCollections(); break;
    case 'statements': renderStatements(); break;
    case 'retailers': renderRetailers(); break;
    case 'inventory': renderInventory(); break;
    case 'edgecases': renderEdgeCases(); break;
    case 'audit': renderAudit(); break;
    case 'config': populateConfigForm(); break;
  }
}

function openDrawer(kicker, title, html) {
  document.getElementById('drawer-kicker').textContent = kicker;
  document.getElementById('drawer-title').textContent = title;
  document.getElementById('drawer-body').innerHTML = html;
  document.getElementById('drawer-backdrop').hidden = false;
  document.getElementById('drawer').classList.add('open');
  document.getElementById('drawer').setAttribute('aria-hidden', 'false');
  bindInlineLinks('#drawer-body');
}

function closeDrawer() {
  document.getElementById('drawer-backdrop').hidden = true;
  document.getElementById('drawer').classList.remove('open');
  document.getElementById('drawer').setAttribute('aria-hidden', 'true');
}

function openOrderDrawer(orderId) {
  const cc = store.audit?.creditChecks.find((c) => c.order_id === orderId);
  const statuses = store.outputs['order_status.csv'].filter((r) => r.order_id === orderId);
  const invLines = store.outputs['invoices.csv'].filter((r) => r.order_id === orderId);
  const rets = [...(store.audit?.acceptedReturns || []), ...(store.audit?.rejectedReturns || [])].filter((r) => r.order_id === orderId);

  const html = `
    ${cc ? `<div class="kv-strip">
      <div class="kv-item"><span>Retailer</span><strong><span class="cell-link" data-retailer="${esc(cc.retailer_id)}">${esc(cc.retailer_id)}</span></strong></div>
      <div class="kv-item"><span>Order date</span><strong>${esc(cc.date)}</strong></div>
      <div class="kv-item"><span>Decision</span><strong>${statusMark(cc.status)}</strong></div>
      <div class="kv-item"><span>Rule</span><strong>${statusMark(cc.reason)}</strong></div>
      <div class="kv-item"><span>Dunning</span><strong>${statusMark(cc.dunning_level)} · ${cc.max_days_overdue}d</strong></div>
      <div class="kv-item"><span>Manager approval</span><strong>${cc.manager_approval ? 'Yes' : 'No'}</strong></div>
      <div class="kv-item"><span>Outstanding</span><strong>₹${money(cc.outstanding)}</strong></div>
      <div class="kv-item"><span>Order value</span><strong>₹${money(cc.order_total)}</strong></div>
      <div class="kv-item"><span>Projected exposure</span><strong>₹${money(cc.projected)}</strong></div>
      <div class="kv-item"><span>Effective limit</span><strong>₹${money(cc.effective_limit)}</strong></div>
    </div>` : ''}
    <h4 class="drawer-subhead">Line status history (${statuses.length})</h4>
    <table class="sheet-table"><thead><tr><th>Line</th><th>SKU</th><th class="r">Ord</th><th class="r">Rnd</th><th>Status</th><th class="r">Alloc</th><th class="r">BO</th><th>Reason</th></tr></thead>
    <tbody>${statuses.map((s) => `<tr><td class="r num">${s.line_no}</td><td class="mono">${esc(s.sku)}</td><td class="r num">${s.ordered_units}</td><td class="r num">${s.rounded_units}</td><td>${statusMark(s.status)}</td><td class="r num">${s.allocated_units}</td><td class="r num">${s.backorder_units}</td><td>${statusMark(s.reason)}</td></tr>`).join('')}</tbody></table>
    <h4 class="drawer-subhead">Posted invoice &amp; credit note lines (${invLines.length})</h4>
    ${invLines.length ? `<table class="sheet-table"><thead><tr><th>Invoice</th><th>Type</th><th>SKU</th><th class="r">Units</th><th class="r">Total (₹)</th></tr></thead>
    <tbody>${invLines.map((i) => `<tr><td class="mono">${esc(i.invoice_id)}</td><td>${statusMark(i.line_type)}</td><td class="mono">${esc(i.sku || '—')}</td><td class="r num">${i.units}</td><td class="r num ${toCents(i.line_total) < 0 ? 'neg' : ''}">${money(i.line_total)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No invoice lines posted.</p>'}
    ${rets.length ? `<h4 class="drawer-subhead">Returns (${rets.length})</h4>
    <table class="sheet-table"><thead><tr><th>Return</th><th>SKU</th><th class="r">Qty</th><th>Type</th><th>Outcome</th></tr></thead>
    <tbody>${rets.map((r) => `<tr><td class="mono">${esc(r.return_id)}</td><td class="mono">${esc(r.sku)}</td><td class="r num">${r.qty_units}</td><td>${esc(r.return_type)}</td><td>${r.credit_total ? `${statusMark('ACCEPTED')} ₹${money(r.credit_total)}` : statusMark(r.reason)}</td></tr>`).join('')}</tbody></table>` : ''}
  `;
  openDrawer('Order record', orderId, html);
}

function openRetailerDrawer(retailerId) {
  const r = store.retailers.find((x) => x.retailer_id === retailerId);
  if (!r) return;
  const checks = (store.audit?.creditChecks || []).filter((c) => c.retailer_id === retailerId);
  const cols = store.outputs['collections_applied.csv'].filter((c) => c.retailer_id === retailerId);
  const stmts = store.outputs['statements.csv'].filter((s) => s.retailer_id === retailerId);
  const html = `
    <div class="kv-strip">
      <div class="kv-item"><span>Account</span><strong>${esc(r.retailer_name)}</strong></div>
      <div class="kv-item"><span>Class / City</span><strong>${esc(r.class)} · ${esc(r.city)}</strong></div>
      <div class="kv-item"><span>Credit limit</span><strong>₹${money(r.credit_limit)}</strong></div>
      <div class="kv-item"><span>50% cap until</span><strong>${r.halved_limit_until || '—'}</strong></div>
      <div class="kv-item"><span>Open balance</span><strong>₹${money(r.open_balance)} (${r.open_invoices} inv)</strong></div>
      <div class="kv-item"><span>Bounce hold</span><strong class="${Number(r.bounce_hold_remaining) > 0 ? 'neg' : ''}">₹${money(r.bounce_hold_remaining)}</strong></div>
      <div class="kv-item"><span>Advance credit</span><strong>₹${money(r.advance_credit)}</strong></div>
      <div class="kv-item"><span>Orders</span><strong>${r.orders_released} released / ${r.orders_blocked} blocked</strong></div>
    </div>
    <h4 class="drawer-subhead">Order decisions (${checks.length})</h4>
    ${checks.length ? `<table class="sheet-table"><thead><tr><th>Order</th><th>Date</th><th class="r">Value (₹)</th><th>Status</th><th>Rule</th></tr></thead>
    <tbody>${checks.map((c) => `<tr><td><span class="cell-link" data-order="${esc(c.order_id)}">${esc(c.order_id)}</span></td><td class="num">${esc(c.date)}</td><td class="r num">${money(c.order_total)}</td><td>${statusMark(c.status)}</td><td>${statusMark(c.reason)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No orders placed in period.</p>'}
    <h4 class="drawer-subhead">Collections &amp; reversals (${cols.length})</h4>
    ${cols.length ? `<table class="sheet-table"><thead><tr><th>Collection</th><th>Invoice</th><th class="r">Amount (₹)</th><th>Action</th></tr></thead>
    <tbody>${cols.map((c) => `<tr><td class="mono">${esc(c.collection_id)}</td><td class="mono">${esc(c.invoice_id)}</td><td class="r num">${money(c.applied_amount)}</td><td>${statusMark(c.action)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">No collections applied.</p>'}
    ${stmts.length ? `<h4 class="drawer-subhead">Statement snapshots (${stmts.length})</h4>
    <table class="sheet-table"><thead><tr><th>As of</th><th>Item</th><th class="r">Balance (₹)</th><th class="r">Overdue</th><th>Dunning</th></tr></thead>
    <tbody>${stmts.map((s) => `<tr><td class="num">${esc(s.as_of)}</td><td class="mono">${esc(s.invoice_id)}</td><td class="r num">${money(s.balance_due)}</td><td class="r num">${s.days_overdue}d</td><td>${statusMark(s.dunning_level)}</td></tr>`).join('')}</tbody></table>` : ''}
  `;
  openDrawer(`Class ${r.class} account`, r.retailer_id, html);
}

function bindInlineLinks(rootSel) {
  document.querySelectorAll(`${rootSel} [data-order]`).forEach((el) => {
    if (el.tagName === 'TR') return;
    el.addEventListener('click', (e) => { e.stopPropagation(); openOrderDrawer(el.dataset.order); });
  });
  document.querySelectorAll(`${rootSel} [data-retailer]`).forEach((el) => {
    if (el.tagName === 'TR') return;
    el.addEventListener('click', (e) => { e.stopPropagation(); openRetailerDrawer(el.dataset.retailer); });
  });
}

async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

const OUTPUT_HEADERS = {
  'order_status.csv': ['order_id', 'line_no', 'sku', 'ordered_units', 'rounded_units', 'status', 'allocated_units', 'backorder_units', 'reason'],
  'invoices.csv': ['invoice_id', 'order_id', 'invoice_date', 'due_date', 'line_no', 'sku', 'units', 'line_type', 'gross_value', 'scheme_discount', 'class_discount', 'taxable_value', 'gst_rate', 'gst_amount', 'line_total'],
  'collections_applied.csv': ['collection_id', 'retailer_id', 'invoice_id', 'applied_amount', 'action'],
  'statements.csv': ['retailer_id', 'as_of', 'invoice_id', 'due_date', 'balance_due', 'days_overdue', 'interest_accrued', 'dunning_level', 'credit_hold'],
  'dispatch_list.csv': ['dispatch_date', 'order_id', 'retailer_id', 'class', 'sku', 'units'],
};

function rowsToCsv(headers, rows) {
  const escCsv = (val) => {
    const s = val === null || val === undefined ? '' : String(val);
    return s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  return [headers.join(','), ...rows.map((r) => headers.map((h) => escCsv(r[h])).join(','))].join('\n') + '\n';
}

function triggerDownload(filename, content) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

function applySnapshot(snap) {
  store.overview = snap.overview;
  store.edgeCases = snap.edgeCases;
  store.audit = snap.audit;
  store.retailers = snap.retailers;
  store.inventory = snap.inventory;
  store.outputs['order_status.csv'] = snap.outputs['order_status.csv'];
  store.outputs['invoices.csv'] = snap.outputs['invoices.csv'];
  store.outputs['collections_applied.csv'] = snap.outputs['collections_applied.csv'];
  store.outputs['statements.csv'] = snap.outputs['statements.csv'];
  store.outputs['dispatch_list.csv'] = snap.outputs['dispatch_list.csv'];

  populateSelect('ord-reason-filter', [...new Set(snap.outputs['order_status.csv'].map((r) => r.reason))].sort(), 'All reasons');
  populateSelect('dsp-date-filter', [...new Set(snap.outputs['dispatch_list.csv'].map((r) => r.dispatch_date))].sort(), 'All dates');
  populateSelect('stmt-date-filter', [...new Set(snap.outputs['statements.csv'].map((r) => r.as_of))].sort(), 'All dates');
  populateSelect('invt-brand-filter', [...new Set(snap.inventory.map((r) => r.brand))].sort(), 'All brands');

  renderOverview();
  if (store.view !== 'overview') renderActiveView();
}

async function loadAllData() {
  const snap = await fetchJson('/api/bundle');
  applySnapshot(snap);
}

document.querySelectorAll('.side-link').forEach((btn) => {
  btn.addEventListener('click', () => switchView(btn.dataset.view));
});
document.getElementById('btn-nav-toggle').addEventListener('click', () => {
  document.getElementById('erp-frame').classList.toggle('nav-collapsed');
});
document.querySelectorAll('[data-goto]').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.dataset.filter && btn.dataset.goto === 'orders') {
      document.getElementById('ord-status-filter').value = btn.dataset.filter;
      document.getElementById('ord-reason-filter').value = '';
    }
    switchView(btn.dataset.goto);
  });
});

document.getElementById('global-search').addEventListener('input', (e) => {
  store.q = e.target.value.trim();
  if (store.view === 'overview' && store.q) switchView('orders');
  else renderActiveView();
});

[
  'ord-status-filter', 'ord-reason-filter',
  'dsp-class-filter', 'dsp-date-filter',
  'inv-type-filter', 'inv-gst-filter',
  'col-action-filter',
  'stmt-date-filter', 'stmt-level-filter', 'stmt-hold-filter',
  'ret-class-filter',
  'invt-brand-filter', 'invt-scheme-filter',
].forEach((id) => document.getElementById(id).addEventListener('change', renderActiveView));

document.getElementById('ord-clear-btn').addEventListener('click', () => {
  document.getElementById('ord-status-filter').value = '';
  document.getElementById('ord-reason-filter').value = '';
  document.getElementById('global-search').value = '';
  store.q = '';
  renderOrders();
});

document.getElementById('btn-density').addEventListener('click', () => {
  applyDensity(!document.body.classList.contains('compact'));
});

document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
document.getElementById('drawer-close').addEventListener('click', closeDrawer);
document.getElementById('status-banner-close').addEventListener('click', () => {
  document.getElementById('status-banner').hidden = true;
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeDrawer();
  if (document.activeElement.tagName === 'INPUT' || document.activeElement.tagName === 'TEXTAREA') return;
  if (e.key === '/') {
    e.preventDefault();
    document.getElementById('global-search').focus();
  } else if (e.key === 'd' || e.key === 'D') {
    applyDensity(!document.body.classList.contains('compact'));
  }
});

document.getElementById('cmd-view-csv').addEventListener('click', (e) => {
  const csvFile = VIEW_CSV_FILE[store.view];
  if (!csvFile) return;
  e.preventDefault();
  const headers = OUTPUT_HEADERS[csvFile];
  if (headers) {
    triggerDownload(csvFile, rowsToCsv(headers, store.outputs[csvFile] || []));
  }
});

async function resetDefaults() {
  try {
    const snap = await fetchJson('/api/reset', { method: 'POST' });
    applySnapshot(snap);
    notify('Restored default rules and reloaded input pack.', 'ok');
  } catch (err) {
    notify(err.message, 'err');
  }
}

document.getElementById('btn-reset').addEventListener('click', resetDefaults);
document.getElementById('cfg-reset-btn').addEventListener('click', resetDefaults);

document.getElementById('btn-export').addEventListener('click', async () => {
  try {
    const res = await fetchJson('/api/export', { method: 'POST' });
    if (res.mode === 'download') {
      Object.entries(OUTPUT_HEADERS).forEach(([name, headers]) => {
        triggerDownload(name, rowsToCsv(headers, store.outputs[name] || []));
      });
      notify('Downloaded all 5 CSV outputs.', 'ok');
    } else {
      notify(`Exported all 5 CSVs to ${res.outputDir}.`, 'ok');
    }
  } catch (err) {
    notify(err.message, 'err');
  }
});

document.getElementById('config-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  try {
    const snap = await fetchJson('/api/simulate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        config: {
          classDiscounts: { A: f.classA.value, B: f.classB.value, C: f.classC.value },
          earlySettlementDays: f.earlySettlementDays.value,
          earlySettlementPct: f.earlySettlementPct.value,
          interestAnnualPct: f.interestAnnualPct.value,
          interestGraceDays: f.interestGraceDays.value,
          interestYearDays: f.interestYearDays.value,
          returnWindowDays: f.returnWindowDays.value,
          bounceChargePaise: f.bounceChargePaise.value,
          legalNoticeHalveDays: f.legalNoticeHalveDays.value,
          comboDiscountGstRate: f.comboDiscountGstRate.value,
          partialAllocFullCasesOnly: f.partialAllocFullCasesOnly.checked,
          allowStackingQtyAndValue: f.allowStackingQtyAndValue.checked,
          creditLimitCheckUsesPendingReleased: f.creditLimitCheckUsesPendingReleased.checked,
          managerApprovalOverridesCreditLimit: f.managerApprovalOverridesCreditLimit.checked,
        },
      }),
    });
    applySnapshot(snap);
    notify('Recalculated ledger with updated rules. Views and CSV downloads refreshed.', 'ok');
  } catch (err) {
    notify(err.message, 'err');
  }
});

try {
  if (localStorage.getItem('ps048_compact') === '1') applyDensity(true);
} catch {}

loadAllData().catch((err) => notify(`Failed to load ledger data: ${err.message}`, 'err'));
