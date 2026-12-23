# DESIGN.md — PS-048 Corporate ERP Interface Contract

Grounded in **corporate ERP design systems** (SAP Fiori Morning Horizon & Microsoft Dynamics 365 Fluent) combined with **anti-AI-slop structural restraint**.

## Principles

1. **Flat, shadowless architecture:** Zero `box-shadow`, zero gradients, zero glassmorphism, zero pill confetti. Hierarchy is built with cool tonal contrast (`#f5f7fa` canvas vs `#ffffff` data sheets), `1px` structural hairlines (`#d9dfe6`), and `2px` corporate anchor rules (`#0b2545`).
2. **Corporate shell & environment indicator:** A compact `48px` navy shell bar (`#0b2545`) anchors brand identity and displays the active environment tag (`SAMPLE · T067`), following Dynamics 365's landscape-identification practice to prevent operator error.
3. **Full-width operational workspace:** Single horizontal white navigation rail (`#ffffff`, `2px` `#0064d9` active underline) gives wide financial ledgers 100% of the viewport width.
4. **Actionable asymmetric summary:** Leads with one primary treasury figure (`Net invoiced value`) beside a ruled 4-row metric stack, followed by the trial-balance reconciliation sheet and exception queues — never a row of 4–6 identical KPI boxes.
5. **Typography-first status semantics:** Statuses use crisp text + a `6px` semantic square marker, avoiding bordered rainbow pills across every cell. Raw CSV downloads always retain exact schema enum tokens (`RELEASED`, `CREDIT_HOLD`, etc.).

## Typography

| Role | Family | Size / Weight |
|---|---|---|
| Primary UI, headings, hero metric, tables, numbers | `Public Sans` (tabular numerals) | `13px–13.5px` body · `21px` view titles · `34px` hero figure (`600`) |
| Machine IDs & SKUs only | `JetBrains Mono` | `11.5px` (`500`) |

## Corporate Color Tokens (WCAG 2.2 AA)

- **Shell bar:** `#0b2545` (corporate navy)
- **Primary action / active state:** `#0064d9` (hover `#004fb0`)
- **Canvas:** `#f5f7fa` · **Sheet / panel:** `#ffffff` · **Table header band:** `#edf1f5` · **Hover tint:** `#eef4fc`
- **Hairline rules:** `#d9dfe6` / `#e4e9ee` · **Section anchor rule:** `#0b2545`
- **Ink:** `#131b24` (primary) · `#2c3746` (body) · `#566374` (secondary)
- **Semantic markers:** Positive `#10633b` · Negative `#b02a2a` · Warning `#915600` · Info `#0052a3`
- **Radius:** Sharp corporate `2px` on controls and markers; `0px` on structural bands and sheets.
