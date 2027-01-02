const path = require('node:path')
const { api } = require('../phase-a/stack.cjs')
const { loginUrl, admin, pos, kitchen, customer } = require('./verify.cjs')
const { hotels, grand } = require('./seed.cjs')
const repo = path.resolve(__dirname, '../..')

function render(accounts, problem) {
  const [platform, owner1, owner2] = accounts
  const kdsIssues = accounts.filter(a => a.kitchenError)
  const verified = accounts.filter(a => !a.suspended && a.verified).length
  const rows = accounts.map(a => {
    const owner = a.hotels ? a : [owner1, owner2].find(o => o.hotels.includes(a.hotel))
    const group = owner === owner1 ? 'Group 1' : owner === owner2 ? 'Group 2' : a === platform ? 'Platform' : 'Standalone'
    const hotel = a === platform ? 'All local hotels' : a.hotels ? a.hotels.map(h => h.name).join(', ')
      : a.hotel.hotelId === grand ? 'Grand Horizon' : a.hotel.name || a.hotel.hotelId
    const role = a === platform ? 'Platform admin' : a === owner1 ? 'Owner 1' : a === owner2 ? 'Owner 2'
      : a.role + (a.station ? ' (' + a.station + ')' : '')
    const status = !a.verified ? 'NOT VERIFIED — ' + a.reason : a.suspended ? 'Suspended, refused (HTTP ' + a.http + ')' : 'Active'
    return '| ' + [role, group, hotel, loginUrl(a), a.username, '`' + a.password + '`', a.verified ? 'None' : 'NOT VERIFIED',
      status, a.verified && !a.suspended ? 'Yes' : 'No', a.cases].join(' | ') + ' |'
  })
  return [
    '# URQR manual test accounts',
    '',
    'Local disposable accounts only. Checked ' + new Date().toISOString() + '. Keep this file private and out of Git.',
    '',
    '## 1. Start commands',
    '',
    'Use PowerShell with Docker Desktop running, Java 21, Maven, Node, the installed workspace dependencies and Playwright Chromium. Keep the start or reset terminal open.',
    '',
    '```powershell',
    "Set-Location -LiteralPath '" + repo.replaceAll("'", "''") + "'",
    'node e2e/manual/run.cjs start',
    '```',
    '',
    'Start reuses the manual database. The first start builds the API, starts the database, Redis, Centrifugo and all four web apps, seeds and checks logins.',
    '',
    'To replace **only** the manual database and Redis volumes, rebuild, seed and rerun the checks, use this command instead of start. It refreshes this file and the platform password. Use a new browser profile after a reset.',
    '',
    '```powershell',
    'node e2e/manual/run.cjs reset',
    '```',
    '',
    'From another terminal at the repo root, `node e2e/manual/run.cjs verify` rechecks the running seed and rewrites this file. It returns a nonzero status for a failed check, including the standalone display. `node e2e/manual/run.cjs stop` stops the manual apps and containers and keeps their data.',
    '',
    '## 2. App URLs',
    '',
    '- Admin portal ' + admin + ' — select **Platform Admin** or **Property Owner**. Use separate profiles to keep owner sessions apart.',
    '- POS ' + pos + ' — managers and cashiers land on /pos/billing, waiters on /waiter and cooks on /kitchen.',
    '- Customer web ' + customer + '/ — open a signed chair QR from the owner Operations screen. No login. A bare URL has no chair credential.',
    '- Standalone kitchen display ' + kitchen + (kdsIssues.length
      ? ' — **NOT VERIFIED**. ' + kdsIssues[0].kitchenError + '. Use the POS cook login above.'
      : ' — verified with the cook accounts.'),
    '- Backend ' + api + '/api/v1 — readiness ' + api + '/actuator/health/readiness',
    '',
    '## 3. Accounts',
    '',
    verified + ' active logins verified in fresh Chromium contexts. “No” on a suspended row means the user could not sign in. This seed checks the same credentials before and after suspension. Case IDs show where to use each login. They do not certify scenario outcomes.',
    '',
    '| Role | Group | Hotel | App URL | Username/email/phone | Password or PIN | OTP method | Status | Login verified (Yes/No) | Case IDs |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    '### Fixture details',
    '',
    problem ? '**NOT VERIFIED** — ' + problem : 'Checked the two owner scopes, plan limits, staff status, tax profiles and a signed customer welcome page for each hotel.',
    '',
    '- Group 1 (' + (owner1.groupId || 'NOT VERIFIED') + ') has QA_H1 and QA_H2. Group 2 (' + (owner2.groupId || 'NOT VERIFIED') + ') has QA_H3.',
    '- Manual 24 allows 2 hotels per group and 24 active chairs, 1 manager, 6 other staff and 3 kitchen stations per hotel. The initial subscription is active. H1 starts with 1 manager, 3 other active staff, 1 suspended waiter, 3 active chairs and 1 inactive chair.',
    ...hotels.map(h => '- ' + h.name + ' (' + h.hotelId + ') — ' + (h === hotels[1] ? 'USD, America/New_York' : 'INR, Asia/Kolkata') +
      ', test state ' + h.stateCode + ', synthetic GSTIN ' + h.gstin + ', chair prefix ' + h.prefix + '.'),
    '- Grand Horizon retains its migration login with a new local password. PRACLEAN001 recreates the three staff identities from the optional clean-hotel script as a standalone hotel. Neither hotel is in an owner group.',
    '- Phase A/B/D generate transient owner and staff names per run. Test doubles, old external environment references and unseeded aliases such as waiter_1 and pos_manager_2 are NOT VERIFIED as manual logins. The table lists the seeded accounts.',
    '- The subscription gateway is local. See [MANUAL_COMMANDS.md](MANUAL_COMMANDS.md) for case screens and the checks that need separate fixtures or equipment.',
    '',
  ].join('\n')
}

module.exports = { render }
