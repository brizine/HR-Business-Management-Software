# Importing from Service Autopilot

`pnpm --filter @crewdesk/api import:sa -- --company "<company name or id>" --dir <folder> [--dry-run] [--only customers,packages,ledger] [--since YYYY-MM-DD] [--decisions review_decisions.csv]`

The folder holds the CSVs behind the migration workbooks (customers, properties, package catalogue, packages,
package rounds, invoice details, invoice lines, payments, payment allocations, transactions, client notes).

What it makes, in order:

| Service Autopilot | Crewdesk |
| --- | --- |
| One record per property, same person repeated | One **customer** (merged by the migration prep) with a **property** per service address, each with a `bill_to` assignment |
| Map Code, front/back/other/total turf sq ft, pets | The property's own columns (built-in property fields are created if missing) |
| Turf Type, Irrigation, Bareground Areas, Bill Type, Account # | Custom fields (`Turf Type` is a dropdown of the values found) |
| Account / billing notes | Property notes / customer notes |
| Package programs and their rounds | `packages` + `package_lines`; round names become **service types** |
| A client's package with per-round prices, truck, renewal, route-sheet notes | `property_packages` + `property_package_rounds`; trucks become **crews** |
| Invoices with line items | `invoices` (keeping SA's invoice numbers) + `invoice_lines` |
| Payments, with the invoices each paid | One `invoice_payments` row per application, sharing a `batch_id` per SA payment; method, check #, card brand + last 4 |
| Credit memos | `customer_credits`, applied to the invoices SA settled with them |
| A payment's unapplied amount (prepayment or overpayment left on the account) | An open `customer_credits` row dated the payment, naming the check or card, so the customer's credit balance carries over |

After payments and credits are in, every invoice is recomputed and compared with SA's own balance for it. Where SA
shows less owing than payments explain, imported credit memos are applied there first; anything still unexplained
becomes a "Service Autopilot balance adjustment" credit on that invoice. The run ends by printing both totals, which
must match.

Every SA id that became a Crewdesk row is kept in `import_links`, so the import can be run again (after the Review
sheet is worked through, say): it updates what exists and adds what's new, never duplicating. `--dry-run` reads
everything and reports counts without writing.

Review decisions (`review_decisions.csv`, columns `action,a,b`):

- `merge,SA-0538,SA-0540` — customer b's properties join customer a
- `split,SA-0586,<SA ClientID>` — that SA record becomes a customer of its own

Not carried over: card tokens (customers add a card again, or Stripe's importer moves them) and map-code outlines (codes are set on properties; draw the areas in Settings → Map Codes).
