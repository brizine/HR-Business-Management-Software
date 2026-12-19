# App Store submission: ProSpray Management (iOS)

Everything to paste into App Store Connect. Bundle ID `net.prospray.crewdesk`. The sections after
"Version 1.2.0" were written for 1.1.0 (iPhone only) and still apply where 1.2.0 doesn't say otherwise.
After a release most changes reach phones without another submission: see
[Phone app updates](phone-app-updates.md).

## Version 1.2.0 (build 9): what's different this time

Build 9 was made from the `store-1.2.0` branch and sent to App Store Connect by the Store build button.
Apple takes a while to process a new build; once it shows under TestFlight as **1.2.0 (9)**, pick it in
the version's **Build** section.

**iPhone and iPad.** 1.2.0 runs on iPad too (side menu, two columns), so App Store Connect asks for
**iPad 13-inch screenshots** (2064 × 2752 or 2048 × 2732), 3 to 10 of them, as well as the iPhone 6.9"
ones. Good iPad picks: Today with the open stop, Customers with a property open, Measure with a lawn
traced, the Office tab, the Route Sheet. Take them in the test company so only sample customers show.

**Demo account: use a login in the test company.** A login added inside the test company signs straight
into it and only ever sees the sample customers, so the reviewer never sees real customers. Checked on
a copy of Crewdesk: it signs in with no code, sees the 12 sample customers, and as a Manager can fill
its own sample route. To make it:
1. On the website, open the test company (your initials → **Open … (Test)**).
2. **People → add a person**: name "App Review", an email address only for this (it never gets email from
   the test company), role **Manager**, and a password. Write both in the Demo account lines above.
3. While still in the test company, check **Settings → Security**: two-factor must not be required for
   Managers there, or the reviewer can't sign in.
4. Before submitting, sign in on a phone as App Review once, tap **More → Fill today's route**, and check
   Today shows the sample stops. (Fill it again on the day you submit; the route is for one day.)

**Notes for 1.2.0** (paste in place of the "How to test" paragraph above; keep the rest):

> **How to test:** Sign in with the demo account above. It belongs to a sample company with made-up
> customers. If Today is empty, open More and tap **Fill today's route** to load sample stops (the
> demo account belongs only to the sample company, so please ignore the "Back to …" button there). Today
> lists the stops; open one to start or stop it, see what to treat and the notes, and record chemicals.
> **Customers** searches the sample customers and opens a property (call, text, take a payment, start an
> estimate). **Measure** (on iPad's side menu; More → Measure a lawn on iPhone) traces a lawn on the
> aerial map. **Clock** clocks in and out (allow location when asked). The app works on iPhone and iPad.
>
> **Payments:** staff can record a customer's payment for lawn care already done at the customer's
> property (cash, check, a card on file, or a card typed in, processed by Stripe). These are payments for
> physical services performed outside the app, so in-app purchase does not apply (App Review Guideline
> 3.1.5(a)). Nothing digital is sold in the app.
>
> **Location** is also used, only while the app is open, to start the Measure map where the employee is
> standing.

**What's New** (if App Store Connect asks for it; it doesn't on an app's first release):

> • Works on iPad, with a side menu and two columns
> • Today: your stops in route order, a route sheet with the part of the lawn to treat, and the weather
> • Customers: search, property details, call or text, take payments, send estimates
> • Measure a lawn on the aerial map
> • Office tab for managers: the day by truck, the waiting list and key numbers
> • Chemicals: the service's products come in by themselves; add a product or mix by typing its name
> • Keeps working without a signal and sends when it's back

**One thing that could come back from review.** The location permission message (set in the app's
build) talks about clocking in and out and work order photos, but not the Measure map. If Apple asks
about it, the wording gets a sentence about the map and a new build (10) goes in; nothing else changes.

## App Review Information

**Sign-in required:** Yes

**Demo account** (create a test employee whose data is safe to show, and fill in before submitting):

- User name: `__________________`
- Password: `__________________`

Give the demo account at least one published shift this week, so the reviewer sees the schedule,
and leave it on the Employee role.

**Notes** (paste as-is):

> ProSpray Management (built on Crewdesk) is the internal employee management app for ProSpray Lawn & Pest, a lawn care and pest
> control company. It is used only by our employees; accounts are created by the company (there is
> no public sign-up in the app). Employees use it to clock in and out, see their schedule, request
> time off, log fuel and vehicle meter readings, complete equipment inspections, take training and
> sign documents.
>
> **Location:** The app asks for location "While Using the App". It records the employee's location
> when they clock in and out, and about every 5 minutes while they are clocked in and the app is open,
> to verify attendance at job sites (a common requirement for field crews and for payroll accuracy).
> Location is never recorded when the employee is off the clock or when the app is closed, and
> background location is not used. Employees are told this on the location screen and in our privacy
> policy. Because accurate, verified time records depend on it, the app asks employees to enable
> location to use it.
>
> **Camera / photos:** used only when the employee chooses to scan an equipment QR label or
> photograph a document, fuel receipt or profile photo.
>
> **How to test:** Sign in with the demo account above. The Clock tab clocks in and out (allow
> location when asked). Schedule shows shifts as a list, week or month. Fleet → an asset → Log fuel.
> Me → Documents opens documents. Push notifications are sent for schedule changes, time-off
> decisions and similar events.
>
> **Account deletion:** accounts are created and closed by the employer (an administrator deactivates
> a former employee's account); employees can request deletion of their information as described in
> the privacy policy.
>
> Privacy policy: https://management.prospray.net/privacy

**Contact information:** your name, phone and email for Apple to reach you during review.

## Store listing

- **Name:** ProSpray Management (the home-screen label under the icon is "ProSpray", set in app.json)
- **Subtitle** (30 characters): `ProSpray team management`
- **Category:** Business (secondary: Productivity)
- **Privacy Policy URL:** https://management.prospray.net/privacy
- **Support URL:** https://management.prospray.net/support (public page with contact email and common questions)
- **Keywords** (100 characters): `time clock,schedule,timesheet,time off,crew,fleet,maintenance,fuel log,inspection,employee`
- **Promotional text** (optional): `Clock in, check your schedule and log fuel from the field.`

**Description:**

> ProSpray Management is the ProSpray Lawn & Pest team app.
>
> • Clock in and out, with your hours for the week and pay period
> • See your schedule as a list, week or month; pick up open shifts
> • Subscribe to your shifts in Apple or Google Calendar
> • Request time off and see your balances
> • Log fuel and meter readings, scan equipment QR labels, run pre-trip inspections and report issues
> • Work orders, training courses, documents to read and sign
> • Notifications for schedule changes, time-off decisions and assignments
>
> ProSpray Management is for ProSpray Lawn & Pest employees. Your account is set up by the company.

**Screenshots:** iPhone 6.9" (1320 × 2868 or 1290 × 2796), 3 to 10 of them. Good picks: Clock, Schedule
month view, Asset with Log fuel, More tab, Documents. Use demo data, not real employees' details.

**Age rating:** answer None / No to every question (rating 4+).

## App Privacy ("Data types")

Answer **Yes, we collect data**. For each type below choose: **Linked to the user's identity**:
Yes. **Used for tracking**: No (we don't track across other companies' apps or sites).

| Data type | Collected | Purpose |
|---|---|---|
| Contact info → Name | Yes | App functionality |
| Contact info → Email address | Yes | App functionality |
| Contact info → Phone number | Yes | App functionality |
| Contact info → Physical address | Yes | App functionality |
| Location → Precise location | Yes | App functionality |
| Financial info → Other financial info (pay, bank details for direct deposit) | Yes | App functionality |
| Sensitive info (Social Security number on tax forms) | Yes | App functionality |
| User content → Photos or videos | Yes | App functionality |
| User content → Other user content (documents, signatures, notes) | Yes | App functionality |
| Identifiers → User ID | Yes | App functionality |
| Identifiers → Device ID (push token) | Yes | App functionality |
| Diagnostics | No | |
| Usage data / Advertising data / Browsing history | No | |

## Distribution

Chosen: **Unlisted App**. The app is reviewed like any other, but it doesn't appear in App Store
search; employees install it from a direct link. After the app record exists in App Store Connect,
request it at https://developer.apple.com/contact/request/unlisted-app/ (Apple replies by email,
usually within a few days), then choose "Unlisted" under Pricing and Availability → App
Distribution Methods.
