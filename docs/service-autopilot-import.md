# Importing from Service Autopilot

`pnpm --filter @crewdesk/api import:sa -- --company "<company name or id>" --dir <folder> [--dry-run] [--only customers,packages,ledger] [--since YYYY-MM-DD] [--decisions review_decisions.csv]`

The folder holds the CSVs behind the migration workbooks (customers, properties, package catalogue, packages,
package rounds, invoice details, invoice lines, payments, payment allocations, transactions, client notes).

What it makes, in order:

| Service Autopilot | Crewdesk |
| --- | --- |
| One record per property, same person repeated | One **customer** (merged by the migration prep) with a **property** per service address, each with a `bill_to` assignment |
| Map Code, front/back/other/total turf sq ft, pets | The property's own columns (built-in property fields are created if missing) |
| Residential / Commercial account type | The property's **Property Type**; the customer's kind is who they are: Person, Business (named by a company) or HOA |
| Turf Type, Irrigation, Bareground Areas, Bill Type, Account # | Custom fields (`Turf Type` is a dropdown of the values found) |
| Account / billing notes | Property notes / customer notes |
| Package programs and their rounds | `packages` + `package_lines`; round names become **service types** |
| A client's package with per-round prices, truck, renewal, route-sheet notes | `property_packages` + `property_package_rounds`; trucks become **crews** |
| Invoices with line items | `invoices` (keeping SA's invoice numbers) + `invoice_lines` |
| Payments, with the invoices each paid | One `invoice_payments` row per application, sharing a `batch_id` per SA payment; method, check #, card brand + last 4 |
| Credit memos | `customer_credits`, applied to the invoices SA's own "credit applied" figures say they settled |
| A payment's unapplied amount (prepayment or overpayment left on the account) | An open `customer_credits` row dated the payment, naming the check or card, so the customer's credit balance carries over |

After payments and credits are in, every invoice is recomputed and compared with SA's own balance for it. Where SA
shows less owing than payments explain: credit memos are applied up to the amount SA itself applied there; a payment
SA applied beyond its own amount is paid from the customer's unapplied-payment credit; a card refund SA booked becomes
a `refund_writeoff` credit; and anything still unexplained becomes a "Balance adjustment" credit on that invoice
(about $300 across the whole history). Unapplied-payment credits are never spent on anything SA didn't spend them on.
The run ends by printing both open-balance totals, which must match.

Invoice lines keep Crewdesk's rule `amount = quantity × unit price`: a percent line (5% prepay discount, 1.5% finance
charge) is stored as one unit at its total with the percent in the description.

Every SA id that became a Crewdesk row is kept in `import_links`, so the import can be run again (after the Review
sheet is worked through, say): it updates what exists and adds what's new, never duplicating. `--dry-run` reads
everything and reports counts without writing.

Review decisions (`review_decisions.csv`, columns `action,a,b`) are applied only before the ledger exists in the
company (the import refuses them afterwards, since invoices and payments already in Crewdesk would not follow the
customers). A split-off record takes its own name from its SA record and the contact details of the record it was
merged with.

Format:

- `merge,SA-0538,SA-0540` — customer b's properties join customer a
- `split,SA-0586,<SA ClientID>` — that SA record becomes a customer of its own

Also: SA's placeholder "Bad Package" jobs are skipped; HOAs get the `hoa` customer kind; second and third email
addresses become customer contacts who get invoices; a running package's "call ahead" sets the property's
call-before-service; extra phone numbers go in the customer's notes.

Not carried over: card tokens (customers add a card again, or Stripe's importer moves them) — so every imported
customer has **autopay off** and no card on file; SA's autopay customers arrive as card payers with `SA Bill Type = AUTOPAY`,
which is the list to re-enrol once they add a card and map-code outlines
(codes are set on properties; draw the areas in Settings → Map Codes). Re-runs overwrite the imported fields, so run it
before the office starts editing in Crewdesk.

## Removing test entries first

`npm run purge:customers -- --company "<name>" --numbers 1001,1002 [--properties "7615 Landsaw"] [--confirm]`

Lists the customers (by customer number) and the properties that would go: each customer's invoices, payments,
credits, estimates, packages, work orders, notes and files, then properties no other customer was ever assigned to,
then the customer. `--properties` names street prefixes of properties with no customer at all. Nothing is deleted
without `--confirm`. Take a backup first.

## Notes for the tech

`package_notes.csv` holds SA's route sheet notes one by one. A master note becomes a note for the tech on the whole
property package; a note SA filed under one round ("Early Spring", "Fall") becomes a note for that round only, with
SA's start/end dates when it had them. Office notes on the package keep only the SA work order # reference.

## Folding an imported package into an existing one

SA program names rarely match the packages already set up in Crewdesk ("Grub Control Program" vs "Grub Control"). To move
every property, with its history and round prices, onto the Crewdesk one and delete the imported duplicate:

    npm run merge:packages -- --company "Pro Spray Lawn & Pest" --from "Grub Control Program" --to "Grub Control"            # preview
    npm run merge:packages -- --company "Pro Spray Lawn & Pest" --from "Grub Control Program" --to "Grub Control" --confirm  # do it

Rounds pair up by position, so both packages need the same number of rounds; the preview prints the pairing. The import
links follow too, so a later `import:sa` run lands on the kept package rather than recreating the old one.

Imported packages nobody is on any more are best made **inactive** (Products & Services → package → Edit), not deleted:
deleting a package also deletes its rounds, which blanks the package name and rounds on the cancelled property packages
that make up those customers' history. Crewdesk refuses the delete while any property is still on it.

## Texting agreement carried over

Customers who agreed to service texts in SA can be marked as agreed in Crewdesk in one go, with a consent record
naming the SA agreement (by the office; wording says it was carried over at the migration):

    npm run agree:texts -- --company "Pro Spray Lawn & Pest"            # preview: how many, and why the rest are skipped
    npm run agree:texts -- --company "Pro Spray Lawn & Pest" --confirm  # record it

Only customers with a Cell Phone, not inactive, not STOP'd, not already agreed. `--offers` also ticks offers by text
(use only if the SA agreement covered marketing); `--any-number` includes customers whose only number is on Other Phone.
