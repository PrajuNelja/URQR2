# Manual E2E screens and commands

Use the disposable stack from [TEST_ACCOUNTS.md](TEST_ACCOUNTS.md). That file is generated locally and contains the login table. This reference maps the 51 cases in the manual guide to screens and existing helpers. [SCENARIO_RESULTS.md](SCENARIO_RESULTS.md) separates account checks from earlier scenario evidence.

## Start and seed

Use PowerShell in the repository root. Docker Desktop must be running. Run **one** of these two commands. Keep the server terminal open.

```powershell
node e2e/manual/run.cjs start
```

For a clean starting point, the **Reset** command replaces the manual project's database and Redis volumes, rebuilds the API and starts and verifies the seeded apps. It regenerates the platform password, group IDs and chair codes' signed credentials. Save your own case evidence before resetting. Open fresh profiles after a reset.

```powershell
node e2e/manual/run.cjs reset
```

Use a second terminal at the repo root for the other commands. `node e2e/manual/run.cjs verify` checks the original seed and browser logins again. `node e2e/manual/run.cjs stop` preserves data. The backend readiness endpoint is [here](http://127.0.0.1:38080/actuator/health/readiness).

- **Admin** uses [Platform Admin][admin] and **Owner 1** and **Owner 2** use [Property Owner][admin]. Use separate browser profiles. Select H1 Alpine or H2 Bay with Owner 1. H3 Cedar belongs to Owner 2.
- **Manager**, **Cashier**, **Waiter** and **Cook** use [POS login][login]. Use H1 unless a row calls for H2. For a customer, open a signed code from [Operations][ops] at the [customer origin][customer]. A bare customer URL has no chair credential.
- **Reset** in a row means the starting seed above. Reuse it across steps of a case. Reset between incompatible cases. It creates no previous-month invoices, payment history or customer orders. HTTP paths below are relative to `http://127.0.0.1:38080/api/v1`. Use the app's Network tab to inspect authenticated calls. Hotel operations use the current hotel's `X-Tenant-ID`.
- For **Replay**, load this function in the second terminal. It runs the named existing test with its own additional hotels and local gateway in the manual project. The fixture's temporary logins differ from the stable manual accounts. The test setup and coverage are in [a.spec.cjs](phase-a/a.spec.cjs) and [b.spec.cjs](phase-b/b.spec.cjs). A replay covers only the assertions in that test.

```powershell
function Invoke-UrqrReplay {
  param([ValidatePattern('^(A(0[1-9]|1[01])|B0[1-689])$')][string]$CaseId)
  $section = $CaseId.Substring(0, 1).ToLowerInvariant()
  $previousPhase = $env:URQR_E2E_PHASE
  try {
    $env:URQR_E2E_PHASE = 'phase-manual'
    node node_modules/@playwright/test/cli.js test --config "e2e/phase-$section/playwright.config.cjs" --grep $CaseId --workers=1 --trace off --reporter=list --output "tmp/phase-manual/replay/$CaseId"
  } finally {
    $env:URQR_E2E_PHASE = $previousPhase
  }
}
```

## A. Subscription limits and billing

| Case | Screen and login | Starting data and commands |
| --- | --- | --- |
| A01 | Owner 1 [Billing][billing], Manager [Register][register] | Reset starts paid. `Invoke-UrqrReplay A01` creates a separate trial, opens a chair order, advances by 7 days twice and checks the notice and order. The guide's separate 3-day and 1-day checkpoints remain NOT VERIFIED. |
| A02 | Owner 1 [Billing][billing], Admin [Plans][plans] | `Invoke-UrqrReplay A02` exercises signed failure, duplicate, recovery and stale events on a new subscription. A complete seven-day grace expiry is NOT VERIFIED by that test. |
| A03 | Admin [Plans][plans], Owner 1 [Billing][billing] and [Staff][staff] | Reset. Add staff to reach capacity, keep an order open, then reduce Manual 24. Try creation and reactivating the suspended waiter. `Invoke-UrqrReplay A03` exercises a smaller fixture. |
| A04 | Owner 1 [Staff][staff] | Reset. There is already one active manager and three active non-managers. Fill three more non-manager slots, suspend one, replace and try a promotion. `Invoke-UrqrReplay A04`. |
| A05 | Owner 1 [Staff][staff], Owner 2 [Staff][staff], Admin [Hotels][platform] | Reset. Fill H1, switch to H2, compare H3 with the other login. The group already has two hotels. `Invoke-UrqrReplay A05` checks plan selection beyond two hotels. |
| A06 | Owner 1 [Operations][ops], Manager [Register][register], Admin [Plans][plans] | Reset. H1 has A1–A3 active and A4 inactive. Reactivate A4, add A5–A24 and try A25. Open an order before lowering the cap. `Invoke-UrqrReplay A06` covers multiplier changes. |
| A07 | Admin [Plans][plans], Owner 1 [Operations][ops] and [Staff][staff], Cook [Kitchen][cook] | Reset. Three stations are selected. The cook uses HOT_KITCHEN. Try the fourth and check assignments. `Invoke-UrqrReplay A07` checks excluded stations and ongoing work. |
| A08 | Owner 1 [Staff][staff], legacy manager [POS staff][posstaff], Admin [Hotels][platform] | Reset. Compare new roles with the old hotel. `Invoke-UrqrReplay A08` reads the tenant-scoped roles in LEG01, LEG02 and fresh hotels. The legacy upgrade fixtures themselves have no staff logins. |
| A09 | Owner 1 in two profiles at [Staff][staff] | Reset. Add two non-managers to leave one slot. Submit two different emails together. `Invoke-UrqrReplay A09` also runs concurrent manager, staff, role, chair and station requests. |
| A10 | Admin [Plans][plans], Owner 1 [Billing][billing] | Reset. `Invoke-UrqrReplay A10` checks immediate publication, audit and impact. A future effective date is NOT VERIFIED because the plan editor applies changes immediately. |
| A11 | Owner 1 [Billing][billing], Admin [Plans][plans] | `Invoke-UrqrReplay A11` exercises unavailable checkout and invalid, duplicate and unknown subscription events. The fake gateway uses no payment account. An actual provider outage is NOT VERIFIED. |

## B. Tax and accounting

Use the manager for sales and Owner 1 for the hotel-specific accounting CSV in [Finance][finance]. Compare both hotels using the same dates. The request is `GET /reports/accounting-export?from=YYYY-MM-DD&to=YYYY-MM-DD`. Use the selected hotel's currency and synthetic registration from the account file.

| Case | Screen and login | Starting data and commands |
| --- | --- | --- |
| B01 | Manager [Menu][menu] and [Register][register], Owner 1 [Finance][finance] | Reset. The fixture includes an exempt item. `Invoke-UrqrReplay B01` also creates missing-tax and VAT cases. |
| B02 | Manager [Menu][menu], Owner 1 [Finance][finance] | Reset. Create distinct classifications and HSN/SAC rates. `Invoke-UrqrReplay B02` checks the invoice snapshots. |
| B03 | H1 and H2 managers [Register][register], Owner 1 [Finance][finance] | Reset. Compare H1 and H2 exports. `Invoke-UrqrReplay B03` checks registration and currency per hotel. Verify any consolidation separately. |
| B04 | Manager [Register][register], Owner 1 [Finance][finance] | Reset. `Invoke-UrqrReplay B04` uses H1 state 29 and place of supply 27 on the test order. Obtain approved examples for any filing review. |
| B05 | Manager [Orders][dashboard], Owner 1 [Finance][finance] | Reset. `Invoke-UrqrReplay B05` creates payments and two refund steps at `POST /orders/{id}/refunds`. Separate prior-month and current-month documents need date-specific data. |
| B06 | Owner 1 [Finance][finance], sandbox ledger operator | Reset. `Invoke-UrqrReplay B06` compares document keys and generations. Import twice and then correct in a test ledger. External import is NOT VERIFIED. See [export notes](phase-b/ACCOUNTING_EXPORT.md). |
| B07 | H1 and H2 managers [Register][register], Owner 1 [Finance][finance] | Reset. Run the local-date unit check below. Live boundary orders and cutoff comparisons require additional timed transactions. |
| B08 | Manager [Menu][menu], Owner 1 [Finance][finance] | Reset. Add the guide's four literal names and inspect a CSV. `Invoke-UrqrReplay B08` checks formula-leading profile text. The exporter produces CSV. XLSX is NOT VERIFIED. |
| B09 | Manager [Menu][menu] and [Orders][dashboard], Owner 1 [Finance][finance] | Reset. Save the first export before editing the rate. `Invoke-UrqrReplay B09` covers snapshot stability and duplicate debit-note submissions. |

```powershell
$env:MAVEN_OPTS = '-Xmx384m -XX:TieredStopAtLevel=1 -XX:CICompilerCount=1'
mvn.cmd -B -f tmp/phase-manual/backend/urqr-server/pom.xml '-Dtest=TaxDocumentDatesTest' test
```

## C. Recovery and alerts

The guide's thresholds are test inputs. Deployment owners still decide recovery objectives, retention and notification policy. Use the independent test scripts for destructive drills. They create their own temporary artifacts. The account seed creates no production backups or alert recipients.

```powershell
# Backup script tests with a fake database client
node --test e2e/phase-c/backup.e2e.cjs
# Real PostgreSQL restore of a small synthetic schema in separate containers
node --test e2e/phase-c/postgres-restore.e2e.cjs
# Local capture receivers for watchdog tests
node --test e2e/phase-c/alerts.e2e.cjs
```

For C07, C08 and D03, load this block in the second PowerShell window. It finds only the disposable project. No shared Compose project is used.

```powershell
$qaDocker = Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe'
$qaName = (Get-Content -LiteralPath 'tmp/phase-manual/.env.qa' | Where-Object { $_ -match '^QA_PROJECT=' }) -replace '^QA_PROJECT=', ''
if ($qaName -cnotmatch '^urqrphasemanual[0-9a-f]{10}$') { throw 'Wrong test project' }
$qaCompose = @('compose', '-p', $qaName, '--env-file', 'tmp/phase-manual/.env.qa', '-f', 'backend/urqr-server/docker-compose.yaml')
& $qaDocker @qaCompose ps
```

| Case | Screen and login | Starting data and commands |
| --- | --- | --- |
| C01 | Terminal, no app login | Run the backup and PostgreSQL restore tests above. They cover failed upload, corruption and recovery. Independent off-host recovery is NOT VERIFIED. |
| C02 | Terminal, no app login | Run the alerts script and inspect fresh and stale success-marker results. A 25-hour outage with the scheduler and database offline is NOT VERIFIED. |
| C03 | Terminal, no app login | Run both backup scripts above. Review rotated, missing and wrong-key cases. Do not put keys in evidence. |
| C04 | Both owners [Operations][ops] and [Finance][finance], Manager [Orders][dashboard] | The PostgreSQL drill restores synthetic rows and tests tenant isolation. A full application restore and timed sign-in are NOT VERIFIED. A clean reset cannot demonstrate restore. |
| C05 | Terminal, no app login | The PostgreSQL drill uses a nonempty decoy database and checks that its sentinel survives. |
| C06 | Terminal, no app login | NOT VERIFIED. No configured point-in-time recovery target or WAL replay drill was found. A logical dump alone cannot demonstrate this case. |
| C07 | Admin [Outbox][platform], Manager [Register][register] | Reset. Use the publisher stop and start commands below, create test orders, inspect `GET /platform/telemetry` and retry from the outbox only after recovery. Delivery to independent recipients is NOT VERIFIED. |
| C08 | Admin [Outbox][platform], Manager [Register][register], Cook [Kitchen][cook] | Reset. Pause Centrifugo while creating orders, then restart and compare order IDs across sessions. |
| C09 | Admin [Platform][platform], Owner 1 [Devices][ops], Manager [Register][register] | Reset. Use the simulator and bridge below. Disconnect the bridge, restore it, then disconnect only the simulator. The bridge is separate from the account stack. |
| C10 | Manager [Orders][dashboard], Owner 1 [Devices][ops] | Reset. Stop the simulator, submit one test receipt and inspect the bridge's pending count and age. Restore the simulator and check captures before trying reprint. |
| C11 | Terminal, no app login | Run the alerts script. The primary receiver fails and the local secondary receives a request. Real independent alerting is NOT VERIFIED. |
| C12 | Terminal, no app login | Run the backup script tests. Corrupt generations are covered. The guide's archive-age boundaries and oldest-copy restore are NOT VERIFIED. |

For C07 and C08, run these separately. Restore Centrifugo even if a check fails.

```powershell
& $qaDocker @qaCompose stop centrifugo
# Place test orders and observe the queue before the next command.
& $qaDocker @qaCompose start centrifugo
```

C09 and C10 require Go 1.27.4. **NOT VERIFIED** on this host because Go was unavailable. The following optional commands use a private simulator copy on loopback port 19100. Start the simulator before starting the bridge. The directory is under ignored test storage.

```powershell
# Simulator terminal
$simulator = 'tmp/phase-manual/printer.py'
(Get-Content -Raw -Encoding UTF8 qa/printer-simulator/printer.py).Replace('PORT = 9100', 'PORT = 19100') | Set-Content -Encoding UTF8 -LiteralPath $simulator
python $simulator
```

```powershell
# Bridge terminal
$env:GOTOOLCHAIN = 'local'
$env:BRIDGE_BIND_HOST = '127.0.0.1'
$env:BRIDGE_PORT = '19090'
$env:WS_PORT = '19101'
$env:PRINTER_HOST = '127.0.0.1'
$env:PRINTER_PORT = '19100'
$env:BRIDGE_SPOOL_DIR = Join-Path (Get-Location).Path 'tmp/phase-manual/spool'
go -C backend/urqr-bridge run .
```

Inspect the local bridge with `Invoke-RestMethod 'http://127.0.0.1:19090/status'`. Stop the test processes with Ctrl+C in the relevant terminal.

## D. Chair QR

All rows start from **Reset**. Use Owner 1 in [Operations][ops] for the batch preview. Open codes using the [customer app][customer]. The loopback address is local to the PC. A phone needs a separately reachable test environment.

| Case | Screen and login | Starting data and commands |
| --- | --- | --- |
| D01 | Owner 1 and Owner 2 [Operations][ops] | Compare ALPA1–ALPA3 with BAYA1–BAYA2. The login verifier checks `GET /chairs` with the other group's hotel in both directions. |
| D02 | Owner 1 [Operations][ops], customer | Save a copy, cancel rotation, then confirm. Inspect `POST /chairs/ALPA1/rotate-qr`. Use fresh contexts for each scan. |
| D03 | Owner 1 [Operations][ops] | ALPA4 starts inactive. Run the optional SQL below before opening the batch for the missing-URL variant. Expect two included and two excluded. Reset afterwards. |
| D04 | Owner 1 [Operations][ops] | Use a disposable Wi-Fi canary, remove it and reload. Inspect request bodies, console, storage, saved files and `tmp/phase-manual/api.log`. |
| D05 | Owner 1 [Operations][ops], customer | Print at 100% and test two phones and lighting levels. Custom logo support and physical scans are NOT VERIFIED. |
| D06 | Owner 1 [Operations][ops] | Compare sticker, tent and standee layouts. Physical size, fold and reverse-side orientation need the printed sample. |
| D07 | Owner 1 [Operations][ops] in two profiles | Save PDF from print, rotate ALPA1 or deactivate ALPA2 in the second profile, reopen and inspect the manifest. |
| D08 | Owner 1 [Operations][ops], Manager [Orders][dashboard] | Inspect SVG source, saved PDF text, metadata and links. Compare the POS print preview with [bridge docs](../backend/urqr-bridge/README.md). Keep QR credentials out of screenshots and logs. |

D03 optional local seed change. Load the manual Compose block above first. This changes just the saved URL on one active chair. Avoid opening the individual QR first, since that operation can regenerate a missing URL.

```powershell
@'
BEGIN;
SET LOCAL app.hotel_id = 'QA_H1';
UPDATE dining_chair SET qr_url = NULL
 WHERE hotel_id = 'QA_H1' AND chair_code = 'ALPA3' AND active;
SELECT chair_code, active, qr_url IS NULL AS missing_url
  FROM dining_chair WHERE hotel_id = 'QA_H1' ORDER BY chair_code;
COMMIT;
'@ | & $qaDocker @qaCompose exec -T postgres psql -X -v ON_ERROR_STOP=1 -U urqr_app -d urqr
```

## E. Chain analytics

Start each independent case from **Reset**. Keep all of a case's sales, corrections and comparisons on the same seed. Record order IDs, hotel-local dates and expected totals before opening [Analytics][analytics]. Use two browser profiles when comparing owners. The owner report uses the authenticated group.

- View with `GET /property-admin/analytics/chain?from=YYYY-MM-DD&to=YYYY-MM-DD`.
- Export with `GET /property-admin/analytics/chain/export?from=YYYY-MM-DD&to=YYYY-MM-DD`. Use the same dates for both requests.

| Case | Screen and login | Starting data and commands |
| --- | --- | --- |
| E01 | H1 and H2 managers [Register][register], Owner 1 [Analytics][analytics] | Pay for one order in each hotel. Compare the INR and USD amounts separately in the report and export. |
| E02 | H1 and H2 managers [Register][register], Owner 1 [Analytics][analytics] | Record local times in Kolkata and New York. Include transactions on both sides of each hotel's business-day cutoff. No timed sales are seeded. |
| E03 | H2 manager [Register][register], Admin [Hotels][platform], Owner 1 [Analytics][analytics] | Pay for a sale in H2. Suspend H2 with the hotel status control, inspect the historical range and restore H2. Inspect `PATCH /platform/hotels/QA_H2/status`. |
| E04 | Manager [Register][register] and [Orders][dashboard], Owner 1 [Finance][finance] and [Analytics][analytics] | Create an unpaid order, pay it next business day and refund later. Compare separate date ranges. No historical sale or clock override for these dates is seeded. |
| E05 | Manager [Orders][dashboard], Owner 1 [Analytics][analytics] | Pay for rice and water, then inspect `POST /orders/{id}/refunds` for the item refund and the subsequent order-level adjustment. Item allocation is NOT VERIFIED. |
| E06 | Both managers [Menu][menu] and [Register][register], Owner 1 [Analytics][analytics] | H1 Rice bowl and H2 House rice already share canonical SKU RICE. Plain water uses WATER. Create a similarly named dish with a distinct SKU and compare paid orders. |
| E07 | H1 manager [Register][register], Waiter [Waiter][waiter], Owner 1 [Analytics][analytics] | Time several sessions. Vacate settled, served orders using the waiter screen, for example `POST /chairs/ALPA1/vacate`. Leave a separate chair open. Compare ages and percentiles with your calculations. |
| E08 | Owner 1 [Operations][ops] and [Analytics][analytics], both managers [Register][register] | H1 starts with three active chairs and H2 with two. Compare turns after sales. Opening-hours configuration and normalization per open hour are NOT VERIFIED. |
| E09 | Manager [Register][register], Owner 1 [Analytics][analytics] | The scheduled job is [ChainAnalyticsRollupWorker](../backend/urqr-server/src/main/java/com/nelja/urqr/analytics/ChainAnalyticsRollupWorker.java). A supported live pause and resume command is NOT VERIFIED. Stopping the API would also stop sales. |
| E10 | Owner 1 [Analytics][analytics] | Record a cash count, then correct the count for the same day with a note. Check `PUT /property-admin/analytics/chain/cash-close` with `hotelId` QA_H1, `businessDate` in YYYY-MM-DD, numeric `countedCash` and `note`. Compare both entries in the audit history. |
| E11 | Both owners [Analytics][analytics] and [Finance][finance] in separate profiles | Use the two reads above and E10 with the other owner's test hotel. Repeat in the other direction and switch H1/H2. The chain reads take dates and derive the group from the login. Inspect the actual hotel rows and confirm no foreign cash close was written. The sign-in check tests cross-group chair access only. |

[admin]: http://127.0.0.1:35175/login
[platform]: http://127.0.0.1:35175/platform
[plans]: http://127.0.0.1:35175/platform/saas-plans
[billing]: http://127.0.0.1:35175/admin-web/billing
[staff]: http://127.0.0.1:35175/admin-web/staff
[ops]: http://127.0.0.1:35175/admin-web/operations
[finance]: http://127.0.0.1:35175/admin-web/finance
[analytics]: http://127.0.0.1:35175/admin-web/analytics
[login]: http://127.0.0.1:35173/login
[register]: http://127.0.0.1:35173/pos/billing
[dashboard]: http://127.0.0.1:35173/pos/dashboard
[menu]: http://127.0.0.1:35173/pos/menu
[posstaff]: http://127.0.0.1:35173/pos/staff
[waiter]: http://127.0.0.1:35173/waiter
[cook]: http://127.0.0.1:35173/kitchen
[customer]: http://127.0.0.1:35174/
