# Importing from Service Autopilot

`pnpm --filter @crewdesk/api import:sa -- --company "<company name or id>" --dir <folder> [--dry-run] [--only customers,packages,ledger] [--since YYYY-MM-DD] [--decisions review_decisions.csv]`

The folder holds the CSVs behind the migration workbooks (customers, properties, package catalogue, packages,
package rounds, invoice details, invoice lines, payments, payment allocations, transactions, client notes).

What it makes, in order:

| Service Autopilot | Crewdesk |
| --- | --- |
| One record per property, same person repeated | One **customer** (merged by the migration prep) with a **property** per service address, each with a `bill_to` assignment |
| Map Code, front/back/other/total turf sq ft, pets | The property's own columns (built-in property fields are created if missing) |
| Service Area (ENTIRE / FRONT ONLY / OTHER) | The property's **Where to treat** master: entire lawn / front yard only / part of the lawn (see notes) |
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
company (the import refuses new or changed ones afterwards, since invoices and payments already in Crewdesk would not
follow the customers; the same file keeps working on later runs once its splits and merges are in place). A split-off record takes its own name from its SA record and the contact details of the record it was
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

## Work-order history from the invoices

Service Autopilot invoiced each visit as it was done: one invoice per stop, its service line named for the round
("Early Spring", "Flea & Tick"), dated the day of service, with the tech's hours and truck number. The `history`
phase (not in the default set; run it after the ledger) turns every service line on every imported invoice into a
**completed work order** on that day:

- tied to its invoice (so nothing reads "not invoiced"), with the line's price;
- on the truck the line names ("1" → Truck 1), with the tech's time (`timedMinutes`, start and finish around noon
  that day) when SA had it, so the property's time estimates learn from real visits;
- its lawn area from the property's **Where to treat** (and the package's, when tied);
- tied to a package round when the day falls in a season a package at the property covers and the line's name is
  the round's ("Flea & Tick" matches "Spring Flea & Tick" by its window). The round then reads **done** instead of
  **missed**, and a work order still waiting for that round is removed. Earlier seasons' visits are plain history.

Discount, finance-charge and refund lines make no work order. Idempotent (`import_links` kind `visit`, keyed by
SA invoice id and line number), so it can be run again after a fix.

```sh
NODE_OPTIONS=--max-old-space-size=450 npm run import:sa -- --company "Pro Spray Lawn & Pest" --dir /tmp/sa-import --decisions review_decisions.csv --only history --dry-run
NODE_OPTIONS=--max-old-space-size=450 npm run import:sa -- --company "Pro Spray Lawn & Pest" --dir /tmp/sa-import --decisions review_decisions.csv --only history
```

Rehearsed on the full export: 56,145 work orders (2009–2026) in about two minutes, 5,552 of them tied to a 2026 round.

## What was run for Pro Spray Lawn & Pest (21 December 2026)

A record of the cutover, for whoever next looks at this data. Crewdesk runs on DigitalOcean App Platform; every
command below ran in the app's **Console** (Apps → Crewdesk → Console, `DATABASE_URL` preset), with the CSV bundle
fetched into `/tmp` from a temporary Google Drive share (`curl -L -o sa.tgz 'https://drive.google.com/uc?export=download&id=…' && tar xzf sa.tgz`).
A redeploy replaces the container and empties `/tmp`, so the download was repeated after each one. Service Autopilot
was frozen from the morning export onwards, so the export is SA's final state and no delta was needed.

1. `purge:customers --numbers 1001,1002,1008 --properties "7615 Landsaw" --confirm`: the four test records.
2. `import:sa --decisions review_decisions.csv --dry-run`, then the real run (`NODE_OPTIONS=--max-old-space-size=450`,
   the 1 GB container's headroom): 2,055 customers (3 splits: First Christian Church, Johnson Mark, Williams David),
   2,375 properties, 16 packages (2 matched to existing), 2,082 property packages / 11,818 rounds, 54,893 invoices /
   66,448 lines, 43,009 payments / 52,536 allocations, 614 credit memos, 62 unapplied-payment credits.
   **Open balance $8,680.65 in SA and in Crewdesk; 0 invoices below SA's balance**; adjustments $293.37 over 10
   invoices; 7 card refunds ($473). SA issued 9 invoice numbers twice (mostly Jan 2013): the second copies came in
   without a number.
3. Fix-ups, each a code change deployed then `import:sa --only customers,packages` (idempotent): autopay off and no card
   on file for everyone (SA's AUTOPAY bill type kept in the `SA Bill Type` custom field: 1,287 customers to re-enrol);
   SA cell → Cell Phone, home/work → Other Phone (162 customers had only a home or work line); route sheet notes →
   notes for the tech, 953 package-wide + 159 for one round + 9 for a round SA no longer names; card on file not
   required on every imported customer and property (reason names the import); Customer since from SA's Client Since.
4. `merge:packages`: Grub Control Program → Grub Control (63 properties), Flea & Tick 5 Application Program → Flea &
   Tick (62). The 9 imported packages nobody is on any more were made inactive in the app (not deleted: history).
5. `agree:texts --offers --confirm`: service and offer texts agreed for the imported, active customers with a cell
   phone, with a consent record naming the SA agreement.

**The books (Bigcapital).** Imported invoices, payments and credits are history: they stay out of the books. The
scheduled retry that sends anything that "never reached Bigcapital" skips whatever came in with the import (fixed
22 December 2026; before that it was sending them, 25 of each every five minutes, so anything dated before the
cutover that reached Bigcapital on 21–22 December needs taking back out).

To take it back out, in the app's Console:

```bash
pnpm unpost:imported
```

shows what the import put in Bigcapital (counts, totals, dates) and changes nothing.

```bash
pnpm unpost:imported -- --confirm
```

removes it: payments and credit applications first, then the credits and invoices. Only records Crewdesk itself
marked as sent are touched, each is then marked "kept out of the books" so it is never sent again, and an old
invoice that had a payment taken in Crewdesk stays (it is listed). It is safe to run again: it carries on where it
stopped.

Add `--limit 20` to the second command for a small trial: it removes the first 20 and lists each one. The command
protects the books from a wrong answer: if Bigcapital says it can't find a record, Crewdesk keeps its note of that
record until a real removal of the same kind has worked in the same run, and it stops altogether after five
not-founds with no success or 25 failures in a row.

Bigcapital limits how fast it may be asked (the first real run was refused with "Too Many Requests" after about
300 removals). The command spaces its requests out and, when Bigcapital still asks for a pause, waits as long as it
says and carries on. With about 21,000 records, allow an hour and a half.

Still with the office afterwards: map-code areas; the card re-entry campaign (filter `SA Bill Type` = AUTOPAY, turn
autopay on and lift the card exemption per customer as cards arrive); the $6,597 of open customer credit; renewing the
2027 season on the packages; cancelling SA once the spot checks are done. Every imported row keeps its SA id in
`import_links` if anything ever needs tracing back.
