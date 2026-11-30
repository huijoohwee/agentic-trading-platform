---
doc_type: PRD-TAD-ADR-MVP-GTM
---
# Moomoo valuation and economic-calendar Trading reads

## Product

Expose Gateway's valuation plate-stock list and economic-calendar hot/search contracts through Trading as `read.plate-stocks`, `read.economic-calendar-hot` and `read.economic-calendar-search`, with REST and MCP dispatch sharing the same signed read path.

## Contract and ownership

- Derive routes, tool names, parameters, response columns and pagination from the exact Gateway package contract; Trading owns operation naming, permissions, signed dispatch, saved-result validation, display and coverage disposition.
- Preserve optional documented columns, exact provider values, empty success and fail-closed provider/pagination errors. Do not fabricate connected qualification or provider readiness.
- Keep the released Gateway package pin unchanged in this branch-local implementation lane. Use an isolated local Gateway integration only for offline tests and report any expected pin-guard drift without weakening the guard.
- Reconcile only the six candidate-register rows belonging to these three operations after their own checks pass. Do not map the distinct `quote_plate_stock` operation.

## Decision

Extend the existing market-read runtime, research mappings, display schema, saved-result rendering, provider coverage and focused tests. Reuse generic optional-column projection rather than duplicating provider schemas.

## MVP and validation

Use signed synthetic fixtures and local saved results only. Cover REST and MCP argument validation, direct-MCP refusal for invalid mappings, signed dispatch, saved-result schemas, optional columns, provider errors, coverage/register reconciliation, build and desktop/phone browser rendering. Require zero provider calls, zero external requests, zero page errors, no horizontal overflow and USD 0 provider spend. Rehabilitation and SSOT PRD edits are out of scope.
