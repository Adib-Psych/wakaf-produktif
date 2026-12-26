# Wakaf — current working information

Updated: 26 December 2026. Active short handover; historical registers are evidence, not a queue to replay.

## Worker page `lapor-kebun.html` — 26 December 2026 (ADR-064)

Owner-approved from a clickable preview on 26 Dec. The official worker link is `https://wakaf-ngantang.firebaseapp.com/` (Firebase Hosting, same origin as `authDomain`); `lapor-kebun.html` on GitHub Pages, `lapor.html`, the installed icon and the dashboard's worker cards lead there.

- **Sign-in on iPhone (26 Dec):** from GitHub Pages, Google sign-in on Christo's iPhone ended in Firebase's "missing initial state" (reproduced in WebKit when the reply lands in another tab). The page now uses Google's own button and `signInWithCredential`, with a same-tab redirect as the second way. Do not move the worker page back to another origin than `authDomain`; locked by `tests/lapor-hosting.test.cjs`.
- **Deploy after merge:** a merge updates GitHub Pages only. Changes to `lapor-kebun.html`, `recovery/lapor-kebun*.js` or `firebase-config.js` also need, from Luna: `firebase deploy --only hosting --project wakaf-ngantang --non-interactive`. `operations/hosting/rakit.cjs` assembles exactly six files; never publish the repository root.

- **One server door.** The page never touches Firestore; every action goes through the callable `laporKebun` (`wage-backend/lapor.cjs`), which checks the Google account and `entry_grants`. `firestore.rules` is unchanged. New collections `report_extras`, `report_proposals`, `payroll_batches` are server-only.
- **Duplicates.** Same worker + date + activity is refused in the transaction. Another activity on the same day is accepted with the same duration; the wage stays one.
- **Corrections and cancellations** append `device_koreksi` operations; originals are never rewritten. `processor.cjs` computes from the latest body, withdraws or recreates the unpaid entitlement, and the sweep recomputes corrected days. If the wage is already paid, the change becomes a proposal only a `staff` account can approve; money already handed over stays in cash as an advance.
- **Payment recording.** `staff_entry` may record only for `PEKERJA_DIBAYARKAN` (Lek Nardi). Its `payroll_grants` document must stay absent so the dashboard path cannot bypass this.
- **Paying ahead** (max 7 half days) reuses the kasbon ledger with `muka:true`: one full cash-out row on the day handed over; later wages of the same fund settle automatically and their cash rows are net (`keluar_bruto`, `potong_kasbon`).
- **Regression closed:** a later report on an already paid day used to rewrite the entitlement, and the payroll reader would then withhold the whole wage book. Paid days are now never touched by later reports.
- Tests: `wage-backend/test/lapor.test.cjs` (emulator), `tests/lapor-kebun.e2e.cjs` (browser + emulator), reader chains in `tests/koreksi-detail-perangkat.test.cjs`.
- **Not yet demonstrated (ADR-057):** a genuine report from Christo's own phone.

## Automatic wages move to Cloud Functions — 25 December 2026

Reports filed on 25 Dec reached the server but no entitlement was formed: the Thar Lay listener had been unreachable (SSH refused) since 18 Dec, and its alarm reported only once. The owner chose Cloud Functions the same day, which replaces the earlier "billing declined" decision for this workload.

- `wage-backend/index.cjs`: four document-created triggers form the entitlement and then its payment permit (`buatIzin`), as the listener did. `wagesSweep` runs at 12:00 and 23:00 WIB and catches anything missed, including reports filed before deployment. No payment is ever recorded.
- `firebase.json` now has the `wages` codebase. Deploy only with `firebase deploy --only functions:wages --project wakaf-ngantang`; never a bare `firebase deploy`, which would also publish Rules.
- `operations/alarm/alarm_upah_macet.py` checks the outcome (every report has a processing record within 15 minutes) and repeats daily until recovery, whatever the cause.
- **Status: deployed 25 December 2026, 21:24 WIB** (commit `3dea84c`, five functions active). `wakaf-ngantang` was linked to the owner's existing billing account with his approval; no budget alert has been set. The sweep ran once and formed the 23 and 24 Dec entitlements with their permits. The new alarm replaced the SSH-based one. **Not yet demonstrated:** a genuine new worker report travelling through the live triggers; check the first one. The Thar Lay listener is unreachable and no longer needed; if it returns, both paths are idempotent.

## Worker entry status — 25 December 2026

Anonymous worker submissions have been refused by Rules since 21 October 2026 07:46 WIB; the old link was retired on 14 November. Only two accounts hold an entry grant and both are the owner's, so no worker can file from their own device yet (ADR-057 unmet). Per the owner's 20 September decision, Christo files for himself and for Lek Nardi, who has no phone: one `staff_entry` grant for Christo's own Google account is enough, without a payroll grant. Pending: Christo signs in once, the owner confirms the address, then the grant is created. The home-screen icon (`lapor.html` without `?w=`) now shows the redirect page instead of "URL tidak valid".

## Agent roles — 9 November 2026 (ADR-049)

Claude changes code, rules, formulas, SOP content and data packages (code via PR); Hermes posts approved packages, runs routines, merges passing Claude PRs and files `keluhan` issues. See `CLAUDE.md` › Delivery.

## Legacy worker link retired — 14 November 2026

`lapor.html?w=<TOKEN>` no longer shows its form: it explains that reports are filed on the dashboard and links to `monitor-v2.html#isi-laporan` (the hash opens the entry form; entry still needs a Google account with an enabled grant). Its IndexedDB queue and send code are unchanged so older pending reports are preserved. `ambil-antrian.html` (PR #54) reads that queue read-only on the worker's own device and shares it by WhatsApp text or a JSON file. Worker cards now show and copy the single dashboard link; "Tambah Pekerja" no longer writes `worker_defs_custom`, because `entry_roster` is the only roster that can report (changes go through an owner-approved package). Trigger: Christo's report filed through the old link on 13–14 Nov never reached the server.

## Device-report detail amendment — 11 November 2026 (ADR-054, keluhan #48)

A report that exists only in the device lane (`device_reports` + `device_receipts`) may have its `detail` text amended through `wage-backend/koreksi-detail.cjs` (dry run by default, `--tulis` to write). Each amendment is one transaction that creates `operation_events/<cid>`, an identical `operation_receipts/<cid>` and `report_heads/<id>` at revision 2 with kind `device_detail`; the original report stays untouched. Code locks every field except `detail`: the reader (`recovery/owner-report-authority.js`) rejects any other change, and the wage processor treats a detail-only head as needing no review, so wage entitlements stay identical. Report packages handed to Hermes must carry the exact `detail` text from Claude or the owner; Hermes keeps its audit notes in its own log or the amendment `reason`, never in `detail`.

## Preview lane — 10 November 2026 (ADR-053)

Changes to the live site are reviewed on `pratinjau/pr-N/` before merge. `.github/workflows/terbitkan-pages.yml` publishes `main` byte-for-byte at the site root plus one preview per open `claude/*` PR. Previews read live data, block every write, and namespace browser storage away from the live site. The workflow stays dormant until the Pages source is switched to GitHub Actions and the repository variable `PAGES_LEWAT_ACTIONS=ya` is set. Procedure and rollback: `.github/pratinjau/README.md`. Review PRs stay Draft with no `antrian-hermes` marker until the owner says final.

## Owner decisions

- PUBLIC TRANSPARENCY: everyone may read complete dashboard operational data, staff reports and financial detail without login. Credentials/signing capabilities are not dashboard data.
  - **Open conflict (QC 9 Nov, S8):** Luna `Wakaf Produktif/CLAUDE.md` §2 no. 21 says public pages carry no worker names, while worker advance (kasbon) purposes are currently public. Awaiting the owner's decision; do not change either until decided.
- Entry requires verified Google authentication AND an explicitly approved enabled account grant. Google login alone does not authorize writes. Restore valid sessions; ask for login when attempting entry, not reading.
- Publish coherent tested changes promptly through GitHub/Pages. Preserve integrity checks, pending ownership, receipt ACK and correction history. No fabricated production submissions.

## Wage/October repair — latest scope

- Worker activity cards join exact commissioned opaque IDs to legacy tokens for display/aggregation. October business dates count toward the same worker; persisted report identities and timestamps are not rewritten.
- Public reading adds direct entitlement, processing and exact-worker binding collections alongside the unchanged historical wage ledger. Ineligible or unresolved entitlements are not payable; source failures remain explicit.
- Normal manual wage-creation invitations are removed; selected-record recap is still an export. Paid daily roster entries require a supported duration. Partial queue success distinguishes acknowledged reports from those still pending.
- **Owner declined billing activation. Ongoing Cloud Functions automatic processing is not installed.** `wage-backend/` is staged and tested only; root Firebase config deliberately contains no Functions deployment target. No recurring personal-server processor or browser financial writer is substituted.
- Finite October recovery applied and independently read back: 11 unpaid entitlements totaling IDR 550,000; Nardi 21 October remains unresolved because duration is missing. All 225 preexisting documents, including 190 historical wages and cashbook, retained exact data/updateTimes. No payment was made. See [activation boundary](WAGE-RECOVERY.md). Frontend publication still requires its own served-source/browser readbacks; candidate tests alone are not live verification.

## Earlier application changes (historical release evidence)

- Default monitor reads existing Firestore dashboard collections directly, without authentication or the bounded `operational_snapshot` derivative. Refresh every 60 seconds and on reconnect; source reads are bounded.
- Per-domain failures distinguish unavailable/partial/stale data from confirmed empty. Last-known valid data is retained; exports refuse incomplete/stale required sources.
- Google entry uses separate persistent authentication; logout and denied grants do not clear public data. Anonymous queues remain owned by their original identity and are not adopted or replayed.
- `firebase.json` deploys `recovery/firestore.production.rules`. Its byte-identical root companion `firestore.rules` is retained for existing tests. Public get/list applies only to dashboard collections, not grants, worker tokens or capabilities. Writes retain schema/receipt validation plus Google and explicit-grant enforcement.

## Frontend readability update

- Public header contains a concise freshness/availability notice, not collection names, raw error codes or repeated diagnostics. Unavailable/stale data is still disclosed; backend metadata and export freshness guards are preserved.
- Google entry has a labelled account card and logo, separate sign-out action and explicit public-reading note. Form controls align in a responsive two-column grid; garden labels, rainfall controls and input tables are spaced consistently.
- Owner-approved Musim Panen direction: plum/coffee/clay styling, compact mosaic, existing harvest summary emphasized, harvest entry and log proportions aligned. Concept sample values/filters/charts are not installed. Only presentation markup and a new stylesheet change; every existing script and control contract stays identical. See [preservation and release scope](HARVEST-PRESENTATION.md).
- Candidate: 347 offline regressions pass; same-fixture comparison preserves data, all 21 navigation destinations, 22 generated category templates, charts and report/selected-wage CSV. Two exact presentation deltas are documented rather than disguised as a raw strict-comparison pass. Populated 63-state scan and ten-width public-read/focus/hidden-state checks pass. Real Google login/staff ACK and original Safari acceptance remain separate outstanding checks.

## Account/session repair

- Observer-backed account identity is always available in the public header, with expandable email, entry readiness, switch-account and signout. The form mirrors identity separately from report/ACK status.
- Google identity and entry permission are separate: denied/unavailable entry does not imply signed out. Popup refusal preserves an existing session; fixed allowlisted diagnostics replace generic errors. Failed signout holds entry explicitly. Stale observer/refresh completions cannot restore superseded readiness or overwrite a newer draft.
- Existing queue, envelope, paired receipt/ACK, draft ownership and backend authorization checks are preserved; no grants, policies, Rules or business data change. See [scope and limits](SESSION-STATUS.md).
- Genuine Google completion in the owner's browser and actual staff submission ACK remain unverified; synthetic callback tests do not claim those outcomes.

## Verification and outstanding activation

- Candidate: 335 offline regressions passed; configured-source public/Google Rules emulator 32 passed; existing containment emulator passed; isolated browser failure/offline upgrade checks passed. These are not a genuine staff submission.
- Production activation verified: one explicitly owner-approved genuine Google staff identity has an enabled `staff_entry` grant; `entry_policy/active` is unpaused with matching epoch. The grant and policy were created atomically with absent guards after independent review. No owner-management, payment or historical-mutation privileges were added; no business records were written.
- PR14 is live; configured production Rules match deployed bytes and 18 served frontend dependencies match the merge. A fresh signed-out production browser reads 213 reports, 190 wage rows and 153 cash rows without source/runtime errors, including after staff activation.
- Owner's original browser acceptance and genuine staff report → server ACK → reload → shared reader remain outstanding. Do not manufacture business reports for testing.

## Inspection

- Application: https://adib-psych.github.io/wakaf-produktif/monitor-v2.html
- Work status: https://adib-psych.github.io/wakaf-produktif/status-pekerjaan.html
- Source: https://github.com/Adib-Psych/wakaf-produktif

Executor/source: Thar Lay/server worktree. Output: GitHub source and Pages after verified publication, Firestore Rules after separate verified deployment. Luna/Mac and Drive have not been synchronized or modified by this release. No secrets or business-record copies are included in this handover.
