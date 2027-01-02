# Accounting export contract

The export is one hotel per file and takes an inclusive `from` / `to` date range.
Invoice rows are selected by the saved hotel-local invoice date. Credit-note rows
are selected by the hotel-local credit-note date; debit-note rows use their
hotel-local debit-note date. The original invoice key stays on every adjustment.

`invoice_key` and invoice `document_key` are stable for the lifetime of an
issued invoice. Since an invoice can have multiple item rows, consumers group all
`INVOICE` rows by `hotel_id` and `document_key`. Note document keys are also
stable and unique within a hotel. `generation_id` identifies one export run and
is expected to change on a re-export; it is not a document identity. The
`X-Export-SHA256` header hashes the full generated file, including that run ID.

For re-import, a consumer must compare the grouped document payload while
ignoring `generation_id` and export-period columns. If the same document key has
the same payload, skip it. If the key already exists with a different payload,
reject it for review. Corrections are separate credit or debit notes that point
back to the original invoice; they do not replace it or create another sale.

URQR emits the stable keys and implements idempotent debit-note correction keys.
It does not currently import into Tally or Zoho or enforce their behavior. The
actual Tally/Zoho import and confirmation of the receiving ledger's duplicate
handling remain manual.
