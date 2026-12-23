# Pre visit notifications

Customers who asked (Text ahead, Email ahead or Call ahead on the customer, or the property's own setting) hear
about tomorrow's work **the evening before**, not the moment it's put on the dispatch board. Settings → Pre visit
notifications holds the times; all of it is company time.

## The day

| When | What |
|---|---|
| Daily send (default 3:00 PM) | Tomorrow's board as it stands then: every open, confirmed (not pending dispatch) work order whose customer asked and hasn't been told about that day → the **scheduled** notice, the way they asked (text, email, or the Call ahead list). |
| Afterwards | The office keeps adjusting. Work put on tomorrow later shows **not told** on the board; **Send now** (Pre visit notices panel) tells them. The automatic sends never repeat a notice: each work order carries the day its customer was told about (`visits.notified_for`). |
| Sweep (default 7:30 PM) | The safety net: the same as the daily send, for what's still not told. |
| Hold | "Still working on tomorrow" on the board: the daily send and the sweep skip the day until quiet hours begin (the hold ends by itself) or it's released. |
| Quiet hours (default 8 PM – 8 AM) | Nothing goes to customers; what's queued waits for the morning. **Send now** during quiet hours is for admins only, and the notice records who sent it (`override`). Emails can be exempted (setting). |

## Moves

- A customer **already told** about a day hears once that it moved — in the wording picked in Edit work orders
  (Reschedule, Moved for the weather, at your request, running behind, …) — or went back to the waiting list,
  right away outside quiet hours.
- A customer **not yet told** hears nothing: the evening before the new day tells them.
- A move's notice (whatever its wording) tells them the new date, so a further move or put-off is told too; but it
  isn't the day's notice: the evening before that day still brings it (the daily send, the sweep, or Send now),
  once. Moved off a day and back onto it, they're told again.
- Contacts ticked for service notifications on the property (a tenant, say) or on the customer hear too, each
  their own way, whatever the customer chose.
- Work put on **today's** board is told right away (outside quiet hours): no evening before is left.
- Pending dispatch work is never told until confirmed; confirming puts it in the normal flow.

## Where it lives

- `apps/api/src/lib/previsit.ts`: `onDayChange` (every day change goes through it: Edit work orders, the
  board's reschedule, back to the waiting list, rain day, the waiting list's Schedule, Confirm pending),
  `runPrevisit` (every minute from the scheduler and the host cron), `sendNow`, `holdDay`, `previsitDay` (the
  board's panel).
- Tables `previsit_notices` (one row per notice: what, for which day, when sent, by whom, what happened) and
  `previsit_days` (the day's automatic sends and hold); `companies.previsit` settings.
- Routes under `/previsit`: `settings` (GET/PUT, admins), `day`, `send`, `hold`.
- Web: Settings → Pre visit notifications; the dispatch board's **Pre visit notices** panel (day view) and the
  **✓ told / not told** mark on each row; Edit work orders explains who hears when.
- The "Service reminder (Crewdesk)" automation (9 AM the day before) still exists for companies that want 2–3 days'
  notice; with this on, leave it off.
