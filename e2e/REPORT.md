# URQR E2E report · Phases A–D

**Status:** Phase A has 11/11 passing cases. Phase B is complete. Phase C is partially verified with policy decisions outstanding. Phase D automated chair-QR checks passed 2/2; physical print checks and the Go bridge runtime remain open. Phase E is unrun. E2E services used isolated local Compose projects and ports.

## Results

| Case | Result | Final coverage and evidence | Finding or fix |
| --- | --- | --- | --- |
| A01 | PASS | Trial reminders before and at expiry, billing UI, and readability of an open chair order. Final fixture journal: `2027-01-01T07:33:54Z`. | Initial checkout and notice writes failed because PostgreSQL JDBC could not bind `Instant`. Added explicit `Timestamp` conversion for JDBC writes. |
| A02 | PASS | Failed-payment grace state and retry UI; duplicate and stale webhook handling. Final fixture journal: `2027-01-01T07:34:30Z`. | No remaining failure in the final run. Provider-mode limitation is recorded below. |
| A03 | PASS | Downgrade over-limit counts, blocked additions/reactivation, owner suspension choice, and preserved sessions. Final fixture journal: `2027-01-01T07:54:04Z`. | The first run reported zero active chairs because a group-only query could not see hotel-RLS-protected chair rows. Counts now bind each hotel context before querying, and the overview sums those per-hotel counts. |
| A04 | PASS | Manager and non-manager quotas, inactive-user exclusion, and role changes against the destination category. Final fixture journal: `2027-01-01T07:34:55Z`. | Confirmed production bug: the finite-quota staff SQL joined `AND` to `role.name` as `ANDrole`. Added the missing SQL separator; rerun passed. |
| A05 | PASS | Group hotel allowance remains independent from per-hotel quotas; foreign group data is not used for the owner’s counts. Final fixture journal: `2027-01-01T07:34:59Z`. | No remaining failure in the final run. |
| A06 | PASS | Active-chair quota, multiplier applied only to chairs, rejected over-cap activation, and preserved open order/session after downgrade. Final fixture journal: `2027-01-01T07:51:29Z`. | The initial zero-chair result was the A03 RLS count defect; the per-hotel RLS fix resolved it. |
| A07 | PASS | Owner selects three of four active stations; the excluded station is omitted from entitlement, new cook/menu/order use is rejected, and existing assignments/order remain. Billing UI displays the excluded-station state. Final fixture journal: `2027-01-01T07:51:47Z`. | Removed the exact-match requirement that previously forced owners to deactivate every unselected station before submitting. Added selected-station checks to staff assignment and order/menu paths. Existing work stays intact. |
| A08 | PASS | WAITER role exists for legacy fixture hotels and newly onboarded hotels. Final fixture journal: `2027-01-01T07:54:14Z`. | Initial test failures were the fixture’s multiline JSON output, not role creation. The fixture now emits a single compact JSON response and reports malformed responses clearly. |
| A09 | PASS | 20 synchronized races each for manager activation, staff activation, role promotion, staff creation, chair activation, and station activation. Each race produced one winner and one quota conflict, with the resulting count checked. Final fixture journal: `2027-01-01T07:56:31Z`. | The first run attempted to suspend the last active manager and correctly hit the last-manager guard. The fixture now retains a baseline manager; no product change was needed for that initial failure. |
| A10 | PASS | Immediate published-limit change, old/new values in audit, over-limit impact API, and platform plan UI. Final fixture journal: `2027-01-01T07:56:58Z`. | Added platform impact endpoint and UI panel; plan audit preserves previous and next limits and the UI states the effective timing. |
| A11 | PASS | Checkout unavailable response and owner warning, invalid signature has no persisted event, valid unknown event becomes `FAILED`, duplicate delivery stays one row, and failed event is visible only to platform admins. Final rerun: **1 passed (19.3s)** at `2027-01-01T08:20:51Z`. | The test now selects an existing published plan without a provider plan ID and uses a fresh browser context for the platform-admin UI. It does not publish a plan or call the provider. |

**Totals:** 11 PASS · 0 final FAIL · 0 BLOCKED for the implemented A01–A11 local assertions. This does not validate Razorpay against a known sandbox account or cover every manual/provider scenario listed in the source prompt.

## Changes made

- Fixed JDBC timestamp binding for subscription and dunning writes in [`SaasSubscriptionService.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/billing/saas/SaasSubscriptionService.java).
- Fixed active-chair counts under hotel-scoped RLS and the malformed staff-quota SQL in the same service.
- Added approved station-subset entitlements and enforcement to [`SaasSubscriptionService.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/billing/saas/SaasSubscriptionService.java), [`SaasCapacityGuard.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/common/access/SaasCapacityGuard.java), [`HotelKitchenStationService.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/common/access/HotelKitchenStationService.java), [`PosOrderService.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/billing/order/PosOrderService.java), and [`CustomerPublicApiService.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/customer/CustomerPublicApiService.java). Unselected stations block new work while current assignments and work remain.
- Added platform-only failed-webhook listing and plan-limit impact responses in [`PlatformSaasPlanController.java`](../backend/urqr-server/src/main/java/com/nelja/urqr/billing/saas/PlatformSaasPlanController.java), with admin UI and owner billing changes in [`PlatformSaasPlansPage.tsx`](../frontend/apps/admin-web/src/pages/PlatformSaasPlansPage.tsx), [`SaasBillingPage.tsx`](../frontend/apps/admin-web/src/pages/SaasBillingPage.tsx), and [`adminApi.ts`](../frontend/apps/admin-web/src/lib/adminApi.ts).
- Corrected the E2E DB helper to serialize each result as one JSON line, retained a valid active manager during quota tests, and isolated A11’s platform-admin browser session in [`a.spec.cjs`](phase-a/a.spec.cjs) and [`FixtureDb.java`](phase-a/FixtureDb.java).

## Verification evidence

- Disposable backend package completed successfully after the RLS fix. The isolated API health endpoint returned `UP`.
- Final pass markers for A01–A10 are in the local fixture journal at `tmp/phase-a/events.log` (gitignored). A11 was rerun with:

  ```powershell
  .\node_modules\.bin\playwright.CMD test --config e2e/phase-a/playwright.config.cjs e2e/phase-a/a.spec.cjs --grep 'A11 unavailable checkout'
  ```

  Result: `1 passed (19.3s)`.
- To rerun an individual A case, use the same command with `--grep 'A01'` through `--grep 'A11'`. Do not run provider-backed cases until the provider configuration issue below is resolved.

## Provider configuration limitation

During earlier Phase A test setup, publishing disposable plans returned provider plan IDs, and an earlier A11 checkout request returned HTTP 200 with a checkout URL even though the isolated `.env.qa` Razorpay variables were blank. The server’s Razorpay adapter calls the external Razorpay API when it considers credentials configured. I did not follow any checkout URL or make a payment, and I cannot determine from local evidence whether the configured account was test or live. Those earlier runs may have created remote plan/subscription objects. Verify the Razorpay dashboard and cancel any unintended object before running provider-backed cases again. The final A11 rerun avoided this path by using an existing plan without a provider plan ID.

## Out of scope

At the Phase A checkpoint, B–E had not been run. Phase B results follow. No production database operations, commits, or pushes were performed.

## Phase B: Tax and accounting exports

**Environment:** disposable local PostgreSQL 18.7, local API and Vite apps, isolated QA credentials, no payment provider calls. That historical disposable run applied the tax/accounting migrations while they were numbered V62–V64. The shared local database already owns those versions for chain analytics, cash reconciliation and staff quotas, so the new feature migrations are now V66–V68. The final Playwright run is recorded in `tmp/phase-b/results.json` and the per-request journal is in `tmp/phase-a/events.log` (both gitignored).

**Summary:** 8 PASS, 1 MANUAL, 0 FAIL. B06's export identity was executed; actual Tally/Zoho import remains MANUAL because URQR has no connected accounting importer.

| Case | Status | Test and evidence | Code reference |
| --- | --- | --- | --- |
| B01 | PASS | `b.spec.cjs` / `B01 missing and exempt tax are flagged without estimates; VAT remains separate`. Export rows show EXEMPT and MISSING states with zero GST estimates; VAT remains 10.00 in the VAT component. | `MenuItemController.java:441`; `OrderCalculationEngine.java:20`; `AccountingExportService.java:111`; `FinanceAuditPage.tsx:839`. |
| B02 | PASS | `b.spec.cjs` / `B02 item HSN and tax rates stay on historical invoice snapshots after a menu rate change`. Parsed exports preserve HSN 21069099 and 2.50/2.50 after the menu changes to HSN 22029990 and 9.00/9.00. | `PosOrderService.java:1027`; `OrderItem.java`; `AccountingExportService.java:111`; migration V66. |
| B03 | PASS | `b.spec.cjs` / `B03 each hotel export uses its own legal entity, GSTIN, state, and currency`. H1/H2 files remain separate and contain the matching legal name, GSTIN, state, and INR/USD currency. | `HotelController.java:119,126`; `HotelService.java:75`; `PosOrderService.java:1220`; `AccountingExportService.java:65`. |
| B04 | PASS | `b.spec.cjs` / `B04 inter-state orders snapshot IGST at order time`. Supplier state 29 and place of supply 27 produce IGST rate 5.00 and amount 5.00; CGST/SGST are 0.00 in both DB and CSV. | `OrderController.java:85`; `PosOrderService.java:148,178`; `OrderCalculationEngine.java:20,39`; migration V66. |
| B05 | PASS | `b.spec.cjs` / `B05 partial and full refunds create dated exportable credit notes linked to the invoice`. Two 52.50 refunds create separate credit notes with 50.00 taxable and 1.25 CGST/SGST reversals each, in the credit-note-date export range. | `PosOrderService.java:422,1297`; `AccountingExportService.java:140`; migrations V66 and V68. |
| B06 | MANUAL | `b.spec.cjs` / `B06 re-export keeps the document key and records a new generation` verifies the same invoice `document_key`, different generation IDs, identical document payload, and two generation-log rows. To verify the selected external behavior, import twice into the target ledger: identical document key and payload must be skipped; changed payload under the same key must be rejected. | `AccountingExportService.java:65`; `accounting_export_generation`; [`phase-b/ACCOUNTING_EXPORT.md`](phase-b/ACCOUNTING_EXPORT.md). |
| B07 | PASS | `TaxDocumentDatesTest.invoiceAndAdjustmentDatesFollowEachHotelsLocalMidnight` checks the instant before and at local midnight in Asia/Kolkata and America/New_York. Invoice rows use inclusive hotel-local invoice dates; credit/debit note rows use their own local note dates. No separate business cutoff applies to this tax-document date basis. | `TaxDocumentDates.java:12,16`; `PosOrderService.java:1220`; `Receipt.java`; migration V66. |
| B08 | PASS | `b.spec.cjs` / `B08 formula-leading tax profile text is neutralised while numeric fields stay numeric`; backend CSV safety unit tests cover `=`, `+`, `-`, `@`, tab, BOM, and negative numeric values. CSV is the only accounting file format; no XLSX is emitted. | `AccountingExportService.java:183,187`; `financeCsvSafety.test.ts`. |
| B09 | PASS | `b.spec.cjs` / `B09 rate changes preserve old invoices and audited debit notes are idempotent corrections`. Old line snapshots remain unchanged; an identical correction key returns the existing note, changed content returns 409, the audit row is singular, and the debit note exports against the original invoice key. | `TaxDebitNoteController.java:25,38`; `TaxDebitNoteService.java:41,65,91`; `AccountingExportService.java:159`; migrations V67/V68. |

### Phase B verification

- Playwright: `8 passed (1.4m)` with `--config e2e/phase-b/playwright.config.cjs`.
- Backend focused tests: 7 tests, 0 failures, including GST local/inter-state, VAT, missing-tax, CSV formula safety, and invoice-date midnight boundaries.
- Admin-web TypeScript typecheck and manager-pos TypeScript typecheck both exited 0.
- Admin CSV safety tests: 10 passed. Manager POS optional-SKU and tax-classification form tests: 4 passed.
- The disposable API startup validated and applied the tax/accounting migrations under their original V62–V64 names. After checking the shared database history, the unapplied source files were renumbered to V66–V68 so existing V62–V65 migrations remain intact. The first B05 attempt exposed stale partial-refund constraints; the partial-refund migration (now V68) fixed them, and B05 passed on rerun.

Exact commands used from the repository root unless noted:

```powershell
node e2e\phase-a\stack.cjs prepare
node e2e\phase-a\stack.cjs up
& 'C:\Users\CMIT\Downloads\apache-maven-3.9.16-bin\apache-maven-3.9.16\bin\mvn.cmd' '-Dmaven.repo.local=C:\Users\CMIT\.m2\repository' -B -DskipTests package
node e2e\phase-a\stack.cjs serve
.\node_modules\.bin\playwright.cmd test --config e2e\phase-b\playwright.config.cjs
& 'C:\Users\CMIT\Downloads\apache-maven-3.9.16-bin\apache-maven-3.9.16\bin\mvn.cmd' '-Dmaven.repo.local=C:\Users\CMIT\.m2\repository' -B '-Dtest=OrderCalculationEngineTaxSnapshotTest,AccountingExportCsvSafetyTest,TaxDocumentDatesTest' test
```

The local containers were already running from Phase A, so `stack.cjs up` was not repeated for the Phase B run. The package command's working directory was `tmp/phase-a/backend/urqr-server`; the focused Maven test command ran from `backend/urqr-server`.

From `frontend`:

```powershell
.\node_modules\.bin\tsc.cmd -b apps/admin-web/tsconfig.json --noEmit
.\node_modules\.bin\tsc.cmd -b manager-pos/tsconfig.json --noEmit
```

Admin CSV tests were run from `frontend/apps/admin-web`:

```powershell
& '..\..\node_modules\.bin\vitest.cmd' run --config vite.config.ts src\test\financeCsvSafety.test.ts --maxWorkers=1
```

Manager POS form tests were run from `frontend`:

```powershell
& '.\node_modules\.bin\vitest.cmd' run --config manager-pos/vite.config.ts manager-pos/src/components/MenuManagement/ItemForm.optionalSku.test.tsx manager-pos/src/components/MenuManagement/ItemForm.taxClassification.test.tsx --maxWorkers=1
```

The remaining manual action is the real Tally/Zoho import and confirmation of the receiving ledger's duplicate handling. Phase C work and verification are recorded below. Phase D results follow the Phase C section; Phase E remains unrun.

## Phase C · Recovery and alerts

**Status: partial.** The backup, webhook, heartbeat, outbox and spool telemetry paths are implemented and have focused test coverage. The local script tests do not establish a physical host-loss restore, an independent production alerting domain, a complete URQR tenant restore, or printer delivery exactly-once behavior. The repository still needs approved RTO/RPO, alert and retention policies before those checks can be called complete.

### Implemented

- **Flyway version collision fixed without a repair migration.** The shared local database already records different V62–V65 migrations (chain analytics, cash reconciliation, staff quotas and waiter role). The four new tax/accounting and device migrations were renumbered to V66–V69; the existing V62–V65 migration history and schema were preserved. The rebuilt Compose API applied V66–V69 and started successfully.
- `pg_backup.sh` writes an encrypted archive to a separately mounted remote target, verifies the published ciphertext against its checksum before advancing the success marker, and retains only checksum-verified generations above the configured minimum. Failed uploads and incomplete publications are cleaned up. Scratch, metadata and key files use owner-only permissions.
- `pg_restore.sh` validates target identity, checksum, metadata and key permissions; it refuses nonempty targets before decrypting and applies the SQL in a single transaction. Key IDs in archive metadata allow old and current keys to coexist during rotation.
- Production backup wiring uses a dedicated backup database identity, a separate key-ring mount and explicit remote/scratch paths. Retention, minimum generations and schedule values have no guessed production defaults. The watchdog sends a stale-backup alert to a configured primary and can try a separately configured secondary.
- `device_heartbeat` now stores bridge and printer state, latency, pending print count and oldest print age. The POS heartbeat forwards bridge spool metrics; platform device views show printer and queue health. Platform outbox telemetry includes oldest pending age, and dead-letter retry audit records the platform actor without using a staff-user identity.
- The device telemetry migration is V69, after the existing V62–V65 database history.
- The bridge status, WebSocket pong and `/status` snapshot expose durable spool count and oldest age.

### Verification

- `node --test .\e2e\phase-c\backup.e2e.cjs .\e2e\phase-c\alerts.e2e.cjs`: **8 passed, 0 failed**. Covered failed/corrupted remote copies, success-marker protection, script-boundary restore, key rotation and failure cases, wrong/nonempty restore targets, corrupt-generation retention, stale/fresh alert delivery, secondary escalation and timeout/identity rejection. Those tests use a mocked `psql` boundary.
- `node --test .\e2e\phase-c\postgres-restore.e2e.cjs`: **1 passed** against a fresh PostgreSQL 18.7 container on an internal-only Docker network. It encrypted and restored a real SQL dump, rejected wrong target identity, a corrupt archive, absent/wrong keys and a nonempty decoy, then verified restored rows and tenant RLS isolation for two synthetic hotels. The test uses a minimal synthetic schema rather than the full URQR application schema.
- Maven `-Dtest=DeviceServiceTest test`: **1 passed**; Maven compiled 213 main sources and 77 test sources. The unit test checks that expanded heartbeat telemetry reaches the database mapper and hotel RLS context.
- POS `deviceHeartbeat.test.ts`: **3 passed**. Manager POS and admin-web TypeScript project checks both exited 0.
- Admin `PlatformOutboxDrawer.test.tsx`: **1 passed**, including the case where retryable failures exist but the clean-pending count is zero; the oldest event age remains visible.
- `docker compose --env-file .env -f docker-compose.yaml up --build -d api`: image build succeeded; Flyway retained existing V62–V65 entries, applied V66–V69, and logged `Started UrqrServerApplication`.
- `GET http://127.0.0.1:8080/actuator/health/readiness` returned **UP** after startup.
- `bash -n` passed for all three backup/restore/watchdog scripts. `docker-compose.prod.yaml` parsed as YAML and the backup service mount/environment contract was checked.
- Go bridge tests were **not run** because the Go toolchain is not installed or available on PATH in this environment. Docker access required escalation; the isolated database restore passed, but no full URQR database restore, post-restore login/order/report validation or independent remote storage mount was exercised.

### Case disposition

| Case | Result | Evidence and remaining check |
| --- | --- | --- |
| C01 | Partial | Remote-copy verification passed both script-boundary checks and a real PostgreSQL dump/restore. Restore after actual host loss and independent off-host storage remain unverified. |
| C02 | Partial | Fresh/stale marker and primary webhook behavior passed with local fake receivers. Production scheduler, recipients and stale threshold are not configured. |
| C03 | Partial | Absent/wrong keys and key file modes passed script and container checks; old/current key IDs passed script tests. A live rotated-key restore remains. |
| C04 | Partial / needs decision | Live PostgreSQL restore preserved synthetic RLS policy and tenant isolation. The existing URQR database also validated and applied V66–V69 at startup, but a full URQR database restore, grants/tenant data checks, and post-restore login, order and report validation did not run. Agree RTO/RPO and the application recovery checklist. |
| C05 | Partial | Wrong target and nonempty decoy were refused in both script and live PostgreSQL checks; the live decoy sentinel remained unchanged. |
| C06 | Needs decision | WAL archiving/PITR and the acceptable data-loss window are not defined or configured. |
| C07 | Partial | Outbox oldest age and retry actor audit are implemented; UI/API types pass, and a focused drawer test covers the oldest-age display for failed events. No real threshold crossing, alert payload or duplicate replay integration test ran. Agree paging thresholds and notification destination. |
| C08 | Needs decision | Existing outbox retry/telemetry plus Centrifugo state remain available. Independent publisher/Centrifugo fault injection and alert/recovery timing were not run. |
| C09 | Partial | POS heartbeat payload and backend persistence unit test pass; admin UI exposes bridge/printer state. Go compilation and configured/unconfigured/disconnected-device integration were not run. |
| C10 | Partial | Queue count and oldest age now flow from durable spool to status, pong and heartbeat. Go tests, restart/drain capture and duplicate-print checks were not run. |
| C11 | Partial | Primary failure to secondary delivery passed with local fake receivers. Independent failure domains and recovery notifications are not configured. |
| C12 | Partial | Corrupt generations do not count toward the configured minimum. Below/at/above-age pruning, oldest-retained restore and cross-domain copy policy remain unverified. |

The backup mount and webhook endpoints are configuration hooks, not production provider or recipient configuration. No alert thresholds, escalation delay, minimum copy policy, RTO/RPO, WAL/PITR target or cutover approval was invented.

## Phase D · Chair QR

**Status: automated browser/API checks passed; physical print and bridge-runtime checks remain.** The admin batch review now shows included and excluded chairs with reasons, supports locally generated Wi-Fi QR content, provides sticker/tent/standee print layouts, and refreshes its dated chair manifest when tokens rotate or chairs deactivate. Signed URLs and tokens are removed from visible admin/POS content and from SVG text; the Go bridge contract now accepts the exact signed URL and rejects unsigned chair QR payloads.

### Verification

- Phase D Playwright: **2 passed, 0 failed** in 39.1 seconds. Coverage includes hotel isolation and a delayed hotel-switch batch race; signed token rotation and cancellation; included/excluded/empty states; local Wi-Fi canary privacy; quiet-zone modules; tent/standee layout guides; manifest refresh after API-side rotation/deactivation; and admin DOM/SVG/print-preview privacy.
- Focused admin Vitest: **6 passed** across SVG generation and batch classification. POS chair QR preview privacy test: **1 passed**. Admin and POS TypeScript project checks passed.
- Backend packaged cleanly for the isolated Phase D run. Clearing the generated `tmp/phase-d/BOOT-INF` extraction before unpacking prevented stale V62–V64 resources from shadowing the current V66–V69 migration set. A fresh Phase D database validated 67 migration resources, applied the seven pending migrations through V69, and the API health endpoint returned 200. No migration file was added or edited for Phase D. The two earlier failed Phase D test volumes were preserved.
- The Playwright print check intercepted `window.print`; it did not create or parse a saved PDF. No physical printer, ruler, fold, or phone scan was used. Go is unavailable on PATH, so bridge unit tests and the real WebSocket/printer-simulator check did not run.

### Case disposition

| Case | Result | Evidence and remaining check |
| --- | --- | --- |
| D01 | PASS | H1/H2 owner API isolation and foreign-chair 404; delayed H1 batch released after H2 selection contained only H2 cards. |
| D02 | PASS | Old signed token worked before rotation, failed after; new token worked. UI cancel preserved the token; confirm rotated it. |
| D03 | PASS | Included/excluded counts and inactive reason, plus all-inactive empty state. Missing-URL classification is covered by the pure unit test. |
| D04 | PASS | Wi-Fi QR is local; canary password was absent from requests, console, storage, SVG text, and captured print-preview text. Removal and reopen/reload cleared fields. Actual saved-PDF text/metadata parsing remains. |
| D05 | PARTIAL / MANUAL | Quiet-zone module margin and SVG text assertions passed. Actual SVG/PDF decoding and physical short/long URL scans at print size remain. |
| D06 | PARTIAL / MANUAL | Tent/standee selection, reverse panel, and scale warning appeared. Exported-file inspection and physical fold/orientation checks remain. |
| D07 | PARTIAL | Manifest review and refresh after a separate API context rotated/deactivated chairs passed. Inspect exported file for date and full manifest. |
| D08 | PARTIAL | Admin DOM, links, SVG text, and captured print-preview text excluded signed URLs/tokens; POS preview privacy test passed. Go bridge tests and real simulator payload verification remain. |
