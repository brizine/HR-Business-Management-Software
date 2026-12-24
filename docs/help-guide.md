# Crewdesk user guide

This guide is what the Help assistant answers from. Keep it in plain language and up to date when
features change. Menu names are written as they appear in the top bar and the left menu.

## Getting Help

The blue **Help** button at the bottom of the left menu opens the **Help window**. It pops up in the corner over
whatever page you're on and **stays there as you move from page to page**, so you can follow its steps while you
work. Press **Help** again (or the **✕**) to put it away; pressing Help always starts at its first screen.

- **The first screen** greets you and has two things: **Ask a question**, and **Search the User Manual** with a few
  popular sections under it. Your most recent conversation, if there is one, sits on top to pick up again.
- **Help** (the left tab): your conversations with the **Crewdesk Assistant**. Press **Ask a question**, type what
  you're trying to do ("How do I move work on the dispatch board?") and it answers with the steps, using this
  manual. Under an answer, **From the User Manual** lists the sections it used; click one to read it. Ask follow-up
  questions in the same conversation. Conversations are kept on this computer (the last 20), and the trash can at
  the top deletes one.
  - The assistant explains how Crewdesk works. It can't see or change your company's records, and it can be
    wrong, so check anything important.
  - It needs to be turned on once (an Anthropic API key on the server; your Crewdesk admin does this). Until it is,
    asking a question shows the closest part of the User Manual instead.
- **User Manual** (the right tab): this guide, a section to a line. **Search** finds the parts that have every word
  you type, and opening one shows **the part that matches** first, then the whole section. The arrows at the top
  make the window larger for reading, and **Open the full User Manual page** shows it as a page.
- The **‹** at the top goes back a step. On a phone the window fills the screen.
- The full-page version is still there: **Help** in the menu under your initials (top right) opens the Help page,
  with **Ask the Assistant** and **User Manual** tabs.

**"Crewdesk is moving to a new server and is read-only for a few minutes."** This shows for a short while when
Crewdesk moves to a new server (planned for a quiet evening). Pages still open, but nothing can be saved: try again
in a few minutes. The phone app keeps Arrived, Completed, notes, forms and photos tapped meanwhile and sends them
by itself once the move is done.

## Status Colours (the colour key)

The small rounded status labels (pills) on every page use the same colours:

- **Solid blue: Lead.** Someone who isn't a customer yet. It's the only solid pill, so leads stand out.
- **Green: good or active.** Active, Completed, Approved, Open, Hired.
- **Yellow: waiting or under way.** Pending, In progress, Draft, Due soon, Interview.
- **Red: stopped or a problem.** Inactive (a customer or property made inactive), Cancelled, Overdue, Failed,
  Denied.
- **Blue (blue words on a pale blue pill): everything else.** Labels that are just information, such as Resident
  or gets invoices.

So a customer's or property's page says **Lead** (solid blue), **Active** (green) or **Inactive** (red) beside its
name, and the Customers and Properties lists show the same in their Status column. For a property, **Active** means
it's being serviced and **Lead** means it isn't yet (see **Lead properties** below). Tags are different: each tag
has its own colour, picked when the tag is made. The dispatch board's map has its own key for **Color events by…**
(see Dispatch Boards).

## Finding Your Way: Operations and Team

Every page has a **top bar**, and a **left menu** for the side you're on.

- **Top bar** (laid out like Homeworks, left to right): the **menu button** (shows or hides the page names in the
  left menu); your company's **logo**, or its name until a logo is added in **Settings → Company Info** (click
  it for the home page); the **Operations | Team** switch; the **weather** icon; **Search** in
  the middle (click it or press **Ctrl+K**, **⌘K** on a Mac); the **phone**, **Text** and **email** icons;
  **Clocked out** / **Clocked in** / **On lunch** / **On break** (it shows your hours today, or how long
  lunch or the break has run: amber on lunch or a break, red once past the usual length; click it for the clock's
  buttons: **Clock in**; **Lunch**, **Break** or **Clock out**; **End break**; **Back from lunch** or **Done for
  the day**; it follows your company's location rules like the Time Clock page); **To-dos**; the **Notifications** bell; **+ New** (start anything new: under
  **Customer** it has **Customer**, **Lead** and **Property**, each opening its form); and your initials.
- **Weather** (left of Search, for everyone): the icon shows this hour's weather and temperature at your business
  address. Click it for the **National Weather Service's forecast**: any warnings or advisories in effect (red or
  amber, at the top), this hour's wind, chance of rain and humidity, the next twelve hours (temperature, wind
  speed and the direction it comes from, chance of rain), and the week ahead, a day to a line. Click a day for
  the Weather Service's full wording. At the bottom are links that open in a new window: the Weather Service's
  own **7-day forecast**, **Hourly graph** and **Radar** for your spot, and under **More weather** the sites
  your company has listed.
  - The owner lists those in **Settings → Company Info → Weather links** (a name and a web address each; drag
    them into order; up to 12). **Edit links** in the box goes there.
  - The forecast is for the **business address** in Settings → Company Info. When that address can't be placed
    on a map (or there isn't one yet), Crewdesk uses the next best thing and says so under the forecast: in the
    **test company**, where your real company is; otherwise the middle of the properties you work at, or your
    town or ZIP code. Only with none of those does the box ask for the address.
  - Crewdesk asks the Weather Service every 15 minutes at most; if it can't be reached, the last forecast
    shows, marked as such.
  - A red dot on the icon means a warning or advisory is in effect.
- **Phone** (right of Search, for the people who answer texts): click it to open **Talkroute's desktop app**.
  It opens your computer's calling app, so set Talkroute as the default app for calls once (Windows: Settings →
  Apps → Default apps → search **TEL**; Mac: FaceTime → Settings → **Default for calls**), and tick "always
  allow" the first time your browser asks. This is set on each computer, not on a person's Crewdesk account:
  if the button works for one person and asks another "which app do you want to use?", that second computer
  hasn't been told yet. Pick **Talkroute** in the box that asks and tick **Always use this app** (or set it in
  the settings above). Talkroute's desktop app has to be installed on that computer first.
  - **The caller box:** when a call comes in to your Talkroute number, a box pops up under the phone icon on
    whatever page you're on: the customer's name (or "Unknown caller" and the caller ID), their number and
    service address, and how the call went (**Answered** and how long, **Missed call**, or **Left a voicemail**
    with its words). **Open customer** goes to their page, **Call back** dials them in Talkroute, **Text** opens
    the conversation. It stays until you close it (✕), up to four at a time, newest on top.
  - **A caller who isn't in your customers:** the box has **New lead…** (Customers & billing managers). It opens
    the same short form as a text from an unknown number (see Resources → Text below): the number is filled in,
    you add a name, and their past calls and any texts from that number are filed under the new lead.
  - Talkroute tells Crewdesk about a call **when it ends**, not while it's ringing. So the box appears a few
    seconds after the caller hangs up or goes unanswered. While the phone is ringing, the caller's name shows
    in Talkroute's own app; **Copy customers to Talkroute** (Settings → Integrations) puts your customers' names
    there. Calls need to be reported for any of this: Settings → Integrations shows whether they are.
- **Text** (right of Search, for the people who answer texts): opens the Text page; the red number is how many
  conversations have something unread.
- **Email** (right of Search, for Customers & billing managers): opens **Resources → Templates** on its
  **Sent / History** tab: every email Crewdesk has sent, with the email templates one tab over.
- **To-dos button:** the red number is how many of your to-dos are due today or overdue. Click it to see them,
  tick them off, add one (**+ New to-do**) or open the To-dos page (**View all**).
- **Search:** click it before typing for quick links (Customers, Team, Shifts and Account settings). Then type and
  the matches drop down under the box, grouped:
  - **Customers** (name, email, phone or customer number) and **Properties** (street, property name or ZIP), each
    with its **Active**, **Lead** or **Inactive** badge at the end of the row (inactive ones come last);
    **» See all customers…** opens the Customers list already searching for what you typed.
  - **Invoices** by number (**1043**, **#1043** or **inv 1043**) or PO number, with the customer, total and status.
  - **Payments** by check or reference number (**4417** finds "Check 4417", the invoice it paid and who paid it).
  - **Price list** services by name.
  - **People** by name, **Fleet** assets by name, make, model, plate or VIN, and **Repair orders** by number
    (**RO 12**) or title. Opening a repair order shows it on the Repair Orders page, even if it's completed.
  - **To-dos** you can see, by title or location (a recurring one shows once).
  - **Pages** you can open, by name.

  Customers, properties, invoices, payments and the price list only show for people with Customers & billing
  access. Arrow keys and Enter work too; Esc closes it.
- **Notifications bell:** the red number is unread items. Click it to see your new notifications; click one to
  open what it's about (it's marked read). **Mark all as read** clears them; **View all** opens the full list.
- **+ New:** everything you can add, in columns like Homeworks: **Team & Resources** (Employee, Time off request,
  Product & service, Equipment), **Finance** (Invoice, Estimate, Payment), **Events** (Work order, To-do, Repair order) and **Customer** (Customer,
  Property). **Payment** opens Billing → Payments with the **Add Payment** box showing, to take a payment from anyone. Each opens its page with the add form showing; you only see what your access allows.
- **Your initials:** My profile, Company Wiki, Notification settings, Security, All settings, Help, **Open** the test
  company (or **Back to the real company** when you're in it) and **Sign out**.
- **Breadcrumb trail:** at the top of every page, the last pages you visited, oldest first, ending with the page
  you're on (in bold), such as **Jane Example / Invoice 1043 / Price list / Invoices**. Click one to go back to
  it. It shows your last three pages before this one; opening a page that's already in the trail moves it to the
  end. The trail is yours alone, kept in this browser (the test company has its own).
- **Back arrow (←):** before the title of every page. It takes you back to the page you were on, like your
  browser's back button, with that page's filters and tabs as you left them. On a page you opened fresh (a new
  tab, or a link in an email or text) there's nothing to go back to, so it goes to the page above instead: a
  customer goes to **Customers**, an invoice to **Invoices**, a report to its list of reports. A page from the
  menu opened fresh has no arrow until you move on from it. After you save a new estimate, invoice, work order,
  agreement, course or wiki page, the arrow goes back past the blank form to where you started it. Press it three
  times and you are three pages back, the way the browser's back button works: going to the page above never adds
  a step, so the arrow never bounces you between the same two pages. **Cancel** and **Save** on an editor (an
  estimate layout, a prepay offer, a wiki page) take you back the same way.
- **Time boxes:** every box for a time (a work order's start and end, appointment windows, shifts, clock-ins,
  quiet hours, send-later, opening hours, the dispatch boards' start times) shows the hour, the minutes and **AM**/**PM**,
  each with **▲** and **▼** buttons, so no scroll wheel is needed. The hour buttons move an hour; the minute buttons
  move 5 minutes (to the next 5); hold a button down to keep going. **AM**/**PM** switches with a click. You can
  also click a part and type it (an hour of 13 to 23 is taken as the afternoon), or use the keyboard's up and down
  arrows, which move the minutes one at a time. An optional time has a small **×** to clear it. A date and a time
  together is the date box (its calendar) with a time box beside it; picking a date first starts the time at now.
- **Light or dark mode:** at the bottom of the left menu, like Homeworks. With the menu open there are three icons:
  sun (**Light**), moon (**Dark**) and screen (**Auto**, which follows your phone or computer's own setting and
  switches with it). With the menu narrow, click the button under Help and pick one. Crewdesk remembers your
  choice in that browser (other people and other computers keep their own). The customer portal and the pages
  customers open from a link are always light, in your website's colours (see **Customer portal**).
- **Tabs across the top of a page** look the same everywhere: bold words in dark grey, and the tab you're on in
  full black with a blue line under it. That's Resources → Templates, Documents, **Customers / Properties / Bulk
  Emails**, a customer's **Customer details / Communication / Payments / Photos & documents / Automations**,
  Invoices, Payments, Level Billing, Notes from the Field, Chemical Tracking, the row on each settings page,
  Attendance, Help and Training. **Tabs inside a box** (Customers / Leads / Inactive / All, a customer's Work
  Orders and Invoices boxes, Paid Holidays, the calendar's views) are a light blue strip with the one you're on
  filled in blue, and each strip ends at its last tab. Switches between views (Dispatch's **Day / Week**, Shifts'
  **Week / Month**, the Load Sheet's **By tech / By truck / By day**) are joined buttons with the one in use filled
  in blue. On a phone, a long row of tabs slides sideways.
- **Left menu:** one icon per group. Point at (or click) a group to see its pages; groups with one page open
  straight away. **Company Wiki**, **Settings**, **Help** and light or dark mode are at the bottom. The top bar's menu button widens
  the menu (click it again to narrow it); Crewdesk remembers your choice on that
  computer. Widened (and on a phone), each heading opens and closes its pages, like Homeworks: click **Billing** to
  see Invoices, Estimates and Sales tax report, and click it again to fold it away. The section you're in starts
  open, and the menu remembers which ones you opened or closed.
- **Operations:** **My Day**, **KPI Cockpit** (Customers & billing managers), **Customers** (Customers, Properties), **Schedule** (Calendar, Work orders, Close Out Day for Customers & billing managers, To-dos), **Billing** (Invoices,
  Estimates, Sales tax report), **Resources** (Products & services, Chemical Tracking, Custom fields, Tags, Templates, Automations, Documents, Visit Forms, Text), **Field**
  (Property Measure, Spray Mix Calculator, Product Labels), **Fleet** (Assets, Repair Orders, Inspections), **Reports**
  (managers) and, last, **Marketing**.
- **Marketing** (the megaphone, under Reports) holds **Website**: the requests your website sends in, the
  switch between taking new customers and a waiting list, the facts the site shows and its Lawn Tips. See
  [Website](#website). Templates, Automations, Documents, Visit Forms and Text are under **Resources**.
- **Team:** **Dashboard** (managers), **People** (Team, Shifts, Crews, Time Clock, Attendance, Time Off, Reviews &
  Discipline, Training, Documents, Onboarding, Hiring), **Pay** (Payroll, Accounting, Pay & Tax Forms) and
  **Reports** (managers).
- **On a phone:** the menu button at the top left opens the menu, with the Operations | Team switch at its top
  and Wiki, Settings and Help at the bottom; search (opens full screen), the clock, notifications, **+** and your
  initials stay in the top bar as icons.
- Opening a page (or a link someone sent) switches to that page's side by itself, and the menu remembers the
  side you used last on that computer.
- **Reports** on each side lists the reports you can see there, such as Fuel & Costs, Repair Orders and
  Inspections (Operations), or Attendance, Timesheets, Time Off, Training Progress and Payroll (Team).

- **What does this button do?** Rest the pointer on any button for half a second and a small dark box says what
  it does: "Put the selected stops in order: by hand, grouped into one route, or optimized" on **Route stops**, and
  so on. It works on the icons in the top bar and the left menu too (each page in the
  menu says what it's for), on tabs and filter chips, and on column headings (which say they sort). Move straight
  to the next button and its description shows at once. In a menu the description sits beside the menu, so it
  never covers the next choice. With a keyboard, **Tab** to a button to see it; **Esc**
  or clicking puts it away. Phones and tablets have no pointer to rest, so they don't show these.
- **Putting a list in order:** wherever a list has an order you can change (services on the price list,
  reasons for going inactive, custom fields, job titles and departments, training lessons, application methods, spray
  mix products, and the columns of the Customers, Waiting list and Dispatch pages), each row has a **handle of six
  dots**. Drag the row by it with the mouse or a finger and let go where it belongs; the order is saved when you
  let go. With a keyboard, tab to the handle and press the up or down arrow.

## Roles and Access

- **Roles:** Owner, Admin, Manager, Employee. Owners can do everything. Admins manage people, pay
  and settings, including the time clock (timesheets and attendance). Managers run schedules, approve time
  off, and manage the fleet. Employees
  see their own information and do their own tasks.
- **Settings → Permissions** (owners, and anyone given "manages permissions") sets, area by area,
  what each person can do: no access, view, manage, or admin. **Settings → Layout Editor → Role
  access** sets the defaults for each role.
- Some menu items only appear for the roles that can use them (for example Payroll for
  admins, Hiring, Dashboard and Reports for managers).
- **A page you don't have access to says so.** Someone who reaches a page another way (a typed address, an old
  bookmark, a link a coworker sent) sees **You don't have access to this page**, with the access it needs, such as
  "Customers & billing access (manager or above)", and nothing from the page. An owner or admin can give that
  access on the Permissions page.
- **Claude** on the Permissions page: choose whether each person may connect Claude to Crewdesk, and whether it
  may only look things up, also make changes they confirm, or also send to customers (each confirmed). Owners always
  can do all three. See [Claude](#claude) below.
- **Customers in the app** on the Permissions page (for a person, or for a role under Role access): how much of a
  customer the phone app's **Customers** tab shows. **Basic** (everyone to start): find any property, see how to get
  in, its notes, its visits with the chemicals put down and its photos, and call or text the customer from it.
  **Manager**: also the customer's contacts (with their numbers to call or text), the property's packages and its
  estimates, plus **+ New Lead** and **New estimate** (made and sent from the app). **Admin**: also the account (balance, prepaid, not invoiced yet, recent invoices and payments) and **Take a
  payment** there. People who manage **Customers & billing** see all of it. See [Phone App](#phone-app).
- **Original Spray Mix Calculator** on the Permissions page: tick **Can open the original Spray Mix Calculator** for
  anyone who should still use the old calculator, with its own sheets and per-acre rates. The owner always can;
  everyone else uses the Spray Mix Calculator built on Chemical Tracking.
- **Settings → Integrations → API** (admins): keys and webhooks for other software. See [API and Webhooks](#api-and-webhooks).

## Claude

Connect Claude (Anthropic's AI assistant) to Crewdesk and ask it about the business in plain English: "Who's
more than 60 days past due?", "What's on Jarrett's route tomorrow?", "How did aeration do this fall against last
year?", "Pull up the Smith account." People allowed to can also have it **make changes**: "Add the Joneses at
412 Elm and put a spring aeration on the waiting list", and, when allowed, **send** to a customer: "Send the
Joneses their estimate", "Text Mrs. Lee that we're running late". Each is shown to them first and done only once
they say yes.

**Who can connect:** owners always; anyone else once someone who manages permissions sets their **Claude** row on
**Settings → Permissions** to **look things up**, to **look things up and make changes**, or to **also send to
customers**. Claude acts as the person who connected it: it sees only what they can
see in Crewdesk (a tech only gets their own schedule), and the check is made fresh on every question.

**Connecting** (once, on each Claude account): **Settings → Integrations → Claude** shows the steps and the address to copy.
1. In Claude (claude.ai, the desktop app or the phone app), open **Settings → Connectors** and choose **Add custom
   connector**. Name it **Crewdesk** and paste the address (it ends in **/mcp**).
2. Click **Connect**. Crewdesk opens: sign in if asked (two-factor as usual), check it says it's you, and click
   **Allow**. You go back to Claude, connected.
3. In Claude Code, run the command shown under Settings → Integrations → Claude, then type `/mcp` to sign in.
4. If your Claude account is on a Team or Enterprise plan, an owner there may need to allow custom connectors first.

**What Claude can look up:** customers and properties (contact details, notes, tags, balances, open invoices,
upcoming and recent work orders, open estimates), a day's schedule (each tech's stops in route order with every
note, like the route sheet), the waiting list, invoices (overdue, open, paid), estimates, payments, the KPI Cockpit
with any of its filters and the list behind any number, and the names of tags, services, Map Codes and the team.
Charging a card directly, refunds, voids, deleting records and changing permissions are never available to Claude.

**What Claude can change** (when the person's access allows it, and within what they can do in Crewdesk):
add a customer, add a property, add or remove a customer's tags, add a note to a customer or property (dated and
signed "via Claude"), create a work order (on a date, or on the waiting list), schedule or move a work order and
assign techs, add a note for the tech, draft an estimate, and draft invoices for completed work. Estimates and
invoices it drafts stay drafts until they're sent, by someone in Crewdesk or by Claude when sending is allowed.

**What Claude can send** (when the person's access includes sending, one customer at a time, always to the email
address and mobile number on file, never to one Claude was told):
- **An estimate**, by email (with the PDF and the link to accept it online), by text, or both; by the customer's own
  delivery choices unless you say otherwise. It's then marked as sent, as from the estimate's Send button.
- **An invoice**, by email (to the customer and contacts marked to get invoices, with the PDF and a pay link), onto
  the print queue to be mailed (Invoices → To mail), or both. Exactly as the invoice's Send button does: a draft
  gets its number, credit or a prepayment on the account is used first, a text with the pay link goes too when the
  customer gets invoices by text, and **autopay then charges the card or bank account on file**. The preview says
  when it will.
- **A text** to a customer, in your words, from the business's texting number (it shows in their texts in Crewdesk).
  Customers who replied STOP can't be texted.
- **An email** to a customer, in your words, inside your letterhead with the footer and an unsubscribe link. It's
  listed with your other emails to customers. Customers who unsubscribed don't get it.

**Every change is confirmed.** Claude first asks Crewdesk what the change would do and shows you, for example the
customer, the property, the services with their prices, tax and trip charge, and the date and techs. Nothing has
changed at that point. Only when you say yes does Claude make exactly that change, with a one-time confirmation
code that works for 10 minutes and only for that exact change; if anything is different, it has to show you again.
For sending, the preview shows who it goes to and the words as the customer will get them (the email's subject and
text, the text message), plus what else happens (an invoice's new number, autopay). If the estimate or invoice is
changed after the preview, or the customer's email or number changes, the code no longer works and Claude has to
show you the new version first.

**Settings → Integrations → Claude** also lists the connections (yours; everyone's for the owner and people who manage
permissions) with **Disconnect** and what each can do, and **What Claude looked up and changed**: each question
it asked Crewdesk, each change or message it showed you to confirm, and each change it made or thing it sent (in
green), when, for whom, and what came back.

**Connected before changes or sending were allowed?** A connection keeps what the person was allowed when they
connected it. After their access is raised, disconnect Crewdesk in Claude (Settings → Connectors) and connect
again; Settings → Integrations → Claude shows "Reconnect in Claude to let it do more" until then. Lowering someone's access (or
turning sending off) takes effect right away, without reconnecting.

**A connection ends** when it's disconnected there, when the person's **Claude** access is turned off
(right away), when they're made inactive, or when they sign out everywhere (Settings → Security). They can
connect again by clicking Connect in Claude. Crewdesk keeps only fingerprints of the sign-in codes and tokens
Claude uses, never the codes themselves, and only Claude's own addresses (claude.ai, claude.com) and Claude Code
on your computer can connect.

## API and Webhooks

Connect other software to Crewdesk (Zapier, your website's forms, accounting or marketing tools) under
**Settings → Integrations → API** (admins). The full reference, with every endpoint, its inputs and an example answer, is at
**/developers** (management.prospray.net/developers); programs can read the same thing as an OpenAPI document at
/api/v1/openapi.json. For Claude, use the Claude connector instead (see [Claude](#claude)).

**API keys:**
- **New key:** give it a name (the program it's for), tick what it may do, and choose when it stops (never, or in
  30 days, 90 days or a year). The key (it starts **cdk_**) is shown **once**: copy it into the program then.
  Crewdesk keeps only a fingerprint of it.
- What a key may do:
  - **read customers, properties, services and tags**;
  - **add customers and properties, tag or untag customers, and add notes** to a customer or a property (dated
    and signed with the key's person and the key's name, e.g. "via API key "Zapier"");
  - **read work orders**;
  - **add work orders, schedule them, and leave notes for the tech**: a new work order is priced from the price
    list for the property's lawn, with sales tax and any trip charge, as the work order form prices it, and goes on
    a date or on the waiting list;
  - **read invoices, payments and estimates**;
  - **make draft invoices**, with lines you give or from finished work orders (one per customer and property);
    they aren't sent;
  - **send invoices**: exactly as the invoice's Send button (by email and/or the print queue, and a text when the
    customer gets invoices by text; a draft gets its number, credit and prepayments are used first, and **autopay
    then charges the card on file**). Give this only to programs you trust to send to customers;
  - **read the KPI Cockpit**;
  - **add and remove webhooks**.
- A key acts as the admin who made it, within what it's allowed. It stops working when it's **revoked**, when it
  expires, or when that person stops being an admin or leaves.
- The list shows each key's first characters, what it may do, who it acts as, when it was last used and when it
  stops. Give each program its own key, so you can revoke one without the others.
- **Changes made with keys** lists every change a key made (reading isn't listed; the key's "last used" shows it).
- A key can make 120 calls a minute.

**Webhooks** tell another program the moment something happens, by posting it to that program's address:
- Events: a customer or property added; a tag put on or taken off; a work order added, completed or skipped; an
  estimate sent, accepted or declined; an invoice paid in full; a payment or prepayment received; a card or bank
  payment declined; a customer's text.
- **Add webhook:** the address (it must start https://), what it's for, and the events to send. Its **signing
  secret** is shown once; the receiving program uses it to check each delivery really came from Crewdesk.
- Zapier and similar tools add (and remove) their own webhooks with a key, so you usually don't add those by hand;
  they show as "Added by API key …".
- Events go out within a minute or so. If the other program doesn't answer, Crewdesk tries again after 1 minute,
  5, 30, then 2, 6, 12 and 24 hours, then gives up. A webhook still failing after 3 days is turned off.
- Each webhook has **Send a test**, **Deliveries** (what was sent, how it went, and **Try now** for one that
  didn't), **Turn off** / **Turn on**, and **Delete**.
- Demo (sample) customers never send events. Addresses on private networks are refused.

## Signing In and Security

- Sign in with your email and password. **Forgot your password?** on the sign-in page emails a
  reset link that works for an hour.
- **Two-factor sign-in:** people the company requires it for (default: owners and admins) get a
  6-digit code by email each time they sign in. It works for 10 minutes and only the newest code
  counts; **Send a new code** sends another. Anyone can use an authenticator app instead
  (**Settings → Security → Use an authenticator app**): scan the QR code once, save the 10 backup
  codes, then enter the app's code at each sign-in. App users can still click **Email me a code
  instead**. The QR code is only shown once, at setup, for security.
- Lost phone and backup codes: an admin can reset someone's two-factor from their profile.
- The owner chooses who must use two-factor under **Settings → Security → Company: who must use
  two-factor**.
- **Settings → Security** also has password change and **Sign out everywhere**.

## Settings

**Settings** (in the left menu, or **All settings** under your name) opens a page with a button for each part, with a
line about each: My Info, Security, Notifications, Company Info, Company Defaults, Layout Editor, Permissions, Lists &
Fields, Website, Backups, Recycle Bin (the owner only) and Integrations (each shown to those who can use it). Opening a part replaces those buttons with the part's
own, along the top of its page:

- **All Settings** comes first and goes back to the page of parts.
- The rest are the part's own: its pages (Lists & Fields: Drop-down Lists, Tags, Map Codes, Custom Fields), or the
  sections down its page (Company Defaults: Billing, Late Fees and the rest; Integrations: Accounting, Online
  Payments, Texting, Email Replies, Claude, API; Security, Notifications, Company Info and Permissions have theirs
  too). A section's button jumps to it, and the button of the section you're reading is lit. Only sections that are
  on the page for you get a button.
- The row stays under the top bar as you scroll. On a phone it's one line you can slide sideways.

The parts:

- **My Info:** your contact details, address, emergency contact and photo.
- **Security:** two-factor, password, signed-in devices.
- **Notifications:** what alerts you get and how. Each group (time off, time clock & attendance, schedule,
  fleet, documents, onboarding, hiring, payroll, wiki, reviews, training, to-dos, work orders, estimates,
  customers, texts, billing, packages, backups) has **App & inbox** (the Notifications list in Crewdesk plus phone pop-ups if
  you have the app), **Email** (always, only if you don't have the app, or off) and **Text**.
  - **Open a group** (click its name, or **Open all**) to see each notification in it, e.g. Time clock & attendance
    opens to *Still clocked in?*, *Someone may have forgotten to clock out*, *You haven't clocked in*, *Someone
    hasn't clocked in*, *Clocked in or out away from a job site* and *Attendance points reached*, each with what it's
    about and its own App, Email and Text.
  - A notification **follows its group** until you change one of its settings; then it's **set apart** and keeps
    its own setting when the group changes. **Follow the group** puts it back. A group with notifications set apart
    says how many, and **Make all match** puts them all back on the group's setting.
  - Changes save as you make them, and only the one you changed is saved.
  - **By role** (owners and admins): the **Change notification settings for** drop-down at the top lists each role
    (**Every Admin**, **Every Manager**, **Every Employee**…) above the people. A role's settings are what everyone
    with that role gets unless they change their own; they work the same way (groups, and notifications set apart).
    The role's page says how many people have it and how many changed their own; **Put everyone on these settings**
    clears those people's own choices so the role's settings reach them all. Role Access on the Permissions page
    links here.
  - **Which setting wins**, for each notification: the person's own setting for that notification, then their own
    for its group, then their role's for that notification, then their role's for the group, then Crewdesk's
    standard (app on, email only if no app, no texts). On a person's page a group that comes from their role is
    marked (e.g. **Manager setting**), and **Use the Manager setting** puts a group the person changed back on the
    role's. On a role's page, **Put back to Crewdesk's standard** does the same for the role.
  - Owners and admins can also pick any one employee from the drop-down, or open someone's profile and click
    **Notifications**. These settings are changed on the website; the phone app doesn't have them.
  - An email's **Unsubscribe** link turns off email for its whole group, notifications set apart included.
  - **Office Notifications** (admins in Customers & billing, on their own Notifications page): who gets each
    notification about customers and the business. They are: *Customers answering estimates*, *A package couldn't
    start*, *Estimate reminders sent*, *Cards and bank accounts added*, *Requests from your website*, the portal
    ones (*Messages from the portal*, *Service requests from the portal*, *Customers changing their details*,
    *Portal offers taken*), *Emails from customers*, *Notes from the field*, *Invoices sent automatically*, *Late
    fees added*, *Level billing invoices made* and *Packages to renew*.
    - Each row says who it **goes to** now. **Change** → **Everyone it normally goes to** (the managers in
      Customers & billing; for answers to estimates, also whoever made the estimate; for packages to renew, the
      admins) or **Only these people**, ticking who. Only people who can open Customers & billing as a manager or
      above are listed (admins only, for packages to renew), so nobody is told about customers they can't open.
      Give someone that access on the Permissions page to list them.
    - Picking people decides **who**; each person's own settings above still decide **how** (the bell and their
      phone, email, text). Someone picked whose access is later lowered isn't told, and the row shows them as
      **can't get it now**.
    - **When an estimate is accepted and asks for a card, wait for the card** (Don't wait, 5, 10, 15 or 30 minutes;
      10 to start). An estimate a customer accepts online, when it asks for a card on file, waits that long before
      it's told. A card or bank account they save in that time goes in the **same notice**: *Jane Smith accepted
      ($450.00) estimate 1042 and added Visa ·· 4242*. With none, the notice goes when the wait is over and says
      the work waits for one. An estimate that doesn't ask for a card is told at once.
  - **Cards and bank accounts added** (Billing): a customer saved one, on an estimate's page, from a link to add a
    card, in their portal or while paying an invoice. It's told about a minute later (once it's placed and their
    answer about automatic payments is saved), once only: what it is and when it expires, where it was saved,
    whether it's their default or pays for one property, whether automatic payments are on, and, when it's their
    first and a card is required, how many work orders on the waiting list no longer wait for one. Clicking it
    opens the customer. One the office adds isn't told.
- **Company Info:** company name, logo, address (separate boxes), phone, email, website, time zone. Once a
  **logo** is uploaded it takes the place of the company name at the left of everyone's top bar (remove the logo
  and the name comes back). A transparent PNG looks best; a logo with dark lettering on a see-through background
  is set on a white plate so it can still be read on the dark bar.
  - **Upload the logo at any size.** Crewdesk fits it for you: it **trims the blank border** around the artwork
    (see-through, or the plain white or colored background it was saved on), so the logo fills the room it's
    given instead of sitting small in the middle, and saves it at two sizes: one for **print and emails**
    (invoices, estimates, letters; up to 800 × 400) and a smaller one for **screens** (the top bar, the customer
    portal, the header of plain emails; up to 480 × 160). It is never enlarged, so start from the largest copy
    you have; the line under the buttons says what was saved, and warns when the result is small enough to look
    soft.
  - A logo added before Crewdesk did this shows a **Fit this logo** button, which does the same to the logo
    that's already saved. Uploading the original file again gives a sharper result.
  - **Weather links** (owner): the other weather sites listed in the top bar's weather box. See **Weather**
    under "Finding your way".
  - **User Manual** (owner), at the bottom: **Edit the user manual** to change anything or add company procedures,
    check it on **Preview**, then **Save the manual**; **Reset to the standard manual** undoes all edits. Help and
    the assistant use the edited copy. When Crewdesk's standard manual is updated, a notice offers the **Standard
    manual** tab so you can copy in what's new.
  - **Tools** (admins in Customers & billing): **Sample customers** (see Customers).
- **Company Defaults:** how Crewdesk works for your company unless a customer, property or route says otherwise, all on
  one page (it used to be Customers & Billing; old links open it). Managers see the settings of the areas they manage;
  who can change each one is below.
  - **Sections**, as the buttons along the top: **Billing** (payment terms, next invoice number, using credits automatically, sales tax),
    **Late Fees** (the steps), **Sending Invoices** (sending by themselves, and
    how new customers get invoices), **Estimates** (deposits, starting packages when accepted, reminders, the bundle
    discount), **Cards & Autopay** (a card on file before scheduling), **Scheduling** (the crew's day, where routes
    start and end, drive times, curbside arrival, learning from your crews' drives, two techs on one stop),
    **Customer Messages** (invoices and estimates by text need agreement, offers by text need agreement, the STOP
    confirmation, the after-hours reply, the missed-call text, who's told about new texts), **Portal** (sign in by
    text, request a service) and **Team** (pay schedule, clocking in and out, time-off policies). A number beside a
    section counts its settings changed from Crewdesk's standard.
  - **Search** at the top finds a setting by its name, what it's set to, or words like "net 30", "lunch" or "STOP".
    **Only ones changed from Crewdesk's standard** hides the rest.
  - **Each setting** is one line saying what it's set to now, with a tag for what a change reaches: **New records
    only** (for example, new terms reach invoices sent from then on; ones already sent keep their due date),
    **Open records too** (for example, a new deposit rule reaches estimates already sent and not yet answered) or
    **Right away**. **Edit** opens just that setting, with an example where one helps; **Save** or **Cancel** closes
    it. Settings that have their own screen (two techs on one stop, who's told about texts, request a service, the
    pay schedule) open that screen here, with **Done**. Time-off policies open the Time Off page.
  - **Changed** marks a setting that isn't at Crewdesk's standard; rest the pointer on it to see the standard.
    **Put back** returns it (after asking). Put back only switches the setting back: late fee steps, messages and
    the like are kept for next time.
  - **Customers who have their own:** where customers can differ (their own terms, late fees, auto-send schedule,
    tax, or being excused from a card on file), the line says how many, and clicking it lists them with links.
    The two texting agreements show how many customers have agreed.
  - **Change history** (top right, or **Changed … by …** under a setting): who changed what, when, from what to
    what, and where (this page, Put back, the dispatch board, Payroll, Job Sites, Integrations or the Website page).
    Changes are kept from when this page was added.
  - **Who can change what:** the owner changes everything. Admins in Customers & billing change Billing, Late Fees,
    Sending Invoices, Estimates, Cards & Autopay, Scheduling, Customer Messages and Portal sign-in; managers there
    can also change Request a service. The pay schedule is the owner's, clocking in and out is for admins in Time
    clock, and time-off policies for admins in Time off. Anyone else who can see a setting sees **View only**.
  - **How new customers get invoices:** Crewdesk's standard is by text when they have a cell phone, else email,
    else paper. Pick **Text**, **Email** or **Paper by mail** to make that the first choice when the customer has
    what it needs (a cell phone, an email, a billing address). It's picked as they're added (the form shows it and
    it can be changed there), from the website's request form (texts only with their agreement), from Claude and
    from the API. Customers already set up keep theirs.
- **Layout Editor** (owner): drag boxes and fields to rearrange pages, hide items, edit drop-down
  menus (job titles, departments and so on). On a page laid out in columns (a customer's page, on Customer
  details and Communication), each box moves on its own: drag it by its edge or name up or down its column, or
  into the other column, above or below the box you drop it on; the boxes in each column stack under one another.
  Drag the items inside a box (a table, a button) to move them within it.
  - **Save** is what shows a change to everyone. Until then only the editor's own tab shows it, and the bar says
    so in yellow ("Not saved yet"). Closing the tab with unsaved changes asks first.
  - **A form is arranged once.** The form you arrange under **Add product** (or New Mix, New Crew, New Estimate,
    New Work Order and the like) is the same form that opens when you edit one, so it shows the same arrangement
    whichever product is open. Rows there can be several of (a product's rates) are arranged as one: move a
    field in one row and every row follows.
  - **One layout for the real company and the test company.** A layout saved while you're in the test company
    is the real company's too, and the other way round.
  - Other people see a saved layout the next time they open or reload Crewdesk.
  - **Box heights.** Point at a box: beside **Width** is **Height**: **Auto** (as tall as what's in it),
    **Short** (280 px), **Medium** (480 px) or **Tall** (760 px). Or drag the **handle on the box's bottom edge**
    up or down: it snaps to Short, Medium and Tall when close, and keeps any height in between (the label while
    dragging says which, and when the box shows all of it). A box with a height stays within it and **scrolls
    inside** (its heading row stays at the top as it does), so a long Timeline doesn't push everything under it
    down the page. Heights are saved for everyone like widths, on each page. Boxes that grow long start at
    **Medium** until you set them otherwise: Timeline, Work Orders, Invoices, Payments & Credits, Estimates,
    Texts, Calls & Voicemails and Emails to Customers on a customer's page, and Work Orders, Payments and
    Estimates on a property's page; set one to **Auto** to let it grow again.
  - **The mouse wheel and a box that scrolls inside.** While you're rolling the wheel down the page, a box that
    slides under the pointer doesn't stop the page: it keeps moving. Once the page has been still for a moment
    (about half a second), the wheel over a box scrolls the box, and when the box reaches its end the wheel carries
    on with the page. A box opened in a window (**Open**) keeps the wheel to itself.
- **Open and Fold** (everyone): boxes on the customer, property, work order, invoice and estimate pages and on My
  Day have two small buttons by their heading.
  - **Open** (the arrows) shows the box in a window over the page with nothing cut off; **Esc**, the **×** or a
    click outside puts it back, with the page where it was.
  - **Fold** (the arrow) folds the box to its heading row; click it again to unfold. Folding is remembered for you,
    for that box on that page (on that browser), so a box you rarely need stays out of the way.
  - **On a phone** a box with a height is shorter still (at most about half the screen) and the button says
    **Open**, to see it all.
  - **Printed**, every box is at full length, folded ones too, without the buttons.

- **Permissions:** per-person access by area, with search and filters.
  - **Role Access** (owner), at the bottom: what each role (Basic, Manager, Admin) can do in each area. Everyone
    with that role gets it right away; to give one person something different, pick them in the list above. Its
    **Notifications by role** links open each role's notification settings (see **Notifications** above).
- **Lists & Fields:** the lists and fields Crewdesk's forms pick from, in four parts (each shown to those who can use it;
  its button opens the first one you can, and each part is a button along the top of the others):
  - **Drop-down Lists:** the **Reasons for going inactive** (admins in Customers & billing), the **To-do Categories**
    (To-dos managers: add, rename, which renames it on every to-do, and remove, which leaves its to-dos with no
    category) and, for the owner, every drop-down menu with choices you can change: lists you keep (job titles,
    departments, contact types, **How They Heard About Us**, **Property Types**, document categories, asset types, spray mix measurements)
    and the wording of the fixed choices (role, employee status, pay type and the rest). Renaming a choice in a list
    you keep changes it everywhere it's used (renaming a source changes it on every customer who has it; renaming a
    property type changes it on every property that has it). The layout
    editor's **Edit drop-down menus** still shows just the page you're on.
  - **Tags** (admins in Customers & billing): the one tag list for customers, properties and work orders.
  - **Map Codes** (Customers & billing managers): your service area, drawn as outlines (see **Map Codes**).
  - **Custom Fields** (admins): your own fields (see **Custom Fields**).
- **Backups** (the owner and admins in Customers & billing): how last night's backup went, where its copies are,
  the last test restore, and the history. See [Backups](#backups).
- **Integrations:** connections to other systems, each section shown to those who can use it: **Accounting
  (Bigcapital)** (payroll admins), **Online Payments (Stripe)** (Customers & billing admins), **Texting (Talkroute)**
  and **Email replies** (Customers & billing managers), **Claude** (everyone given Claude, plus the owner and people
  who manage permissions; see [Claude](#claude)) and **API and Webhooks** (admins; see [API and Webhooks](#api-and-webhooks)).
  Its button shows for anyone who can see one of them; its sections are the buttons along the top. Old links to Settings → Claude and Settings → API open these
  sections.

## Recycle Bin

**Settings → Recycle Bin** (the owner only) holds what has been deleted in Crewdesk, by anyone. A deleted item is
off every list, count and report straight away; the Recycle Bin keeps a copy of it, with everything that went with
it, so you can put it back.

- **The Deleting switch** is at the top of the page, and it starts **off**. While it is off, every **Delete** that
  this guide says is the owner's only is hidden, Crewdesk refuses those deletes, and nothing in the bin can be
  deleted for good. Crewdesk looks and works as usual, and nothing is deleted by a slip.
  - **When something needs deleting,** turn it **on**, go to the record and delete it, then turn it off. While it
    is on, a red **Deleting on** mark shows in the top bar (to you only); click it to come back here.
  - **Turns itself off** sets how long it stays on: **After 1 hour** (as it comes), **At midnight**, or **Not by
    itself**. The page says when it will go off and who turned it on.
  - **What it doesn't touch:** the everyday removes your staff make (a to-do, a work order that isn't finished, a
    draft invoice or estimate, a note, a photo). Those work as before and still come to this bin. **Put back**
    works whether the switch is on or off.
  - Turning it on doesn't open deleting to anyone else: those deletes stay the owner's alone.
- **What goes there today:** clock punches, attendance days, extra pay and pay periods (deleting any of these is the
  owner's alone); work orders (a finished one is the owner's to delete), to-dos and packages, whoever deletes them;
  customers and properties (with their history: the owner only); draft invoices, and invoices, payments (cash,
  check, other, or made from a prepayment), credits and prepayments typed in by mistake (the owner only; see
  Invoices); employees, vehicles and equipment, repair orders, inspections and applicants entered by mistake (the
  owner only); text conversations and emails (the owner only; see below); notes on a customer, a to-do, an
  employee, and notes for the tech, whoever deletes them; shifts; files and photos on a customer, a work order or
  a to-do, and documents; estimates (a draft is staff's to delete, one that has gone to the customer is the
  owner's); property contacts, a customer's other contacts, fuel fill-ups and lawn measurements, whoever deletes
  them; and set-up items (next).
- **Set-up items** go there too, whoever deletes them. Who may delete each one is as it always was, and the
  Deleting switch doesn't come into it; the difference is that a delete is no longer for good.
  - **Templates:** email and text templates, saved email rows, estimate templates and layouts, visit forms,
    document templates and marketing documents, onboarding templates, shift templates, text quick replies and job
    templates.
  - **Automations**, with their history of who they have already run for.
  - **The price list and chemicals:** a service nothing uses yet, a product's cost, application methods, chemical
    mixes, and spray mix sheets and their products. (Packages were already there.)
  - **Scheduling and other set-up:** trucks, map codes and map areas, holidays, off-seasons, job sites,
    maintenance schedules, to-do categories, custom fields, saved views, text groups and applicator licenses.
  - **Training:** a course (with its lessons, who it was assigned to and how far each had got), a lesson, and
    one person's assignment (with the lessons they had done).
  - **Website and offers:** lawn tips, portal offers, a prepay offer that was never sent, and a held website
    request.
  - **Employee reviews and disciplinary records**, listed by whose they are and what kind, never by what they say;
    and **pay rate entries** (what the person is paid today follows the rates that are left).
  - **Deleting in bulk** goes there as well: work orders deleted from the waiting list or the dispatch board (each
    its own item), shifts deleted over a range of days (one item, put back together), and custom fields.
- **What comes back switched off.** Anything customers or the public can see doesn't go live again just because
  it was put back: an **automation** comes back turned off, a **portal offer** turned off, a **lawn tip** hidden
  from the website, a **job template** switched off, and an **estimate layout** that was a default comes back as
  an ordinary layout. The bin's list says which were on. Turn each on again where you usually would, when you are
  ready.
- **Not in the bin:** a level billing agreement (deleting one also removes its draft invoices, so it stays a
  permanent delete, and only before any of its invoices is sent); a card or bank account on file; API keys and
  webhooks; a text taken back before it went; and one tag merged into another.
- **Texts and emails:** deleting what was sent to or came from a customer is the owner's alone. Everyone else
  marks a text conversation **Done** and moves an email to the **Trash**.
  - **Delete Messages** on a text conversation sends its texts, the office's notes in it and its pictures to the
    bin as one item. A text written to go later is dropped and is never sent. If the number replied STOP, that
    still holds: it can't be texted until it replies START, even though its conversation is gone from the list.
  - **Delete** on an email in the Emails page's Trash (or on a whole conversation there) takes it off the
    customer's timeline too and sends it to the bin with its attachments. An answer to it stays where it is.
- **An employee's note** is listed without its words ("Employee note on Sam Hill"): nobody reads the notes kept
  about themselves, the owner included. Put back, it is on the employee's profile again.
- **People and fleet records entered by mistake:** with Deleting on, the owner has **Delete…** at the top of an employee's page and a
  vehicle's or piece of equipment's page, on an open repair order, on each row of the **Inspections** page, and on
  an applicant's card under **Hiring**. The box lists what is deleted with it (a
  vehicle's inspections, repair orders, fuel entries, meter readings and documents, for example) and anything that
  stays without its link, and it all goes to the bin as one item. An employee who has clock punches, extra pay or
  time off requests can't be deleted: delete those first if they were mistakes too, or make the employee inactive,
  which keeps the history. The owner can't be deleted, and nobody can delete themselves. A repair order whose cost
  was sent to the books can't be deleted until that comes out of the books.
- **The list** is newest first: what it was, when it was deleted and who deleted it. **Show** narrows it to one
  kind, and **Search** finds a name, a date or the person who deleted it.
- **Put back** returns an item as it was, with what went with it: a punch with its breaks, an attendance day with its
  punches and the status it had, a pay period with the hours and extra pay deleted with it, a work order with its
  lines, notes and photos (on its day, but off the truck's route it was on), a package with its rounds, a text
  conversation with its texts, notes and pictures (if a newer text has come in since, the old ones join it), an
  email in the Trash again with its attachments and back on the timeline, a photo or file where it was, a
  measurement shown on its property again, a truck with its people and the work orders it had, a to-do category
  with its to-dos in it again, a course with everyone's progress, an automation still off for the customers and
  properties it was off for. Nothing is sent by putting something back. If it can't go back,
  Crewdesk says why and leaves it in the bin: something it belonged to has since been deleted for good, or something
  else now uses the same day, name or number.
- **Delete for good** removes an item from the bin. Tick several and use **Delete ticked for good**, or
  **Empty the Recycle Bin** for everything (with a kind chosen under **Show**, only that kind). It asks first, and
  it can't be undone. It needs the Deleting switch on. Attachments, pictures, photos, files and documents are
  removed from storage then, not before (a document handed out from another keeps the file they share).
- **Nothing leaves the bin by itself.** Items stay until you delete them for good.
- Nobody else sees this page, whatever their permissions.

## Backups

Crewdesk backs itself up every night at about 2 AM (Oklahoma time) and checks each backup. If the server was down
then (an outage, or an update that was restarting it), that night's backup is made as soon as it's running again, and
a **Back up now** during the day doesn't put off the next night's. **Settings → Backups**
(the owner and admins in Customers & billing) shows how it went. The line at the top goes by the newest backup and
the newest test restore: **Needs a look** if either had a problem, **Late** if there's been no good backup for over a
day. An earlier problem that a later good backup followed stays in **History** only.

- **What's backed up:** the whole database (customers, work orders, invoices, payments, settings, everything typed into
  Crewdesk). Before it leaves the server it's locked with the backup key; only the private key, kept offline by the
  owner, can open it.
- **Checked the night it's made:** the backup is listed (its tables must all be there) before it's locked, and each
  copy is checked: Cloudflare R2's is read back, Backblaze's answers with the file's fingerprint.
- **Two copies, two companies:**
  - **Cloudflare R2** keeps the newest 30.
  - **Backblaze B2** (once the five `OFFSITE_S3` settings are added in DigitalOcean) keeps one every night for 31
    days, Sundays' for 92 days, the 1st of each month's for a year, and January 1's for 7 years. Crewdesk's key there
    can only add files, and each file is locked against deletion for 30 days, so not even someone with that key, or
    with your Backblaze password, can erase a recent backup.
- **Uploaded files** (photos, documents, labels, signed applications) and **the code as deployed** are copied to
  Backblaze too: files new or changed since the night before (still encrypted the way Crewdesk stores them), the code
  each time a new version goes live.
- **Test restores:** every 4 weeks, that night's backup is restored into a scratch database, its rows are counted
  against the live ones, and the scratch database is deleted.
- **When something's wrong**, the **Backup problems** notification (group **Backups**) goes to the owner and admins in
  Customers & billing, or the people picked for it under **Who gets office notifications**: no good backup for over a
  day; a backup or a copy that failed or came back different; a backup less than half the size of the one before; a
  test restore that failed or didn't match. Each says what happened and opens Settings → Backups. When a cloud
  refuses Crewdesk's key, the problem names the setting to check in DigitalOcean (for example, the key ID is the
  key's keyID, not its name or its applicationKey). **Where the copies are → Its key** says what the Backblaze key
  Crewdesk has looks like, without showing it: a keyID is 25 characters (letters a–f and numbers), an applicationKey
  31 starting with K; a 12-character ID is the master key's, which Backblaze doesn't take for this. Quotes and stray
  spaces pasted around a key are ignored.
- **Back up now** (the owner): makes a backup at once, with its copies and checks, and copies new files and the code.
  Tick **Test a restore too** to test-restore it as well (a few minutes longer). The page updates by itself while it
  runs.
- **Bigcapital** (accounting) is backed up by its own droplet, every night at about 3:30 AM: the whole accounting
  database is dumped and checked (it must finish and have tables), locked with the same backup key, kept on the droplet
  (newest 7) and copied to Backblaze beside Crewdesk's backups, in the same folders and for the same times. The droplet
  then reports here: the **Bigcapital** part of the page shows the last night, and the **Backup problems** notification
  says when a night failed or none has come for over a day. It's set up once on the droplet (the backup plan's step 7)
  and needs **BIGCAPITAL_BACKUP_TOKEN** in Crewdesk's DigitalOcean settings. **Where the copies are → Backup key** shows
  the backup public key with a **Copy** button for that setup (it can only lock backups, not open them). To open one, decrypt it like any backup
  (`pnpm backup:decrypt`); it gives a `.sql.gz` file of the MySQL databases.
- **History** lists each backup, files copy, code copy, test restore and Bigcapital night, with what it found.

The office drive and the offsite drive (see the backup plan) copy from Backblaze; Crewdesk doesn't check those. Test
the private key every 3 months by opening one backup with it.

## Notifications

The **Notifications** bell in the top bar shows your new alerts in a pop-up (the red number is how many are
unread); **View all** there, or the Notifications page, has the full inbox. Phone pop-ups need the Crewdesk app installed and signed in.

## My Day

The first page on the **Operations** side, and where Customers & billing managers land after signing in, like
Homeworks' My Day.

- **Account standing:** **Past due** (what's owed on invoices past their due date), **Outstanding** (owed, not yet
  due), **Credit** (unused credit on customers' accounts) and **Paid** (money received in the date range below,
  including prepayments). Each tile opens that list.
- **Work order stats:** work orders dated in the range you pick (today, this week, last 30 days, this month, this
  year, a custom range and more; it remembers your pick on this browser). **Total work orders**, **Yet to start**,
  **In progress** and **Completed**; skipped ones aren't counted. For a single day the tiles open the calendar on
  that day.
- **Lists:** automations waiting in review, upcoming to-dos (with how many are overdue), today's work orders, recent
  payments, invoices and estimates, each with a link to see all. Unread texts from customers show at the top right
  when there are any.
- **Estimates waiting on an answer:** how many are sent (or have changes asked for) and not yet answered or expired,
  what they come to, how many run out this week and how many haven't been opened. The list shows the ones that run
  out soonest first, with days left.
- **Payments That Need Attention** (when there are any): unpaid invoices whose last charge to a card or bank
  account failed, newest first, each with why and what happens next ("Next try 12/14", "Needs the customer", "All
  4 retries used"), and how many saved cards run out within 30 days. **Handled** takes one off the list once
  you've dealt with it. **See all** opens Billing → Payments → **Needs attention**.
- **Days to Close Out** (Customers & billing managers, when there are any): earlier days, in the last two weeks,
  with work orders nobody finished, skipped or moved; and, once you've started closing days, later days not yet
  closed. Each opens that day on **Schedule → Close Out Day**.
- **Packages to Renew** (Customers & billing managers, when there are any): packages whose renewal date is within 30
  days (or has passed) and packages with properties waiting on a call to renew. Each opens its renewal on the
  Packages list (see Products & services → Packages → **Renewing a package**).

### Email Deliverability

The **Email deliverability** box on My Day shows whether your email is set up to land in inboxes rather than spam,
and which customers can't get it.

- **Sending setup:** the address mail is sent from and the mail service it goes through. Then three DNS records on
  the sending domain (the part after @), which inboxes like Gmail and Yahoo check:
  - **SPF** lists the servers allowed to send for the domain. There must be exactly one SPF record. Your mail service
    gives the line to add, e.g. `v=spf1 include:<your mail service> ~all`.
  - **DKIM** is a signing key your mail service gives you to publish. Crewdesk looks under the usual names; if yours
    uses another, it can be added to the server settings (DKIM_SELECTOR).
  - **DMARC** tells inboxes what to do with mail that fails the checks. Start with
    `v=DMARC1; p=none; rua=mailto:<your address>`, then move to `p=quarantine` once everything passes.
  - These are added where the domain's DNS is managed (for prospray.net, wherever the domain was bought or hosted).
    Changes can take a few hours to show; the box checks again every hour.
- **Last 30 days:** emails to customers (and their contacts) that the mail service took, and any it refused, with
  the reason. "Took" means it left Crewdesk; a mailbox can still bounce it later.
- **Customer addresses:** active customers' addresses that can't get email: not a complete address, an obvious slip
  (e.g. @gmial.com), or a domain that takes no email. Click a name to fix it. Also how many unsubscribed (they still
  get invoices and receipts) and how many get invoices by email but have no address.
- Crewdesk keeps a log of what it sends (who to, the subject, and whether it went) for six months for this box.

## KPI Cockpit

How the business is doing at a glance, like Homeworks' KPI Cockpit. It's right under **My Day** on the
**Operations** side, for Customers & billing managers. Hover over a name for what it counts, and over a trend line
or chart for each month's number. Demo (sample) customers are never counted.

**Click any number for the list behind it.** A row's name, a tile, a month on a trend line, a bar, or a slice of a
ring opens the records that make that number, with what they add up to (so the list always matches the tile). Each
row opens its estimate, invoice, work order, customer, property or person; press **Esc** or ✕ to close the list.
For example, **Time To Get Paid** lists the invoices paid in full, slowest first, with their sent and paid dates;
**Close Ratio** lists the estimates sent and whether each was accepted; a **Booked Out For** bar lists that week's
work orders; a **Revenue by Service** slice lists the paid invoices for that service; a **Month Revenue** bar lists
that month's payments. Tiles with controls of their own have a **List** button in the corner.

**Filters** across the top narrow every number at once. They stay in the page's web address, so a filtered view
can be bookmarked or sent to someone. **Clear filters** puts it back.

- **Dates:** the last 30 days (the normal view), this month, last month, this year, last year, or **Pick dates…**.
  Picked dates take the place of the last 30 days, this month and the last 12 months everywhere (a note at the top
  says so); trend lines show the 12 months up to the end date. Dates past today count up to today.
- **Tag:** only customers or properties with that tag.
- **Service:** only records with that service. Money counts that service's share (of each invoice or prepayment),
  and work orders count that service's lines.
- **Map Code:** only that area's properties.
- **Tech:** the work orders that person was on, the invoices for them and the money paid on those, the estimates
  they wrote, their time clock and their capacity.
- **Today**, **Tomorrow**, **This Week** and **Booked Out For** are about what's scheduled ahead: they follow the
  tag, service, Map Code and tech, but not the dates. **Effective** isn't worked out with a tag, service or Map Code
  (time-clock hours aren't kept by customer or service) and says so.

**The trend lines** show the last 12 months, ending with this one. Their color says which way this month went
against last month: **green** better, **red** worse, **amber** the same, **gray** when either month has nothing
(for times, lower is better; for the rest, higher).

**First table (30 Rolling Days, Rolling 12 Months):**

- **Time To Close:** days from sending an estimate to the customer accepting it, for estimates accepted in the last
  30 days.
- **Close Ratio:** of the estimates sent in the last 30 days, the share accepted so far.
- **Lead Response Time:** days from the request to sending the estimate. The request is the estimate's
  **Requested** date; when that's blank, when the estimate was started.
- **Time To Get Paid:** days from sending an invoice to its payment in full, for invoices paid in the last 30 days.
  Invoices paid from a prepayment aren't counted.
- **Labor Efficiency:** budgeted hours as a share of the time actually on site (Arrived to Completed) for completed
  work orders. Over 100% means jobs ran faster than budgeted.

**Second table (This Month, Yearly):**

- **Attrition Rate:** recurring packages cancelled this month, out of those running; the trend line is each month's.
- **Lifetime Value Per Recurring Client:** everything ever collected from customers who have (or had) a recurring
  package, a repeating series or level billing, divided by how many paid.
- **Annual Value Per Recurring Client** and **Per Project Client:** collected over the last 12 months, per paying
  customer, for customers with recurring work and for the rest (one-time work).

**Third table (Period, Budgeted Hours, Revenue):** the budgeted hours and revenue scheduled for **Today**,
**Tomorrow** and **This Week** (Sunday to Saturday). Revenue is what the work orders will invoice, before tax; level
billing and "no invoice" work orders count for hours but not revenue. Click a period to open the calendar on it.

**Middle column:**

- **Service Area:** straight-line miles from the business address (Settings → Company Info): the average over the
  last 30 days' completed work orders, and the farthest property worked at in the last 12 months (the radius your
  customers are inside).
- **# of Employees**, **# of BH/Employees** and **BH Per Week Capacity:** the people who count toward capacity, the
  budgeted hours each can take in a 5-day week, and the team's total. These come from **New Dispatch → View →
  Routing and capacity** (each person's daily hours and weekly cap; people marked **Excluded**, such as the office,
  don't count).
- **Booked Out For:** the next 4 weeks (Sunday to Saturday, starting next Sunday). The blue bars are the budgeted
  hours scheduled; the dashed line is that week's capacity (weekdays, less holidays). Under it, **Booked Out Until**
  is the date you say you're booked out until (pick a date, or **Clear** it), and a line saying how far the schedule
  is already full.
- **Revenue by Service (trailing 12 months):** paid invoices from the last 12 months by service (after invoice
  discounts; late fees left out): the five biggest, then the rest as **Other**.

**Right column:**

- **Effective:** collected this month for each hour on the time clock (people excluded from capacity aren't
  counted).
- **Average Project Size** and **Average Recurring Size:** the average completed work order this month, one-time
  and recurring (from a package, a repeating series or level billing).
- **Month Revenue:** collected this month (payments and prepayments, less refunds), against the same month last
  year ("Up 12% from $43,050 in Nov 2025"; click it for last year's payments), and the year to date against last
  year's. The chart has a bar for each month and last year's months as a dashed gray line. With picked dates, it's
  those dates against the same dates a year earlier. Crewdesk only knows the payments recorded in it, so "last
  year" shows nothing until there's a year of history (it says when Crewdesk's payments start).
- **Recurring vs Project Revenue (trailing 12 months):** completed work orders over the last 12 months, recurring
  against one-time.

## Operations Reports

**Reports → Operations Reports** (on the Operations side) lists the reports you can open. Customers & billing
managers get the business reports below; fleet managers get the fleet ones (Fuel & Costs, Repair Orders,
Inspections); Planned vs Actual Arrivals is there too. The KPI Cockpit has the headline numbers and their trends;
these reports are the tables behind questions like "who closes the most estimates?" and "which properties lose
money?".

**Every report works the same way:**

- **Dates:** pick a ready-made range (This month, Last month, Last 30 days, Last 90 days, This year, Last year,
  Last 12 months) or **Pick the dates…** and set From and To (up to three years). It opens on This year. Days
  are your company's own days.
- **Group by:** the buttons on the right change what each row is (a service, a person, a month, a customer…).
  Grouped by month, every month in the dates has a row, even an empty one.
- **The table:** one row per group, biggest first (months oldest first), and a **Total** line. Hover a heading
  to see what the number is. A name in blue opens that customer, property or invoice.
- **How these numbers are worked out**, under the table, says in plain words what's counted, by which date, and
  what's left out. Read it once for each report: it's where the fine print is.
- **Download spreadsheet** saves the table (with its total line) as a file Excel opens; **Print** prints it.
- The dates and the grouping are in the page's address, so you can bookmark a report or send the link.
- **Demo customers** (the sample ones) are never counted.

**The reports:**

- **Close Rate:** of the estimates **sent** in the dates, how many were accepted, declined or are still waiting,
  the **close rate** (accepted ÷ sent), the dollars sent and accepted, and the average days from sent to
  accepted. By **service**, by **who wrote it** or by **month sent**. By service, an estimate with two services
  counts under both (each with its own share of the money); the Total still counts it once.
- **Sales:** estimates **accepted** in the dates, whenever they were sent: how many, the dollars and the
  average. By who wrote it, month, service or the **customer's source**. By month it also shows **packages
  started** (renewals included) and what their rounds come to for the season.
- **Cancellations:** customers, properties and packages cancelled, by the effective date, and how many of them
  **came back**. By **reason**, **month**, **package**, **service** (the services in the cancelled packages) or
  the **last tech there** (someone on the last work order completed there before it was cancelled: who was there
  last, not why they left). Cancelling a customer also cancels their properties and packages, so one customer
  can add to all three columns.
- **Customers:** **new customers**, **still leads**, **cancelled**, **came back** and the **net change**. By
  month, by **source** or by **type** (residential, commercial, HOA). A customer counts as new in the month
  they were added to Crewdesk, so customers brought in from another system count on the day they were imported.
- **Revenue:** **Invoiced** (invoices that have been sent, by invoice date, tax included, with the tax shown
  beside it), **Collected** (payments by the day received, and prepayments), **Refunded** and **Collected,
  net**. By month or by customer. By **service** it shows each service's invoice lines, before invoice-wide
  discounts and tax.
- **Money Owed:** as of today, what's still owed on sent invoices, split into **not due yet**, **1–30**,
  **31–60**, **61–90** and **over 90** days late. By customer (biggest first) or **invoice by invoice** (latest
  first). Credit on an account and prepayments aren't taken off.
- **Job Costing:** completed work orders: **revenue** (the work order's total; nothing for one set to Don't
  invoice, such as a callback) against **materials** (the products recorded on it, at that day's cost). By
  **property**, customer, service or month.
  - **Payroll admins also see labor:** **labor hours** (time on site × the people on it), **labor** (those hours
    at each person's hourly pay on that day; a salary is spread over 2,080 hours a year), **cost**, **margin**
    and **margin %**. Everyone else sees revenue, materials and what's left after materials, because labor
    would give pay rates away.
  - Labor here is time on site only: no drive time, load-up, payroll taxes, benefits, equipment or overhead.
    Treat the margin as the most it could be.
  - A work order with no usable times (no Arrived tap) has no labor counted, and the page says how many there
    are: **correct the times** on those work orders (or on Close Out Day) and they're counted. It also says
    when a product had no cost on the day.
- **Callbacks:** callbacks made in the dates against ordinary work orders completed in the same dates, and the
  **callback rate**. By the **service** and the **tech** of the first visit, or by month. A work order with two
  people on it counts for both.
- **Chemical Use** (only for people with Chemical Tracking access): the products recorded on completed work
  orders: how many work orders, the **amount** (in the product's own unit), the **square feet treated** and the
  **cost**. By product, service, tech or month. This is what the work orders say was applied; the official
  application records are still under Chemical Tracking.

## Dashboard

Headcount, who's on the clock, pending time off, overdue maintenance, open repair orders and expiring
registrations at a glance (managers and up). It's on the **Team** side of the menu.

## Company Wiki

Pages and sub-pages for policies and how-tos. Each page has who can see it and who can edit it
(everyone, managers, admins). Search, pin important pages, view history and restore an older
version. Read on the phone, edit on the website.

## Customers & Properties

Customers are the people and companies you bill; properties are the service addresses. They're separate
records: a property is assigned to one **bill-to** customer (who gets the invoices and pays) and any number
of **residents** (tenants, who get reminders). One customer can have many properties. Seeing and editing
customers takes manager access in **Customers & billing** (Settings → Permissions).

- **Customers** (Operations → Customers), laid out like Homeworks' Customers page but compact:
  - **Header row:** the **Customers | Properties** tabs, **Export** (a spreadsheet of every matching customer, with
    the columns you show, in your order), **Print** and **+ New** (customer, lead or property). Custom fields are
    in Settings → Lists & Fields → Custom Fields, the test company is in the menu under your name, and sample customers are in
    Settings → Company Info → Tools.
  - **Already in Crewdesk?** The forms that add a customer, a lead or a property check for one that's already
    there, so the same person or address isn't entered twice.
    - **As you type**, a yellow **Already in Crewdesk?** box lists who matches and why: the same phone number
      (theirs, their other phone, or a contact's), the same email or bill-to email, the same name, the same company
      name, or the same service address. A new property lists what's already at that address and who is on it. Each
      match opens in a new tab, so you can look without losing what you've typed.
    - **When you save** while a match stands, Crewdesk asks first and lists the matches again: **Add anyway** saves
      it, **Go back** returns to the form with everything still typed. Nothing is ever refused: two people do share a
      phone, and a duplex is two properties at one street number. A last name alone shows in the box but doesn't stop
      the save.
    - **Addresses** are matched by the street number and the street's name, so *123 Main St*, *123 Main Street* and
      *123 MAIN ST APT 4* find each other; a different ZIP is treated as a different place. A match on the whole
      street reads **Same street address**, a looser one **Similar street address**.
    - It's on **+ New → Customer**, **Lead** and **Property**, **Add a property** on a customer's page, **+ New
      lead** on an estimate (where **Use them for this estimate** carries on with the person already there), **New
      lead or customer…** in Texts, and **+ New Lead** in the phone app.
  - **Status tabs with counts:** **Customers**, **Leads**, **Inactive**, **All**. They replace Homeworks' big
    boxes, and the counts follow your search and filters.
  - **Quick search:** name, phone, email, service address or customer number.
  - **+ Filter** (Homeworks' filter box): pick a field, a comparison and a value, e.g. "Balance owed · more than
    · $50", "Tags · has any of · MAP 100", "Last service · on or before · Dec 31", or "A service · Core aeration ·
    completed · from Apr 1".
    - Fields: name, customer #, status, type, tags, lead source, customer since, **automation turned off** (see below), email, **phone number** (digits to look for in either phone), **cell phone** and **other phone** (**With** or **Without** one on file), invoice delivery, **invoice delivery with nothing on file** (see below),
      preferred contact (text, email, phone call, or "not chosen"; it's a column too), service address, city, ZIP, number of properties, balance owed, overdue, account credit, prepaid balance,
      billed this year, tax exempt, PO required, last service, next service scheduled, any service (completed,
      scheduled, invoiced or never), and your customer custom fields.
    - Add as many as you like; a customer has to match them all. Each shows as a chip: click it to change it,
      **✕** to remove it.
    - **Automation turned off** finds who is left out of an automation. Pick **For the customer** (turned off on
      their Automations tab), **For one of their properties** (turned off on a property they pay for), **For the
      customer or one of their properties**, or **Not turned off** (on for them and their properties). Then pick
      **which automation**, or leave it at **Any automation**. The **Automations off** column (Columns → Customer)
      names them on each row, with the address for one turned off at a property. Every switch starts On, so with
      nothing turned off the first three find nobody.
    - **Invoice delivery with nothing on file** finds customers whose invoices are ticked to go a way Crewdesk has
      nothing on file for. Tick one or more: **Paper (mail) ticked, no billing address**, **Email ticked, no email
      address** (neither their email nor a bill to email), **Text ticked, no cell phone**. The **Delivery missing**
      column (Columns → Contact) says which on each row. It is the same rule the Invoice delivery boxes on a
      customer's page are held to. Their invoices still go out, another way: a mailed invoice with no billing address
      is addressed to the service address (wrong for a landlord or anyone billed somewhere else), one with no email is
      texted if Text is ticked and can go, otherwise it joins the **To mail** list, and one with no cell phone is
      texted to their other phone if there is one (a landline won't get it), otherwise emailed or mailed. To fix a
      customer, open them and type what's missing into its box in Customer Info, or tick the way that fits and untick the other.
      Customers brought in from Service Autopilot who weren't on email came in on Paper, so start with that one.
  - **Views ▾:** ready-made views (Owes money, Overdue, Nothing scheduled, Not serviced this year, Never
    serviced, New this month, Unused credit or prepaid). **Save this view…** keeps your status, search, filters,
    sort and columns under a name. Your views are kept in this browser.
  - **Columns:** choose from about 25 columns (Homeworks offers 9), grouped (Customer, Contact, Address, Money,
    Service, custom fields) with a search.
    - **Drag a column's name** up or down to set the order (on a phone or tablet too; with a keyboard, the up and
      down arrow keys move the one you're on), **✕** hides one, and **Reset** goes back to the usual nine.
    - **The box opens down or up**, whichever side has the room to show all of it, so you don't scroll inside it.
      On a window too short to hold it, it uses the window's full height and only then do its lists scroll. (The
      Columns boxes on the Waiting list and Dispatch pages do the same.)
    - Your choice is kept for you in this browser.
  - **Sorting:** click a column heading to sort by it, and again to reverse. Headings that sort show a faint **↕**;
    the one sorted by shows **▲** or **▼**. **Customer** sorts A to Z by last name (then first name; a business or
    HOA by its name), and **#** sorts by customer number.
  - **Selecting:** tick customers (or the box at the top for the whole page) to **Add tag**, **Remove tag**,
    **Change status**, **Export selected** or **Print selected**.
    - When the whole page is ticked and more customers match, **Select all N matching** picks every customer the
      tab, search and filters match (up to 5,000), not just this page. **Just this page** goes back.
    - **Change status → Active** or **Lead**; customers already inactive are left as they are.
    - **Change status → Inactive…** asks for a reason (and a comment if the reason needs one) and an optional
      effective date, the same as making one customer inactive. Each one gets that reason, and properties
      they're the current bill-to for are made inactive too. Anyone already inactive is skipped. Reactivate
      from the customer's page. Their scheduled and waiting work orders, packages and autopay end the same way
      (see **Inactive customers and properties**), and the note afterwards adds up what ended.
  - **Pages:** 25, 50, 100 or 250 rows a page, with Previous and Next.
  - **Send ▾** (top right, or in the bar when customers are ticked) goes to the ticked customers, or, with nothing
    ticked, everyone the list shows (tab, search and filters).
    - **Email…** opens a short form: a subject and message, with **Insert** buttons for fill-in fields like
      {first_name}, {balance}, {next_service} and {company}. The right side shows the email filled in for the
      first customer. It shows how many will get it and who's skipped: no email address, unsubscribed, sample
      customers, and a second customer with the same address (each address gets it once). A misspelled field
      like {frist_name} is pointed out.
    - **Template** (top of the form) sends one of your designed emails from **Resources → Templates** instead of
      a typed message: pick it and the right side shows it filled in for the first customer, as designed. Your
      company details and an unsubscribe link go underneath, as always. A template with fill-ins about one
      invoice or estimate is flagged, since those are blank in an email to a list.
    - **Who gets it** (above the form): **The customers picked** (as always); **the residents at the properties
      they pay for** (a tenant, say) instead of the customers; or **both**. A resident gets it at their own
      email, with their own name filled in and their own unsubscribe link. The count beside **To** follows your
      choice.
    - **Send me a test** emails it to you first. **Send to N customers** sends it; this can't be undone.
    - **Send later…** (beside the Send button) puts a date and time on it: the button becomes **Schedule for
      N customers**. It waits under Bulk emails as **Scheduled** ("Goes Dec 9, 8:00 AM") with **Take it back**
      until then, and leaves within a minute of its time. Anyone who unsubscribes, or whose address bounces,
      while it waits is left out when it goes.
    - **To more than one person, it goes by the bulk email service** (for Postmark, its Broadcast stream: mail
      to a list on the ordinary stream gets an account's sending paused). If that isn't set up on the server,
      the form says so and won't send to a list; an email to one customer still goes the ordinary way.
    - **Document: email or print letters…** sends a document from Resources → Documents (a price increase letter,
      a thank you…) to the same list: pick the document, see it filled in for the first customer as an **Email**
      or a **Printed letter**, then **Email N customers**, **Print letters for all**, or **Print letters for the
      ones email can't reach** (no email address, or unsubscribed). See *Documents* below.
    - The emails go out one at a time in the background (about four a second), from your company name, with
      replies going to your company email. Each has your company's name, address and phone and an
      **Unsubscribe** link at the bottom. Customers who unsubscribe still get invoices and receipts.
    - **Text N customers…** (once texting is connected) writes one text that goes to each of them from your
      Talkroute number, a few a minute, with tags filled in for each. Before texting is connected it's **Text: copy
      phone numbers…**, which lists the customers' numbers (each once) to copy or download.
  - **Bulk emails** (the tab next to Properties) lists every email sent this way, with how many were sent,
    **opened** and **clicked**, didn't go (and why) or were skipped. Open one to see each customer, or **Stop
    sending** while it's still going.
    - **After It Went** (on an email's page): how many **opened** it, **clicked a link**, **unsubscribed**
      after it, and (once your mail service reports back) were **delivered** or **bounced**. Each customer's
      row says the same about their copy. **Show** narrows the list to the ones who opened, clicked, bounced
      or unsubscribed.
    - **Opens and clicks are counted by the email itself:** its links pass through Crewdesk on the way to
      where they go, and a tiny picture loads when it's opened. Clicks are exact. Opens run low (many mail
      apps hide pictures) and sometimes high (some load them by themselves), so read them as a guide.
    - **Tag the N who clicked…** picks a tag and adds it to everyone who clicked a link, so you can follow up
      or send the next one only to them (the Customers list's tag filter finds them).
    - **Delivered and bounced** come from Postmark. An admin presses **Set up delivery and bounce reports…**
      on an email's page, and pastes the address shown into Postmark (each message stream → Webhooks → Add
      webhook) with **Delivery**, **Bounce**, **Spam complaint** and **Subscription change** ticked. Until
      a report arrives, those two lines say **Not reported yet**.
    - **A bounced address is skipped next time.** When Postmark says an address doesn't work (a hard bounce),
      or its owner marks an email as spam, emails to a list leave it out ("Their address bounced before"). The
      customer's page shows the bounce with **Clear the bounce**, for when the address is fixed. A spam
      complaint, or unsubscribing through Postmark's own link, unsubscribes them in Crewdesk too.
    A customer's page shows the emails they were sent and whether they've unsubscribed (with **Resubscribe** if
    they ask to be put back on). An email sent to **one customer** this way (from their page: the envelope, then
    **use Email Customers**) is also
    kept in their conversation in the Email inbox (see *Email Replies from Customers*). The **Unsubscribed from emails** filter and **Unsubscribed** column find them.
  - The address in the browser keeps the tab, search, filters, sort and page, so **Back**, refreshing and sharing
    the link all bring the same list up.
- **Add customer:** the **Customer type**: Person, Business or HOA (business and HOA accounts are listed by company name;
  this is about who the customer is, not the property: each property has its own **Property Type**, see Property Info),
  contact details, billing address, how invoices are sent (email, paper, text; any of them), how they heard
  about you, tags, notes and **Other contacts** (a spouse, property manager or accounts payable, each with a
  **Cell phone**, an **Other phone** and an **Email**; tick **Copy on invoices** for anyone who should get a copy,
  and **Service notifications** for anyone who should hear about the service as the customer does). Commercial accounts can be marked **Needs a PO number**. Tick
  **Add their service address now** to create their first property with them as bill-to. While **Service address
  is the billing address** is ticked, the address can be typed in either place (the service address or the billing
  address) and both fill in; untick it when they differ, and the service address starts from the billing one to
  change. Choose **Lead** for someone who hasn't bought yet.
- **Customer page**, laid out like Homeworks':
  - **At the top right**, in this order: the **phone**, **text** and **email** icons (the same as on the top bar):
    the phone calls their cell (or other) phone in Talkroute, your computer's calling app (grey when there's no
    number); the text icon opens their texts on the Communication tab (or, without texting connected, shows their
    number to copy), and is grey too when they have no cell or other phone on file, since there is nothing to text; the envelope opens **Email (their name)**: one email written to them, the same box as
    **New email** in the Email inbox (who it goes to when they have more than one address, a subject, your
    message with your name under it, and files). It's grey when there's no email address on their file. For a
    **template**, **fill-in fields** or a **preview** first, press **use Email Customers** in that box. What you
    send them either way is kept in their conversation in the Email inbox and on their timeline. Then the **eye**
    (**View as customer**: their portal as they see it, in a new window); **Edit**; **Create ▾** (work order,
    payment, estimate, invoice, to-do, property, **credit**); and the **power button** (⏻) at the far right: **Make
    inactive…** while they're active (it turns red when you point at it), and green **Reactivate…** while they're
    inactive. Either way it opens a box first; nothing changes in one click.
  - **Tabs:** **Customer details**; **Communication** (call notes and the timeline, which you can narrow to
    notes and calls, emails, estimates, payments, work orders or account changes, plus emails sent to many
    customers); **Payments** (every payment and prepayment of theirs across the page, each refunded in place, then
    their credits: see **The Payments box** under Billing); and **Photos & documents** (drop in photos, PDFs or
    short videos, up to 25 MB each).
  - **Across the top:** one box, **Customer Info**, with their **account** at its right. On a phone, Customer Info
    shows two items a row (like Property Info), with the billing address and the other contacts across the box.
    - **Their account** (the dark panel): what they owe on sent invoices (**Outstanding**) in a big grey box that
      turns red, with the amount past due, once any of it is past due; then **Uninvoiced** (finished work that isn't
      on an invoice yet), **Credits** and **Prepayments** (with **see** for their prepayments on Billing →
      Payments). Under it: **Add payment** opens the Add Payment box (see **Payments** under Invoices), **Add
      credit** opens the credit form at the top of the page (see **Credits** under Invoices), and **Show revenue
      projection** shows what scheduled work brings in today, this week, this month or this year.
    - **Fields left blank that use something else** (their email, your usual terms or tax rate, the customer's
      setting on a property) show the value in use with where it comes from in grey, so there's nothing to look up.
      The field stays blank underneath, so it keeps following that value when it changes; type in it to give this
      customer or property its own.
    - **Customer Info** (it used to be called Main Info): **Customer type** (Person, Business or HOA), name, **Cell Phone**, **Other Phone**, email, **Bill to email** (where
      their invoices, receipts, refunds, late fee notices and prepayment emails go, such as an accounts payable
      address; left blank, their email shows here with "(same as email)" beside it and that's where they go. Estimates and other messages still go to their
      email. A property can have its own, in its Property Info box), billing address, tags and
      **Preferred payment** (how they usually pay: **Autopay credit card** to start, **Autopay ACH (bank account)**,
      **Credit card on file** or **ACH on file** (charged by the office), online from the invoice, check, cash or
      other; it carries down to their properties unless a property picks its own). Under it is the **Autopay** switch
      (On or Off): the same switch as in **Cards & Bank Accounts on File**, so turning either one moves the other, and
      Preferred payment changes with it (on picks Autopay credit card or Autopay ACH, off goes back to the card or ACH
      charged by the office). It only turns on once a card or bank account is saved. **Invoice delivery** (tick text,
      email or paper; at least one. A new customer starts on **Text**: the form ticks Text while there's a cell phone,
      Email when there's only an email, Paper when there's only a billing address, until you tick a box yourself),
      **Preferred contact** (how they'd rather hear from you about anything that isn't an invoice or estimate: tick
      **Text**, **Email**, **Phone call**, or more than one. With nothing ticked it follows their invoice delivery;
      someone on paper only gets a text when there's a phone number, else an email. Automations with a **Message
      Customer (Preferred Contact)** step and the **Set up autopay** box go by it; see Automations. Invoices,
      estimates, receipts and late-fee notices still go by Invoice delivery),
      **Pre Visit Notification** (no notice, text, email or call ahead), the **Don't
      require a card on file for this customer** switch, your **custom fields** for customers, and **Other contacts** (a
      spouse, property manager or accounts payable, with their cell phone, other phone and email; **gets invoices**
      marks one copied on their invoices, **Service notifications** one who hears about the service too). Beside the
      customer's cell phone and beside each contact is an **Agreed to texts** switch (see *Texts and the people on an
      account* below), and a contact with a cell phone has a **Text** button that opens their conversation (kept with
      the customer's texts). **Show more** adds
      customer #, county, how they heard about us (suggested from your list under Settings → Lists & Fields →
      Drop-down Lists, or type another), customer since, tax exempt, discount, their own **sales tax rate** (when
      they aren't exempt; blank: the property's, else the company's), **days to pay**, whether invoices need a **PO
      number**, and **notes on their invoices** (Show more or
      Show less stays as you last left it, on every customer's page, on that browser).
    - **There is no Edit button and no Save button: every detail saves by itself.** Click a value (or the small
      pencil that shows beside it) and it turns into a box to type in. Click anywhere else, press **Tab** or press
      **Enter**, and that one change is saved: **✓ Saved · Undo** shows under it for a few seconds, and **Undo**
      puts back what was there. **Esc** leaves it as it was. A box you open and don't change sends nothing. Menus
      and tick boxes save the moment you pick. Only what you changed is saved, on the customer as they are right
      now, so a page left open all afternoon can't put old details back over a coworker's change, and something
      else on the record that needs fixing never stops your change.
    - **A name is one change, and so is an address.** Click the name and its three boxes open (title, first, last);
      move between them freely, and it saves when you leave the last of them. Change only the first name and only
      the first name is saved; the same goes for a street with the city, state and ZIP left alone.
    - **If a change can't be saved,** the box stays open with what you typed and a red **Not saved** line under it
      says why (not a real email address; a business needs its name; their invoices go by email, so the email can't
      be emptied until Email is unticked). Put it right and leave the box again, or click **Put back what was
      there**. Nothing else on the page is affected.
    - **A few changes ask first,** because they do more than change a box: a new **cell phone** for someone who
      agreed to texts (the agreement was for the old number, so it ends), and making a **lead** an **Active
      customer** under **Status** (their properties become Active).
    - **Customer type:** picking Business or HOA for someone with no company name opens a box for the name, and
      both save together. A residential customer can have an optional **Company** (under Show more until it has
      one).
    - **Tags:** click them and the tag list opens; each tag you click is put on or taken off at once. **Done**
      closes the list.
    - **Other contacts:** **Add a contact** opens a row to fill in; it is added when you click away or press Enter.
      Click a contact to change it (its boxes save together when you leave the row), and **Remove** inside it sends
      the contact to the Recycle Bin, where the owner can put it back.
    - **Preferred payment, invoice delivery, preferred contact, the pre-visit notice and the card switch** work the
      same way they always have: they save the moment you change them. For the invoice delivery and preferred
      contact boxes, the boxes grey out for a moment and **✓ Saved** shows under them. If a tick can't be saved, a
      red **Not saved** line under the boxes says why and the box stays as it was: either the customer has nothing
      on file to send to that way (type the email, cell phone or billing address into its box first, then tick it),
      or it is the only way ticked (to switch, tick the new way first, then untick the old one).
    - Owners and admins get **Add custom field** at the top of the box; your own fields show among the details and
      save the same way. This box is the one place to change anything about the customer: there's no separate Edit
      at the top of the page. **Change** in the Invoice Settings box brings you here with the invoice details
      (Show more) open. A cancelled customer's details can't be changed until they're reactivated. In the layout
      editor each detail can be moved or hidden (clicking a value there moves it rather than opening it).
  - **Left column:**
    - **Customer notes:** office-only notes you can save right there.
    - **Work orders:** the same box as on a property's page. Tabs for **All** (the packages, then everything coming
      up, then everything done), **One time** work orders coming up, **Recurring** ones (with how often and what's
      next), the **Packages** the customer's properties are on (with their work orders coming up below them),
      **History**, and **Cancelled** (when there's cancelled work to bring back). Every work order is a card:
      **WO-1001** and what it is, then its package (if it's from one), when, the crew and the price, with its status
      or how it was billed on the right. A customer with more than one property: each card says which property.
      **Add work order** asks what type to add (see **Work orders → Making one**).
      - **A package is a card too:** its season, status, when the season ends, crew, this season's total, and a
        line such as *6 services: 3 to do · 2 done · skipped here (Grub Control) · 2 notes for the tech* (click it
        for each service and its work order). **Edit package**, **Pause** (or **Resume**) and **Cancel** are on the
        card; see *Edit package* under **Packages**. To add one, **Add work order → Package Work Order**.
      - **How each was billed.** On History (and in All), each done work order says how it was billed, and the
        badge opens the invoice: **Invoice 1042 · Paid**, **Invoice 1042 · Prepaid** (a prepayment paid it),
        **Invoice 1042 · $45.00 owed**, **Draft invoice · not sent yet**, **Not invoiced yet**, **Level billing
        LB-2** (its agreement's monthly invoice bills it) or **Not billed** (set to don't invoice). Skipped ones say
        **Skipped**. **Show older work orders** at the bottom reads further back, 40 at a time.
      - **Coming up:** a work order a prepayment will pay for says **Prepaid (PP-3)** (a prepayment with money left,
        for its property or any, and for a service on it or any); one on level billing says **Level billing LB-2**.
      - The tab you were on is remembered for you, on every customer's page.
    - **Properties**, with when each was last serviced and next scheduled. **All**, **Active**, **Lead** and
      **Inactive** at the top (with how many of each) show every property they're on, or only those with that
      status; Crewdesk remembers the choice for you. Properties they're no longer on are under **Show past properties**.
    - **Estimates**.
    - **Invoices:** tabs for **All**, **Open** (still owed), **Paid**, **Drafts** and **Not invoiced yet**, each
      with how many it holds; the heading says how many invoices they have and how many are open. Each invoice
      lists the work orders it billed under its number (*Round 3 · Dec 2*), each opening that work order.
      **Not invoiced yet** lists the work orders that are done but on no invoice (a voided invoice's ones too),
      with what each comes to; its total is the account box's **Uninvoiced**. **Make draft invoices** there makes
      the drafts (one per property) for you to look over and send. **Show more** at the bottom lists 50 more. The
      tab you were on is remembered for you.
    - **Payments & Credits:** one box with their **Payments**, every payment and prepayment, newest first (pick a
      month and year; **All payments** opens Billing → Payments for them; **Add payment** and **Add credit** in its
      heading open the same Add Payment box and credit form as **Create ▾**), each with **Refund** right on its row,
      and below them their **Credits** (each with what's left and **Void**). The **Payments** tab at the top of
      the page is the same box, across the page.
    - **Customer stats** (collected, owed, average visit value, work orders done, past-due invoices, last and next
      service) and **To-dos**.
  - **Right column:**
    - **Call notes:** call or note; tick **Notify someone** to send them a notification, and **Create a
      follow-up to-do** to make a to-do for a day and person. A note removed (by whoever wrote it, or an admin)
      goes to the [Recycle Bin](#recycle-bin). Then the **Timeline** of everything that
      happened with them, newest first. An email they sent back shows what they wrote, and **Show full email**
      opens the whole thing (see *Email Replies from Customers*).
    - **Cards & bank accounts on file**, **Invoice settings** (days to pay, discount, notes on their invoices,
      PO, sales tax, autopay; **Change** edits them), **Customer portal** (the emails that can sign in, and
      **View as customer**), when it was made inactive and why, and photos and documents.
  - **Their own invoice defaults** (Edit → "Their invoices and estimates"): **Discount %**, **Days to pay** and
    **Notes on their invoices**. A blank **Days to pay** or **Sales tax rate** shows the value it uses, such as
    "30 days (your usual terms)" or "8.25% (your usual rate)", and the box shows it too while it's blank. New invoices use their days to pay and notes. Invoices made from work orders also
    get their discount. The invoice and estimate forms start with their discount filled in.
- **Properties** (Operations → Properties): search by address, ZIP, label or customer; filter by **Map Code
  starts with** (e.g. 80 for 800–809; type **none** for properties without one), **Status** (**Active**, **Lead**,
  **Inactive** or **All**; Active is where it starts), property tags, and the
  bill-to customer's tags (e.g. properties whose customer is tagged Commercial). **Cell phone** shows only the
  properties whose bill-to customer has a cell phone on file (**With a cell phone**), or doesn't (**Without a cell
  phone**, which includes a property with no bill-to). **Select all that match** uses it too. **Automation** finds the
  properties with an automation **turned off here** (on the property's own Automations card): pick one, or **Any
  automation**, and switch **Is** to **Not turned off here** for the opposite. A property with one turned off
  says which under its address ("Automations off: …") whether or not you're filtering. **Tick** properties to
  turn an automation off or back on for all of them at once (see Automations → For one property).
- **Property page:** the same **phone**, **text** and **email** icons at the top right, for the property's
  **bill-to** customer. Each lights up when there is something to reach them on: the phone and text icons for their
  cell or other phone, the envelope for their email, their **bill to email**, or an email on one of their contacts
  (so a customer whose only address is a bill to email can be emailed from the property too). With no bill-to on
  the property, all three are grey. Below them, the **Property Info** box across the top, with the property's own **account** at its right (the
  same dark panel as on a customer's page, for this property only: outstanding in a grey box that turns red once
  any is past due, then uninvoiced, credits and prepayments, with **Add payment**, **Add credit** and **Show revenue
  projection**, which counts only this property's work orders), a **Payments** box (the payments on this property's
  invoices and the prepayments made for it, each refunded in place: see **The Payments box** under Billing; **Add
  payment** and **Add credit** in its heading are for the bill-to, with this property picked), the
  **People** on it, an **Estimates** box (managers and up in Customers & billing: every estimate for this
  property, newest first, with a **Customer** column when they were for more than one customer, e.g. after the
  house changed hands; **New estimate** starts one for the bill-to with this property picked), then the
  **Work orders** box (the property's
  work orders coming up and done lately, with any **packages** it's on listed at the top; each one done says how it
  was billed, like *Invoice 1042 · Paid* or *Not invoiced yet*, and opens the invoice) and its to-dos. At the
  top right, like a customer's page: the **phone**, **text** and **email** icons (for the bill-to: call them in
  Talkroute, open their texts, or write them an email), the **map pin** (opens the address in Google Maps; so
  does clicking the street at the top), **Edit**, **Create ▾** (work order, payment, estimate, invoice, to-do and
  **credit** for this property; an estimate or invoice starts with this property picked) and the **power button**
  (⏻: **Make inactive…** while it's active, green **Reactivate…** while it's inactive). **Add work order** asks what type
  to add: see **Work orders → Making one**.
- **People on a property:**
  - **Add contact:** someone to reach about the address who is **not a customer**: a tenant, an on-site
    manager, a neighbor with the gate key. The **Add Contact** window opens with **First Name**, **Last Name**,
    **Nickname**, **Contact Type**, **Email**, **Home Phone**, **Work Phone**, **Cell Phone**, **Other Phone**,
    **FAX**, **Form of Contact** and **Birthday**, plus **Moved In** and **Notes**. Only a first or last name is
    needed. They get no invoices and need no account, and nothing is added to your customer list.
  - **Contact Type** is a drop-down of your own choices (Tenant, Property manager, Owner, Spouse, Family member,
    Neighbor, Other to start). The owner changes the list under Settings → Lists & Fields → **Drop-down Lists** (or **Edit drop-down menus** in the layout editor);
    renaming a type renames it on every contact that has it.
  - **Form of Contact** is how they would rather be reached: a phone call, a text or an email. It needs the
    matching detail (a cell phone for a text, an email address for an email).
  - **Receive service notifications for this property:** tick it and the contact hears about the service at this
    address, the same news the customer can get: when a visit here is **scheduled**, **moved to another day** or
    **sent back to the waiting list** (when the office ticks the box to tell customers, in Edit work orders or Rain
    day; the words are your day-change templates under Resources → Templates, with the contact's name), and the
    **notice after a chemical application** (once those are on under Chemical Tracking → Customer notices), plus the
    **reminder before a work order**, **On my way** and Crewdesk's **Service completed** message when those
    automations are on. It goes by their Form of Contact; with none picked, by email, else a text to their cell. Someone reached only by
    phone is not sent anything: they are listed for the office to call. The window says how they will be reached
    before you save.
    - It does not depend on what the customer chose. A landlord can want no notices while the tenant gets them.
    - They never get invoices, statements, estimates or bulk emails by themselves, nor any other automation.
    - **Agreed to texts** (a switch under each contact) records that they said yes to texts about the service. When
      texts about the service are held to people who agreed (Settings → Company Defaults → Customer Messages), a contact without
      it is emailed instead, if they have an email. **Text** opens their conversation, kept with the bill-to's texts.
    - A contact who replies **STOP** to a text gets no more texts until they reply START (or their cell phone
      number is changed), and their agreement ends. A new cell phone ends it too. Untick the box to stop everything.
    - The notify box on the waiting list and the dispatch board counts them ("2 property contacts"), and the
      Customer notices log shows who each notice went to.
  - **Change** edits a contact, **Moved out** keeps them in the property's history and stops their
    notifications (**Show history**, where **Bring back** puts them on it again), and **Delete** removes one
    added by mistake.
  - Contacts show on the property's **work orders** (under Where and who, with every phone number and their
    notes), so the office and the crew know who to call or knock for, and the **search box** finds the property
    by a contact's name, nickname, email or any of their phone numbers.
  - **Add a customer** puts an existing customer on the property as a resident, or as the new bill-to: the old
    bill-to's time ends the day before, their past invoices stay with them, and the property's history stays
    with the property. Use it for a landlord, an owner or anyone you invoice. **Moved out** ends a resident's
    time.
    - **The same person can be both.** An owner who lives in the house is its bill-to and its resident: click
      **Also lives here** under the bill-to (or use **Add a customer** and pick them as Resident). They show as one
      row with both badges, and their page lists the property once, as **Bill-to and resident**. **Doesn't live
      here** takes the resident part off and leaves them the bill-to.
    - **A new bill-to starts clean.** The property's own **Bill to email**, **Pays with** (its card or bank
      account), **Preferred payment** and **Card on File** switch (**Don't require one**) belonged to
      the old bill-to, so they're cleared when the bill-to changes: the property's invoices go to the new
      bill-to's email and are paid their way, and the new bill-to is asked for a card like anyone else. The box
      says so before you save, and names what will be cleared. Set them again in Property Info if the new
      bill-to needs them. **Automations turned off for the property** (its Automations card) are turned back on
      the same way, and the box names those too.
- **The Property Info box:** everything about the property in one box, each piece its own item, and the one place
  to change any of it (there's no separate Edit at the top of the page). It starts with the **Service Address** and
  the **Label** (an optional name, such as "Rental A" or "Clubhouse", shown under the address at the top of the
  page), then the **Property Type** (a drop-down list you keep: Residential, Commercial and HOA to start, under
  Settings → Lists & Fields → Drop-down Lists → **Property Types**; it also shows under the address and in the
  **Type** column of the customer's Properties list). The type is the property's own, not the customer's: a person
  can own a rent house or a commercial lot. A new property starts as Commercial when its bill-to is a business,
  HOA when it's an HOA, and Residential otherwise; change it here. It has the **Tags** and the **Sales Tax Rate** (blank: the
  customer's, else the company's; the rate in use shows with where it comes from, such as "8.25% (the customer's
  rate)", "None (the customer is tax exempt)" or "7% (your usual rate)"). **Pre Visit Notification** left on
  **Same as the customer** names the customer's choice, such as "Same as the customer (Text ahead)". Every item is
  a cell of the same size with its title above its value, so they sit side by side across the box; only an open
  **Pin Location** or **Measurement** and the **card on file** warning take a whole row. **Access Notes** and
  **Notes** are always the last two rows of the box, across its whole width, so however long they grow no other
  field moves. A long note shows its first four lines with **Show more** (it prints in full). These two stay at the
  bottom whatever order the layout editor gives the rest; they can still be hidden there. On a phone the box shows
  two cells a row.
  **Preferred
  payment** (blank: the same as the customer's), **Pays with** (the card or bank account this property pays with;
  blank: the customer's default) and **Bill to email** (where this property's invoices, receipts and billing notices
  go, say a property manager's office; blank: the customer's bill to email, else their email, shown in the box. It
  saves when you leave the box or press Enter) are here for properties that pay their own way.
  - **Its details are custom fields.** Map Code, Front Lawn ft, Back Lawn ft, Other ft, Total ft, Gate Code,
    Pets, Access Notes and Notes come with Crewdesk; your own property fields show right beside them. Rename
    any of them, change their order or add more in **Resources → Custom fields** (admins can also click **Add
    custom field** in the box). Crewdesk's own can't be deleted, because it uses them: the gate code, pets and
    access notes reach the crew's phone, the Map Code groups routes, and the sizes price services.
  - **Map Code:** typed by hand, or, once **automatic map codes** are on (see **Map Codes**), the code of the
    outline the property's pin is in. A code you type is kept and marked **(set by hand)**, with **Back to
    automatic** beside it. **No MC** means it has no code: none was typed and the pin is outside every
    outline, or there's no pin yet.
  - **Every detail saves by itself, as in Customer Info: there is no Edit and no Save.** Click a value (or the
    pencil beside it), type, then click away or press **Enter** (in Notes and Access Notes, **Ctrl+Enter**, since
    Enter starts a new line). **✓ Saved · Undo** shows under it; **Esc** leaves it as it was. The address is one
    change (street, city, state and ZIP open together and save when you leave them; change the street alone and
    only the street is saved), and a changed address gets a new map pin. Empty a box (the label, a gate code, a
    note) and leaving it clears it. Tags open as a list where each click is saved. An inactive property's details
    can't be changed.
  - **The sizes:** **Total ft** follows Front + Back + Other: change one of them and the total is saved with it,
    as long as the total was still their sum (or blank). Type your own total and it stays as you typed it (that
    is how you override it). Empty the total and the next size you change adds it up again.
  - **Pin Location:** the property on the aerial photo, with a pin where Crewdesk has it. Routes, drive times and
    the weather use that spot, so it's worth having it on the house or the driveway. Its cell shows a blue link:
    **View Pin Location** when the property has a pin, **Add Pin Location** when it hasn't. Either opens the map
    across the box (**Hide Pin Location** folds it back). **Add Pin Location** starts by finding the address on
    the map, for you to check the pin and **Save pin**; **Cancel** folds the map away again. Opened, it has:
    - **Update the pin on the map:** drag the pin, or click the map, to move it, then **Save pin** (Cancel
      leaves it where it was). **Find from the address** puts the pin back where the map services find the
      address.
    - **Look up a latitude, longitude:** type the two numbers (for example `35.2226, -97.4395`), or paste a
      Google Maps link, and click **Look up** (or press Enter). The pin goes exactly there for you to check,
      and nothing is saved until **Save pin**. In Google Maps you get the numbers by right-clicking a spot and
      clicking the numbers at the top of the menu.
    - **Latitude, longitude** under the map is where the pin is saved now; **Copy** copies it.
    - **Street map** / **Aerial photo** switches what's underneath (the aerial photo comes up first), and
      **Open in Google Maps** opens the spot there for directions or street view.
    - A property with no pin yet says so: **Put it on the map** finds its address, and if that can't be found
      you zoom in and click where it is, or look it up by latitude and longitude.

    Changing the property's other details never moves the pin.
  - **Measurement:** the property's saved Property Measure, shown as a picture (the aerial
    photo with the measured areas drawn on it). The picture is cropped to the measured area with a little room
    around it (about 8% of its longer side), so it shows the lawn, not the neighbours: it takes the area's
    own shape, so a long, narrow yard gets a tall, narrow picture and a wide one a short, wide picture (between
    160 and 440 pixels tall, and at least 240 wide). Its cell shows a blue link: **View Measurement** opens the
    picture across the box, and **Add Measurement** (a property with none yet) opens the list of saved drawings
    straight away (**Cancel** folds it back). Find the drawing (the ones for this address come up first) and
    click it. Its sizes go straight into Front Lawn ft, Back Lawn ft and Total ft, and anything
    measured that was marked neither front nor back goes into Other ft. You can still change any of them by hand
    afterwards; the box then says the sizes differ from the image and offers **Use the image's sizes** to put
    them back (use the same link after redrawing the property in Property Measure). **Change image** picks
    another, **Open in Property Measure** opens the drawing, and **Remove image** takes it off without touching
    the sizes. No drawing yet? **Measure this property** in the picker opens Property Measure **on this
    property**: its name and address are already filled in and the aerial photo is already on the house (at
    the property's pin, or found from the address), so you can start tracing. When you save, the drawing
    becomes this property's image and its sizes go onto the property; **Back to the property** returns you.
    Once a property has an image, the phone app shows it small to the right of the customer's info (on the stop
    and on the property's screen under Customers); tapping it opens it full size, with the property's sizes.
  - **Photos:** near the bottom of the page, every photo and short video from the property's work orders in one
    place, newest first (the newest 200). Each tile says which work order and day it's from and, when it has
    one, its label; buttons above show one kind at a time. Click one to see it full size, with its caption and a
    link to its work order. Photos are added on work orders, not here. A tech with a work order at the property
    sees the same photos in the phone app; a tech with none there can't. On New Dispatch, a stop's Work View
    shows the newest six under **Photos at This Property**, with a link to the rest.
  - **Opening and hiding:** the Pin Location and the Measurement start as cells each time the page opens, to
    leave room for the rest of the box. The link in the cell opens one across the box, under its title; **Hide**
    in the same place folds it back. A cancelled property with no pin or no measurement shows **None**.
  - **Tags**, the **Assigned truck** (see Trucks & Crews), the **Pre Visit Notification**, the **Chemical Notice** (how the customer hears
    after a chemical application: Email, Text, Printed or **No notice**; a new property starts on No notice until you
    pick a way), and **Card on File** (its **Don't require one** switch) are in the same box. Turning the switch on
    asks why, across the box; the reason then shows under the switch.
  - **In the layout editor** (Settings → Layout editor) every item in the box can be dragged to a new place or
    hidden, like the items in any other box.
- **Adding or editing a property** (the **Edit** button, or **Add a property** on a customer): the address, the
  sales tax rate, **Add image**, the same **Property details** fields and the tags.
- **Lead properties:** a property is **Active** (being serviced), a **Lead** (not serviced yet) or **Inactive**,
  like a customer.
  - **Who's a Lead:** a lead's properties are Leads, including any added later and the ones they had when this came
    in. A property with work booked there (a work order waiting, on site or on hold) stays Active.
  - **Becoming Active by itself:** when the lead becomes a customer (they accept an estimate, or you change their
    status), when an estimate for that property is accepted, or when work is booked there (a work order, a package,
    a recurring series, or a request from the customer portal), whoever the bill-to is.
  - **By hand:** on the property's page, **Make it a lead** beside the status (say an existing customer asks about a
    second address) or **Make active**. A property with work booked can't be made a Lead: cancel the work first.
  - **Back to a lead:** marking a customer a lead again makes their properties Leads, except those with work booked.
    Reactivating an inactive property brings it back as a Lead while its bill-to is still a lead.
  - Leads still get everything a property gets: estimates, texts and emails, the customer portal, Make inactive.
- **Inactive customers and properties:** **Make inactive** (the **power button** ⏻ at the top right of a
  customer's or a property's page) asks for a reason from the list, an effective date and a comment (required for some reasons, such as
  Other). Making a customer inactive also makes the properties they're the bill-to for inactive; properties
  where they're only a resident are left alone. Inactive records are hidden from everyday lists but kept with
  their history; **Reactivate** brings them back (reactivate each property from its own page). **Delete instead…**
  in the same box (admins only) removes a lead, a sample customer or a customer with no properties, and
  likewise a sample property or one nobody is on; it asks to be sure first, and what is deleted goes to the
  [Recycle Bin](#recycle-bin). **Delete…** at the top of a customer's or a property's page (the owner only, with [Deleting](#recycle-bin) turned on) is for
  one entered by mistake, such as a duplicate, even when it has history: the box lists what is deleted with it (a
  customer's own properties, work orders, estimates, packages, notes and files; a property's work orders, packages
  and contacts), what stays (texts, emails and calls stay in the inboxes; chemical application records stay in the
  log; a property shared with another customer stays), and it all goes to the Recycle Bin as one item, to be put
  back together. A customer or property with money on record (an invoice, payment, credit, prepayment or level
  billing agreement) can't be deleted: make it inactive instead. Crewdesk says
  **Inactive** everywhere a record is no longer in use: customers, properties, services, packages, chemical
  products and vehicles or equipment.
  - **What ends with them.** Before you confirm, the box lists what making them inactive will end, and the same
    list is kept in their **Made Inactive** history afterwards:
    - **Scheduled work orders** dated after the effective date are cancelled, so they leave the schedule and
      Dispatch. **Work orders on the waiting list** (no date yet) are cancelled too. None of them is deleted:
      each is kept, marked **Cancelled**, with its prices, notes and photos (see **Cancelled work orders and
      Bring back** below).
    - Open work orders that are **kept**: ones already started, ones dated on or before the effective date, and
      ones on an invoice. The box says how many, so you can decide about each.
    - Their **packages** are cancelled with the same reason, **repeating work orders** stop making more, and a
      **level billing plan** is cancelled (no more invoices; it goes to settle up).
    - **Autopay is turned off.** Their preferred payment goes back to card on file (or ACH on file), with a line on
      their Autopay record saying why. Their cards stay on file.
    - **Money on their account is never refunded automatically.** Prepaid money and credits stay where they are
      and the customer is listed under **Billing → Payments → Needs attention** (below) for you to decide.
    - They get the red **Cancelled** tag (made the first time it's needed; archive it under Settings → Lists &
      Fields → Tags if you don't want it used). **Reactivate** takes the tag off.
  - Making one **property** inactive does the same for that property only: its work orders, packages and its own
    autopay. The customer and their other properties carry on.
  - **Cancelled work orders and Bring back.** The work that ends is kept so its prices and job notes are there
    if they sign up again.
    - A cancelled work order keeps its line items, prices, notes, photos and crew. It loses its date (the day
      it had is remembered and shown), so it is off the waiting list, the calendar, Dispatch, route sheets, the
      phone app, the customer's portal and every count, and it can never be invoiced. Nothing can be done to it
      (edit, Arrived, Completed, Skip) until it's brought back. It can still be deleted (to the
      [Recycle Bin](#recycle-bin)).
    - **Where to see them:** the **Cancelled** tab of the **Work Orders** box on the customer's page and on the
      property's page, and **Show → Cancelled** on the Work orders page. A cancelled work order's own page says why it was cancelled, from when, by whom and the day it had.
    - **Reactivate** (the green **power button** on an inactive customer or property, then **Reactivate** in the
      box it opens) shows a **Bring back** list when there is anything to offer: the
      cancelled packages, repeating work orders and one-off work orders, each with its notes, its lines and what
      it comes to. Nothing is ticked to begin with (**Select all** ticks everything). Tick what should come back,
      then **Reactivate and bring back**; **Reactivate only** brings nothing back, and what's left stays on the
      Cancelled list to bring back later. With nothing cancelled to offer, Reactivate works at once as before.
    - **Prices:** each thing comes back at **the price it had** (a package's temporary price for the season
      included; choosing today's price ends it). When today's price for the same service and
      lawn is different, both are shown ("was $45.00, now $48.00") and, once it's ticked, you choose **Keep the
      old price** or **Use today's price**. A line with no service on it (a trip charge, a typed-in line) keeps
      its price either way.
    - **A package** restarts with the rounds still to come: each goes back on the waiting list in its window,
      the very same work orders it had, notes included. A round whose months have passed stays cancelled. With
      today's price, only the rounds still to come change. If the property has a **new bill-to customer**, or
      the season is over and the package has been renewed since, it starts as a new package for whoever pays for
      the property now (same rounds, quantities, crew, notes and renewal choice; the notes on the old rounds'
      work orders are copied over) and the cancelled one stays as history. It can't come back while the package
      itself is inactive or deleted, while the property is already on that package for the same season, or when
      its season is over and the package hasn't been renewed yet: the list says which.
    - **A one-off work order** goes back on the waiting list with everything it had. The day it was scheduled
      for isn't kept: pick a new one from the waiting list. If its customer is still inactive and the property
      has a new bill-to customer, it comes back for them.
    - **A repeating work order** carries on: the work orders whose days are still ahead go back on those days,
      and it makes more again. If every day it had has gone by, it starts again from today, the way it repeats.
      One that was paused stays paused until you resume it.
    - An **inactive property** is made active again when something at it is brought back.
    - **Later on:** bring back from the Cancelled tab or **Show cancelled** at any time, from **Bring back…** on
      a cancelled work order's page, or from **Bring back…** on a cancelled package (under *Show past seasons and
      cancelled packages*). A customer has to be active before their work can come back.
    - **Pausing** a package is different: its waiting rounds are put **On hold** and **Resume** puts the same
      work orders back (see **Pausing a package** under Packages).
      Work orders cancelled before December 2026 were deleted at the time, so they aren't on these lists; a
      package cancelled back then can still be brought back, with new work orders made for its rounds.
  - Nothing is sent to the customer when they're made inactive.
- **Tags** (Settings → Lists & Fields → Tags, admins): add tags with a name, color and description, **Archive** ones no
  longer used (they stay where they are but can't be added), or **Merge** one tag into another. Every tag added
  or removed is recorded with who did it and when.
- **Reasons for going inactive** (Settings → Lists & Fields → Drop-down Lists, admins): add, rename, reorder (drag one by its handle, the six dots), mark as the customer's or
  your decision, require a comment, or make a reason inactive so it's no longer offered.
- **Sample customers** (admins, Settings → Company Info → **Tools**): **Load sample customers** adds 10 made-up accounts
  plus 2 tenants, tagged Sample, covering the tricky cases (paper invoices, a landlord with tenants, a property
  manager, a PO-number account, an HOA, two properties, a prepay customer and a lead outside the service area).
  Their emails use example.com, so nothing reaches a real person. **Remove sample customers** deletes them all.
- **Deleting:** admins can delete leads, sample customers and customers or properties with no history; anyone
  else is made inactive instead, so the history is kept.

### Map Codes

**Resources → Map Codes** (also in Settings → Lists & Fields) is where your service area is drawn. Each area is an
**outline** on the map with a **code** (801), an optional **name** (Central Norman) and a **colour**. A
property's **Map Code** is the code of the outline its map pin is inside. Customers & billing managers can look;
only **admins and owners** draw, turn automatic map codes on, or run the pin catch-up.

- **The map** shows every outline shaded in its colour with its code on it, and every property with a pin as a
  **dot** in the colour of the Map Code on it (grey: no code). Point at a dot for its address and code.
  **Aerial photo / Street map** switches what's underneath; **Show everything** zooms out to all of it.
- **Drawing one:** **New map code**, type the code (and a name, and pick a colour), then click the map to place
  each corner. Finish by clicking the first corner again, double-clicking, or pressing **Enter**
  (**Backspace** takes off the last corner, **Esc** stops). **Save** keeps it.
  - Under the list, **Codes typed on properties with no outline yet** lists the codes your properties already
    carry. Click one and Crewdesk starts that map code and goes to its properties, so you can draw around them.
- **Outlines never overlap.** Draw right over a neighbour's edge: when you save, the new outline is **trimmed to
  the neighbour's edge**, with no gap and no overlap, and Crewdesk says which neighbour it was trimmed against.
  The neighbour keeps its ground, so to move a border, shrink one outline first, then stretch the other over
  the space. An outline drawn wholly inside another is refused.
- **Changing one:** click it (on the map or in the list). Every corner has a **square** to drag; the **round
  dot** between two corners drags out a new corner; **double-click** a corner to remove it. **Draw another
  piece** adds a separate area under the same code. **Cut a hole** takes a pocket you don't serve out of the
  outline (draw it inside). Each piece and hole has **Remove**. **Delete** removes the map code (it goes to the
  [Recycle Bin](#recycle-bin) with its outline).
- **Trip charges** (on or off for the whole company; they start **off**): the **Trip charges** box on the Map
  Codes page says which, and admins and owners **Turn on** or **Turn off**. Off, no trip charge goes on any new
  work order or package round, and each map code keeps its amount (shown as "trip (off)" in the list) for when
  they're turned back on. Work orders already made keep whatever lines they have, either way.
- **Trip charge per work order:** an amount (leave it blank for none) that, while trip charges are on, is added to
  every work order for a property in that map code, as its own **Trip charge** line. On a new work order the line is put in as soon as
  the property is picked, with a note saying which map code it's from; change its amount or remove the line like
  any other. Each round of a package put on a property there gets it too (the package form shows what the trip
  charges come to). The line goes onto the invoice with the rest. The list of map codes shows each one's charge.
  Work orders that already exist aren't changed.
- **Automatic map codes** is **off** to start, so nothing on your properties changes while you draw: they keep
  the codes typed on them. When the outlines are ready, **Turn on…** shows exactly what will change (how many
  properties move from which code to which, how many are outside every outline and so are left as they are,
  and the full list, which you can **download**), and only then applies it. Turning it on **replaces the code
  typed on a property that is inside an outline** with that outline's code. **A property outside every outline
  keeps the code it has**: automatic map codes give a code to a property inside an outline and never take one
  away. From then on:
  - **A new property** gets its code as it's added: Crewdesk looks its address up, sets its pin, and gives it
    the code of the outline the pin is in.
  - **Moving a property's pin** (Pin Location on its page), or changing its address to somewhere
    else, re-checks its code. Correcting an address's spelling leaves a hand-placed pin where it is.
  - **Redrawing or deleting an outline** shows the properties whose code would change before it's saved. A
    property left outside every outline (the outline shrank, was deleted, or its pin moved out) keeps the code
    it had; draw an outline over it later and it takes that outline's code.
  - **A code typed by hand** is left alone and marked **(set by hand)**. **Back to automatic**, next to it on
    the property, hands it back to the outlines; so does emptying the field.
  - **Turn off** stops all of that; the codes on properties stay as they are.
- **The areas on other maps:** the waiting list's map, the dispatch board's and New Dispatch's can shade the map
  code areas under their pins, each with a **Map Codes** switch (see those sections).
- **Picking a code:** the Map Code filter on the waiting list and dispatch board lists the codes to tick (and **No
  Map Code**); on the Properties list and Chemical Tracking the codes are offered as you type.
- **Needs attention** lists what the outlines can't place:
  - **Outside every outline:** properties whose pin is in no outline. They keep the code they have. One with no
    code shows **No MC** on its page and on the customer's list of properties, and adding one says so straight
    away. Stretch an outline over them, type a code by hand, or leave them as they are.
  - **No pin on the map:** a property with no pin can't be placed, so it keeps the code it has. **Find pins**
    looks every such address up (quick in the counties you work in, a few seconds each elsewhere; **Stop**
    pauses it). One that can't be found says **address not found**: open the property and set its pin under
    **Pin Location** (**Add Pin Location**).

### Billing: Price List and Invoices

Operations → **Billing** has **Invoices**, and **Resources → Products & services** is the price list (managers in Customers &
billing; admins change prices).

- **Price list:** each service is priced one of two ways: a **flat price**, or a **Rate Matrix** (priced per
  1,000 sq ft with volume discount; see below). Each service posts to
  an income account (4000 Lawn Treatment Programs, 4100 Pest Control, 4200 One-Time Lawn Services, 4950 Other
  Income). Drag a service by its handle (the six dots at the left) to set the order; **Inactive** services stay on past invoices but aren't offered for new ones.
  The list's **Priced** column says which way a service uses; hover over it for what that means and the prices themselves.
- **Products:** under the services, the **Products** section lists what you sell by the unit, chemical or not: a bag
  of mulch or seed, bait stations, a pound of fertilizer. **Add product** asks for the name, the **price per unit**
  and the **unit** (bag, lb, each…), the invoice description, income account (4950 Other Income to start with) and
  whether it's taxable. Tick **Chemical application** for one that's applied (ant bait spread on a lawn, say): its
  work orders then keep chemical records like a chemical service, with the Chemical Tracking product it is, its
  treated area and its size. Products go on work orders, estimates, estimate templates and invoices from the same
  picker as services, listed under **Products** with their unit ("Mulch (per bag)"); the quantity is how many. They
  aren't package rounds. (Chemical Tracking → Products is a different list: the chemicals you apply, for records and
  costs.)
- **Names:** two services (or products) can't have the same name, whatever the capitals or spacing. If the name is taken by an
  inactive service, turn that one back on instead. Two that already shared a name show a **same name** badge: rename
  one, or remove the extra. **Delete** (in the service's form) only shows for a service nothing uses yet; one on work
  orders, estimates, invoices or packages is marked **Inactive** instead.
- **Which way to price:** under the **Priced** box the form says in a sentence what the chosen way does (and hovering
  over the box or a choice shows its short definition).
  - **Flat price:** one price for every lawn, whatever its size.
  - **Rate Matrix** (priced per 1,000 sq ft with volume discount): a minimum, then rates that change at the sizes you set (below).
    For one rate at every size, enter a single tier.
  - **Per 1,000 sq ft** (one rate) and **By lawn size** (a fixed price for each size range) are no longer
    offered in the Priced box. A service already priced one of those ways keeps it and prices lawns as before:
    its Priced box still shows its own way, marked "(no longer offered)", until you pick another.
- **Invoice description:** what customers read on the invoice or estimate line for the service, such as
  "Granular fertilizer with pre-emergent and broadleaf weed control" for a service you call "Round 1". When it is
  empty the service's name is used. Work orders always show the name, since that is what your crew knows it by;
  when a work order is invoiced, a line still carrying the service's name is given the invoice description, and a
  line somebody reworded by hand keeps its words. **Notes for your team** show under the name on the price list
  and never reach customers.
- **Chemical application and its products:** tick **Chemical application** on a service that puts product down;
  it then keeps chemical application records (see Chemical Tracking). People who can open Chemical Tracking get a
  **Products applied** box right there: where it's applied (Turf to start), the products with the rate each goes
  down at, and any mixes, each with optional from/until dates. It is the same list as Chemical Tracking →
  Services, so change it in either place. Those products set the service's material cost and what the tech sees
  filled in when completing the work order.
- **Chemical treated area:** every service says what its lines treat: **Lawn** (to start with), **Trees &
  Shrubs** or **Bare Ground**. Set it on the service form. Every line for a service added to a property (on a work
  order, a recurring work order, an estimate, or a package's round when you put the package on a property) has a
  **Chemical treated area** drop-down under its description, starting on the service's; change it there for one
  customer. Changing a service's treated area also changes its lines on work orders not yet done (a line someone
  set by hand keeps theirs). It ties into Chemical Tracking: a completed work order makes **one chemical record
  per treated area**, each with its own site, area treated, tank mix and products (a lawn round and a shrub spray
  on one visit make a Lawn record and a Trees & Shrubs record). The record's **site** is what the tech typed for
  that area, else the service's site wording (Chemical Tracking → Services) when the line treats what the service
  usually does, else the area's name ("Trees & Shrubs"). The records log has a **Treated area** filter, and the CSV
  and PDF exports show it. The customer still gets one notice per visit, listing everything applied.
- **Copy:** each service has a **Copy** button. It opens a new service with everything the other one has
  (pricing, tiers, time estimate, invoice description, taxable and chemical ticks, products and mixes) under the
  name "… (copy)". Change what differs, rename it and save; the original is not touched.
- **Priced from (which property field a service's size comes from):** every service says which of the
  property's number fields its price is worked out from. **Priced from** on the service form lists them: **Total
  ft** (the usual one), **Front Lawn ft**, **Back Lawn ft**, **Other ft**, and any number field you have added
  to properties in Resources → Custom fields (a side yard, a bed area, a count of trees). Add the field there
  first, fill it in on each property, then pick it on the service.
  - **One customer wants it differently** (flea & tick only in the back yard where the dog is): every line for
    a service, on a work order, an estimate or an invoice, has a box under its description showing the field it
    is priced from and that property's number. Pick another field there, or **A size you type**.
  - Changing it re-prices the line straight away and adds a note to the line's wording, such as "Flea & tick
    (back yard only)", "(side yard only)" or "(3,000 sq ft only)", so the crew sees it on the work order and the
    customer on the estimate and invoice. A line you have reworded yourself keeps your words. (Lines saved when
    the note said "back lawn only" are still recognised as untouched.)
  - **On estimates the customer is always told.** A line priced from the back yard or the front yard shows
    "(back yard only)" or "(front yard only)" after its name on the estimate's page, its PDF and the prices in
    an estimate text, even when its wording doesn't say so: lines from an estimate template, the website's
    instant estimate or a prepay offer, and any service set to **Back Lawn ft** or **Front Lawn ft**. It never
    shows the square feet, and isn't added twice when the wording already says it.
  - Everything worked out from the size follows the line: the **time estimate** on the waiting list, the
    product amounts on the **load sheet**, the amounts the tech sees filled in when completing a chemical work
    order, the **material cost**, and the **area treated** on the chemical record. A whole-lawn round with a
    back-yard-only add-on on the same work order still records the whole lawn as the area treated.
  - A property with nothing in the field has no size for that line: the box says "not on file" and the line
    isn't priced until you fill the field in on the property or type a size.
- **Rate chart:** for Rate Matrix pricing the form shows a **Rate chart** with every size the
  service prices (every 500 sq ft, or every step), up to
  the **Price by hand above** size or about an acre. Click its heading to fold it away or bring it back; the
  heading still shows how many sizes it covers and the lowest and highest price, and Crewdesk remembers which way
  you left it.
- **Rate Matrix** (priced per 1,000 sq ft with volume discount): a minimum charge for small lawns, then a rate per 1,000 sq ft that
  steps down as lawns get bigger. It works like tax brackets: **each rate is charged only on the square feet inside
  its own tier**, never on the whole lawn. That is why a bigger lawn can never cost less than a smaller one.
  - **Setting it up:** enter the **Minimum charge**. On the first row, **Minimum covers up to** is the largest lawn
    that pays just the minimum, and **Then per 1,000 sq ft** is the rate for the square feet above that. Each
    further row is **Next tier from** (the size where a lower rate starts) and its rate. A rate applies from its
    own row's size up to the next row's size; the last row's rate goes on for ever. A later rate is usually lower
    (that is the discount), but it can be higher if that is how you price: the form points it out so a typing
    slip doesn't go unnoticed, and a bigger lawn still never costs less.
  - **An example:** minimum $45 covering up to 3,000 sq ft; then $10 per 1,000; from 6,000 sq ft $8; from 10,000
    sq ft $6. An 8,000 sq ft lawn pays $45, plus 3,000 sq ft at $10 ($30, the part from 3,000 to 6,000), plus 2,000
    sq ft at $8 ($16, the part from 6,000 to 8,000) = **$91**. It is not 8 × $8.
  - **Price in steps of:** a new service leaves this empty, so **every lawn is priced at its exact size** and the
    table matches a sum done by hand. Enter a step (say 500 sq ft) to group lawns into steps above the minimum
    (3,001–3,500, 3,501–4,000 and so on), where every lawn in a step pays the same price. **Price each step at**
    says which size in the step sets that price: its middle (fairest), its smallest or its largest. At the
    middle, a 4,000 sq ft lawn is priced as 3,750 sq ft, so the example above gives $52.50 at 4,000 sq ft, not
    $55. At its **largest size**, every lawn in the step pays what the top of the step would, and round sizes
    match the hand sum again.
  - **Round prices to** rounds the result (to $0.50 on a new service). **Price by hand above** stops Crewdesk
    pricing very large lawns on its own: above that size the price has to be typed in.
  - **The rate chart under the form** shows the price at every size as you type, with one lawn worked
    through step by step above it. **Priced as** (shown when steps are on) is the size each price was worked out
    at. **Average per 1,000** is the price divided by the lawn's size; it is
    higher than the tier's own rate because the minimum is spread across the lawn.
- **Customer-measured price** (in a size-priced service's form): the price the website's instant estimate quotes
  for a lawn the **customer shaded themselves**, until the office verifies the measurement. Choose one of three:
  - **Same as regular** (what every service starts on): the instant estimate quotes the regular price.
  - **Regular, plus or minus a percent:** type 8 for 8% more or -5 for 5% less. It is worked out from the regular
    price and rounded the way the service rounds, so it follows the regular price whenever you change it.
  - **Its own rate matrix:** a second minimum, tiers, steps, rounding and **Price by hand above**, filled in like
    the regular one. It starts as a copy of the regular matrix. It is kept separate, so when your prices change,
    change both.
  - The table under the choice shows the regular and customer-measured price at 5,000, 10,000, 15,000 and 20,000
    sq ft as you type. The Price List shows "Customer-measured: Regular +8%" or "Its own rate matrix" under the
    service's pricing when it isn't the same as regular. A flat price is the same either way.
  - **Once a customer accepts, the price is theirs:** neither price changes an accepted price. Price increases
    after that are made the usual way, with **Change prices** on the Packages list or **Edit prices** on one
    property.
  - **Customer-measured prices…** (the button at the top of the Services list) sets every size-priced service at
    once: **Same as regular**, or **Regular, plus or minus** a percent, then **Apply to all**. A service with its
    own rate matrix keeps it unless you tick **Also services with their own customer-measured rate matrix**
    (the matrix itself is still kept on the service, ready if you choose it again). Flat prices and products
    aren't touched. It says how many services it changed.
- **Packages** (under the price list): season programs, like Service Autopilot's master packages. A package is a
  list of **rounds** (Early Spring, Spring, …). Each round is a service from the price list with the **window** it's
  done in (start and end dates), the **minimum days** since the property's last service, and optionally budgeted
  hours, a rate and notes for the crew. Leave a round's rate blank to price it for each property's lawn from the
  price list: the blank box says how the service is priced (**Rate Matrix** or **Flat price**; hover over it for
  what that means). The **↓** next to a value copies it to every round below; **Add round** starts from the round above.
  Drag a round by its handle (the dots on the left) to change the order, then **Save package**.
  - The list shows each package's rounds, the season it covers, its **renewal date** and how many properties are on
    it, under **Active**, **Inactive** and **All**. **Copy** starts a new package with the same rounds. **Change
    prices** raises or lowers what every property on it pays, in one step (see *Changing prices for everyone on a
    package* below). Admins add
    and change packages; everyone in Customers & billing sees them.
  - **Putting a package on a property:** on the property's page, **Add work order** in the **Work orders** box,
    then **Package Work Order** (from anywhere else, **New work order → Package Work Order** and pick the customer
    and property). Pick the package, what
    happens **when the season ends** (Auto renew, Call to renew, Do not renew) and the crew. Every round is listed with its window and a rate already filled in for that lawn: untick a round
    the property doesn't get, change a quantity, rate or hours, and **use** puts the price-list rate back. A round
    whose window is already over shows **Missed** and is left out unless you tick **Schedule anyway** (it then goes
    out with no window, due now). Saving makes one **waiting-list work order per round**, eligible from the round's
    start date and due by its end, for the property's bill-to customer.
  - The property's **Work orders** box (the same box as on the customer's page, with the same tabs) then shows the
    package as a card, at the top of **All** and on the **Packages** tab, with a line such as *6 services: 3 to do ·
    2 done · skipped here (Grub Control) · 2 notes for the tech*: click it to see each service and its work order.
    (The customer's page shows the packages on all their properties the same way.) **Pause** puts the rounds still on the waiting list **On hold** until you **Resume** (see *Pausing a package* just below);
    **Cancel** takes them off too, and keeps them marked Cancelled with their prices and notes, so **Bring back…**
    on the cancelled package can start it again with the rounds still to come (see *Cancelled work orders and
    Bring back* under Customers & Properties). Work orders that already have a date are left alone and a note says how
    many, so you can decide about each. **Cancel always asks why:** a reason from your list (Settings → Lists & Fields →
    Drop-down Lists), a date and a comment (required for some reasons). The reason shows on the
    cancelled package, and the customer and property stay active. **Edit package** opens a box with three tabs:
    **Services**, **Notes for the tech** and **Settings** (see *Edit package* just below).
  - **Edit package.** On the package's card (a property's page, or the customer's page).
    **One Save, at the foot of the box on every tab, saves the changes on all three tabs at once**: there is no
    need to go back to the tab a change was made on. What you change on one tab stays there while you look at
    another; a tab with changes that aren't saved yet shows a **●** on its name, and the foot of the box lists
    them (**Not saved yet: Services, Settings**). Press **Save** from whichever tab you are on, and the line
    above it says what was saved on each. If one tab still needs an answer (a scheduled service that asks whether
    to take it off the schedule, a note with no services ticked), nothing is saved yet: Crewdesk opens that tab
    and says what it needs; answer it and press Save again. Price changes typed in **Edit prices…** are saved by
    the same Save. **Close**, the **×**, **Esc** or a click outside the box without saving drops the changes.
    - **Services:** a tick box for each of the package's services at this property, with its dates, where it
      stands (its WO number: on the waiting list, scheduled, done…) and its price; the season's total at the bottom
      follows the tick boxes. **Untick a service to skip it at this property**, then press **Save** at the foot
      of the box (**Undo changes** puts the boxes back as they were):
      - Its work order comes off the waiting list and is kept as **Cancelled**, with its notes and prices. **Tick
        it again** (and Save) and the same work order goes back on the waiting list (on hold, while the package is
        paused). It isn't offered under Bring back: ticking it is how it comes back.
      - **Skipping is for:** **This season and renewals (until ticked again)**: renewals leave it off too. Or
        **This season only**: it's back when the package renews. A skipped service says which, with a link to
        switch it (**Back at renewal (this season only)** / **Keep it off at renewals too**).
      - **One that's on the schedule** asks first: **Take it off** (it comes off the day and is kept as Cancelled),
        or **Leave it on, and skip it from next season** (this one is done as planned; the renewal leaves it out;
        **Keep it next season too** undoes that).
      - **Done, started and invoiced** services can't be skipped (their box is greyed). Skipping every service
        isn't allowed: pause or cancel the package instead.
      - Ticking one whose months have already gone by turns it back on without a work order (add one by hand if
        it's still wanted). A package billed by **level billing** says so: its monthly amount isn't changed by
        this, so change the agreement if it should be.
      - A paused package's services can be ticked and unticked too; a next season's package (accepted ahead)
        just changes what starts when it's renewed.
    - **Notes for the tech:** the package's own notes at this property, each with what it's for, its dates (or
      **Ongoing**), who has read it (and on which work order) and who added it, with **Edit** and **Remove**.
      **Add a note**: the words, **For** **Every service in the package (Master note)** or **Only these
      services** (tick them), and **When**: **Ongoing**, or **From** a day **to** a day (either can be left blank).
      **Add note** (or **Save note**) on the note saves just that note; the box's **Save** saves it too, with
      whatever else is waiting.
      A note pops up when the tech taps Arrived on the work orders it's for, while its dates allow, and goes
      along with the package when it renews. (Notes for one work order only are added on that work order.)
    - **Settings:** the crew (also on its waiting work orders, and the ones on hold), **When the season ends**,
      the yard, and notes for the office (saved by the box's **Save**). **Edit prices…** changes what the property pays for its
      services: for good, from next season, or for this season only, and the yard (see *Changing a property's
      package prices* below). **Bill with Level Billing** (or the agreement it's on) is here too.
    - **Close** with the **Close** button, the **×**, **Esc**, or a click outside the box.
  - **Pausing a package.** **Pause** keeps every round that's still on the waiting list as the work order it is,
    with its notes, its prices (a price you changed by hand included), its photos and its WO number. Each is
    marked **On hold** and leaves the waiting list, the dispatch boards and the crew's phones, and it can't be
    scheduled, edited, completed or invoiced until it's back. Nothing is deleted and nothing is sent to the
    customer.
    - **Resume** puts the same work orders back on the waiting list, each in its round's months, in the place
      in the waiting order it had before. The message says how many went back.
    - **A round whose months went by while the package was paused** stays on hold: Resume doesn't put a round
      that's already missed on the list by itself. Open that work order and click **Put on the waiting list** to
      do it late (it waits with no window, due now), or delete it if it isn't going to be done.
      A round you were already doing late when you paused (on the list with no window) goes straight back.
    - **Changing the package meanwhile** (Resources → Packages): a round's new months, name, crew notes or hours
      reach the work orders on hold as well as the ones on the waiting list. Their prices stay as they are.
    - **Where to see them:** the package's rounds on the property's page say **On hold** with a link to each
      work order, and **Show → On hold** on the Work orders page lists every one (managers). **Show → All**
      leaves them out, and so does the customer's portal.
    - **Cancelling a paused package** (or making its customer or property inactive) turns the ones on hold into
      Cancelled, so **Bring back…** can still start it again with the same work orders.
    - A work order on hold can be deleted. Resume then makes a new work order for that round at this season's
      price for it on the property's package.
    - **Edit prices** works on a paused package too: the work orders on hold take the new price.
    - Rounds that already had a date, were started, done or invoiced are left as they are when you pause, as
      before; the note after pausing says how many still have a date.
    - Packages paused before December 6, 2026 had their waiting rounds deleted at the time. Resume makes new
      work orders for those at the saved prices, as it always did.
  - **Front yard only on a property's package.** A package started from a front-yard-only estimate keeps it round
    by round: the package shows a **Front yard only** badge, and its work orders are for the front yard (priced as
    quoted, with the product amounts and time worked out from Front Lawn ft, and "(front yard only)" in their
    wording). It stays front yard only when the package renews, in a prepay offer's renewal, and when a cancelled
    package is brought back. A round for one part already (flea & tick on the back) keeps its own.
    - **Changing it later** (front yard only to the entire lawn, or back): **Edit prices** on the package has a
      **Yard** choice at the top. Pick the new yard and the price list's prices for it are filled into the boxes
      (change them if you like; how long the change lasts works as below). Saving changes the yard from now on: the
      work orders still to come (waiting, on hold or scheduled, not done or invoiced) and every renewal. Work already
      done stays as it was. You can change the yard without changing the prices: leave the boxes as they were.
    - Front yard only needs the property's **Front Lawn ft** (and back yard only its **Back Lawn ft**): measure the
      property or fill it in first, or Crewdesk says so.
  - **Changing a property's package prices.** **Edit package → Settings → Edit prices…** on the package's card (on
    the property's page, or the customer's page; managers in Customers & billing) lists every round the property gets with a price
    box. First choose how long the change lasts:
    - **Permanent:** the regular price from now on. This season's rounds still to come take it on their work
      orders, and every renewal starts from it. Use it for a price increase that starts now.
    - **From next season:** what the package renews at. This season's rounds and their work orders stay exactly
      as they are; the new price starts when the package is renewed. Use it for next year's increase.
    - **Temporary:** this season only. The rounds still to come take it, and when the package renews it goes back
      to the regular price. Use it for a one-season discount or a make-good.
    - **Change every round by … %** and **Apply** fills in every box at once (a minus lowers them: `-10` is 10%
      off); you can still change any box after. Or type a price into just the rounds you mean. Only the rounds whose
      price you changed are touched.
    - The line under the boxes shows what's **still to come this season** and what the package **renews at**,
      before and after, so you can check it before saving. The button says how many prices will change and for how
      long.
    - **Which rounds take it now:** every round whose work order hasn't been started or invoiced: on the waiting
      list, on hold, already scheduled for a day, or not made yet. The work order's own line for the round takes
      the new price and its total is worked out again; a line you added by hand, and a trip charge, stay as they
      are. A price you'd changed by hand on that round's work order is replaced, since you're setting the round's
      price now. Work orders for rounds you didn't change are left alone.
    - **A round already started, done or invoiced** keeps what it was charged this season. A temporary price
      can't change it (its box is greyed). A permanent change sets what that round **renews at**, and this
      season's amount stays as charged. (**From next season** touches no work order at all.)
    - The rounds list then shows both when they differ: *$40.00 this season (regular $45.00)*.
    - **Ending a temporary price early:** Edit prices → **Temporary** → **Back to the regular prices** → save. A
      permanent change to a round also replaces a temporary price on it.
    - **Price changes so far** at the bottom of the box keeps every change: the date, who made it, the round, and
      the price before and after. One made for everyone on the package at once (see the next passage) says
      *with everyone on the package*.
    - **Nothing is sent to the customer**, and invoices already made aren't changed. A prepayment already taken
      stays as it was paid. A package billed by **level billing** keeps its monthly amount (the box says so):
      use **Edit or Extend** on the agreement's page if the monthly amount should change.
    - Not offered on a package that's cancelled (bring it back first), whose season is over (renew it first), or
      that **starts at renewal** (its prices are the ones the customer accepted; change them once it's running).
    - To change the price new sign-ups are quoted, change the service's price or rate matrix in the price list,
      or the round's rate on the package: that leaves properties already on the package alone. To change what
      the properties already on it pay, all at once, see the next passage.
  - **Changing prices for everyone on a package.** Resources → Packages → **Change prices** on the package's row
    (admins) makes one price change across every property on it: the yearly increase in one step. Nothing changes until you've seen the list and clicked the last button.
    1. **When it starts:**
       - **From next season** (chosen to start with): what each property renews at. This season's rounds and
         work orders stay as they are.
       - **From now on:** this season's rounds still to come take it on their work orders, and so does every
         renewal.
       - **This season only:** the rounds still to come take it; at renewal each goes back to its regular price.
    2. **How much:** **Raise** or **Lower** every round by a percentage, or by a dollar amount a round. It's
       worked from each property's own regular price for the round, so a property that pays more or less than the
       others keeps its difference. (A this-season-only change is the regular price less the amount, so making
       one twice doesn't stack.)
    3. **Rounded to** the cent, the nearest 25¢, the nearest 50¢ or the nearest dollar.
    4. **Rounds:** untick any round the change shouldn't touch.
    5. **Show who changes** lists every property with what it pays for this season's rounds still to come and
       what it renews at, before → after, and the totals. Hover a row for each round's price. Untick any property
       to leave it out. Badges mark the ones to think about: **Paused** (its rounds on hold take the price, and go
       back on the waiting list when it's resumed), **To call** (its season is over and it's waiting on a call
       about renewing, so only what it renews at changes), **Level billing** (the amount billed each month
       doesn't change: use **Edit or Extend** on the agreement for that) and **Prepaid** (a prepayment for this
       package still has money on it; what was prepaid isn't changed or refunded).
    6. Under the list, **properties not changed** says which were left out and why: a package that starts at
       renewal keeps the prices the customer accepted; a round priced at $0.00 is left alone; a round already
       started, done or invoiced keeps what it was charged this season (a change from now on still sets what it
       renews at).
    7. **Change prices for N properties** asks you to confirm, then changes them all together: every one, or
       none if something goes wrong. The message says how many properties, rounds and work orders changed.
    - **Telling the customers is your choice.** The box **Tell the customers about it** is unticked to start
      with, and while it's unticked nothing is sent to anyone. Tick it and:
      - Each customer gets **one notice**, however many of their properties changed, listing each property with
        its old and new price. It goes by their **preferred contact** (Customer Info), the way other messages do:
        by email to the bill-to email, by text to the mobile number, or both.
      - You can change the **email subject**, the **message above the prices**, the **message below the prices**
        and the **text message**. The tags shown under the boxes fill in the customer's first name, the package,
        when the price starts, and your company's name and phone. **Show a sample** shows the email and the
        text as the first customer would get them.
      - The line above the boxes counts how many go by email and how many by text, and how many **can't be
        reached**: customers who prefer a phone call, who unsubscribed from emails or replied STOP to texts, or
        who have no email or mobile number. The **Told by** column says which, row by row. Nothing is sent to
        them.
      - **Texts go out between 9 AM and 6 PM.** A change made later holds the texts until the morning; emails
        go straight away.
      - The email carries the usual unsubscribe link and is kept with the customer's emails as **Price change:
        the package's name**: on the **Email** page under **Invoices, estimates, receipts & notices sent**, and
        in that customer's conversation.
    - **Price changes so far**, at the bottom of the box, keeps every change made this way: the date, who made
      it, what it was, how many properties, rounds and work orders it changed, and for a change with a notice,
      how many were sent, how many texts are waiting for the morning, and **who wasn't sent anything and why**,
      so the office can call them.
    - Each property's own **Edit prices** box shows the change in its history too, and can still change that
      one property afterwards.
    - Invoices already made aren't changed, and neither is a prepayment already taken.
    - **Prepay offers:** an offer quotes the prices at the time it's made, and a customer who accepted one keeps
      the prices they accepted. So make next season's price change **before** you make and send that season's
      prepay offers.
  - **Changing a package later:** saving it updates this season's work orders still on the waiting list (no date
    yet, not invoiced) to match each round's new dates, minimum days, name, service, crew notes and hours, with no
    separate step; the save says how many changed. Work orders already scheduled, done or invoiced are left alone,
    and so is anything changed by hand on a work order (its title, notes or hours, or a reworded line). Prices
    already on properties stay as they are (**Edit package → Settings → Edit prices…** on a property's package changes those). A new service brings its own forms. Changing the service's products or
    invoice description in the price list needs no save here: work orders use the service's current ones. A package with properties on
    it can't be deleted: make it **inactive** (it can't be added to more properties; the ones on it keep running).
  - **Renewing a package:** the same package carries on from year to year. **30 days before its renewal date**, the
    admins get a **Package renewals** notification (and another if the date passes before it's renewed), the package
    is marked **Due for renewal** with a yellow note at the top of the Packages list, and it's listed on **My Day**.
    Click **Renew** (on its row, the note or the notification):
    1. **Next season's dates:** each round's start and end, a year on to start with; change any you need to. Then
       the **Next renewal date** (a year on), when you'll be reminded again.
    2. **Who's on it this season:** how many are on **Auto renew** (renewed now), **Call to renew** and paused (put on
       a list to call) and **Do not renew** (end with the season).
    3. **Renew:** everyone on Auto renew is renewed at once with the **same rounds at their regular prices** (quantities,
       hours, crew, notes and treated areas too, and level billing if they have it). The **notes for the tech** on
       last season's package (Master and By service ones, such as "gate on the left, dog in the back yard") come
       along onto next season's, so the crew keeps seeing them; a note whose **Ends** day has passed stays behind.
       The same happens when you renew one from the list to call. A **temporary** price from
       Edit prices isn't carried over: the round goes back to its regular price. Each round goes on the waiting
       list in its new window. A round you added to the package since is included, priced for the lawn. If one can't
       be renewed (no bill-to customer, or a new round with no lawn size to price it), it goes on the list to call,
       with the reason.
    4. **To Call About Renewing:** the Call to renew and paused ones (with their phone numbers and what they paid
       last season). After calling, **Renew** puts them on next season at last season's rounds and their regular prices, or
       **Not renewing** takes them off the list (and sets them to Do not renew). The list stays on the package: its
       row shows **N to call about renewing** until it's done. Accepting a prepay offer, or putting the package on
       the property again by hand, also counts as renewing.
    - **Prepay offers can go out before or after renewing.** A customer who accepts one before the package is renewed
      is put on next season's package as **Starts at renewal**: their rounds and the prices they accepted are kept,
      but nothing goes on the waiting list, so this season's leftover work can be cleaned up on its own. When you
      renew, they start with the dates you pick (each round on the waiting list), whatever their renewal choice was,
      and they're not on the list to call. **Cancel** on it (on the property) if they change their mind.
    - This season's work orders aren't touched: any still to do stay on the waiting list. Last season's package shows
      on the property as **Season over** (under **Show past seasons**), with its own dates and what was done.
  - Packages from before rounds had dates are inactive and marked **needs dates**: give each round a service and a
    window, or delete them.
- **New invoice** (Billing → Invoices, the top bar's **+ New**, or **New invoice** on a customer's page): choose the
  customer and service address, then add lines. Picking a service fills in its price from the property's lawn size;
  you can change any description, quantity or price, or add a custom line. Each line has a **Service Date** (when
  the work was done). A new line starts on the invoice's date, or the line above's, and the date can be changed or
  left blank. Add a discount (amount or percent) and notes printed on the invoice. A PO number is required for customers marked as needing one. Leave the due date
  blank to use your usual terms.
- **Drafts and numbers:** an invoice is a draft until it's sent; it gets its number the first time it's sent, so
  drafts never use up numbers. Drafts can be deleted.
- **Send:** **Text** is the default: it starts ticked whenever the customer can get a text (a mobile number on file,
  texting connected in Settings → Integrations, and they haven't replied STOP), and texts them the pay link; you can
  type another number. **Email** sends the PDF to the invoice's **bill to email** (its property's, else the customer's,
  else their email), or another address you type, and to any contacts marked "copy on invoices" (replies go to the company email in Company Info); it starts ticked when a text
  can't go, when the customer is set to get both, or when contacts get copies. **Paper** adds it to the **To mail**
  list; it starts ticked when the customer is set to paper or nothing else can go. **Left on the door** shows when a
  door hanger bill was printed for its work orders with the route sheets (see Route sheets): ticked in place of Paper
  when that bill matches the invoice, it marks the invoice as delivered and nothing is mailed. Tick any mix. The text's wording
  is the invoice text in Resources → Templates (Crewdesk's own unless you pick another); if the text doesn't go, the
  invoice still counts as sent and the page says why. **Send again** re-sends a corrected or lost invoice.
- **Paper invoices:** Billing → Invoices → **To mail** lists what's waiting, in ZIP order. **Print selected (PDF)**
  makes one PDF with a cover sheet; each invoice is laid out for a #10 double-window envelope (your return address in
  the top window, the customer's billing address in the bottom one) with a tear-off stub to send back with a check.
  When online payments are connected, the stub also carries a **QR code**: the customer points their phone's camera
  at it and that invoice's own pay page opens, with no sign-in. The code works for 90 days from the day the invoice
  is printed (printing it again starts the 90 days again), and it only prints while there is something left to pay.
  After mailing, click **Mark mailed**. Reprints of mailed invoices say "Copy."
- **PDF:** the **PDF** button on an invoice opens it to print or save.
- **Payments (the Add Payment box):** **Billing → Payments → Add Payment**, or **Add payment** on a customer's or a
  property's account panel, or on an invoice (already filled in for them).
  - **Search** by customer, property address or invoice number, and pick one. The box shows their **preferred
    payment** and starts the **Payment method** on it: their card on file (the property's own card when it has
    one), else a **New card**, check, cash or other. Change it for this payment if they pay another way.
  - **Date**, **Amount** (it starts at what's owed), **Payment method**, **Check number** for a check, and a **Memo**.
  - A customer with several properties: **Apply to** all of them or only the ones ticked.
  - **Open invoices** are listed oldest first (the invoice it was opened from first) and the amount fills them in
    order; change any share. What's left over **stays on their account** and pays their next invoices when they're
    sent.
  - **Card or bank account on file:** charged right then through Stripe. **New card:** **Enter card** opens Stripe's
    form for the card they read to you; choose **Update the card on file** (make it their default, and with several
    properties, tick the properties that pay with it from now on) or **Use it this once** (charged, then removed).
    Paying invoices and leaving some over makes two charges on the card: one for the invoices, one for what's left.
  - **This is a prepayment:** see **Prepayments** below.
  - Part payments mark the invoice **Partly paid**; the rest marks it **Paid**. Card and bank payments show the card
    or bank (for example "Visa ·· 4242"), Stripe's fee, **clearing** while a bank payment is on its way, and anything
    refunded.
- **Billing → Payments:** every payment that's come in, one row each (a payment over several invoices, and what it
  left on the account, together), newest first, with a totals row. **Filters** at the top: search (customer,
  address, invoice #, check # or memo), invoice #, customer, address, from and to dates, payment method, status
  (paid, clearing, refunded, partly refunded, void) and type (paid invoices or prepayments). Click a row for what it
  paid: each invoice (with **Void** for cash, checks and other payments entered by mistake, which puts the amount back
  as owed, and **Refund**, right there) and any prepayment, with its actions (below). In the books, a voided cash,
  check or other payment dated this month comes out; one dated in an earlier month stays on its day as recorded and
  is reversed on the day you void it, with entries worded "Entered by mistake". Nothing is shown as a refund, in
  Crewdesk or to the customer, because no money was paid back. A payment made from a prepayment, a credit and a
  prepayment follow the same rule when they are voided (see Credits and Prepayments below).
  An invoice paid in full before it was mailed comes off the **To mail** list.
- **The Payments box** (on a customer's page: the **Payments** tab, and the **Payments & Credits** box under
  Customer details; on a property's page: the **Payments** box): everything that customer, or that property, has
  paid, newest first, with every refund made from the one place.
  - **What's listed:** one row for each payment (a payment over several invoices is one row) and each prepayment:
    the date, what it paid (the invoice numbers, or the prepayment's PP number and what it's for), how (cash, a
    check and its number, the card or bank account), the amount, anything refunded, what's still left on the
    account from it, and its status. A customer with more than one property also sees which property each was for.
    A property's box lists the payments on **its** invoices and the prepayments made **for it** (one for several
    properties shows on each); what its bill-to paid for other properties, and prepayments that aren't for one
    property, are on the customer's page.
  - **Refund** (admins in Customers & billing) is on every row that has money that could go back. It opens the
    row and, when there's one thing to refund, the form for it:
    - **A card or bank payment** goes back through Stripe: choose the amount (all or part) and the reason, add a
      note, and the customer is emailed.
    - **A cash, check or other payment:** Crewdesk sends no money. Pay the customer back yourself, then record it:
      the amount, the reason, **how you paid it back** ("Check 3105"), **the day you paid it back** and a note.
      The customer isn't emailed.
      (A payment entered by mistake is **Void**ed instead.)
    - **A prepayment:** **Refund what's left** sends the rest back to the card or bank account, or records how you
      paid it back and the day you did for cash and checks, and closes it. **Invoices it paid** are listed under it with **Take
      back**, which puts that money (and its discount) on the prepayment again so it can be refunded with the
      rest; the invoice then owes it. **Take back discount** and **Void** are there too.
    - **A payment over several invoices:** each invoice's share is refunded by itself, so the row opens with a
      **Refund** beside each one.
  - **Write it off** on a refund of an invoice's payment adds a credit for the refunded amount to the invoice, so
    the customer doesn't owe it again; without it the invoice owes the amount again.
  - Click any row (or **Details**) to see its parts, the refunds already made on it, and **Void**. Managers who
    aren't admins see the list and can void; refunds need an admin.
  - The same parts and forms are a payment's details on **Billing → Payments**, and the refund form is the one on
    the invoice's page.
- **Billing → Payments → Needs attention** (the second tab; its red number is failed payments plus cards about to
  run out):
  - **Failed payments:** every unpaid invoice whose last charge to a saved card or bank account didn't go through,
    whoever asked for it (autopay, **Charge** in the office, an automation's retry) and every bank payment that came
    back. Each row has what's owed, why it failed in plain words ("Declined: not enough funds", "Returned by the
    bank: the account is closed"), the card or bank account, and **What's next**: the date of the next retry, "Needs
    the customer: won't be tried again" (the bank said not to), "All 4 retries used", or "No retry set". A row
    leaves the list when the invoice is paid, when a bank payment for it is on its way, or when you click
    **Handled** (it comes back if another payment on that invoice fails). A customer's own declined try on the pay
    page isn't listed: they see it and can try another card there.
  - **Inactive customers with money on their account:** anyone made inactive who still has prepaid money or a
    credit. Crewdesk never refunds it by itself. Each row shows the prepaid and credit amounts, the reason and effective
    date, and **Open to refund…** (their page, where you refund a prepayment or leave it). **Decided**
    takes them off the list once you've dealt with it, whichever way.
  - **On the invoice:** a red **Payment failed** box has the latest failure and the earlier ones, with **Handled**
    (or **Put it back on the list**).
  - **Cards to watch**, for customers who are still active: cards that **run out in the next 30 days**, cards that
    **have run out**, and cards and bank accounts **whose last charge failed**. Stripe asks the card networks for a
    replacement by itself, so the ones listed haven't been replaced. **Send a link…** emails or texts that customer
    their own link to add a new card or bank account (see **Set up autopay** under Online Payments). A failed one
    doesn't count as a card on file until a charge to it goes through, it's replaced, or you click **Works again**
    (the customer sorted it out with their bank).
  - **Nothing is retried by itself** until an automation with **Retry the Payment** is switched on. Crewdesk's
    ready-made **Failed payment** sequence does it and starts switched off (see Automations).
- **Statements:** on a customer's page, **Statement** (in the account panel) opens everything they still owe on
  one page: each sent invoice that isn't fully paid, oldest first, with its date, due date and days past due, the
  property, the amount, what's been paid or credited, and what's still owed; the **total due**; any bank payments
  on their way; and how late the money is (**Not yet due**, **1 to 30**, **31 to 60**, **61 to 90** and **Over 90
  days late**). Unused credit and prepaid money are noted under it. Drafts and paid invoices aren't on it.
  - **Open the PDF** prints it: laid out like your invoices (the same logo, type and colors, from the Invoice
    Layout), with the address placed for a window envelope. A long one runs onto more pages.
  - **Email it…** sends the PDF to the customer's bill-to email (or another address you type), with copies to
    contacts who get invoices, an optional note, and a link: where they can pay everything on it at once when
    online payments are set up, else to their portal. The wording is the **Statement (Crewdesk)** template in
    Resources → Templates. It's kept on their timeline and in their Email conversation. A statement goes out only
    when you click **Send**; nothing sends them on a schedule.
  - **In the portal**, a customer with unpaid invoices has a **Statement (PDF)** button for their own, on Billing.
- **Editing and voiding:** a draft, or a sent invoice with no payments, can be edited (send it again afterwards).
  **Void** keeps a sent invoice on record with a reason and stops it counting as owed; void its payments first.
  **Delete…** on a sent or voided invoice, and **Delete** on a cash, check or other payment or one made from a
  prepayment (both the owner only, with [Deleting](#recycle-bin) turned on), are for one typed in by mistake, where you don't want it left in the history. Crewdesk voids it first and the books
  follow the same rule as **Void**: dated this month, it comes out of the books; dated in an earlier month, it stays in
  its month as reported and is reversed on the day you delete it (an invoice with a VOID credit note; a payment with
  dated entries worded "Entered by mistake", so no refund is shown). Then the record goes to the
  [Recycle Bin](#recycle-bin). Delete an invoice's payments before the invoice. If Bigcapital can't be reached, it
  isn't deleted: Crewdesk says so and tries the books again by itself; press Delete again afterwards. Put back from
  the bin, a record returns as it was deleted (a voided invoice, a voided payment) and the books aren't
  changed again; one you wanted after all is entered again. Card and bank payments moved real money, so they are
  refunded, never deleted. A draft invoice's **Delete** (anyone who manages invoices) goes to the Recycle Bin too.
- **Statuses:** Draft, Unpaid, Overdue (past the due date), Partly paid, Paid, Void. The tabs (Open, Overdue, Drafts,
  To mail, Paid, Void, All) and search (invoice number, customer, address, PO) find them; the total due shows at the top.
  Beside the search are two more filters: **Tag** (invoices whose customer has the tag, or whose property has it)
  and **Map Code** (the property's; type a code, or **none** for properties without one). They work with the tabs
  and the search, and the total due follows. **Clear** takes both off.
- **Customer page:** the account panel (at the right of Customer Info) shows outstanding (red once any is past due),
  uninvoiced, credits and prepayments; the **Invoices** and **Payments & Credits** boxes list theirs (**All payments**
  opens Billing → Payments for them), and the **Payments** tab is the place to refund anything they paid (see **The
  Payments box**).
- **Bigcapital (your books):** when Bigcapital is connected (Settings → Integrations), Crewdesk sends billing to it as it
  happens: the customer the first time one of their invoices is sent (and any later changes to their name, email, phone
  or address); each sent invoice with the same number, each line in its service's income account; edits to an unpaid
  invoice; and each payment (cash, checks and other payments to 1020 Undeposited Funds; card and bank payments to 1030
  Card Processor Clearing). Voiding a payment removes it from Bigcapital. **Voiding an invoice:** in the month of its
  date, it's removed from Bigcapital; in a **later month**, it stays in Bigcapital in its own month (so that month stays
  as it was reported) and is cancelled on the day you void it with a credit note **VOID-** and its number, on the
  invoice's own income accounts, applied to it (any sales tax on it is taken back through 1045 Crewdesk Clearing, since
  Bigcapital's credit notes carry no tax). Bad debts (invoices still owed that won't be paid) are left for your
  accountant to write off at year end. Drafts never go to the books.
  The invoice page shows **Bigcapital: in the books**, or why it isn't yet; anything that didn't get through (for
  example while Bigcapital was restarting) is retried every few minutes, or click **Send to Bigcapital now**. Settings →
  Integrations lists anything still waiting. Sample customers are only sent from the test company, never to the real
  books.
- **Credits:** give a customer credit for a missed or incomplete service, a goodwill gesture, a billing correction, a
  referral reward or a prepay discount. **Add credit** under the account panel on the customer's page (or **Create ▾ →
  Credit…**), on a property's page (the same two places: credit only for that property's invoices), or on an invoice. Enter the amount, the reason, and a
  **description the customer sees** ("Missed the back yard on 5/12"); a note for the office is optional. Then choose
  where it goes: **on open invoices now** (oldest first), **kept on the account for the next invoice**, or on one
  invoice. A credit lowers what's owed: the invoice shows it ("Credit CR-3 −$20.00" on the PDF, "Credit: …" in the
  portal), and a fully credited invoice counts as paid. Credit kept on the account goes on the customer's next
  invoice automatically when it's sent (turn that off in Settings → Company Defaults → Billing → **Use credits automatically**). A property's credit is only
  used on that property's invoices.
  - **On an invoice:** the **Credits** box lists the credit on it; **Take off** puts it back on the account; **Use
    credit** puts account credit on this invoice (choose the credit and amount).
  - **Void** a credit (**Payments & Credits** box on the customer's page) if it was a mistake: it comes off any invoices it was on
    and they owe it again. Voiding an invoice puts its credit back on the account. An invoice with credit on it can't
    be edited until the credit is taken off.
  - **Delete** beside Void (the owner only, with [Deleting](#recycle-bin) turned on) is for a credit typed in by mistake that you don't want left in the
    history: Crewdesk voids it by the same rule, then it goes to the [Recycle Bin](#recycle-bin). Put back, it
    returns as a voided credit and the books aren't changed again. The discount that came with a prepayment has no
    Delete of its own: it goes with its prepayment. If Bigcapital can't be reached, the credit isn't deleted; press
    Delete again afterwards.
  - **Bigcapital:** each credit becomes a credit note (CR-number) in **4900 Discounts and Refunds**, applied to the
    same invoices; taking credit off unapplies it. **Voiding a credit given this month removes the credit note.
    Voiding one given in an earlier month keeps it in its month as reported and reverses it on the day you void
    it:** an invoice numbered VOID-CR-number, dated that day, for the same amount in 4900, with the credit note
    applied to it so neither is left open. Credit kept on the account shows in Bigcapital as the customer's unused
    credit. A credit's number is never used again, even after the credit is deleted.
  - **Customers** see their credit in the portal: on each invoice, and "credit on your account" on the home page.
- **Prepayments:** money a customer pays ahead, for some services, with an optional prepay discount. In the Add
  Payment box, tick **This is a prepayment**:
  - **What it's for:** tick the packages and services it pays for: the properties' packages and scheduled services
    are listed (with what's still to do on each), and **+ Add a service** adds anything else on the price list. Pick
    the properties under **Apply to** when it's only for some of them.
  - **Discount:** **$** or **%** (a percent of what's ticked). Crewdesk shows what's ticked, the discount and what that
    leaves; **Use $…** puts it in the amount. The discount is a set amount, spread over the invoices the prepayment
    pays, so it runs out with the prepaid money; anything after that is billed at full price.
  - **How they pay:** any payment method in the box (card or bank on file, a new card, check, cash or other).
    Customers can also **prepay any amount** in the portal (the **Prepay toward future services** button on Billing),
    and pay a prepay offer from the office there.
  - **It only pays for what's ticked:** each invoice's lines for those services (at those properties), open ones now
    and the rest as they're sent.
  - **Using it:** a paid prepayment pays the customer's invoices as they're sent (a property's prepayment only that
    property's), after any credit. Each invoice gets a **Prepaid (PP-3)** payment for the cash share and, with a
    discount, a "Prepay discount" credit for its share, so the discount is spread over the services it covers. Tick
    **Also pay their open invoices** to use it on invoices already sent. What's left shows in the account panel (Prepayments),
    on Billing → Payments (Left on account), the invoice page's Billing box, and in the portal.
  - **Voiding a prepaid payment** on an invoice puts the money (and its discount) back on the prepayment.
  - **The customer cancels** (admins, from the prepayment's row in the Payments box on their page or the property's, or on Billing → Payments): **Take back discount** charges the full price for what was done, paid from the
    prepayment as far as it goes (anything more shows as owed on the invoices), and no more discount is given. Then
    **Refund the rest**: back to the card or bank account through Stripe, or record how you paid it back (a check
    number) and the day you paid it back for cash and checks. Or leave the rest to pay future invoices. A refund made in Stripe's dashboard closes
    it too.
  - **Void** a pay link nobody used, or a cash or check prepayment entered by mistake (only before it has paid an
    invoice). In the books, a prepayment received this month comes out; one received in an earlier month stays on its
    day as recorded and is taken back out of 2400 on the day you void it, with an entry worded "entered by mistake"
    (nothing is shown as a refund).
  - **Delete** (the owner only, with [Deleting](#recycle-bin) turned on) is for a prepayment typed in by mistake that you don't want left in the history:
    Crewdesk voids it by the same rule, then it goes to the [Recycle Bin](#recycle-bin) with the discount credit that
    came with it. Put back, it returns as a voided prepayment and the books aren't changed again. If it paid an
    invoice, delete that payment on the invoice first. One paid by card or bank is refunded, never deleted. A
    prepayment's number is never used again.
  - **A payment made from a prepayment, voided** (**Void payment** on the invoice, or **Take back** here): the money
    and its discount go back on the prepayment and the invoice owes it again. In the books, one dated this month comes
    out. One dated in an earlier month stays on its day as recorded, and on the day you void it the amount goes back
    onto what the customer owes and back into 2400; its discount is reversed that day too.
  - **Bigcapital (held until the work is done):** a prepayment is a liability until the work it pays for is done, as
    your accountant asked. The day it's received, the money goes from Undeposited Funds (cash and checks) or Card
    Processor Clearing (card and bank) into **2400 Customer Prepayments**, not income. The income is each invoice it
    pays, in that invoice's month (so money taken in 2026 for the 2027 season is 2027 income). Each invoice it pays is
    closed in Bigcapital with a payment into **1045 Crewdesk Clearing** (Crewdesk adds this account the first time
    it's needed) and a journal on the same day moving that amount out of 2400 into 1045, so 1045 always nets to zero
    and 2400 shows what's still held for customers. The prepay discount goes to 4900 as a credit note. Each refund is
    its own journal, on the day it was refunded (the day you paid it back for cash and checks; the day Stripe made it
    for card and bank), taking the amount out of 2400 and out of the account the money came into. A Stripe refund that
    fails or is cancelled comes out again; one whose amount Stripe changes is posted again. Unused prepayments stay in
    2400 until the work is done or the rest is refunded.
  - **Booked before December 21, 2026:** prepayments were counted as income the day they came in. Each one (and each
    invoice it paid, and its refunds) is taken out and booked again the new way by itself (a batch every few minutes), on
    the same days, so the months it came in show the money held rather than earned.
- **Settings → Company Defaults → Billing** (admins): the **next invoice number** (at switch-over, set it to follow Service
  Autopilot's last number), your usual **payment terms** (due on receipt, net 7/10/15/30/45/60), and whether a customer's credit is
  **used automatically** on their invoices when they're sent (on by default). A change to the terms reaches invoices sent from
  then on; invoices already sent keep their due date, and customers with their own terms keep theirs. The **footer**, who checks are
  **payable to** and everything else about how the invoice looks are in **Invoice Layout** (below).

### Invoice Layout

**Resources → Templates → Invoice Layout** (admins in Customers & billing) is where you decide what your
invoices show, what each part is called, the order of the page and how it looks. It works like the email template
and estimate layout builders: the invoice is drawn on the right, and **Content**, **Order** and **Settings** are on
the left.

- **Click any part of the invoice** (or its tile on the Content tab) to change it on the left: the top of the page,
  the details, the service address, the lines, the totals, the previous balance, the notes, the footer, the payment
  stub or the bottom footer. Tiles marked **OFF** are parts that are switched off; click one to switch it on. **X**
  closes the part and goes back to the tiles.
- **Page** shows the invoice to click on; **Mobile** shows the invoice page online as a phone shows it (below);
  **PDF** shows the real PDF, made by the same code as every invoice.
  **Show structure** outlines each part and the middle of the page, and shows the parts that are off. **Undo** and
  **Redo** are at the bottom right.

- **One layout for every copy:** emailed invoices, the ones you print to mail, the copy a customer downloads from
  the portal, and the invoice attached to a receipt all use it. An old invoice opened or sent again prints in the
  layout you have now.
- **What can't move:** your address at the top left and the customer's address under it stay where a **#10
  double-window envelope** shows them, and the tear-off stub stays at the bottom of the first page (you set how
  tall it is, to match your paper's perforation). These parts have a **pin** on their tile: they can't be dragged,
  but their words and settings can still be changed. Everything else is yours to change.
- **Lining text up:** the **Service Address**, **Notes**, **Footer**, **Bottom Footer** and text blocks each have
  **Align** (left, center, right); the PDF and the page follow.
- **The stub's right-hand column:** under the Payment Stub's **Right-hand Column**, rename "Customer", "Customer #",
  "Invoice #", "Due date" and "Amount due". Nothing on the stub is cut short: a long customer name, label,
  payable-to name or address wraps onto the lines under it within its own column, and what's below moves down.
- **Long descriptions:** a line's description wraps within the Description column, keeping its own line breaks. A
  word too long for the column (a web address, a long code) is broken where it must be rather than running into Qty
  and Price, on the printed invoice and on the invoice page online; notes, the footer and text blocks do the same.
- **Small words:** **Top of the Page** has the word after the title on a copy ("INVOICE (COPY)"). **Details** has
  **Words in the Details**: the terms ("Due on receipt", and "Net {days}", where {days} is the number of days, as in
  "Net 30") and the word in place of a draft's number. The terms print in brackets after the due date; longer
  terms go on the lines under the date (or switch on the **Terms** line to give them a line of their own). Nothing
  in the details is cut short: a long value, such as a custom field, wraps onto the lines under it. **Lines** has the word on a later page ("Invoice 1001 continued").
- **The invoice page online:** the page customers open from an invoice's link or the portal now uses this layout's
  title, labels, column names and totals rows (rows switched off are left off it too, and the notes keep their
  heading and alignment). On the **Settings** tab, under **The Invoice Page Online**, switch off or rename its
  **Download PDF** button, change the **Pay button**'s word ("Pay $120.00"), and the line under the amount once it's
  paid ("Paid in full. Thank you!") or if it's cancelled.
- **Seeing what you're changing:** while you type in a box whose words only show at certain times, the page shows
  them there: **Once it's paid** and **If it's cancelled** show the invoice page online, paid or cancelled, with your
  line under the amount (on the Mobile view, the phone's page does the same), and **On a copy** shows the title as on
  a copy ("INVOICE (COPY)"). Click away and the page goes back.
- **Mobile view:** most customers open an invoice's link on a phone. **Mobile** shows that page in a phone-sized frame
  with the invoice on screen. Click a part of it (the amount and title, the details, the lines, the totals, the notes
  or the buttons) to change its words and what shows, for phones only: a shorter title, "Due" for "Amount due", no
  Download PDF button, the notes centered. Click the page around them (or **Colors and Text Size** in the list) for
  the phone's own colors (the amount due, the pay button, whose words turn black or white to stay readable, the words
  and the cards) and its **Text size** (Small to Extra large: everything on the invoice grows or shrinks with it).
  Left alone, phones get the portal's own colors and size, as computers do. A change is marked **Phones only**, with **Use the computer's** to put it
  back (**Use the computer's for all** puts every one back). Computers keep the page as the rest of the layout has
  it, and the PDF and printed invoices never change. It's part of the same layout: kept in the draft and reaching
  customers when you **Publish**. A customer whose screen is 620 pixels wide or less sees the phone words, colors
  and size.
- **Draft, then Publish:** nothing reaches an invoice until you click **Publish**. Until then your work is kept as a
  draft (it's saved as you go, so you can leave and come back). **Discard changes** goes back to what invoices print
  in now. **Start from** opens Crewdesk's own layout (keeping your footer and payable-to name) or any layout you've
  published before; it only goes onto invoices when you publish it.
- **Show it with:** a made-up invoice that uses every part of the page (a discount, a credit, a payment, notes and,
  if you charge it, sales tax), or one of your recent invoices, on the page and in the PDF. **Open the PDF in a new
  tab** shows it on its own: print that page and fold it to check it against one of your envelopes before publishing
  a big change.
- **Settings tab:** the **accent color** (the title, the amount due and the table's heading bar), the **typeface**
  (Helvetica, Times or Courier) and the **text size**.
- **Top of the page:** show or hide your **logo**, pick its size, and put it on the left above your address or on
  the right above the title (a large logo on the left can push your address below the envelope's window; the editor
  warns you). Choose which of your lines show (address, phone, email, website), and change the **title** from
  INVOICE to whatever you call it.
- **Details** (the facts at the top right): switch on the ones to show, rename them, and drag them into order. They are
  the invoice number, date, due date, terms, customer number, PO number and **service date** (the dates of the work
  orders on the invoice; invoices made by hand have none). **Add one of your custom fields** puts any custom field
  from invoices, customers or properties there too, such as a Map Code or a job number. A detail with nothing to
  show is left off that invoice. The **amount due** under them can be renamed or hidden.
- **The lines:** rename the columns, hide **Service Date**, **Qty**, **Price** or **Tax**, and drag the number
  columns into another order. The Service Date and Description always come first, and Amount always shows. The
  Service Date column only appears on invoices with a dated line, and the Tax column only on invoices with a taxed
  line. Headings can be a line or a **colored bar**, and every other line can be **shaded**. The **service
  address** above the table can be renamed or hidden.
- **Totals:** rename any row. The subtotal, credit and paid rows can be left off; the discount and tax rows show
  only on invoices that have them, and the total and amount due always show. Leave the tax row's label empty to use
  the name sales tax has in billing settings.
- **Previous balance:** click its tile and switch on **Show the previous balance** to add three lines:
  - **Previous Balance:** what the customer still owes on their earlier invoices: ones already sent, dated before
    this one (or the same day and made before it). Drafts and void invoices don't count.
  - **Today's Amount:** what this invoice comes to, after any credit or payment already on it.
  - **Total Amount Due:** the two together.

  All three can be renamed, and they show on every invoice, with $0.00 when nothing is owed from before. The
  previous balance is worked out when the invoice is printed or sent, so it goes down as earlier invoices are paid.
  - **These lines print** at the **top right, where the amount due is** (to start with: they take the place of the
    single amount due there, and the totals under the lines stay the invoice's own), or **under the totals** (there
    they take the place of the invoice's own "Amount due" row, and its **Total** row can be left off too).
  - **The payment stub asks for the total due** is ticked to start, so a customer mailing a check is asked for
    everything they owe; untick it to keep the stub (and, with the lines under the totals, the amount due at the
    top) as this invoice's amount alone.
- **Notes:** show or hide the notes typed on an invoice, give them a heading, and put them beside the totals or
  under them. **Footer:** wording that prints after the totals on every invoice, left, centered or right.
- **Your own text:** drag the **Text** tile onto the page (or click it to add one at the end): up to six blocks of
  your own wording (a guarantee, a seasonal offer, how to reach you), each left, centered or right, small to large,
  bold or not, with or without a box around it. The bin and copy buttons above its settings delete or copy it.
- **Fill-ins:** in the footers and your text blocks, **Fill-ins…** adds things like the customer's first
  name, the invoice number, the due date, the amount still due, the account balance or your phone number; each is
  filled in for the invoice it prints on. The list holds only what an invoice fills in: the customer's, your
  company's and the invoice's, the links and today's date (no estimate, work order or payment ones, and not the
  failed-payment card and reason, which belong in the failed-payment message). The editor warns about a fill-in an
  invoice can't fill.
- **Order of the page:** click the lines, the totals, the footer or one of your text blocks on the page and drag
  it up or down by the round handle, or drag them into order on the **Order** tab. They sit between the addresses
  and the stub (or the bottom footer), and run onto more pages when they need to (the page says so; the PDF shows
  the rest).
- **Payment stub:** keep or drop the tear-off stub (without it the lines use the whole first page). **Tear-off
  line, inches from the bottom** is where your paper is perforated: 3.5 to start with, for paper with a 3½ inch
  stub; 3.67 is a page folded in thirds (a button sets each). A shorter stub leaves more room for the lines. Change its
  wording too: the line above it, "Make checks payable to" and the name, "Mail to", the pay-online line (shown when
  online payments are connected) and the line to write the amount on. **A QR code to pay this invoice** sits beside
  the pay-online line (switch it off there, or change the words next to it). It is left off by itself when the stub
  is too short to hold a code a phone can read.
- **Bottom footer (without the stub):** with the stub off, click **Bottom Footer** and switch on **Print a footer
  at the bottom of the page** to pin your own wording half an inch from the bottom of the paper, where the stub was: up to 8 lines,
  left, centered or right, small to large, with or without a thin line above it, on **every page** or **the first
  page only**. Fill-ins work in it too. The lines above stop short of it, and more go onto the next page. It's
  separate from the Footer, which follows the totals. Switch the stub back on and the stub takes its place (your
  bottom footer is kept for when you switch it off again).
  - **Pay online, as on the stub:** under **Pay online**, switch on **Say how to pay online**. It's the stub's own
    pay-online corner, with the same choices: **As** (the line above your portal's address), **A QR code to pay
    this invoice** and **Beside it** (the line under the address). Turned on for the first time, it starts in your
    stub's wording. It all sits in one row at the very bottom: the QR code in the bottom left corner (a phone's
    camera opens that invoice's own pay page), the wording and address beside it, and the bottom footer's own
    wording to the right of that, in as many lines as fit beside the code (about 5 at Small), so the footer takes
    no more room up the page than the code. The code prints when online payments are connected and the invoice
    still has something to pay; on one that's paid, the address and your wording stay and move over into the corner.

### Late Fees

Late fees are **off** until an admin turns them on in **Settings → Company Defaults → Late Fees → Late fee steps**.

- **Steps.** Add up to six steps, each "N days after the invoice is sent, add $X" (or X% of the balance). For example:
  1.5% at 30, 60 and 90 days. Each step is added **once**, as a "Late fee" line on the invoice.
- **A percent is of the whole balance** still owed on the invoice the day the step comes due: earlier late fees
  count, and payments and credits come off. A $100 invoice left unpaid with 1.5% at 30, 60 and 90 days gets $1.50,
  then $1.52 (1.5% of $101.50), then $1.55 (1.5% of $103.02). One with $50 paid before the first step gets 1.5% of
  $50. A set amount ($15) is always that amount.
- **The fee stays on the invoice** and is paid with it, however the customer pays. Nothing is charged to a card
  because a fee was added. The customer's discount doesn't reduce a late fee, and it isn't taxed. Late fees post to income account **4950** in Bigcapital.
- **When they're counted from.** Days count from the day the invoice was **first sent**, not its invoice date.
- **Rules are set at sending.** An invoice gets the steps in force on the day it's first sent. Changing the steps
  later only affects invoices sent after that. Invoices sent before late fees were turned on never get them.
- **Paid invoices** get no fee. A bank payment that's still clearing counts as paid.
- **Email.** With **Email the customer** ticked, a customer who gets invoices by email or by text (and has an email
  on file) is told by email, at the invoice's bill to email, when a fee is added, with the new balance and a pay link. The office gets a notification listing the fees added.
- **Per customer.** On a customer's page, open **Invoice settings → Change late fees or auto-send**. Choose the
  company default, **No late fees**, or the customer's own steps.
- **Waive.** The invoice page has a **Late fees** box with the steps it got and their dates, plus any fees added.
  **Waive** takes a fee off; it won't be added again. If the customer has already paid the fee, refund or add a
  credit instead. Editing an invoice leaves its late fee lines as they are.

### Auto-Sending Invoices

Auto-send is **off** until an admin turns it on in **Settings → Company Defaults → Sending Invoices → Send invoices automatically**.

- **Schedule.** Choose daily (every day, or weekdays only), weekly (pick the days), or monthly (a date such as the 1st
  or the last day, or a weekday such as the first Monday). Also choose the hour it runs.
- **What it does.** On a send day, each customer's **draft** invoices are sent the way that customer gets invoices.
  Customers set to text get a text with the pay link (when they have a mobile number and haven't replied STOP).
  Customers set to email get them by email with a pay link. Customers set to paper, or with no way to text or email
  them, go on the **To mail** list. Drafts with a $0 total are skipped.
- **Finished work orders.** With **First make invoices for their finished work orders** ticked, completed work
  orders that aren't on an invoice yet become invoices and go out in the same run.
- **Once a day.** Each company's run happens once a day. A draft made after the run waits for the next send day.
- **Summary.** The office gets a notification listing what went out and anything that couldn't, such as a missing
  PO number or a text that didn't go.
- **Per customer.** On the customer's page, choose the company default, **Don't send automatically**, or their own
  schedule. An invoice that went out this way shows **Sent automatically** under Delivery.

### Level Billing

A level billing agreement bills a customer the same amount every month, however many visits happen. It's like a
Homeworks Level Billing Agreement. A 7-round fert program for $420 over 12 months is $35 a month, for example. Find
them in **Billing → Level Billing**.

- **New agreement.** Pick the customer and, if it's for one property, the property. Give it a name for the invoices
  (such as "2027 Lawn Program") and, if you like, your own reference code. Crewdesk numbers agreements LB-1, LB-2 and
  so on. Add the services it covers from Products & Services, with the visits planned and the **price for the whole
  term** (7 rounds for $420, not $60 a round). Add any discount off the whole term, the first invoice's date and the
  number of monthly invoices. **Each Invoice** and **Total of All Invoices** update as you type. The customer's usual
  discount isn't added.
- **From a package or recurring work order.** **Bill with Level Billing** on a package (on the property page) or on
  a recurring work order's series box starts an agreement with the services and price filled in. Saving it links
  them. Their open work orders go on the agreement, and so do the ones made later (a package's renewal rounds, a
  series' new work orders).
- **Work orders.** A work order's **Billing** can be **Invoice services**, **Level billing agreement** or **Don't
  invoice**. On level billing, the services the agreement covers aren't invoiced from the work order. They show
  "included in level billing". Anything else on it, such as an added grub treatment or a trip charge, is invoiced as
  usual. Crewdesk matches by the service itself, not its name, so a reworded line is still covered. These work orders
  show an **LB** badge on the calendar, the dispatch board and the work order list.
- **The monthly invoices.** On each date, Crewdesk makes the invoice as a draft. It has one line per service for its
  share and the discount's share. The last invoice picks up any leftover pennies. The notes say "invoice 3 of 12" and
  list the services done since the last invoice. Drafts go out on the customer's auto-send schedule, or wait on
  Invoices. Autopay, due dates and late fees work as on any invoice. **Make Next Invoice** makes the next one early.
  Turn off **Make each invoice automatically** to make them only by hand.
- **Billed against done.** Each agreement shows what's been billed and the value of the covered work done so far, at
  the agreement's prices, for example "Customer is $60 ahead" or "$5 behind". It swings during the year by design:
  ahead in winter, behind after the spring rounds. Only the office sees it, not the customer portal. Visits beyond
  the number planned are included in the price.
- **Edit or Extend.** Change the services, price, discount or number of invoices. More invoices extends the
  agreement, fewer shortens it. Once its first invoice is made, its first date stays. The total can't drop below
  what's been billed, and the invoices still to come take up the change.
- **Pause and Resume.** No invoices are made while it's paused. When it's resumed, invoices carry on from the next
  billing day, and the paused months are added at the end rather than caught up.
- **Renew.** Makes the next term: the same services, price and number of invoices, starting the month after the last
  invoice. A year in its name moves on too. The package, recurring work orders and open work orders dated from then
  on move to the new agreement.
- **Cancel.** No more invoices. Unsent drafts are deleted, and sent invoices stay. Its open work orders, package and
  recurring work orders are invoiced as usual from then on.
- **Settle Up.** Once its last invoice is made, or it's cancelled, the agreement shows **Needs settle-up**. Crewdesk
  suggests a credit when more was billed than the work done was worth, or a final invoice when more work was done
  than billed. Bill the difference, give the credit, or let it go. You can change the amount. A final invoice is
  made as a draft to check and send. A credit goes on the customer's account.
- **Delete.** Only while none of its invoices has been sent. All its work orders go back to being invoiced as usual.
  After that, cancel it instead, so its history stays.
- **The customer portal.** Customers see their plan, the monthly amount, how many invoices so far, the next
  invoice's date and the services done, but never the running balance.

### Sales Tax

Sales tax is **off** until you turn it on, so nothing is taxed today. It's built in so you're ready to sell
products or taxable services later.

- **Turn it on** in **Settings → Company Defaults → Billing → Sales tax**: tick **Charge sales tax**, name it ("Sales tax"),
  and set the **Default tax rate** (up to 3 decimals, like 8.625%).
- **What gets taxed:** on the **Price list**, tick **This is taxable** on items like bags of mulch, seed or products
  left with the customer. Lines for those items get the rate; other lines get none.
- **Which rate** (like Homeworks):
  - The **property's** rate (property form: "Sales tax rate here").
  - Then the **customer's** own rate.
  - Then the company default.
  - A **Tax exempt** customer (an HOA, church, school or reseller, with their exemption certificate number) pays
    none.
- **Work orders and invoices** show a **Tax %** on each line while sales tax is on (or when a line already has tax).
  - The rate fills in when you pick a taxable item and follows the customer or property you choose. You can change
    any line's rate by hand.
  - Invoices made from a work order keep each line's rate.
  - The invoice adds up every line's tax and rounds once, then shows it as its own row before the total. The PDF
    shows a Tax column, and the customer portal shows the tax too.
  - With a discount, tax is charged on what the customer actually pays: the discount is spread across the lines in
    proportion.
- **Bigcapital:** turn on **Sales Tax** in Bigcapital's preferences as well. Crewdesk makes a Bigcapital tax rate for
  each rate it uses (e.g. "Sales tax 8.625%") and puts it on each taxed line, so the tax posts to Bigcapital's Tax
  Payable account.
  - Bigcapital taxes lines before an invoice discount, so if a taxed invoice has a discount, a small adjustment keeps
    both totals the same to the cent.
  - If Sales Tax isn't on in Bigcapital, the invoice's books status says so; post it again once it's on.
- **Sales tax report** (**Billing → Sales tax report**): invoices sent in the dates you pick, by month or quarter.
  - Columns: invoices, sales after discounts, taxable, untaxed, untaxed sales to tax-exempt customers, and the tax,
    with the tax by rate under each period.
  - Drafts and void invoices stay out.
  - **Print** it or **Export CSV** for your filing.

### Estimates

Billing → **Estimates** (or **New → Estimate**, or **New estimate** in the Estimates box on a customer's or property's page), laid out like Homeworks':

- **The list:** small tabs with counts (**Total**, **Pending**, **Accepted**, **Declined**, **Changes requested**, **Drafts**,
  and **To mail** for estimates sent on paper, below),
  the same **Tag** and **Map Code** filters as the invoice list (a tag on the customer or on the property; the
  property's Map Code, or **none**), which the tab counts follow,
  a search (customer, title or number), and a **Next step** column (send it, waiting for the customer, make a work order
  or invoice). Estimates are numbered from 1000.
- **Making one:** a title, the customer and service address, the date, **Good until** (after that the customer can't
  accept it online), P.O. number, a **discount** (pick **%** or **$**: a percent of the subtotal or a dollar amount, one or the other), and
  **When they asked for it**, which fills itself in on a new estimate: now, or, for one started from a website
  request (**Make an estimate**) or from a text (**Estimate…**), when the request or their last text came in.
  Change the date or time if they asked at another time (it's what **Lead Response Time** counts from). Then the lines, from the price list (priced
  for the lawn) or typed in, with **Qty**, **Rate**, **Visits** (a line's total is quantity × rate × visits, e.g. 6
  fertilizer rounds) and **Tax %**. **More** on a line:
  - **Optional add-on (the customer chooses)**, and whether it **Starts ticked**; **Recommended** shows a badge.
  - A different service address for that line, **Our cost** (each) and **Hours per visit**: these stay in the office.
  - **Add package** adds a line for each of a package's rounds, priced for the lawn. A package's rounds are always
    included: the customer can't untick them, and they show grouped under the package's name.
  - **Yard: Entire lawn / Front yard only / Back yard only** (above the lines). For a customer who wants the front
    yard only, pick **Front yard only**: every line for a lawn service is priced from the property's **Front Lawn
    ft** and says "(front yard only)", on the estimate page, the PDF and the text. Services for one part already
    (flea & tick on the back) keep theirs. Lines added after (a package, a template, a service) start on the same
    yard, and one line can still be changed on its own (the Yard then reads "Mixed"). Accepted, the package keeps
    it: see **Front yard only on a property's package** below. A price you typed on a lawn line is replaced by the
    price list's for the new yard.
  - **Start from template** (a new estimate), right after **Service address**, fills it in from an estimate
    template, priced for the property's lawn. It waits (greyed, "Pick the service address first") until an address
    is picked when the customer has more than one; with one, the address is picked by itself (a customer who is both
    the bill-to and a resident of a house has it listed once). Its note says when something couldn't be priced: "this property has no lawn size yet" (measure it, or type the
    prices), or how many lines it has no size for.
    - **The menu keeps showing the template you picked**, so it's clear one is on. Picking the same one again adds
      nothing. Picking a different one asks first ("Switch to …?"), then takes the first template's lines off and
      puts the new one's on; a title, notes or terms the first one filled in (and nobody changed) are swapped too.
      **No template (take its lines off)** at the top of the menu takes them off. Lines you added yourself always
      stay.
  - **A package goes on an estimate once** for an address: **Add package** says "… is already on this estimate"
    instead of adding it again, and **Save** won't take an estimate with the same package on it twice ("… is on
    this estimate twice. Take one of them off (all of its rounds), then save."), since accepted it would start the
    package twice. The same package for a second address on one estimate (a line's own service address) is fine.
  - **A line with no price:** a service priced by lawn size that has nothing to price it from (no service address
    picked, a lawn not measured yet, no size for its part of the lawn, or a size the price list has no price for)
    gets a red **No price:** note under it saying why, and its **Rate** box is outlined. **Save** waits until each
    has a price, so nothing goes out at $0.00 by accident. Type a price (0 is fine, typed, when it really is free),
    or measure the property and start the line again.
  - **Someone who isn't in Crewdesk yet:** under the customer box, **+ New lead** opens a short form right on the
    estimate: their name (or company), a phone or an email, the service address and where they heard of you.
    **Add the lead and carry on** adds them as a **lead** with that property and picks both for the estimate, so
    you never leave the page. They're on the Customers list (Leads tab) from then on, even if the estimate is
    never sent.
  - The totals show the subtotal, discount, tax and total, and (for the office only) the amount per visit, budgeted
    hours, our cost and the estimated profit and margin. Add **Terms**, **Notes for the customer** and **Internal
    notes**.
- **Bundle discount** (off until an admin sets it): in Settings → Company Defaults → Estimates → **Bundle discount**, tick **Bundle
  discount** and give a percent and how many services earn it, for example 10% for 3 or more. From then on a new
  estimate gets it by itself once that many **different services** are on it. A package counts as one service
  however many rounds it has; two lines for the same service count once. On the form, a tick box under the totals
  says where it stands ("2 services are ticked: 1 more and it's on") and unticking it leaves the bundle off for
  that estimate. It shows as its own row, separate from the estimate's own discount, and both come off the
  subtotal. On the customer's link it follows what they tick: until they have enough, the page says **Add 1 more
  service and save 10% on everything**, and the row and total change the moment they tick it. The PDF says the
  same. An estimate keeps the rule it was made under, so changing or removing the rule later never changes an
  estimate a customer already has (a copy keeps its original's rule too). Estimates from a prepay offer don't get
  it: they have the prepay discount. When an estimate with a dollar or bundle discount is made into an invoice, the
  discount goes onto the invoice as a dollar amount.
- **Send:** tick **Text**, **Email**, **Paper (mail)** or any of them together. **Text** is the default: it starts ticked whenever the customer can get
  a text (a mobile number, texting connected, no STOP). **Email** starts ticked when a text can't go, or when the
  customer is set to get both. The three sit side by side, with the **Mobile** and **Email address** boxes lined up under
  them. They start filled in with the customer's mobile number and email on file, so what's in a box is where it goes.
  Type over one to send it somewhere else: a note under it says it isn't the one on file, with **Put it back**. With
  nothing on file the box starts empty, and Send asks for one. **Note to add to the email** is optional: your words go
  in the email above the estimate, and nothing is added when it's left empty. The email has the PDF and a link. The text has
  the link and each service's **price per application** (for example "Fertilizer & weed control $65.00 per
  application (7 applications); Grub control $85.00 (optional)"), not the package total. A customer with no email can
  be sent it by text alone. Texting needs Talkroute connected (Settings → Integrations); a customer who replied STOP
  can't be texted. The wording comes from the Estimates templates in Resources → Templates ({{ESTIMATE_PRICES}} is the
  price list). **Copy Link** copies the customer's link to paste into a message of your own; a draft counts as sent.
  **A line at $0.00:** before it goes, Send asks "Line 3 (Flea & tick) is $0.00. Send anyway?" (or lists them all),
  since a $0.00 line is usually one that was never priced. **Cancel** stops it, to fix the price with **Edit**; OK
  sends it as it is.
  The estimate shows where it was emailed and texted.
- **On paper:** **Paper (mail)** starts ticked for a customer whose delivery includes Paper, and it is all a
  customer with no email or mobile needs. Sending puts the estimate in **Billing → Estimates → To mail**, a tab with
  a count, like the invoices' one. There, everything waiting starts ticked: **Print selected (PDF)** makes one PDF
  in ZIP order after a cover sheet. Each estimate starts on its own page with your return address and the
  customer's mailing address where a **#10 double-window envelope** shows them (the same places as on an invoice),
  then the estimate in its layout: the program, the add-ons with their prices, the totals. Above the signature
  line is a **QR code** and the address it opens: the customer scans it and the estimate opens online to choose
  add-ons and accept. **Mark mailed** takes them off the list and keeps the day on the estimate. One the customer
  answers before it's printed leaves the list by itself. Reminders don't go on paper: they only follow an
  estimate that was also texted or emailed. The ordinary **PDF** button's copy has the QR code too.
- **The customer's link:** they see it (no sign-in). A package shows as one block with its rounds and season total;
  the add-ons are listed under it to tick (the total updates). Each round says **roughly when it is**, from the
  round's dates on the package: "Early Spring, Feb to Mar". It's the months only, never a promised day. It shows on
  the PDF and on your own view of the estimate too; a layout can leave it out (**Roughly when each application
  is** on the Program and Add-ons blocks). Texts keep to the price per application. They **Accept** by typing their name, **Ask for
  changes** (saying what), or **Decline**. You get a notification (Settings → Notifications → **Estimates**; who
  gets it is set under **Office Notifications** there; an accepted one that asks for a card waits a few minutes
  for it, so one notice says both), and the
  estimate shows when it was seen. Signed-in customers also see their estimates in the portal. An answer given
  online shows the name they typed, the date and time, and **online from** the internet address of the device it
  came from (hover for the browser), so there's a record of who accepted and where from.
- **The page after they answer:** answering takes them to a page of its own, at the top of the screen (on a long
  estimate the top is out of sight where the buttons are), with nothing left blinking in the box they typed in:
  - **Ask for changes** → **Thanks, We Got Your Message**, what they sent, and the next steps ("We'll look at your
    message and get back to you soon. Your estimate is still here, and you can accept it as it is any time.").
  - **Decline** → **Thanks for Letting Us Know** and "Changed your mind? Call us at … or email … any time."
  - **Accept** (signed with their name, and the note if they wrote one) → the card page when a card on file is
    required (below), else straight to the thank-you page: **Thank You!**, "Estimate 1007: accepted by Pat Sample on
    December 14, 2026." and "Your estimate is accepted. We'll be in touch soon to schedule your service." After a
    deposit or a prepayment, the same thank-you page (or "We're processing your payment" while a bank payment clears).
  - Each has **View your estimate**, which shows the estimate again with the line under its header saying how it was
    answered (Ask for changes still leaves Accept there). Every heading and box of words on these pages is your own:
    see **The pages after an answer** under Estimate Layouts.
- **A card on file:** when Settings → Company Defaults → Cards & Autopay requires a card or bank account before scheduling, online
  payments are set up, and the customer and property aren't exempt (and nothing on file covers the property yet),
  accepting takes them straight to a page of its own: "Estimate 1007 is accepted. Thank you!", then **One More
  Step: A Card on File**, your box of instructions, and Stripe's card and bank account form below it, already open
  (nothing to press first), with **Save** under it. Once it's saved they go to the thank-you page, which starts with
  "Your payment method is saved." (A bank account Stripe has to check with small test deposits says it's being checked
  instead, and goes on file once it is.) When no card is required (the setting is off, the customer's or property's
  **Don't require a card on file** switch is on, or one is already on file), accepting goes straight to the
  thank-you page, without the green "Your payment method is saved." line: that line only follows a card or bank account just saved. (The
  layout editor's thank-you step always shows it, so its words can be changed, with a note saying when it shows.) If
  Stripe's form can't load, the page says why with **Try again**.
  **I'll do this later** goes back to the estimate, where the line under the header says "One more step: add a card
  or bank account so we can schedule your service" (no banner or button); opening the link again, or the reminder
  below, brings them back to the card page.
  The words are your own: see **The pages after an answer** under Estimate Layouts. Until one is on file, their work waits
  on the waiting list as **Needs card**, the estimate's page in the office says **Needs card on file** with a **Send
  card link** button (for an acceptance you took by phone), and so does their **Cards & Bank Accounts on File** box.
  **Card on file needed (Crewdesk)** under Automations can remind them a day later. None of this happens while the
  requirement is off, for an exempt customer or property, or once a card is on file. Exempt a customer or a
  property on their page. The card step has the automatic-payments box and its words beside it; their choice goes
  on the customer's **Autopay record**. It goes by the estimate's **property**: a property that pays with its own
  card, or whose invoices go to its own bill to email, needs a card of its own, and the card saved from its
  estimate becomes that property's card.
- **Record their answer** if they tell you by phone; **Undo answer** puts a mistake back to pending.
- **Delete** on an estimate sends it to the [Recycle Bin](#recycle-bin). A draft is anyone's who manages estimates
  to delete. One that has gone to the customer is the owner's alone, with the Deleting switch on (its link stops
  working for the customer); for everyone else, change it, or record the customer's answer. One that has become a
  work order or an invoice can't be deleted.
- **A lead who accepts becomes a customer.** Whether they accept online or you record it, a lead's status changes
  to **Active** and they get the green **New customer** tag (made the first time it's needed; archive it under
  Settings → Lists & Fields → Tags if you don't want it used). The notification says so. Someone who was already a customer is
  left as they are, and a lead who declines or asks for changes stays a lead.
- **Offers by text are ticked when a lead becomes a customer.** However it happens (they accept an estimate, you
  change their status on their page, or you mark several active from the Customers list), Crewdesk ticks
  **Agreed to offers by text** for them and writes on their record that it did so, on your rule that a customer
  agrees to texts in their estimate request. It is left unticked when they have no mobile number, when they
  replied STOP, and when their own request on your website came in with the texts box unticked. While they are a
  lead it stays unticked. The tick and its record show in the **Texts** box on their page; it only changes who
  gets a text if you turn on "only send offers to customers who have agreed" (Resources → Text below).
- **After it's accepted:** **Make a work order** opens a new work order filled in with its title, address and the
  lines they chose (set the dates, crew and any repeat there); **Make an invoice** makes a draft invoice of those
  lines (multi-visit lines with the visits as the quantity). Both are linked from the estimate. To change an accepted
  or declined estimate, **Copy** it to a new draft.
- **With a package:** **Start the Package** puts the property on the package at the quoted prices, so each round goes
  on the waiting list in its window (a round whose window has already passed is left out). A package can also be an
  **add-on**: tick **Optional add-on** on its heading in the estimate form. The customer then ticks the whole package
  (all its rounds) or leaves it; if they take it, it goes on the property too. Each add-on service they chose
  becomes a one-time work order on the waiting list (one per visit). The estimate links to them, and to **Bill it
  with level billing**. To start packages as soon as the customer accepts, tick **Start a package as soon as the
  customer accepts its estimate** in Settings → Company Defaults → Estimates → **Start packages when accepted**.
- **Save as Template** keeps an estimate's package, add-ons, notes, terms and deposit as an estimate template.
- **Reminders:** off until an admin turns them on in Settings → Company Defaults → Estimates → **Reminders for unanswered estimates**. Set when the
  first goes (days after sending), how often after that, and how many. Each goes the way the estimate was sent
  (email, text or both) with the **Estimate reminders** templates. They stop when the customer answers or the
  estimate passes its good-until date, and the office hears what went.
- On the Customers list, the **Estimates** filter (pending, accepted, declined, changes requested, or none) and the
  **Open estimates** column (what pending ones come to).

#### Estimate templates

Resources → **Templates** → **Estimate Templates** keeps ready-made estimates, in two parts:

- **Always on the estimate:** a **Package** (its rounds), services (**Add a service**), or both. The customer can't
  untick these. For a one-time job (an aeration, a cleanup), leave **Package** on **None (services only)** and add the
  service here.
- **Add-ons the customer can choose:** services (**Add an add-on service**) and packages (**Add an add-on package…**,
  ticked whole), each **Starts ticked** and **Recommended** as you choose.

**Make it an add-on** and **Always include** move a line from one part to the other. A template also has a title,
notes, terms, how many days it's good for and the deposit. Leave a service's price blank to price it from each
property's lawn size. On the estimate, what's always included shows with the program and the add-ons under
**Add-ons**. Once a services-only estimate is accepted, **Make a work order** on it schedules the job. On a new
estimate, pick the customer and service address, then **Start from template**. **Save as Template** on any estimate
makes one from it.

**Add-ons a property has no size for are left off.** An optional add-on priced from a part of the lawn the property
has no size for (flea & tick priced from **Back Lawn ft**, at a commercial lot or acreage with no back yard) isn't
put on its estimate, rather than showing at $0.00. An add-on package goes when any of its rounds can't be priced. The
note under **Start from template** names what was left off, and a prepay offer's Preview lists it under **Not
offered (no size here to price it)**. This only happens at a property that has a lawn size (a total, or a front, back
or other part): one that hasn't been measured yet still shows the add-on unpriced on the form, and a prepay offer
still holds it back with "No lawn size". To offer it anyway, add the line by hand and type its price, or type the
property's **Back Lawn ft**. Pick the service address before **Start from template**, so it knows the sizes.

#### Estimate layouts

Resources → **Templates** → **Estimate Layouts** sets how estimates look, both on the page the customer opens and on the PDF. Make as
many as you need (for example one for prepay offers by email and one for texts, which open on a phone). Until there's
one, estimates use Crewdesk's standard look.

- **New Layout** starts from a finished design: **Clean** (your logo, then the estimate), **Brand Band** (a band
  in your email color with your logo and a welcome line, your details at the foot), **Letter** (a greeting, the
  offer and program, a thank-you), **Standard**, or **Blank**. **Start from** on the editor swaps in another.
- **The editor is the email template builder** (Resources → Templates): **Content**, **Rows** and **Settings** on
  the left, the page on the right. Under **Estimate** on the Content tab are the estimate's own blocks: **Estimate
  Header** (title, number, dates, address), **Prepay Offer** (the deadline, saving and two prices; only on prepay
  offers), **Program** (what's always included), **Add-ons**, **Totals**, **Notes**, **Terms** and **Accept
  Buttons**. Under **Content** are the usual ones: title, paragraph, list, image, button, table, divider, spacer,
  social, video, icons, menu and text. Drag any of them onto the page, into columns from the **Rows** tab, and
  click one to change it (colors, sizes, padding, headings, which prices show, hide on desktop or mobile).
- **Desktop and Mobile views:** design on **Desktop** first: everything there shows on computers and phones, and on
  the PDF. Then click **Mobile** (the phone button above the page): anything you change there (padding, sizes,
  colors, alignment, words) is for phones only, and leaves Desktop and the PDF as they are. A setting changed for
  phones is marked **Phones only** with **Use the computer's** to put it back, and a block with phone settings has a
  dashed outline on the Mobile view. Blocks and rows are added, moved and deleted on Desktop (so both screens have
  the same blocks); to leave one off phones use its **Hide on: Mobile**. It's all one layout, saved once: a customer
  opening the estimate on a phone (620 pixels wide or less) sees the phone settings, anyone else the Desktop ones.
  Every builder in Crewdesk works this way: email templates and saved rows, lawn tips and job postings.
- **PDF view:** the PDF starts as Desktop's. Click **PDF** and the page is shown as the PDF draws it, with the real
  PDF beside it (redrawn a moment after each change; on a narrow screen it's under the page). Click anything on the
  page and what you change there (padding, sizes, colors, alignment, words, such as the **Title at the top right**)
  is for the PDF only: the page customers open, on a computer or a phone, stays as it is. A setting changed for the
  PDF is marked **PDF only** with **Use the computer's** to put it back, and a block with PDF settings has a dashed
  outline on the PDF view. To leave a block or row off the PDF only, switch on its **Hide on the PDF** (a block
  hidden on Desktop can be switched back on for the PDF the same way). Blocks and rows are added, moved and deleted
  on Desktop. Changes made on Desktop still show on the PDF unless the PDF has its own setting for them.
- **Colors:** every part of an estimate has colors of its own. The header has its title, text and **Total's color**
  (the total beside the title); **Program** and **Add-ons** have a **Text color** (the services' names) and a **Price
  color**; **Totals** has a **Text color** and a **Total's color** (the Total and If you prepay lines); the offer box,
  Notes, Terms, the buttons, headings, rows, columns and the page have theirs. Blank keeps the page's own. Set on
  Desktop, they show on the page and the PDF; set on **Mobile**, they're for phones only (the PDF keeps Desktop's);
  set on **PDF**, they're for the PDF only.
- **The buttons, step by step:** click the **Accept Buttons** block and the panel shows a flow chart of the steps a
  customer goes through: **Buttons**, then each button's box and what follows it (**Accept** → **Card page** → **Thank
  you** → **Accepted**; **Ask for changes** → **Sent page** → **Sent**; **Decline** → **Declined page** → **Declined**; or
  **Pre Pay** and **Pay As We Go** on an offer), and **Expired**. The last step on each line is the estimate opened
  again later, with the line under its header. Click a step and the page shows that screen, and the panel holds only that step's
  words, nothing else from the page. Under them, **Next: …** opens the step after it (and **←** the one before), so
  you can follow a button all the way through. Clicking words on the page opens the step they're on, including the
  lines under the header once it's answered. Words on more than one box (**Back**, **Your name**, the note box) say
  so: changing them changes every box.
- **Changing any words:** every estimate block has its fixed words in boxes under **Wording** (the Accept Buttons'
  boxes and the lines once it's answered are in its steps, above; **On the PDF** stays with the buttons): the header's "Estimate 1001 for …" line and the PDF's
  "ESTIMATE", "Prepared for" and number labels; the offer box's "Prepay now" and "Pay as we go"; the Program and
  Add-ons' "for the season", "per application", "Recommended", "optional" and the PDF's column headings; the totals'
  "Subtotal", "Total", "Prepay discount", "If you prepay", "Prepaid"; and the Accept steps' headings, boxes, Back and
  Send, and the PDF's "Accept online" and signature lines. A box left blank shows its standard words greyed and
  keeps them. Words can hold **Merge tags**. A box says when it's on the page only or the PDF only.
  - **Renaming a button renames what it opens:** change **Ask for changes** to "What can we help you with?" and the
    box it opens is headed "What can we help you with?" too and asks for "Your message", and once they've sent it the
    line under the header reads "Your message: … We'll be in touch soon." instead of "You asked for changes: … We'll
    send an updated estimate.". **Accept** and **Decline** head their boxes the same way. Words you type yourself
    (under **After a Button Is Pressed** and **Once It's Answered**) still win.
  - **Once it's answered** (the Accept Buttons' steps, though they show under the header): the words after "Accepted by … on …" (and on offers after "Prepaid $… on
    …" and "Accepted … on …:"), the message when it's declined, the words before and after their message once they've
    asked for changes ("You asked for changes: …", or "Your message: …" once the button is renamed), when it has expired,
    and after "This offer ended on …", and **while a card is needed** (the line in place of the thanks until a card or
    bank account is on file: "One more step: add a card or bank account so we can schedule your service"). The facts
    (who, when, how much) always lead in.
  - **Card on file step** (Accept Buttons): the screen after accepting when a card or bank account has to go on file
    (see *A card on file* under Estimates): its **Top line** ("Estimate 1007 is accepted. Thank you!"; type
    {{ESTIMATE_NUMBER}} where the number goes), **Heading**, **Why you ask**, the **Save button**, the **Link to leave it
    for later** and what it says **Once it's saved**. Blank: the standard words. They show on the customer's page.
  - **The sentences on the steps** (Accept Buttons): after Accept, after Accept with a deposit, after Pre Pay and Pay As
    We Go on an offer, and "Type your name to continue to the payment". Blank: the standard sentence with the live
    amounts; typed, your words take their place (use merge tags such as {{ESTIMATE_TITLE}}).
- **The text under Notes and Terms:** click the **Notes** or **Terms** block and type in **Text**. Left blank, each
  estimate shows its own notes or terms (typed on the estimate or its template). Typed, every estimate using the
  layout shows those words instead; add **Merge tags** such as {{ESTIMATE_NOTES}} or {{ESTIMATE_TERMS}} (the
  estimate's own) or {{CUSTOMER_FIRST_NAME}} to fill them in for each estimate. Bold, colors, links and paragraphs
  work; the PDF follows. Clicking the text on the page puts the cursor in **Text**.
- **Leaving off the subtotal:** click the **Totals** block and switch off **Subtotal line** (under **Show**). The
  Total then shows alone, on the page and the PDF; a discount or sales tax still shows on its own line. (On invoices,
  the Totals part of **Invoice Layout** has the same switch.)
- **The date line** (Estimate Header): the estimate's date and, when it has one, its good-until date. That date is
  the estimate's own **Good until**: typed on the estimate, counted from the estimate's date by its template's
  **Good for** days, or a prepay offer's deadline. **Before the good-until date** (under Wording) changes the words in
  front of it (blank: "good until"; on the PDF they're the label beside the date). The date itself follows your
  words, so there's no need for {{ESTIMATE_VALID_UNTIL}} there. **Date and good-until date** switches the line off.
- **Which merge tags are offered:** every **Merge tags** list in the estimate layout builder offers only the tags an
  estimate fills in: the customer's (name, address, phones, email, customer #, account balance), your company's, the
  estimate's (number, title, total, prices, prepay discount, good until, notes, terms, the view-and-accept link and the
  changes asked for), today's date, month and year, the customer portal and review links, and your customer and
  property fields. Invoice, work order and payment tags (and those fields) aren't offered, since they'd be blank on an
  estimate; nor are the note typed when sending, the latest call note, unsubscribe, the office's link to the estimate,
  and the card and autopay links, which belong in an email or text. A layout that already uses one keeps it.
- **Click the words on the page:** in the builder, clicking words in an estimate block (a heading, a button, "Total",
  "Prepay now"…) opens that block's settings with the cursor in those words' box, the words selected, so typing
  replaces them.
- **Removing buttons:** click **Accept Buttons**; under **Buttons**, switch off **Ask for changes**, **Decline** or
  **Pay As We Go (prepay offers)**. Accept (Pre Pay on an offer) always shows, and Pay As We Go shows anyway when
  you don't take payments online.
- **Lining text up:** every block has **Align** (left, center, right) for its heading, words and buttons; the totals
  have **Where the totals sit** (across the block, or a narrower box at the left, center or right). The PDF follows.
- **The title:** click the **Estimate Header** block and type in **Title** at the top of its settings. Left blank,
  each estimate shows its own title (from the estimate or its template, or "Estimate" and its number). Typed, every
  estimate using the layout shows those words instead; add **Merge tags** such as {{ESTIMATE_TITLE}} (the estimate's
  own title) or {{CUSTOMER_FIRST_NAME}} to fill them in for each estimate, e.g. *{{ESTIMATE_TITLE}} for
  {{CUSTOMER_FIRST_NAME}}*. Bold and colors work too; **Title size**, **Title color** and **Align** are under it. On
  the builder's page (and its **PDF**), merge tags in the estimate's blocks are filled in from the made-up estimate,
  so you see what a customer would.
- **Accept Buttons:** click the block to change each button's words (Accept, Pre Pay, Pay As We Go, Ask for
  changes, Decline). On a prepay offer the prepay choice and its button say **Pre Pay** (or the words in **Pre Pay**;
  if that's blank and you changed **Accept**, your Accept words), and regular estimates say **Accept**. Also: the
  Accept and Pre Pay button's color and its words' color (blank uses the Accent color), the other buttons' colors,
  the rounded corners, and on a prepay offer whether both choices show with their prices, the line under each, and
  the line under the buttons. Those lines, the blocks' headings, the offer box's first line and the add-ons' line
  have the same text toolbar as words on the page while you type in them (bold, italic, colors, highlight, links,
  emoji and **Merge tags** such as {{COMPANY_PHONE}}); the button words have a **Merge tags…** list under them.
- **Words** are typed right on the page, with bold, colors, links and **Merge tags** such as
  {{CUSTOMER_FIRST_NAME}} and {{PREPAY_SAVINGS}}, filled in for each customer. **Images** upload from your
  computer; your logo is in Settings → **Company Info**.
- **Settings** (the tab): the page's width, colors, default font, link color and **Accent color** (the buttons,
  checkboxes and offer box).
- **The pages after an answer** (the Accept Buttons' steps): **The card page (when a card on file is required)**:
  its top line, heading, **Instructions above the card form** (a box with bold, colors, links, lists and merge tags;
  blank: "We need a card or bank account on file before we can schedule your service…"), the Save button and the
  "I'll do this later" link. **The thank-you page**: its heading ("Thank You!"; "All Set, {{CUSTOMER_FIRST_NAME}}!"
  works too), **Next steps** (a box the same way: when you'll be in touch, what happens next), and the line above the
  heading once a card was just saved. **The page once they've sent "Ask for changes"** and **The page once it's
  declined**: a heading and a **Next steps** box each. **View your estimate** is on all of them. These pages show on
  the page only, never on the PDF.
- **Seeing it:** the buttons at the top of the page show it on a **computer**, a **phone**, or as the **PDF**.
  **Show it as** switches the made-up estimate between a prepay offer and a regular estimate. **Screen** walks
  through every step a customer sees, named with your own button words: **Before they answer**, the box each button
  opens (**After pressing "Accept"**, **After pressing "What can we help you with?"**, **After pressing "Decline"**, or
  **Pre Pay** and **Pay As We Go** on an offer), **The card page**, **The thank-you page**, **The page once they've
  sent** their changes, **The page once it's declined**, the estimate opened again once each is done, and **Once it
  has expired**. Pick one, then click
  any words on it to change them, the same as on the first screen. (Clicking a button on the page opens its words; use
  **Screen** or the Accept Buttons' steps to see what the button opens.) Whatever you're changing, the page shows the
  screen it's on. Nothing changes for customers until you **Save Layout**.
- **What customers type stays in its own box:** words typed in **Ask for changes** don't carry over if they go back
  and press **Decline** (or into Accept's note), and the other way round.
- **Saved rows** (a header, a footer) are shared with your email templates: drop one in from the Rows tab, and a
  change to it in Templates shows on estimates too. **My header** adds your logo on your email color.
- **On the PDF:** the same blocks, colors, pictures and columns. A video, clickable social links and anything that
  can't be on paper are left off or simplified. Blocks hidden on desktop are left off the PDF too. The Estimate
  Header adds your name and address and the customer's (untick **Your name and address (PDF)** to leave yours off).
- **Defaults:** the list has two sets of ticks. Under **Default for estimates**, tick **Email** on one layout and
  **Text** on one: any regular estimate without its own layout uses them (a text uses the email default if there's
  no text default). Under **Default for prepay offers**, do the same for the estimates a prepay offer makes, so an
  offer can have its own look without picking it on every offer. An offer opened from a text with no offers' text
  default uses its email layout; with no offer defaults at all, offers use the estimates' defaults as before. One
  layout can be ticked in several places. The PDF always follows the email layout.
- **Picking one:** estimate templates, estimates and prepay offers each have **Layout from an email** (the page the
  email's link opens, and the PDF) and **Layout from a text** (the page a text's link opens). An estimate started
  from a template takes the template's; a prepay offer's estimates take the offer's, else the template's, else the
  defaults for prepay offers. On an offer the blank choice reads **Default for offers** and names the layout it means.
- **Copy** starts a new layout from one; **Delete** puts whatever used it back on the default (the layout
  goes to the [Recycle Bin](#recycle-bin)). A layout without
  **Accept Buttons** gets them at the bottom.

#### Deposits on estimates

Deposits are **off** until an admin sets them in **Settings → Company Defaults → Estimates → Deposits on estimates**.

- **Who and how much:** require a deposit from **new customers** (no invoices sent to them yet) or **every customer**.
  Set it as a $ amount or a % of the total they accept, and optionally only on estimates of at least a set total.
- **Per estimate:** on the estimate form, **Deposit to accept** is the company default, **No deposit**, or **Its own
  deposit** ($ or %). The form shows what it comes to at the current total.
- **Paying it:** on the estimate link, the customer sees the deposit with the total; it follows the options they
  tick. **Accept** asks for their name, then the card or bank form for the deposit. The estimate is accepted once the
  deposit goes through (a bank payment that's still clearing counts). You get a notification that it was accepted
  with the deposit.
- **Where the money goes:** the deposit becomes a **prepayment** on the customer's account (PP-…), booked as income
  when received like any prepayment. It's used on their invoices as they're sent (only that property's invoices when
  the estimate has a service address).
- **The Deposit box** on the estimate shows the rule, the amount, and whether it's paid, clearing or still due.
- **Accepted by phone?** **Email a deposit link** sends the customer a prepay link for the deposit.
- **No online payments set up:** customers can still accept. Their notification tells you to collect the deposit
  yourself (add a check or cash prepayment on their page).

#### Prepay offers

Billing → **Prepay Offers** sends next season's program to many customers at once, with a discount for paying the
season up front. Each customer gets their own estimate, priced for their lawn, from an estimate template (the
package plus add-ons they can tick, like aeration or grub control).

1. **Get the season ready.** Copy this year's package to next year's with the new round dates (**Copy** on the
   package, under Products & Services, e.g. *Eco Lawn 2027*). Copying sets this year's package to **Renew into**
   next year's. Raise prices on properties now if you're going to: the offer quotes the prices they pay now. Then
   make an estimate template with next year's package (for properties on nothing yet) and the add-ons you want to
   offer, services and packages.
2. **New Offer.** Pick the season, the template, the **prepay discount** ($ or %; a % comes off the add-ons they
   choose too, before tax), the **deadline**, **Send by** (email, text or both), and the layouts for email and text
   (see **Estimate layouts**). The **tag** (e.g. *PrePay2027*) is added to everyone who prepays. **Email template**
   and **Text template** are picked from Resources → **Templates**: Crewdesk's **Prepay offer** email and text to
   start with, or any you design in the email builder. In them, **{{ESTIMATE_PRICES}}** lists the price of each
   application rather than the package total, **{{PREPAY_SAVINGS}}** is the discount (5% or $25.00) and
   **{{ESTIMATE_LINK}}** is the customer's own page.
3. **Who Gets It.** Tick tags (e.g. last year's *PrePay2026*) and/or pick a package (everyone on this year's
   package), then **Preview**. This works before or after the packages are renewed. Each property's estimate starts
   with **what it's on now** (or waiting on a call to renew): each of its packages, for next season, with the same
   rounds it gets now, at the prices it pays now. A
   property on nothing gets the template's package, priced for its lawn. Then come the template's add-ons, leaving
   off anything it already has (a service in its program or on a recurring work order that carries on, or a
   package it's on), and leaving off an optional add-on the property has no size for (flea & tick on the back yard of
   a lot with no back yard: see *Add-ons a property has no size for* under Estimate Templates); Preview lists those
   under **Not offered**. Each customer shows their season price and their
   prepay price. These can't be picked: already sent this offer, set to **Do not renew**, on an inactive package, or
   no lawn size for a service priced by size. Fix it and preview
   again. Untick anyone you don't want, then **Send to …**. They go out in the background; the page fills in as they
   do.
4. **What the customer sees:** their program, the add-ons to tick, and two buttons. **Accept** prepays the season
   now, less the discount, by card or bank. **Pay As We Go** accepts it at the full price, billed as each service is
   done. There's **no Decline or Ask for changes**: the service renews every year, so the page tells them to call or
   email you to make changes or cancel. Without online payments set up, only Pay As We Go shows, with a note to call
   you to prepay.
5. **When they prepay:** the estimate is accepted, the payment becomes a **prepayment** on their account (PP-…,
   used on their invoices as the work is done, and only for what they prepaid: the program's services and the add-ons
   they chose, at that property), and the offer's tag is added to them (made if you don't have it
   yet). You get a notification either way.
6. **The offer's page** shows how many were sent, opened, prepaid, chose Pay As We Go, and are still waiting, with
   the money prepaid so far. **Couldn't Send** lists anyone with no email or mobile number; add it on the customer
   and **Send Again**.
   - **Offers are bulk email:** the same message to many customers, so each email carries an **Unsubscribe** link,
     and customers who unsubscribed from email aren't emailed the offer (Preview and Couldn't Send say so; text it
     to them, or send them their own estimate from the estimate page). With Postmark, offers go out on its
     **Broadcast** stream, and Crewdesk won't send one until that stream is set up on the server.
7. **The deadline ends the whole offer:** after that day, neither button works online. To keep it going, **Edit**
   the offer and pick a later deadline (its open estimates move with it).

Accepted offers work like any accepted estimate: **Start the Package** (or the setting **Start a package as soon as
the customer accepts its estimate**) puts the property on the package, and add-ons become one-time work orders on the
waiting list. Accepted before the package is renewed: next season's package waits on the property as **Starts at
renewal** (nothing on the waiting list), and starts with next season's dates when you renew the package. Its add-ons
are eligible from January 1 of the offer's season, so they stay off this season's waiting list too. Already
renewed onto the package for that season: it's left as it is, and only its add-ons are made. One waiting on a call
to renew is renewed by it. To find who prepaid, filter the Customers list by the tag.

### Templates

**Resources → Templates** (Customers & billing managers) holds the emails and texts Crewdesk sends. The first two
tabs, **Email Templates** and **Sent / History**, are laid out like Homeworks, with the same kind of drag-and-drop
template builder. **Text Templates**, **Estimate Templates**, **Estimate Layouts**, **Invoice Layout** (admins in
Customers & billing) and **Defaults** follow (Estimate Templates and Estimate Layouts are described under Estimates,
Invoice Layout under Invoices).

- **Email Templates:** the **Templates List** is on top; each template has a pencil (edit), a trash can (delete)
  and a copy icon. Clicking a name opens it too. Underneath are **Template Name**, **Subject** (with **Insert
  Tags** for the customer's name and the like) and the builder, then **Create Template** or **Update Template**
  (and **Cancel** while you're changing one).
- **Search templates** (top right of the list) narrows the list as you type.
- **Used by** on a template's line means it's already going out: hover over it to see which automations and
  sequences send it, and whether it's the template for every invoice, estimate or receipt (**Defaults**). When
  you **Update** a template that's in use, Crewdesk names what will change and asks first.
- **The builder** has a dark bar on top (**Actions**, **Show structure**, **Help**), three tabs on the left and
  the email on the right:
  - **Content:** the blocks: Title, Paragraph, List, Image, Button, Table, Divider, Spacer, Social, HTML, Video,
    Icons, Menu and Text. Drag one onto the email (a blue **Drop it here** line shows where it lands), or just
    click it to add it under the block you've picked.
  - **Rows:** layouts of one to six columns. Drag one onto the email or click it. Blocks go inside a row's columns.
    Switch the list from **Empty** to **Saved rows** for the rows you've kept (see **Saved rows** below).
  - **Settings:** how wide the email is, left or centered, the background colors, the default font, the link
    color, the **preheader** (the short line inboxes show after the subject) and who the template is for
    (customers or your team).
  - **Click a block** to change it: its **Content properties** open on the left (font, size, colors, alignment,
    padding, links, hide on desktop or phone). The small bar above it deletes or copies it; the round handle
    drags it somewhere else. **Click a row** (or its **Row** tab) for its backgrounds, border, columns and whether
    its columns stack on a phone.
  - **Words are typed right on the email.** While you type, a bar offers bold, italic, underline, strikethrough,
    text and highlight colors, special characters, emoji, links and **Merge tags** (the fill-ins).
  - **Images:** **Add image**, **Browse**, or drop a picture on the block (JPEG, PNG or GIF, up to 5 MB). It's
    stored in Crewdesk.
  - **Desktop and Mobile:** the two buttons at the top left of the email. Design on **Desktop** first: what you
    set there goes to computers and phones. Then click **Mobile**: anything you change there (padding, sizes,
    colors, alignment, words, a picture) is for phones only and leaves Desktop as it is. A setting changed for
    phones is marked **Phones only** with **Use the computer's** to put it back. Blocks and rows are added, moved
    and deleted on Desktop, so both have the same blocks (to leave one off phones, use its **Hide on: Mobile**).
    The email's width, alignment and preheader are set on Desktop only. It's one template, saved once: a row
    with phone settings goes in the email twice, and the reader's email app shows the copy for its screen (an
    email app that can't tell, such as Outlook on a computer, shows the Desktop one). Saved rows work the same
    way, and the template's plain-text version has the words once. Undo and redo are at the bottom right.
  - **Actions → Preview** shows the finished email at desktop, tablet or phone width, with example values or
    filled in for a customer you pick. **Actions → Send test** emails it to any address (yours by default), with
    the fill-ins shown as example values.
- **Saved rows** are rows you design once and use in every template, like a header or a footer.
  - **Save one:** click a row, then **Save this row to reuse** and give it a name. It's now in **Rows → Saved
    rows**; drag it onto any template, or click it to add it at the end.
  - **It's the same everywhere.** On the email a saved row is marked **Saved row: (name)** and can't be typed in
    there. Click it, then **Edit saved row**: it opens by itself, and **Save row** changes every template that
    uses it (the page says how many). **Unlink** makes it that one template's own row again.
  - **Deleting** a saved row (the × in the list) leaves it in each template as that template's own row.
- **My header** (**Rows → Saved rows → My header**) makes the saved row **Header**: your logo (or your company
  name, until a logo is added in **Settings → Company info**) on a background, over a line of your color. Crewdesk
  reads starting colors from your logo; change the **Background** and the **Line and buttons** color and the
  preview follows. The second color is also what new **Button** blocks start in. Open it again any time to
  change the colors everywhere at once.
- **Homeworks' header pictures:** templates brought in from Homeworks show Homeworks' own artwork on top, kept on
  Homeworks' servers, so it stops showing if Homeworks takes it down. While any template has one, a notice at the
  top of the page says how many. **Use my own header…** (admins) puts your **Header** in every one of them and
  takes those pictures out. Where a picture named what the email is about (like "Estimate Accepted"), a title
  says it instead. The wording of the emails isn't touched.
- **Tags (fill-ins)** are the same names Homeworks uses, e.g. `{{CUSTOMER_FIRST_NAME}}`, `{{INVOICE_BALANCE}}`,
  `{{ESTIMATE_LINK}}`, `{{EVENT_DATE}}`, `{{REVIEW_PAGE}}`. Tags about an invoice, estimate, work order or payment
  are filled in when the email is about one, and left empty otherwise. A link tag shows as words ("View and pay
  your invoice"), or put it in a **Button**'s Url. In a text, it's the address.
  - **Your own fields are tags too.** Every custom field on customers, properties, work orders and invoices
    (Settings → Custom fields) is in the tag pickers under **Your fields**, named after the field: "Gate color" on
    a customer is `{{CUSTOMER_FIELD_GATE_COLOR}}`, "Grass type" on a property is `{{PROPERTY_FIELD_GRASS_TYPE}}`,
    and work order and invoice fields start `WORK_ORDER_FIELD_` and `INVOICE_FIELD_`. They work in emails,
    texts, the email builder and letters. A customer's and a property's fill in for any message to that customer
    (the property is the one the message is about, else their first); a work order's or an invoice's fill in only
    when the message is about one, like the other work order and invoice tags. A blank field fills in as nothing.
    Of Crewdesk's own property fields only the **lawn sizes** are offered (front, back, other and total): the gate
    code, pets and the notes for the crew are not, so they can't end up in a message sent to many people.
    **Renaming a field changes its tag**, so check the templates that use it; the preview names any tag it doesn't
    know. If two fields on the same kind of record have names that come to the same tag, each gets a few
    characters of its own on the end, and the picker shows which is which.
  - About the work: `{{EMPLOYEE_FIRST_NAME}}` and `{{EMPLOYEE_LAST_NAME}}` (whoever finished or skipped the visit,
    or the first person it's assigned to), `{{EVENT_NOTES}}` (the notes written when it was finished) and
    `{{PROPERTY_NOT_SERVICED_REASON}}` (why a visit was skipped).
  - `{{INVOICE_TAX}}` is the sales tax on the invoice. `{{UNSUBSCRIBE}}` is an unsubscribe link you can place
    yourself (one is added at the bottom either way).
- **What's added when it's sent:** your company name, address, phone and website underneath, and an
  **Unsubscribe** link on emails that aren't bills.
- **Templates from Homeworks** open as the same blocks they had there. **Import** (admins, top right) takes the
  Homeworks file Crewdesk made: each template comes in once, and a newer file brings a template up to date only
  if nobody has changed it in Crewdesk.
- **Templates written before the builder** open as blocks too, with your logo on top as those emails had. Until
  you save one from the builder it keeps going out exactly as before.
- **Crewdesk's own templates** (Invoice, Estimate and Payment receipt) keep their names and can't be deleted.
  Open one, then **Settings → Reset to Crewdesk's wording** puts it back.
- **Day-change messages:** what customers get when their work's day changes is yours to word, one email and one
  text for each: **Reschedule (Crewdesk)** (work scheduled from the waiting list, or moved to another day in Edit
  work orders), **Moved for the weather (Crewdesk)** (picked in Edit work orders when the weather moves it) and **Back to the
  waiting list (Crewdesk)** (Edit work orders sends it back). Four more are there to pick from in Edit work
  orders' **Reschedule Notification**: **Moved at your request**, **We're running behind**, **Coming sooner** and
  **Better timing for your lawn** (Reschedule and Moved for the weather are in that menu too). They go out only when the box to tell customers
  is ticked, to each customer the way they asked (their Pre Visit Notification: a text or an email), and to the
  property's contacts ticked for service notifications. The fill-ins for them: `{{EVENT_DATE}}` (the new day),
  `{{EVENT_PREVIOUS_DATE}}` (the day it was on), `{{EVENT_SERVICE}}` (its first service in lowercase, "lawn
  treatment"), `{{EVENT_PROPERTY_STREET}}`, `{{EVENT_ARRIVAL_WINDOW}}` ("between 9:00 AM and 12:00 PM", or "during
  the day") and `{{EVENT_CHANGE_REASON}}` ("rain", "wind", "not being able to get in", "your request" or "a change
  in our schedule", to read after "because of"). Each says in the editor when it goes out. Texts send from your
  texting number; emails go out under your company name, with replies to your company email, and are kept with
  the customer's emails. **Reset to Crewdesk's wording** puts the original back.
- **Sent / History:** every invoice, estimate, receipt and template email, with a **Search**: Email ID, Subject,
  Content (**View** shows what was sent), Recipient, Status, Sent Time, Open Time, Open Count and Notes (the
  template used, or why it failed). Opens come from a tiny image in the email; some mail apps load it on their
  own, so treat opens as a hint.
- **Text Templates:** plain text (emoji are fine), with the list on the left and a preview that shows how many
  texts one send takes: 160 characters fit in one, or 70 once there's an emoji or special character.
- **Defaults:** which template goes out when you **Send** an invoice or estimate, and when a customer pays
  online; whether the PDF is attached; and your **review link** for `{{REVIEW_PAGE}}`. An invoice or estimate text
  goes when **Text** is ticked in its Send box (it starts ticked whenever the customer can get a text), and on
  auto-send to customers whose invoices are set to go **by text** (admins).

### Texting Customers

Texts go from your **Talkroute number**, so customers keep texting the number they know. **Resources → Text** (and
the chat bubble at the top right, which shows how many conversations have something unread) is laid out like
Homeworks' Text page.

- **Connecting:** **Settings → Integrations → Texting (Talkroute)**. The owner pastes the **API key** from Talkroute
  (it starts with `tr_live_`) and presses **Find my numbers**; Crewdesk lists the Talkroute numbers that can text,
  and the owner picks the one customers text and presses **Connect**. Crewdesk then asks Talkroute to tell it about
  every new text, so texts arrive as they're sent. **Send a test text to my phone** checks it end to end.
  - Reading texts works with any Talkroute API access. **Sending** through the API needs Talkroute's **bulk
    texting plan**; without it a send fails with a message saying so.
  - A number Talkroute lists as *not registered for business texting* can connect, but carriers may block its texts
    until it's registered with Talkroute (10DLC).
  - Texts sent from Talkroute's own app or website show up in the Crewdesk conversation too.
- **Who's told when a text comes in:** in **Settings → Company Defaults → Customer Messages → Who's told about new texts**, tick the people. Each one gets a notification on their
  phone (and in their Crewdesk inbox) for every incoming text; tapping it opens the conversation. The people ticked
  can read and answer texts on Resources → Text and in the phone app even if they aren't Customers & billing
  managers (they see the customer's name, not the customer's page). With nobody ticked, the Customers & billing
  managers are told. Each person can still tune it under **Notification settings → Text messages**.
- **Text Messages** (the first tab): every conversation, newest first, with the open one beside the list.
  - **All / Unread / Mine / Open / Done / Unknown** (two lines of three, above the search box) narrows the
    list; the search box finds a name, a number or words in a text. **Unknown** lists the conversations with
    numbers that aren't on a customer or anyone on your team yet (the top of such a conversation says "not a
    customer yet"). Rest the pointer on a tab to read what it lists.
  - Click a conversation to read it. Type in the box and press **Send**. **Insert Customer / Company Info** adds a
    tag (filled in for that customer), **Insert Template** drops in a text template, and the line underneath counts
    words and characters and says when a long text will go as more than one.
  - **Mark unread** puts it back under Unread for later. **Open / Done** marks a conversation dealt with; a new
    reply opens it again. **Delete Messages** (the owner only, with [Deleting](#recycle-bin) turned on) takes the conversation off the list and sends its
    texts, notes and pictures to the [Recycle Bin](#recycle-bin), where the owner can put them back (they also
    stay in Talkroute). A text written to go later is dropped and not sent, and a number that replied STOP still
    can't be texted.
  - A text from a number that isn't on a customer shows the number, with two choices (Customers & billing
    managers). A text from someone on your team is filed under their name.
    - **New lead or customer…** opens a short form with the number filled in. Pick **Lead** (the usual choice
      for someone asking) or **Customer**, type a name, and add an email and service address if you have them.
      **Already in Crewdesk?** lists people with the same phone, email, name or service address as you type, each
      with **File under them instead**, so nobody is added twice. **Add lead** makes the record with the number
      on it and files the conversation, and any past calls from the number, under it. A lead's **Agreed to
      offers by text** stays unticked; a customer added here has it ticked unless you untick it in the form.
    - **file it under a customer…** finds someone you already have. **Also save this number on their record**
      (ticked to begin with) puts the number in their phone box if it's empty, else their other phone, else adds
      it as a contact, so their next text or call finds them by itself. Untick it to move only the conversation
      (a neighbour texting about someone's gate, say).
    - A number that was unknown when it first texted files itself the next time it texts, once it's on a
      customer's record.
  - To text someone who isn't in the list yet, use **Send Text Messages** (one person's text goes right away and
    starts the conversation here), or the text icon on their customer page.
- **Send Text Messages** (the second tab): pick a **Template** or write the message, then pick who gets it in the
  box on the right: **Customers**, **Groups**, **Employees**, **Trucks** or a **Number**. Add as many as you like.
  One person's text goes right away. More than one are lined up and go out a few a minute (carriers slow or block a
  burst); **Messages History** shows how many have gone, any that didn't, and who was left out and why (no mobile
  number, replied STOP, a sample customer, or the same number twice). **Stop** drops what hasn't gone yet.
  - **Everyone on it gets it,** whatever the text is about: a schedule change, a reminder or an offer. (If you've
    turned on **only send offers to customers who have agreed**, you're asked **What is this text?** first; see
    **Offers by text** below.)
  - **Group texts:** on the Groups tab, **Add Group Text** (Customers & billing managers) opens a box. Give it a
    **Group Name**, then pick who's in it from three tabs, without scrolling through everyone:
    - **Customers:** search by name, phone, email or address, and **+ Filter** narrows them with the same filters as
      the Customers list (tags, type, city, ZIP, a service, balance and the rest). Active customers and leads are
      shown; add a Status filter for inactive ones.
    - **Properties:** search by address, city, ZIP or customer, **Map Code starts with**, **Property tags** and
      **Customer tags** (any of the ones ticked). Each property adds its bill-to customer.
    - **Employees:** search, or pick a crew.
    - Tick people one at a time, or **Add all** for everyone the list shows (all pages). Anyone who can't be texted
      (no mobile number, replied STOP, a property with no bill-to) is greyed out and left out. **In this group** on
      the right lists who's in it (× takes one out, **Remove all** starts over).
    - **Add Group Text** saves it and puts it in **Send Messages To**, ready for the message. The pencil beside a
      group opens the same box to change its name or who's in it (**Save Group Text**); the red × deletes it.
- **Text Message Templates** opens Resources → Templates, where text templates are kept.
- **Error Log:** texts that didn't go, with the date, what Talkroute said, and the number.
- **From the Customers page:** **Send ▾ → Text N customers…** texts the customers ticked (or everyone the list
  matches), each with their own tags filled in. Until texting is connected it offers their phone numbers to copy.
- **On a customer's page:** **Communication** shows their texts as a conversation with a box to write one.
- **Who can be texted:** their phone (or other phone) on file. A customer who replies **STOP** isn't texted again
  until they reply **START**; their page and the conversation say so.
- **Asked first when Agreed to texts is off:** whenever someone sends a text by hand to a customer, lead or contact
  whose **Agreed to texts** switch is off, a box asks before it goes, so a forgotten switch gets noticed. It happens
  everywhere a text is sent: an estimate's or invoice's **Send** (by text), the **Texts** box on a customer's page, a
  conversation in **Text Messages** (words or a picture), **New message**, the set-up-autopay / add-a-card link, a
  chemical application's **Text it**, and in the phone app: an estimate, **Text the pay link**, and texting from a
  property or a conversation.
  - **They agreed: switch it on and send** records that they said yes (your name and the time go on their record,
    under **Service texts record**) and sends it. Use it only when they've told you yes.
  - **Send without it** sends it as it is and changes nothing. (Not offered for an invoice or estimate when your
    settings send those by text only to people who agreed: then the text can't go without it.)
  - **Go back** sends nothing; what you wrote stays.
  - A typed number nobody on file has gets **Send without it** or **Go back** only: there's no switch to turn on.
  - **To several people at once** (the Customers page's **Send ▾ → Text**, the waiting list, the dispatch board, New
    message with more than one person, a prepay offer by text): the box lists who hasn't agreed, then **Send to all
    anyway**, **Send only to those who agreed** (a prepay offer: **Leave them out for now**), or **Go back**. It never
    switches anyone on for you: do that on each one's page once they've said yes. A prepay offer's preview also marks
    them "hasn't agreed to texts".
  - Texts that go by themselves (automations, reminders, On my way, invoices that send themselves) aren't asked about:
    nobody is there to answer. They follow their own switches and STOP, and the setting below.
- **Offers by text:** an offer or news goes to every customer who can be texted, like any other text. What
  covers it is your texting authorization: the box customers tick on your website's request form, and your
  terms. A customer who replies **STOP** is always left out, of offers and everything else.
  - **Holding offers to customers who agreed (optional):** if you'd rather each customer agree to offers
    themselves, turn on **Settings → Company Defaults → Customer Messages → Offers by text need agreement**. It's off unless you turn it on. With it on:
    - Before a text goes to more than one customer (or typed number), or to a group, you say **What is this
      text?** **About their service** (a delay, a schedule change, a reminder) still goes to everyone who can be
      texted. **An offer or news** goes only to customers who agreed; the rest are left out and listed ("Hasn't
      agreed to offers by text"), and typed numbers are left out too, since there's no record for them. An offer
      shows in Messages History as **Offer · ...**. One customer's text isn't asked.
    - **Asking in the portal:** the tick under it, **Ask customers in the portal**, puts a **Text me offers and
      news** box in the customer portal, beside the words they agree to. Their answer is kept with the date, time
      and their device.
    - **Recording it yourself:** in the **Texts** box on a customer's page, a manager ticks **Agreed to offers
      and news by text** when the customer has told them so. The manager's name, the date and the time go on
      the record. **Offers by text record** in the same box lists every change.
    - Replying **STOP** ends the agreement (START turns texts back on, but not offers: they agree again). A new
      mobile number ends it too, since they agreed for the old one.
    - The Customers list's **Agreed to offers by text** filter finds who has agreed (it finds nobody while this
      is off and nobody has been recorded).
- **Invoices and estimates by text, only to customers who agreed (optional):** as it comes, an invoice, an
  estimate, an estimate reminder or a receipt goes by text to any customer set to get them that way, unless
  they replied STOP. If you'd rather those go by text only to customers whose own agreement is on record, turn
  on **Settings → Company Defaults → Customer Messages → Invoices and estimates by text need agreement**. It's off unless you turn it on.
  - **Where an agreement comes from.** These are recorded whether the setting is on or off, so they're
    already there if you turn it on: the texts box ticked on your website's request form (with the words they
    saw); and a manager's tick, **Agreed to texts about
    their service**, in the **Texts** box on the customer's page, for someone who told you so (your name, the
    date and the time go on the record). (Customers who chose **A text** under Before a Visit in the portal,
    while the portal had that box, keep the agreement they gave there.) **Service texts record** in the same box lists every change. Website
    requests that came in before this was added were recorded when it was installed.
  - **With it on,** a customer without an agreement isn't texted an invoice, estimate, reminder or receipt.
    Pressing Send with **Text** ticked says so before anything goes ("Not texted: ... hasn't agreed to texts
    about their service. Send it by email or paper"): nothing is sent and the invoice isn't numbered, the same
    as for a customer who replied STOP. Untick Text and send it by email or paper, or record their agreement
    first. Invoices that send themselves fall back to email or paper for those customers, and an estimate
    reminder or a receipt leaves the text out (its email still goes, when they get one).
  - Replying **STOP** ends the agreement, and so does a new mobile number, since they agreed for the old one.
  - **Someone else asked for a copy** (a relative who called to pay): in the Send box, type their number under
    **Text a different number instead** (or tap one of the customer's contacts listed under it). For a number with
    no agreement on file, tick **They asked for this copy**: it goes, and the customer's record says who asked, at
    what number, for which invoice or estimate, with your name and the date. It's for that one text: nothing else
    goes to that number by itself. A contact who agreed to texts needs no tick. The customer's own STOP doesn't stop
    a copy to someone else's number (that number's own STOP does).
  - The Customers list's **Agreed to texts about their service** filter finds who has agreed, so you can see
    who would be left out before you turn it on.
  - It doesn't change texts you type to one customer, or automations sent to the customer: those follow their own
    switches and STOP. It does hold the service notifications sent to **contacts** (below): a contact without an
    agreement gets them by email when they have one, else not at all (the step's details say so).
- **Texts and the people on an account:** the customer, their **Other contacts** (customer page) and the property's
  contacts (property page, **People**) each have their own **Agreed to texts** switch. Switch it on once that person
  has said yes to texts about the service; it needs their cell phone, and someone who replied STOP has to reply
  START first. Each change goes on the customer's **Service texts record** (the property's bill-to's, for a
  property's contact) with their name, the number, your name and the date. The same switch is in the Texts box on
  the customer's page for the customer themselves.
  - **Service notifications to contacts:** a contact ticked for **Service notifications** (Other contacts) or
    **Receive service notifications for this property** (People) hears what the customer hears about the service:
    the **reminder before a work order**, **On my way**, Crewdesk's **Service completed** message, a visit
    **scheduled, moved or sent back to the waiting list**, and the **notice after a chemical application**. They get
    a short message of their own (not the customer's template, which may carry the customer's account links). A
    customer's contact is texted at their cell phone, else emailed; a property's contact goes by their Form of
    Contact. Only automations you've turned on send anything.
  - **A contact's STOP is theirs:** it stops texts to them and ends their agreement; the customer's own texts go on.
  - **From the website:** a request whose texts box was ticked switches the agreement on for that person by itself,
    with the words they saw, when the number on the form is the one they're texted at. (One that matched their
    other phone doesn't: the agreement was for the number typed.) Unticked, it stays off.
- **Pictures:** a picture a customer texts shows in the conversation (click it to see it full size) and is also
  put with the customer's **photos and documents**, captioned "Texted to us" with the date. To text one back,
  press **Picture** under the message box and pick a JPG, PNG or GIF; whatever is typed in the box goes with it.
  Photos are shrunk before they go, because carriers turn away large ones.
- **Notes:** switch the box under a conversation from **Text** to **Note** to write something for the office
  ("called her back, she'll decide Friday"). A note sits in the conversation in yellow and is never sent.
- **Whose conversation it is:** the box at the top of a conversation says **Everyone's** or a person's name. Give
  it to one person and only they are told about its texts from then on (they get a notification saying it's
  theirs). **Mine** in the list shows the ones given to you. Set it back to Everyone's to hand it back.
- **Create ▾** on a conversation: **To-do from their last text** makes a to-do for you, due today, with what they
  said and the customer on it. **Work order…** and **Estimate…** open a new one for that customer with what they
  said already in the notes.
- **Quick replies:** answers you send often. Type one in the box, open **Quick replies ▾** and press **Save
  what's in the box as a quick reply**; after that it's a click away for everyone. The × deletes one.
- **Send later:** press **Send later…**, pick the date and time, then **Schedule**. The text waits at the bottom
  of the conversation ("Goes Nov 27, 8:00 AM") with **Take it back** beside it until it goes. Sends to several
  people can wait the same way; **Take back** is under Messages History.
- **Quiet hours:** each person can tick **Quiet hours** at the top of Resources → Text and set a start and end
  (9:00 PM to 7:00 AM, say). During them, texts still land in their Crewdesk inbox but their phone doesn't buzz.
  Admins can set them for each person under Settings → Integrations.
- **After-hours reply** (Settings → Company Defaults → Customer Messages): tick it, write the reply, and set the hours the office is open
  each day. A text that arrives while the office is closed gets that reply by itself, once per conversation every
  8 hours, and never to someone who replied STOP or to your own team.
- **Missed-call text** (Settings → Company Defaults → Customer Messages): tick it and write the text. When a call to your number is missed
  or goes to voicemail, the caller is texted (at most once per number every 8 hours).
- **STOP from anyone.** A reply of STOP switches texts off for that number whether or not it's on a customer yet.
  The conversation says so, a reply can't be sent, and a text to the typed number is left out ("Replied STOP").
  If the number later becomes a lead or customer, or is filed under one, the STOP comes with it and their page
  says they can't be texted until they reply START.
- **STOP confirmation** (Settings → Company Defaults → Customer Messages): tick it and write the text to send back once when someone
  replies STOP ("you're unsubscribed… reply START to get them again"). It's off until you turn it on. It goes
  once per STOP: a second STOP in a row gets no answer, and nothing goes to your own team's numbers. Before
  turning it on, text STOP to your number from a spare phone and see whether Talkroute or the carrier already
  answers; if one does, leave this off so people don't get two.
- **Portal sign-in by text** (Settings → Company Defaults → Portal → **Sign in by text**, off until you turn it on): lets customers get their
  portal sign-in code by text as well as by email. See **A code by text** under Customer portal.
- **Calls & voicemails** on a customer's page (Communication): calls to and from their number on your Talkroute
  line, missed ones marked, and each voicemail with what was said (when Talkroute wrote it out) and **Play the
  recording**.
- **Past conversations** (Settings → Integrations): **Bring in from Talkroute** copies the last 30 days, 90 days
  or year of conversations into Crewdesk as history. Nobody is notified, nothing is marked unread, and ones that
  went quiet over a month ago come in marked Done.
- **Talkroute contacts** (Settings → Integrations): **Copy customers to Talkroute** puts every customer with a
  phone number into Talkroute's contacts, so their names show in Talkroute's apps. Ones already copied are left
  alone (a later name change in Crewdesk isn't pushed), and new customers are copied overnight from then on.

### Email Replies from Customers

When a customer answers an email Crewdesk sent them (an invoice, an estimate, a reminder, a visit notice, a
message), the reply can come into Crewdesk and land on **their timeline**, kept whole. The emails customers write
to **your office address on their own** can come in the same way (see *Emails written to your office address*
below), and so can **the answers you send from your own mail app** (see *Answers sent from your mail app*). All
three are **off until you turn them on**; until then replies go to your office address as they always have.

- **What you see:** the timeline entry **Email from (their name)** shows the part they wrote, what it was *in reply
  to* (or **Written to the office address**, **Passed on by (name)**, or **Sent from their customer portal** for
  a message they wrote with *Send us a message* there), and how many files came with it. Click it, or **Show full email**, to open the email (**Reply** opens it
  ready to answer):
  - First **what they wrote**, without the old messages quoted underneath.
  - **Show full email** shows the whole email as their mail app formatted it, with the quoted thread.
    **Show it as plain text** shows the same thing as plain words. Pictures set inside the message show; pictures
    that would load from the web are left out, so the sender isn't told the email was opened.
  - **Files** they attached: click to open (pictures and PDFs) or **Save**.
  - **Reply** opens a box to write your answer right there. It starts with your name and the company, the
    cursor above them. **Attach files** adds up to 5 files (15 MB together). **Send reply** emails it to whoever
    wrote (if a spouse answered, the spouse gets it, not the address on file), under their subject, with their
    words quoted beneath yours.
    - The answer is kept on the timeline as **Reply sent to (name)**, with who sent it, and is listed under the
      email it answers (**Answered from Crewdesk**). Either opens it in full, files included.
    - What they write back lands on the timeline too.
    - While copies to the office inbox are on, the office inbox gets a copy of your answer as well (the customer
      doesn't see that), so the inbox shows the email was answered.
    - When the address that wrote isn't one on the customer's file (a spouse, or someone the email was passed
      on to), the box says so in yellow. Make sure it's them before sending anything about the account.
    - If the email doesn't go, Crewdesk says why and keeps what you typed, so you can send it again.
    - An email with no customer picked can't be answered from here until you pick the customer.
  - **Answer in your mail app** starts a reply in your own email program instead. An answer sent that way isn't
    kept in Crewdesk, unless *Answers sent from your mail app* is on: then the button puts Crewdesk's copy address
    in **Bcc** for you. Leave it there, and the answer is kept under the email it answers.
  - **Move to another customer** puts the email (and the answers sent to it) on someone else's timeline. **Set
    aside** takes it off the timeline (it's kept, and can be brought back).
- **Who is told:** everyone who manages customers gets a notification (the bell, and the phone app). A **copy
  goes to your office inbox** (the company's email on Settings → Company Info), with the files, so it can be
  answered from there as always: answering the copy writes straight to the customer. The copy can be turned off.
- **How Crewdesk knows whose it is:** each email it sends a customer asks for replies at an address of its own, so
  a reply lands on that customer's timeline whoever answers it (a spouse, a bookkeeper). An email with no such
  address goes by the sender: if exactly one customer has that address (their email, bill to email, a contact's,
  or a property's), it's theirs. Emails written to the office address always go by the sender.
- **Emails written to your office address:** customers also write to the office on their own. Crewdesk can't look
  into your mailbox, so the mailbox sends it a copy: you set the office mailbox to **forward** its mail to an
  address Crewdesk gives you, and from then on a customer's email lands on their timeline and in the Email inbox
  within a minute or two. Your office inbox keeps every email, as it does now.
  - **What comes in:** only what a customer sent, going by the sender's address (their email, bill to email, a
    contact's, or a property's). An address two customers share waits under **Needs a customer**. No copy is sent
    back to the office inbox, since the email is already there.
  - **What stays out:** everything else that reaches the office (suppliers, newsletters, spam). Crewdesk keeps
    none of it, only a line saying who it was from and its subject, for 30 days. **Show what was left out** on the
    settings card lists them, so you can see why an email didn't show up. To have someone's emails come in from
    now on, add their address to the customer (as a contact, for a spouse).
  - **Emails from an address no customer has** can instead be **held under Needs a customer** (your choice on
    the settings card), for a new lead or a customer writing from another address. Newsletters and spam still
    stay out.
  - Crewdesk's own emails that reach the office inbox (its copies of replies, notifications) are forwarded back
    by the mailbox too; Crewdesk knows them as its own and drops them. An email that reaches Crewdesk two ways
    (answered to a reply address with the office copied in) is kept once.
  - **Passing one on by hand:** an email that reached someone another way (a tech's own mailbox, say) can be
    forwarded to the same address from the office mailbox, or from the address a staff member signs in with. It's
    filed under **whoever wrote it**, marked **Passed on by (name)**, and an answer goes to the customer.
  - **Setting it up** (**Settings → Integrations → Email replies → Emails written to your office address**, a
    Customers & billing admin):
    1. Do steps 1 to 3 of *Setting it up* below first (Postmark Pro, the reply domain, the webhook address).
       Reply addresses themselves (step 4) can stay off.
    2. **Turn on**, then copy the address the card shows (it starts with `office-` and ends with your reply
       domain). Keep it to yourselves: Crewdesk trusts what arrives there as having come through your mailbox.
    3. In the office mailbox's own settings, add **automatic forwarding** to that address and keep a copy in
       the mailbox.
       - **Gmail or Google Workspace:** Settings → See all settings → **Forwarding and POP/IMAP** → **Add a
         forwarding address**. Gmail emails a **confirmation code** to that address; it shows up on the settings
         card within a minute (admins only), with the code and Gmail's link. Type the code into Gmail (or open
         the link), then pick **Forward a copy of incoming mail** and **keep Gmail's copy in the Inbox**. Press
         **Done, clear this** on the card afterwards.
       - **Zoho Mail:** first press **Watch for a confirmation** on the settings card (see below). Then in
         mailadmin.zoho.com → **Users** → the person → **Mailbox settings** → **Email forwarding**, add the address
         and leave **Delete Zoho Mail's copy** off. Zoho emails a **verification code** to the address; it shows up
         on the settings card within a minute. Type it where Zoho asks. Each mailbox that forwards (say the office
         address and the owner's) gets its own code, and the card shows them all.
       - **Outlook or Microsoft 365:** Settings → Mail → **Forwarding** → **Enable forwarding**, with **Keep a
         copy of forwarded messages** ticked. Microsoft 365 refuses forwarding to outside addresses unless your
         Microsoft 365 admin allows it, and it's the **customer** who gets the email bounced back: have it
         allowed before you turn forwarding on. Use Forwarding, not an inbox rule that "forwards" (that kind
         rewrites the email as coming from you; Crewdesk still files it by the sender named inside, but
         Forwarding is cleaner).
       - **Watch for a confirmation** (admins): a provider other than Gmail is known only by what its confirmation
         email says, so Crewdesk shows one only before anything has been forwarded, or while it's watching for one.
         Press it before you set up forwarding with such a provider, or when you **move the office mailbox to a new
         provider** (forwarding already worked from the old one). For the next 2 hours a confirmation that reaches
         the address shows up on the card, which looks again every 15 seconds. **Stop watching** ends it sooner.
         The newest five are kept until **Done, clear these**. A customer's email is never taken for one.
    4. **Try it:** send an email to the office address from an address that's on a customer's file. The card
       shows when the last forwarded email arrived and how many were taken in and left out this week.
- **Answers sent from your mail app:** an answer written in Crewdesk (**Reply**, **New email**) is kept as it's
  sent. One written in the office's own mail app (Gmail, Outlook) is kept when a **copy** of it comes to Crewdesk:
  you put an address Crewdesk gives you in **Bcc**, and what you sent the customer lands on their timeline and in
  their conversation in the Email inbox, with its files, marked **Sent from the mail app**.
  - **What you see:** an answer shows as **Reply sent to (name)**, under the email it answers (which is marked
    **Answered** and read). An email you started shows as **Email sent to (name)**. Either says who sent it: the
    staff member whose sign-in address it came from, or the name on the office mailbox. Nobody is notified and no
    copy goes to the office inbox: the office wrote it.
  - **What's kept:** only email sent **from the office address** (the company's email on Settings → Company
    Info) **or from the address a staff member signs in to Crewdesk with**, to an address that belongs to **one
    customer**: one on their file (their email, bill to email, a contact's, a property's) or one they've written
    in from.
  - **How it's tied to their email:** by the thread, like a mail app does. An answer to the office inbox's copy
    of a reply is tied by the link in the copy quoted under your answer. An answer started with **Answer in your
    mail app** is tied by its **Re:** subject. An address two customers share is settled the same way: the
    answer goes to whoever's email it answers.
  - **What isn't kept:** email to anyone who isn't a customer (a supplier, a note to your own staff), a new
    email to an address two customers share, the mailbox's automatic replies (an out-of-office), and anything
    not sent from the office address or a staff sign-in address. **Show what was left out** on the settings card
    lists these for 30 days with who each went to, its subject and why: nothing else of them is kept. To have
    one kept next time, add the address to the customer.
  - The same email reaching Crewdesk twice is kept once. Emails Crewdesk itself sent are never taken for yours.
  - **Always Bcc, never To or Cc.** In Bcc the customer doesn't see the address and their answer can't go to
    it. If it does end up in To or Cc, the email is still kept, and the settings card warns the admins with who
    it went to: **Change the address** makes a new one (the old one stops working at once, so put the new one in
    your mail app straight away), or **Keep it, clear this** if you'd rather not.
  - **Setting it up** (**Settings → Integrations → Email replies → Answers sent from your mail app**, a
    Customers & billing admin):
    1. Do steps 1 to 3 of *Setting it up* below first (Postmark Pro, the reply domain, the webhook address).
       Reply addresses and the office mailbox's forwarding can both stay off.
    2. **Turn on**, then copy the address the card shows (it starts with `sent-` and ends with your reply
       domain).
    3. Get it into Bcc on what the office sends:
       - **By hand:** add it to Bcc when you write to a customer or answer one. Saving it in your mail app's
         contacts under a name like "Crewdesk copy" makes it quick to pick.
       - **From Crewdesk:** **Answer in your mail app** on an email fills it in.
       - **Microsoft 365, on its own:** whoever looks after your Microsoft 365 can add a **mail flow rule**
         (Exchange admin center → Mail flow → Rules) that Bccs what the office mailbox sends to the address. A
         new rule can take half an hour to start working. Everything the mailbox sends then comes to Crewdesk;
         what isn't to a customer is left out as above.
       - **Google Workspace:** ask whoever looks after it whether a Gmail routing rule can copy the mailbox's
         sent mail to the address. An ordinary Gmail account has no automatic Bcc, so there it's by hand.
    4. **Try it:** answer a customer's email from your mail app with the address in Bcc. It should be in their
       conversation within a minute or two. The card shows when the last copy arrived and how many were kept
       and left out this week.
  - A copy counts **only at this address**. What the office mailbox forwards in is never taken as something
    the office sent, whatever it says it's from (anyone can send your mailbox an email that claims to be from
    you), so forwarding the mailbox doesn't do this job: the Bcc does.
- **The Email inbox** (**Resources → Email**, or the **envelope** in the top bar once replies or office-address
  emails are on; the number
  on the envelope is how many conversations have something unread): every customer's emails in one place, laid
  out like Text.
  - **Down the left, the conversations**, latest on top: one per customer, holding their emails, the answers
    sent from Crewdesk, the emails you started from here or sent from their page, what the office sent from
    its mail app when copies of that come in, and the invoices, estimates, receipts and notices Crewdesk emailed them
    (those are inside the conversation, but don't list it or move it up: see below). Each row shows who, the latest subject, its first
    words (**You:** when the latest is yours), 📎 when it has files, and a red number for what's unread.
  - **All**, **Unread** and **Needs a customer** choose what's listed. **Search** looks in names, addresses,
    subjects and what was written (the customer's and yours).
  - **Click a conversation** to read it: the emails in order, oldest first, each with what was written (without
    the old messages quoted underneath), its files, and **Answered** when it was answered from Crewdesk (or from
    the mail app, with a copy). It opens
    at the first unread email, marked **New**. Reading a conversation marks it read for everyone.
  - **Reply** at the bottom answers their latest email; **Reply** on an email answers that one. The box and what
    happens to the answer are the same as on the timeline.
  - **New email** starts an email of your own to one customer, under a subject you choose. The button above the
    list asks **who it's to** first (type a name or an email); **New email** at the bottom of a conversation
    writes to that conversation's customer.
    - **To** is the customer's email. When Crewdesk has more than one address for them, pick one: their email,
      their bill to email, a contact's, a property's (its bill to email, or a tenant or other contact there), or
      an address they've written in from. One that isn't on their file comes with a yellow caution. An address
      Crewdesk doesn't have can't be typed in: add it to the customer first (as a contact, for a spouse).
    - Give it a **Subject**, write the message (it starts with your name and the company, like a reply), and
      **Attach files** if you need to (up to 5, 15 MB together). **Send email** waits for a subject and something
      written.
    - It goes to that one person, from your company, as an ordinary email: no unsubscribe line and nothing quoted.
      It's kept in their conversation (**(your name) wrote to (them)**) and on their timeline as **Email sent to
      (name)**, with who sent it, its subject and its files. A customer who never wrote before gets a
      conversation from it.
    - **What they answer comes back** into the same conversation and onto their timeline while email replies
      are on, and can be answered with **Reply**. With replies off, their answer goes to your office address.
      While copies to the office inbox are on, the office inbox gets a copy of what you sent.
    - A customer with **no email address** on file can't be written to; the box says so and links to their page.
      Someone who **unsubscribed** from emails sent to many customers can still be written to one-to-one; the box
      reminds you, so keep it to their service or account. If the email doesn't go, Crewdesk says why and keeps
      what you typed.
    - It's for **one email to one customer**. The same email to many customers, with templates and fill-in
      fields, is still sent from the Customers page.
    - **The envelope on a customer's page** (and on a property's page, for its bill-to) opens this same box,
      already set to that customer. **use Email Customers** in it opens the box with the templates, fill-in
      fields and preview instead.
  - **Emails sent with Email Customers from a customer's page** (the envelope beside their name, then **use Email
    Customers**: a typed message with fill-in fields, or a template) are kept in their conversation too.
    - It shows as **(your name) wrote to (them)**, marked **Sent with Email Customers**, with the subject and
      what it said, and on their timeline once as **Email sent to (name)**. A customer who never wrote gets a
      conversation from it, and what they answer comes back under it while email replies are on.
    - **Show full email** shows it **as the customer got it**: the design, the pictures, your company details
      at the bottom. The **Unsubscribe** link is taken out of the kept copy (it's theirs to press: pressed from
      here it would take them off your list). **See it under Bulk Emails** opens its record there.
    - A **document** emailed to one customer (Resources → Documents) is kept the same way, with its PDF.
    - It's kept whether or not email replies are turned on, starting with emails sent from now on. Ones sent
      earlier stay on the timeline as **Email sent**, linking to Bulk Emails.
    - An email to **more than one customer** isn't put in the inbox (a mailing to your whole list would bury
      it): it's on each customer's timeline as **Email sent** and under **Bulk Emails**, as before. One that
      **didn't go** isn't kept either; the timeline says **Email didn't go** and why.
  - **Invoices, estimates, receipts and notices** Crewdesk emails a customer are kept in their conversation
    too, so what you sent and what they wrote back are in one place.
    - What's kept: an **invoice** email (sent by a person or by the automatic send), an **estimate** email, a
      **reminder about an estimate** nobody answered, an email sent by one of your **automations** (a
      day-before reminder, a past-due notice), and a **visit notice** sent by email when work is scheduled or
      moved.
    - **Receipts and notices** are kept the same way: a **payment receipt** (one receipt for a payment that
      covered several invoices names them all), a **refund notice**, a **late fee notice**, a prepayment's
      **pay link**, its **receipt** and its **refund notice**, the **notice after a chemical application**, and
      the **copy of a visit form**. They read **Receipt for Invoice 1042**, **Refund notice for Invoice 1042**,
      **Late fee notice for Invoice 1042**, **Pay link for Prepayment PP-12**, **Receipt for Prepayment
      PP-12**, **Application notice** and **Visit form (the form's name)**. The ones about an invoice have
      **Open the invoice**; an application notice and a visit form have **Open the work order**. Most go on
      their own, so they say **automatically**; a pay link, an application notice or a form copy that someone
      sent by hand has their name.
    - In the conversation it reads **Invoice 1042 emailed to (them) by (who pressed Send)**, or
      **automatically** when Crewdesk sent it on its own, with the subject, what the email said, the file
      that went with it by name, and **Open the invoice** (or **Open the estimate**). These cards are grey, to
      tell them from what people wrote.
    - **Show full email** shows it **as the customer got it**. Every link and button in that copy is switched
      off (pay, accept, unsubscribe): they're the customer's own, and pressed from here they would count as the
      customer's doing (an estimate would show as viewed). Looking at the copy doesn't count as the customer
      opening the email either. The **PDF isn't kept a second time** with each email: it's on the invoice or
      estimate (a visit form's is on the work order), one click away.
    - **They don't fill the inbox.** A customer who was only ever sent invoices isn't in the list, and sending
      someone an invoice doesn't move their conversation to the top or add to **Unread**; otherwise invoice
      day would bury the emails customers wrote. **Search** finds them all the same, and **Invoices, estimates,
      receipts & notices sent** (under the list, beside **Also kept**) lists every customer who was sent one,
      by when the last one went.
    - **When they answer one**, their email comes in under it as usual (while email replies are on), and the
      conversation is in the list from then on.
    - On their **timeline** each one shows once, as **Invoice 1042 emailed to (name)** (or **Receipt for
      Invoice 1042 emailed to (name)**, and so on), with who sent it (or **Sent automatically**) and what it
      said.
    - Kept whether or not email replies are turned on, starting with emails sent from now on. An estimate that
      goes out as part of a **prepay offer** to many customers isn't kept this way, and neither is an email
      that didn't go.
    - **Not kept in conversations:** a notice sent to one of a property's **contacts** (a tenant, say: they
      aren't the customer), anything sent by **text** (those are under **Text**), and receipts and notices
      emailed before this was added. **Sent by Crewdesk** (the tab above) still logs every email, as before.
  - **Show full email** on an email opens it whole (the quoted thread, the formatting, **Move to another
    customer**, **Answer in your mail app**, **Move to Trash**).
  - **Mark unread** leaves the conversation in Unread, for later or for someone else.
  - **Trash** takes emails off the Emails page, and nothing else: they stay on the customer's **timeline**,
    and they're still in your own mailbox (Crewdesk never signs in to it; it only gets copies).
    - **One email:** **Trash** under it in the conversation, or **Move to Trash** in its full view.
    - **A whole conversation:** the trash can on its row in the list (it shows when you point at the row; it's
      always there on a phone or tablet), or **Trash** at the top of the open conversation. What goes in is what
      that list shows of it: in the main list its emails, your answers and the invoices and notices sent to
      them; in **Automatic replies & spam**, those. **Undo** in the note at the top of the list takes them
      back out.
    - **The Trash** is under the list. Each email there says when it went in and who put it there. **Take out
      of Trash** puts it back where it was (a whole conversation at once from the top of it). An email in the
      Trash can't be answered until it's taken out.
    - When a customer whose conversation is in the Trash writes again, the conversation is back in the list
      with just the new email, and a line says how many more are in the Trash (**Show them**).
    - **Delete** (in the Trash, the owner only, with [Deleting](#recycle-bin) turned on) takes an email off the timeline too, with its files, and sends
      it to the [Recycle Bin](#recycle-bin), where the owner can put it back: it is then in the Trash again. It
      asks first. At the top of a conversation in the Trash it deletes all of that conversation's emails in the
      Trash, as one item. Nothing empties the Trash by itself.
    - What was **Set aside** before is in the Trash now, and so back on its customer's timeline.
  - **Needs a customer** holds the emails Crewdesk couldn't place, because nobody or more than one customer has
    the sender's address (My Day shows **"emails from customers need a customer picked"** when there are any).
    Everything from one address is one conversation. **Pick the customer** puts all of it on that customer's
    timeline; after that it can be answered.
  - **Kept off timelines** (under the list): **Automatic replies & spam** (out-of-office replies, delivery
    failures and what the mail service marked as spam are kept here and shown nowhere else; **Bring it back** if
    a person wrote it). The **Trash** is under it.
  - The tabs above the inbox open **Sent by Crewdesk** (every email Crewdesk sent) and **Email Templates**.
    Until email replies (or office-address emails) are turned on, or there's an email to show (one you sent a
    customer from their page), the envelope opens Sent by Crewdesk as before.
- **Setting it up** (**Settings → Integrations → Email replies**, a Customers & billing admin, once):
  1. Receiving email needs Postmark's **Pro** plan. In Postmark, open your server's **Inbound** stream.
  2. Pick a **reply domain**: a name under your own domain used for nothing else, like `reply.yourcompany.com`.
     Whoever looks after your domain adds the **MX record** Postmark shows for it, and you enter the same name in
     Postmark as the inbound domain. Type it into Crewdesk and **Save**.
  3. Copy the **webhook address** Crewdesk shows and paste it into the Inbound stream's settings in Postmark.
     Treat it like a password.
  4. **Turn on.** From then on each customer email carries its own reply address. Emails sent before that keep
     answering to your office address. **Turn off** goes back to the office address for new emails; replies to
     emails already sent still come in.
- **Good to know:**
  - It keeps your customers' emails; it isn't your mailbox. Answers you send from your own email program are
    kept only when Crewdesk's copy address is in Bcc (*Answers sent from your mail app*), and mail from or to
    anyone who isn't a customer stays in the office mailbox. A new email to a customer is
    started with **New email** in the inbox, or from their page (the envelope beside their name opens the same
    box; **use Email Customers** there has the templates and fill-in fields). All are kept in their conversation, and what they answer to either comes in
    here. The invoices, estimates, receipts and notices Crewdesk sends are kept in the conversation too (see
    above), and every email is logged under **Sent by Crewdesk**.
  - With office-address emails on and reply addresses off, a customer's reply goes to your office address and
    comes in from there, but only when it's sent from an address on their file. With reply addresses on, a reply
    lands on the right customer whoever answers it.
  - The same email is never taken in twice. Files over 15 MB each (30 MB an email) are left out; the email is kept.
  - Emails to your own staff (notifications, test sends) never carry a reply address.

### Automations

**Resources → Automations** sends emails and texts, adds or removes tags, and makes to-dos on its own when something
happens. It's laid out and worded like Homeworks' Automations page, tab for tab: **Automations**, **Sequence
Automations**, **Sequence History**, **Review Sequence**, **Text Message Templates**, **Email Templates** (these two
open Resources → Templates) and **Automation History**. A Homeworks "Visit" is a Crewdesk work order. Admins in
Customers & billing set them up; managers can see them and work Review Sequence.

- **Automations tab:** the five lists at the top (Trigger Condition, Run Time, Action, Sub Action, Status) and
  **Filter** narrow the table. The table has Homeworks' columns: Id, On - Off, Automation Name, Trigger Condition,
  Run Time, Action, Sub Action, Review, Notes, Tags and Actions (the pencil edits, the trash deletes after
  "Are you sure you want to delete this Automation?"). The **On / Off** pill turns one on or off, and the
  **Review** pill sets Review Before Execution. **11/11 Columns** picks which columns show.
- **New Automation:** Automation Name, **Trigger Condition** (Homeworks' list, in its order), **Run Time**
  (Instantly; 1, 2 or 3 Days Before The Event Happens; 2 or 15 Minutes, or 1, 3, 5, 7, 15 or 30 Days After Trigger
  Condition), **Action** (Text or Email Company Owner, Customer or Employee; Message Customer (Preferred Contact);
  Push Notification Reminder; Add a Tag; Remove a Tag) with its Text Template, Email Template, Employee or Tags, **Sub Action** (Nothing, Run Another
  Automation with Next Automation and When To Run The Next Automation, or Stop Automation, which turns it off after
  it runs once), Review Before Execution, Notes / Description and Tags (words to find it by). A new automation is
  **on** as soon as it's added, as in Homeworks. "Days Before" run times go with the "Before…" triggers (they run at
  9 AM that many days ahead); "Run at a Certain Time" asks for a date and time instead.
- **Push Notification Reminder** goes to whoever the work order or to-do is given to (and the work order's crew);
  to the owner when it's no one's.
- **Sequence Automations:** a card per sequence with its title, description and Id, and its On / Off pill. Click
  the title to read what it does ("This trigger sequence will kickstart when … wait for … then …"), with **Delete**
  and **Edit**. (A deleted automation goes to the [Recycle Bin](#recycle-bin) with its history, and comes back
  turned off if it is put back.) **New Automation Sequence** opens the editor:
  - **IF Trigger**, then **AND Condition** (all of these must be true: customer has or doesn't have a tag, has no
    card on file, has no recurring service, is inactive; estimate is a draft or has a service; to-do has a
    category; invoice is paid or partly paid) and **OR Condition** (starts another group; either group is enough).
  - **Action** adds a step with its **Waiting Period** (Instantly, or After so many Days, Hrs and Min, counted from
    the trigger), the Action and its template, employee, tag or to-do title. A sequence can also **Create & assign
    a to-do**, due 8 AM the day after it is made (once its waiting period is over).
  - **ELSE Trigger** adds another block for a different trigger; the first block whose trigger happened and whose
    conditions are true runs.
  - **Stop When** (and **OR Stop Condition**) ends it for that customer; **Stop Action** does something then, after
    its own waiting period.
  - **Review Before Execution**, and **protect the Sequence with a password**: after that, changing or deleting it
    asks for the password (the owner is never asked, and can take the password off).
- **Message Customer (Preferred Contact)** (an Action, Crewdesk's own): one step that reaches each customer the
  way they prefer. It holds a **Text Template** and an **Email Template**, and each customer gets whichever their
  **Preferred contact** says (on their Customer Info): the text, the email, or both when both are ticked. With
  nothing ticked there, it goes the way their invoices do.
  - **When that way can't be used**, the other one goes in its place, so the message still reaches them: no mobile
    number, a **STOP** reply or texting not connected sends the email; no email address or an unsubscribe sends the
    text. The History line says what went and why ("by email at … (not by text: … replied STOP to texts)").
  - A customer whose preferred contact is only **Phone call** is sent nothing; the History line says "prefers a
    phone call, so nothing was sent". (With Phone call and Text both ticked, the text goes.)
  - About an invoice or a payment, the email goes to that invoice's **bill to email**.
  - It keeps the texting hours: when a text is part of what a customer will get, the step waits for 9 AM; an
    email-only customer's goes at once.
  - **Text Customer** and **Email Customer** are unchanged: they always send that one way, to everyone.
- **Retry the Payment** (an Action, for the **Payment declined** trigger): charges what's still owed on that
  invoice to the card or bank account on file for its property at that moment (so a card the customer replaced in
  the meantime is the one charged). Whatever the automation says, Crewdesk keeps to these limits: an invoice is
  retried at most **once a day** and **4 times** in all; a bank account at most **twice**, and only after "not
  enough funds" (the banks' own rule for returned payments); never the same card again when its bank said not to
  try it (lost, stolen, closed, payments stopped by the customer); and not while a bank payment for the invoice is
  on its way. A retry that's declined on the spot doesn't start the automation over. A bank retry that comes back
  days later does count as a new decline, so the sequence starts again for it; the limits above still end it.
- **Failed payment (Crewdesk):** a ready-made sequence on the Sequence Automations tab (marked **Made by
  Crewdesk**), **switched off** until you turn it on. When a payment is declined it tells the customer right away, by their
  **preferred contact** (a **Message Customer (Preferred Contact)** step with the **Failed payment (Crewdesk)** email
  and the **Failed payment text (Crewdesk)** text: what failed, the balance, a link to pay, and their own link to
  change the card on file), retries the payment after **3 days** and again after **7 days**, then makes the office
  a **to-do**. It stops for that invoice as soon as it's paid or written off. A customer who prefers a **phone
  call** is sent nothing by the first step: they're under **Billing → Payments → Needs attention** from the start,
  and the to-do at the end is to call them. Every step can be changed (the waits, the templates, who gets the to-do); swap the
  first step for **Email Customer** or **Text Customer** to send everyone the same way. It can be turned off but
  not deleted. The email has two tags of its own: **Card or bank account that failed** and **Why the payment
  failed**.
- **On my way (Crewdesk):** a second ready-made sequence on the Sequence Automations tab (marked **Made by
  Crewdesk**), **switched off** until you turn it on. It is the **master switch** for the **On my way** button:
  while it's off, techs don't see the button and nothing is sent.
  - **Switched on:** each of today's stops that's still open shows **On my way**, in the phone app and on the work
    order's page. When the tech taps it, the customer is told **at once** that they're on the way, by their
    **preferred contact** (the **On my way text (Crewdesk)** text, the **On my way (Crewdesk)** email, or both).
    The wording says who is coming and to which address. It gives **no arrival time**. Change it in Resources →
    Templates.
  - **Who isn't sent anything:** a customer who prefers a **phone call** (the tech's stop says **Prefers a phone
    call: call ahead**, and after the tap, the number to call); a customer or property it's **turned off** for
    (their Automations tab, or the property's Automations card); and anyone before **7 AM** or after **8 PM**, when
    a text would only arrive after the tech does (an email still goes).
  - **Tenants and other contacts** ticked for the property's **service notifications** are told too, each by their
    own form of contact, whatever the customer's own preference is.
  - **Once per stop:** a second tap is refused, and work orders at the same address on the same day with the same
    crew are one stop (the customer hears once). A stop moved to another day can be tapped again that day.
  - **What it leaves behind:** the tech is shown what happened ("Message sent to … by text", or why nothing
    was), the work order says **On the way since 9:42 AM** and who tapped it, both dispatch boards show **On the
    way** beside the stop until Arrived, and the message is in the customer's texts or emails. A reply comes into
    the Texts or Email inbox as usual. The office can tap it for a crew from the work order's page.
  - **Your own version:** the trigger **Tech is On the Way to a Work Order** is in the trigger lists (last, after
    Homeworks' own), for an automation or sequence of your own. Any automation that starts on it and is switched
    on makes the button appear.
- **Service reminder (Crewdesk):** a ready-made automation on the **Automations** tab (marked **Made by
  Crewdesk**), **switched off** until you turn it on. At **9 AM the day before** a work order it reminds the
  customer it's coming, by their **preferred contact**, with the address, the day and when to expect the crew.
  - **When to expect the crew** (the `{{EVENT_ARRIVAL_WINDOW}}` tag, written to read on after "arriving"): a
    work order with its own appointment window says that ("between 1:00 PM and 3:00 PM", "after 1:00 PM"). One
    without says "during the day", unless you tick **give a two-hour arrival window from the planned route**
    under Marketing → Reminders & Reviews: then it says the two hours starting at the hour of the planned
    arrival, when the stop is on a route by 9 AM the day before. That is the plan as it stood: a route changed
    later isn't re-sent, so tick it only if tomorrow's routes are usually settled by then.
  - A customer who prefers a **phone call** is left for you to call (the History tab says so). Change the number
    of days before, the wording, or who it's for like any other automation. It is separate from a customer's
    **Pre Visit Notification**, which tells them when work is scheduled or moved.
- **Service completed (Crewdesk):** a ready-made sequence (Sequence Automations), **switched off**. When a work
  order is marked Completed, the customer is told by their preferred contact, with a link to a **service
  summary**: a page that needs no sign-in and shows one finished service. The date and time, the address, what
  was done, the tech's first name, the products applied (from the chemical record) and the next service on the
  calendar. **No prices**, and nothing about their account.
  - **The crew's notes are not on it** unless you tick **show what the crew wrote when they finished** under
    Marketing → Reminders & Reviews. They're shown word for word, so tick it only if your crews write them for
    the customer. The products can be hidden there too.
  - The link (`{{SERVICE_SUMMARY_LINK}}`) works once the work order is completed, and stops working if it's
    opened again. A text finished after 6 PM goes at 9 the next morning.
- **Review request (Crewdesk):** a ready-made sequence, **switched off**. The day after a work order is
  completed it asks the customer for a review, with your review link. See **Reminders & Reviews** under
  Marketing for the link, which services it follows, the once-a-season rule and who clicked.
- **Card on file needed (Crewdesk):** a ready-made sequence, **switched off**. When an estimate is accepted but a
  card or bank account still has to go on file before its work can be scheduled (Settings → Company Defaults →
  Cards & Autopay), it waits a **day**, then sends the customer the estimate's link (where the card step waits) by
  their preferred contact, with the **Card on file needed** email and text. It stops as soon as one is on file, or
  the requirement is lifted for them (turned off, or the customer or property exempted). Change the wait (hours or
  days) or the wording like any other. Its condition **Estimate Needs a Card on File** and its stop **A Card is on
  File for the Estimate (or None is Needed)** can go in your own sequences too.
- **Texts** only go out **9 AM to 6 PM**; one due at night waits until 9 AM (a **Message Customer (Preferred
  Contact)** step waits too, for a customer who'll get a text). **On my way** is the exception: it goes when the
  tech taps it, from **7 AM to 8 PM**.
- **Once each, from when it's on:** each runs once per thing that happened (an estimate, an invoice, a work
  order, a tag change…), and only for things that happen after it's turned on. A recurring work order counts once.
  Turning one off stops what's still waiting.
- **Review Sequence:** with Review Before Execution on, each action waits here. **View message** shows it filled
  in for that customer; **Approve** sends it and **Reject** skips it (each asks "Do you really want to…?"). The tab
  and My Day show how many are waiting.
- **Automation History** lists what automations did: ID, Date, Trigger Condition, Action and Status Message
  ("Message sent to Amy Aster at … successfully"), green when it went and red when it was skipped or failed, a page
  at a time. **Sequence History** lists every action a sequence queued, with when it was Added, Scheduled and
  Executed (PENDING until it runs); click those three headings to sort.
- **For one customer:** their page's **Automations** tab has the same filters and table, where On / Off is for that
  customer only. The switch is the customer's own, so a customer can be left out **before** an automation is
  turned on for everyone: turn it **Off** on their tab, and it stays off for them when it's switched on. Sequences
  are listed under it (Crewdesk's **Failed payment** among them), then what has run for them, with **Stop** for
  something still waiting. Under an automation's name it says when it's **off for everyone right now** (so On
  here doesn't make it run yet), and when one of their properties has it turned off on its own.
- **For one property:** the property's page has an **Automations** card (managers and up) with an On / Off for
  that property only. It lists the automations and sequences that are about something at a property: a **work
  order**, an **estimate**, an **invoice**, a **payment** or a **to-do** there. Turn one **Off** and nothing it
  would do about that property happens (no message, no payment retry, no to-do for the office), while the
  customer's other properties carry on as before. What was still waiting for that property is stopped, and the
  customer's history shows it as "Turned off for this property". Turning it back **On** works for what happens
  from then on; what was stopped stays stopped.
  - The switch is the property's own, so a property can be left out **before** an automation is turned on for
    everyone. Ones that are off for everyone are folded under **Show … more that are off for everyone**; Crewdesk's
    **Failed payment** sequence is there.
  - One runs at a property only when it's on in all three places: for everyone (Resources → Automations), for the
    bill-to customer (their Automations tab) and for the property. The card says under the name when one of the
    other two is off.
  - Automations about the customer as a whole (a new customer, a tag, a saved card) aren't listed: turn those off
    on the customer's page. An invoice or to-do with no property on it follows the customer's switch only.
  - **A new bill-to turns them back on.** What's off for a property was turned off with its bill-to in mind, so
    when the bill-to changes, the property's switches all go back to On and the new bill-to gets what everyone
    gets. The **Add a customer** box names them before you save. Turn one off again afterwards if it should stay
    off whoever pays. Adding a resident changes nothing.
  - A declined payment still shows under **Billing → Payments → Needs attention**, whatever is turned off.
  - **Many properties at once:** on the **Properties** page, tick the properties (the box in the heading ticks
    every one shown; **Select all … that match** takes everything your search and filters match, up to 5,000),
    pick the **Automation**, then **Turn off for these** or **Turn on for these**. It asks first, then says how
    many changed, how many already were that way, and how many waiting runs were stopped. Filter by Map Code, a
    tag or the bill-to's tags first to switch a whole group, for example every commercial property.
  - **Tags for many properties at once:** the same bar has **Add tag ▾** and **Remove tag ▾**. Tick the
    properties (or **Select all … that match**, up to 5,000), pick the tag, and it goes on (or comes off) every
    one of them at once. It says how many changed and how many already had it. Each property's tag history shows
    the change as a bulk one, with who made it. Filter by Map Code first to tag a whole part of town.
  - **From the map:** on **New Dispatch**, select stops with the checkboxes, by clicking pins, or with the
    **lasso** around a group of pins, then **Tag properties** in the bottom bar (under **More** when the map is
    showing). Pick the tag and **Add the tag** or **Take it off**. The tag goes on the properties those stops are
    at, each once, so it shows on every work order there from then on.
- **Who is left out:** on Resources → Automations, an automation or sequence that someone has turned off for a
  customer or a property says so under its name: "Off for **3 customers** and **2 properties**". Each number opens
  the Customers or Properties page filtered to exactly those (inactive ones included), which is the quick check
  before switching one on. The same lists can be reached from the **Automation turned off** filter on the
  Customers page and the **Automation** filter on the Properties page. Deleting an automation takes it off
  everyone's list.
- **Leaves things alone:** emails skip customers who unsubscribed, texts skip ones who replied STOP, sample
  customers are only used in the test company, and an action about a voided invoice, a work order that's no longer
  coming up or an estimate already answered is skipped.
- **Bringing in Homeworks:** **Import from Homeworks** (admins) takes the one Homeworks file Crewdesk made:
  templates first, then every automation and sequence, all **turned off**, each keeping its Homeworks Id, tags and
  notes, and listed in Homeworks' order. Turn each one on with its own On / Off pill when you're ready. An
  automation Homeworks had no template picked for needs one picked first; ones about meetings, reviews, work
  requests or tips can't run because Crewdesk doesn't have those yet (a sequence with only some such parts still
  runs the rest). When a switch won't turn on, the reason shows under that automation's name. Importing the file
  again changes nothing already here.
- Automations check every few minutes, so "Instantly" means within about five minutes.

### Documents (Letters, Contracts, Proposals)

**Resources → Documents** (Customers & billing managers) is where you write a letter, contract or proposal once
and email or print it for the customers you pick, each one filled in with that customer's own details. It's laid
out like Homeworks' Documents: the form on the left, the list on the right, and two tabs, **Documents** and
**Document Templates**. (**Team → Documents** is a different page: employees' paperwork and signatures.)

- **Document Templates** are the starting points (Thank You, Price Increase, Contract…). Give one a **Name** and
  write the **Content**, then **Create Template**. The pencil changes one; the trash deletes it. Admins can bring
  Homeworks' document templates in with **Import from Homeworks** under the list (choose the Homeworks documents
  file Crewdesk made; importing again adds nothing twice). A newer file brings a template up to date only if
  nobody has changed it in Crewdesk; ones you've changed are left as they are.
- **Documents:** pick a **Template** (it fills in the name and content; you're asked first if you'd already
  written something), change what you like, and **Create Document**. Or write one from scratch.
- **Content box:** **+** adds a heading, list, quote or line; **</>** shows the HTML; **¶** sets normal text or a
  heading; then align, **B**old, *I*talic, underline, strikethrough and link. **Insert Customer / Company Info**
  puts in a fill-in such as `{{CUSTOMER_NAME}}`, `{{CUSTOMER_ACCOUNT_BALANCE}}`, `{{COMPANY_PHONE}}` or `{{TODAY}}`
  (the same names Homeworks uses). The word count is underneath. If you type a `{{NAME}}` that isn't a fill-in,
  Crewdesk tells you when you save; it would come out blank.
- **Header - Click to show** shows the letterhead every letter is printed on: your company name, address, phone,
  email and website on the left and your logo on the right (from Settings → Company Info).
- **Documents List:** search by name. Each document has **Send Email**, **Print**, **History**, **Edit** and
  **Delete**.
- **Send Email:** pick customers from **Select Customers** (search by name or email; click one to add it, × to
  take it off; up to 200 at a time). With **Use The Selected Document As The Email Content**, the document is the
  email, in your email letterhead with an Unsubscribe link; tick **Attach PDF of document to email** to add the
  printed letter too. Or pick one of your **email templates** as the cover note, and the document goes as a PDF
  attachment. Each customer gets their own email. Customers with no email address, ones who unsubscribed and
  sample customers can't be picked.
- **Print:** pick customers, then **Print**: one PDF opens with a letter for each customer, on your letterhead,
  addressed to their billing address (or their property when there's no billing address). It's laid out for a
  standard #10 double-window envelope folded in thirds, like your invoices. Printed links show the web address.
- **Preview** (in both pop-ups, next to Send Email or Print) shows the document as one of the picked customers
  will get it, before anything is sent: the email with its subject, or the letter on its page. Choose whose with
  **Preview for**. **Open the exact page as a PDF** shows the real printed page; it doesn't count as printed.
- **To a whole list:** on the **Customers** page, filter the list or tick customers, then **Send ▾ → Document:
  email or print letters…**. It shows how many an email reaches and who's skipped and why, with a preview for the
  first customer. **Email N customers** sends it; **Print letters for the ones email can't reach** makes letters
  for customers with no email address or who unsubscribed, so everyone hears from you. Up to 5,000 customers per
  email and 2,000 letters per PDF.
- **How emails go out:** one at a time in the background, so you can keep working. **See how it's going** (and
  Customers → **Bulk emails**) shows who it was sent to, who was skipped and anything that didn't go, with **Stop
  sending** while it's still going. Each email is also on the customer's own page and in Templates → Sent / History.
  A document emailed to one customer is kept in their conversation in the Email inbox as well, with its PDF.
- **History** shows who created and changed a document and each time it was emailed (how many were sent, failed
  or skipped, with a link to **who got it**) or printed.

Homeworks' **Send By Regular Mail** (its paid stamps service) isn't in Crewdesk: print the letters and mail them.

### Visit Forms

**Resources → Visit Forms** (Customers & billing managers) is laid out like Homeworks'. A visit form is something
the crew fills in on a work order: a service checklist, a quality check, notes on the lawn or the weather, a
sign-off.

- **Forms** and **Submitted** are the two tabs on top: the forms you've made, and everything the crew has
  submitted (see **The Submitted tab** below).
- **The list** shows each form's name, when it was last changed, how many work orders it's on (and on how many
  it's been submitted), and whether it's **Auto Attached** (Yes, No, or **By service**). Small labels show a form
  that's **Needed to complete** a work order, one that **Emails the customer**, and one that **Flags answers**.
  The pencil opens it; the trash can deletes it.
- **New Form** opens the builder:
  - **Form name** on top (two forms can't share a name).
  - A form is made of **sections**. Give a section a name, then use the **Add:** row under it: **Short Text
    Field** (a one-line answer), **Long Text Field** (notes), **CheckBox** (a list to tick; **Add New Checkbox**
    adds another), **DropDown** (pick one; **Add New Option** adds another), **Yes / No**, **Number**, **Date**,
    **Photo** (the crew takes or chooses pictures, up to 12 a question; they're also kept with the work order's
    photos) and **Signature** (a signature box of its own, so one form can have, say, a technician's and a
    customer's). Type the question in each box. The last five are Crewdesk's; Homeworks has the first four.
  - **Required** under a question means the form can't be submitted until it's answered. Required questions show
    a red star.
  - **The flag (⚑)** beside a checkbox, a dropdown option or Yes / No sets what picking that answer does for the
    office: **add a tag** (to the customer and the work order) and/or **make a to-do for the office** (it goes to
    whoever made the work order, named after the question and the answer, with the customer on it). For example:
    "Pest damage seen? Yes" adds the tag "Pest follow-up" and makes a to-do. Each answer does this once.
  - The small arrows move a question (or a section) up or down; the trash can or × removes it.
  - **Accept Signature with this form** adds a signature box at the end; change its label if you like
    (for example "Customer signature") and tick **Required** if the form can't go in without it.
  - **Add New Section** starts another section.
  - **Automatically attach to new work orders** puts the form on every new work order (it can still be taken off
    any one of them).
  - **Or attach to new work orders that include one of these services:** pick price-list services, and the form
    goes only on new work orders with one of them (a grub treatment checklist on grub treatments, not on mowing).
    On the work order form it's picked as soon as the service is added to a line.
  - **Must be submitted before the work order can be marked Completed:** the crew gets "Submit the form before
    marking it Completed" until it's in. The work order shows **Needed before Completed** beside the form.
  - **Email the customer a copy when the work order is completed** is off unless you tick it. With it on, the
    customer gets the submitted form as a PDF when the work order is marked Completed (or right away, if it's
    submitted after that). It's sent once, never to sample customers, and only if the customer has an email
    address that's working. The wording is the **Visit form copy (Crewdesk)** email under Resources → Templates.
    With it off, nothing is sent unless someone presses **Email to customer** on a submitted form.
  - **Preview** shows the form as the crew will see it (try it; nothing is saved) and can **Print** a blank copy.
  - **Save Form** saves it. Leftover empty questions and options are dropped. HTML isn't allowed in a form.
  - On a form you've saved, **Duplicate Form** makes "Copy - (name)" to start a similar one from.
- **Putting forms on a work order:** the work order form has a **Visit Forms** box. Click it, search, and pick as
  many as you want (the list stays open). Forms set to attach automatically are already picked on a new work
  order. A recurring series gets the forms on every work order in it.
- **Filling one in:** on the work order, **Visit forms** lists each form with a dotted circle (not submitted) or a
  green check (submitted). Click one, answer it, sign in the box with a mouse or a finger (**Clear** starts the
  signature over) and press **Submit**. Afterwards it shows who submitted it and when, and the button becomes
  **Update** once something is changed. The crew on the work order and managers can fill forms in. Only
  questions marked **Required** have to be answered ("Still needed: …" lists what's missing). **Print** gives the
  form, with its answers, on a page of its own, and **PDF** opens it as a PDF with your company on top.
- **Email to customer** (managers, on a submitted form) sends the customer the PDF now, whether or not the form
  emails copies by itself. The form then says who it went to and when; sending again asks first.
- **History** at the bottom of a submitted form lists who submitted it, each later change (the question, what it
  said before and after) and each email to the customer.
- **Once the work order is on an invoice its forms are locked:** they can be read, printed and emailed but not
  changed. Void the invoice to change one.
- **On the phone:** the crew sees **Visit forms** on each of their work orders (Today); tapping one opens it
  to fill in, take photos, sign with a finger, and **Submit**. A form that's needed before Completed says so.
  (New kinds of question reach the phones with the next app update; until then, fill those forms in on the web.)
- **On the customer's page:** a **Visit forms** box lists the forms submitted on that customer's work orders,
  newest first; click one to read it, print it or email it. **See all** opens the Submitted tab for that customer.
- **The Submitted tab** lists every submitted form with when, the work order, the customer, who submitted it and
  a short read of the answers. Narrow it by **Form**, **From** / **To** dates, **Submitted by**, or **Search**
  (customer, address, work order or a word in an answer). The eye opens the form. **Export** downloads what's
  listed as a spreadsheet, with a column for each question.
- **Taking a form off a work order** (edit the work order and remove it from the box) removes it only if it
  hasn't been submitted: "Any Unfilled forms will be removed from visit event. Saved form will remain."
- **Changing a form** changes the copies on work orders that haven't been submitted yet. Submitted ones stay
  exactly as they were answered, even if the form is later changed or deleted.
- **Deleting a form** takes it off the work orders where it hasn't been submitted; submitted copies stay on
  their work orders.

### Online Payments and the Customer Portal

Customers pay invoices by **card or US bank account** through Stripe. Card and bank details are typed into Stripe's own
form and go straight to Stripe; Crewdesk never sees or keeps them.

- **Setting up (owner):** Settings → Integrations → **Online payments (Stripe)**. In Stripe, open **Developers → API
  keys**, copy the **Publishable key** (pk_…) and the **Secret key** (sk_…, click Reveal), paste both and click
  **Connect**. Crewdesk checks them with Stripe, keeps the secret key encrypted, and sets up the link Stripe uses to
  report payments. The test company only takes **test keys** (pk_test_ / sk_test_), so no real money moves there; use
  your **live keys** in the real company. **Disconnect** turns online payments off.
- **Pay link:** once Stripe is connected, every emailed invoice has a **Pay online** button, and paper invoices say
  "Or pay online" with the portal address on the stub. The link opens that invoice with no sign-in and works for
  **30 days** after the invoice was last sent (sending it again restarts the 30 days). When the customer owes on
  other invoices too, the page starts with the **Total amount due** on their account and lists each invoice with a
  balance, all ticked. They untick any they don't want to pay now and click **Pay**: the ticked invoices are paid
  together in **one payment** (up to 10 at a time; one ticked invoice is an ordinary payment for it). **View**
  shows any of the invoices underneath.
  On the invoice page, **Copy pay link** gives you the link to text or read to a customer.
  - **Paying with what's on file:** when the customer has a card or bank account saved, the pay page (and the
    portal) offers it first, by its label ("Visa ·· 4242 · on file"), with **Another card or bank account** for
    Stripe's form. A saved card is charged at once (if its bank wants the customer to approve it, their bank's step
    opens); a saved bank account takes about 4 business days. Which ones are offered follows the property: a
    property that pays with its own card offers only that one; a property whose invoices go to its own bill to
    email offers none of the customer's; other properties offer the customer's cards that aren't a property's own.
    Expired cards are left out, and with several invoices ticked only the ones every invoice can use are offered.
  - **In the portal too:** a signed-in customer with more than one invoice to pay sees the same tick boxes on
    their **Invoices to pay** list, with one **Pay** button for the ticked ones.
  - **What you see for a combined payment:** the customer's card or bank account is charged once. Each invoice it
    paid gets its own payment for its share, saying "Paid online with invoices 1003 and 1004, in one payment of
    $175.00", so every invoice still shows as paid on its own page, in reports and in the books. Stripe's one fee
    is divided between the invoices in proportion. The customer gets **one receipt** naming every invoice.
  - **Bank payments** take about 4 business days: until then every invoice in the payment shows it as on its way,
    and if the bank turns it down they all go back to unpaid.
  - **Refunds:** refund as usual (the Payments box on the customer's or property's page, or the invoice's page).
    On a combined payment that refunds **that invoice's
    share** (a partial refund of the one charge) and leaves the other invoices alone; you can't refund more than
    the invoice's share from it. A refund made in Stripe's own dashboard on a combined charge is put on its
    invoices in order, oldest first, each up to what's left on it.
- **Customer portal** (management.prospray.net/portal; the website's **My Account** button opens it): customers type the email address on their account (or the
  email of a contact marked "copy on invoices"), get a 6-digit code or a sign-in link by email, and see their balance,
  invoices to pay, paid invoices and PDFs, and past payments. They can pay any open invoice and fix their phone numbers
  and billing address (changes go to Bigcapital too). There's no password. An address that isn't on an account gets
  no email, so the portal never reveals who your customers are.
  - **The logo** at the top of every portal page goes back to your website (the **Website** on Settings → Company
    Info). With no website there, it's just the logo.
  - **A code by text** (off until you turn it on: **Sign in by text**, in Settings → Company Defaults → Portal): the sign-in page then opens on **Text message**, with **Email** beside it. The customer types
    the mobile number on their account (their phone or their other phone) and gets the 6-digit code by text. It
    signs them in to every account that number is on.
    - A text goes only when someone asks for one on that page, only to a number that's on a customer, never to
      one that replied STOP, no more than once every 30 seconds and five times a day to a number. The page says
      the same thing whether or not the number is on an account.
    - The text is in their conversation as "•••••• is your … sign-in code": Crewdesk never keeps the code, so
      nobody reading the conversation can sign in as the customer.
    - Signed in by text, they can do everything except change their email address (that needs an email sign-in,
      or a call to you). If they change the mobile number they signed in with, they stay signed in under the new
      one.
    - It needs texting connected. Before you switch it on, ask Talkroute whether your number's registration
      covers one-time sign-in codes, since carriers register what a number sends.
  - **The look:** the portal, and every page a customer opens from a link (a pay link, a card link, a prepay offer,
    a service summary), wears your website's colours and typeface: its greens, white boxes on a grey page, lime
    buttons with dark words, a dark foot with your number, and Open Sans. The foot says **Call/Text** before
    your number when texting is connected (so a text to it reaches your Texts inbox), and **Call** when it
    isn't. Your logo is at the top (your name is
    written out only when there's no logo). It looks the same whatever theme the office or the customer's phone
    uses.
  - **Four menus** once they're signed in: **Home**, **Services**, **Billing** and **Account**. On a computer
    they're tabs under your logo. On a phone they're a bar along the bottom of the screen, where a thumb reaches,
    and every button, tick box and row is a finger's height.
    - **Home:** the next service, the balance, the invoices to pay with the Pay box, an estimate that's waiting
      for their answer, any **offers** you're running (see **Portal Offers** under Marketing), and a short list
      of things to do (request a service, see services, send us a message, cards and automatic payments,
      receipts and past invoices, update details), each going straight to its place.
    - **Services:** what's coming, their program and what's been done, and **Request a Service** (below).
    - **Billing:** the balance with **Statement (PDF)**, invoices to pay and paid ones, estimates, level billing,
      prepayments, **Payment Methods** with **Pay automatically**, what pays for each property, and every payment
      with its receipt. An open invoice keeps the menu, with **All invoices** to go back.
    - **Account:** who is signed in and **Sign out**, **Your Details** (cell phone, other phone, email, billing
      address), **Service Address** in its own box (a drop-down of their addresses when they have more than one)
      with **Gates, Pets & Access** for the address picked, and, when you ask about offers by text, **Text
      Messages**.
  - **Your next service** is at the top of the home page: the day when it's scheduled ("Tue, Dec 15"), or roughly
    when ("Around Mar to Apr") while it's still waiting for a day, with what it is and the address.
  - **Services** (the second menu) shows one property at a time; with more than one, a **Service address** drop-down
    at the top picks which (a link to the page with `?property=` and the property's id opens on that one). For it: **Coming up** (scheduled visits with their day,
    then ones still to be scheduled with their months), their **program** with every round (Done and the date,
    Scheduled for a day, Coming up around its months, Not done, Skipped, or Next season), and **Services done**.
    When nothing in a program has a day yet, **Coming up** shows its next round with its months ("Fall, around Oct
    to Dec"), so it never says nothing is scheduled while a round is on its way; the rest of the season is in the
    program's list. It shows no prices and none of your notes. Rounds they didn't take aren't listed.
    - **A finished service opens.** Each line under Services done goes to that service's own page: the day and
      time it was finished, the address, the tech's first name, what was done, the products applied, its photos,
      and the next service on the calendar. It's the same summary the "service complete" message links to, so
      your choices under **Marketing → Reminders & Reviews** decide what's on it (products, the crew's notes,
      photos). Never prices.
    - **Which photos:** only pictures the crew labelled **Before**, **After** or **Proof of service** (up to
      twelve, in that order). A **Problem** photo, a photo with no label, a document or a video is never shown,
      so a picture taken for the office stays with the office. The line on the Services page says how many
      photos a service has. To change what a customer sees, change a photo's label on the work order.
    - A tenant opens the services since they moved in; nobody can open a service at a property they aren't on.
  - **Request a Service** (at the bottom of the Services page) has two buttons.
    - **Request a service:** the customer picks the address (asked only when they're on more than one), ticks
      what they'd like, says **When** (as soon as possible, or on or after a day they pick), writes a note, and
      can add up to four **photos** (a weed, an ant trail). Pressing **Send request** puts it on **Marketing →
      Website → To answer** with the badge **Asked in the portal**, puts a note on their timeline, and tells the
      people who answer requests ("Portal: a customer asked for a service"). The photos are kept with the
      customer's photos and documents ("Sent with a request in the portal") and show on the request.
    - **Something isn't right since my last visit** shows when there's a finished service at that address. It
      names that service and its day, asks what they're seeing, and takes photos too. It arrives with the badge
      **Says something isn't right**, naming the work order, how many days before they wrote it was done, and
      whether that's inside your guarantee.
    - **Where it stands:** under the buttons the customer sees their last few requests as **Received**, then
      **Answered** once you click **Mark answered**; or, when it became a work order, **On our list to be
      scheduled**, **Scheduled for** its day, then **Done**.
    - A line with the badge **Added an offer** came from an offer on their Home page (see **Portal Offers**):
      its button reads **Approve: add to the waiting list**, and the work order is made at the price they were
      shown.
    - **Add to the waiting list** (on the request, in the office) makes the work order in one click: a line for
      each service they ticked at its price for that property, plus your trip charge if their Map Code has
      one; or, for "something isn't right", the services of that visit at **no charge**, titled "Re-treat: …".
      It has no date, so it's on the waiting list like any other, and its notes carry what they wrote, when
      they'd like it and how many photos came with it. It's always the work order of whoever pays for the
      property, even when a resident asked. The button shows only when there's something to make it from: a
      note with nothing ticked is a message to answer.
    - **Your choices** are in **Settings → Company Defaults → Portal → Request a service** (it used to be linked from Marketing → Website):
      - **Services customers can ask for:** tick the ones to offer. Until you tick any, customers tick from
        the website form's list of services and every request is a note for you to answer.
      - **Show prices** (off unless you turn it on): the customer who pays sees each service's price for their
        property, and the total for what they ticked with the trip charge, "before any sales tax". A service
        priced by lawn size shows a price only where the lawn has been measured. A resident who doesn't pay
        never sees a price. The request keeps the **price they saw**.
      - **Guarantee:** a problem reported within this many days of the last service (30 as it comes) is inside
        the guarantee: the customer is told coming back costs nothing, and the request says "inside the
        guarantee". Later ones still reach you, marked "outside". With 0, nothing is said about a guarantee.
      - **Put plain requests straight on the waiting list** (off unless you turn it on): a request becomes a
        work order by itself when there's nothing for you to decide: an active customer who pays asks for
        services you offer that all have a price for their property; or a problem is reported inside the
        guarantee. You're still told, and it still shows under To answer. Anything else waits for you: a note
        only, a resident asking for something with a price, a lead, a lawn that isn't measured.
    - A resident who doesn't pay can ask too, and the note says they're a resident and not the one who pays.
      A customer can send five in a day; after that they're asked to call. Photos can be added for an hour
      after sending. Staff looking through **View as customer** can't send a request or a photo. All of this
      works whether or not requests from the website are switched on. Nothing is emailed or texted to the
      customer by a request: you answer it the way you would any other.
  - **Send us a message:** a lime button at the foot of every signed-in page, and a line under **What Would You
    Like to Do?** on Home. The customer picks what it's about (a service, a bill or a payment, their account, something
    else) and writes up to 2,000 characters.
    - **Where it lands:** in your **Emails** inbox, unread, in that customer's conversation, marked **Sent from
      their customer portal**; on their timeline; and Customers & billing managers get the notification "Portal
      message from (name)". Where copies of customers' replies go to your office mailbox, a copy of this goes
      there too.
    - **Answering it:** click **Reply** on it, as with any email. Your answer is emailed to whoever wrote (the
      address they signed in with, else the one on the account), and it also shows under their message in the
      portal, with your first name. An answer sent some other way (a call, a text, your own mail app) doesn't
      show there.
    - **No email address on file** (someone who signed in with a code by text): the message still arrives, the
      page tells them you'll call or text, and Reply says it can't be answered by email.
    - A tenant can write too. Staff looking through **View as customer** can read the messages but not send one.
      A customer can send five in a day; after that they're asked to call.
  - **Gates, Pets & Access** (on Account, below **Service Address**: for the address picked in its drop-down): the
    customer keeps the **gate code**, their **pets** and their **Access Notes** (anything else we should know to get
    in) right themselves. Whoever pays for the
    property can change them, and so can a resident (a tenant) for where they live. They're the property's own
    Gate Code, Pets and Access Notes, so the crew sees the change on the stop in the phone app and on the route
    sheet straight away. A note on the customer's timeline says what changed, from what to what, and Customers &
    billing managers get a notification. Staff looking through **View as customer** can read them but not change
    them.
  - **Your Details** (on Account): **Cell Phone**, **Other Phone**, their email and their billing address, with
    **Edit**. They're the same two numbers as **Cell phone** and **Other phone** on their page in the office:
    the cell phone is the one your texts go to (the other phone only when there's no cell phone that can take
    a text). Either can be left empty. Someone who signed in with a code by text can change that number to
    another mobile number, but can't remove it from both boxes: they're told to sign in with their email first.
  - **How they hear a visit is coming** isn't chosen in the portal (the **Before a Visit** box that used to be
    on Account is gone). It's **Pre Visit Notification** on their page in the office, and what each customer
    had chosen is still there.
  - **A new email address:** **Change** beside their email, on Account. A 6-digit code goes to the **new** address; entering
    it makes the change. Their account (and their other accounts that used the old address) signs in with the new
    one from then on, your emails go there, a note goes to the old address saying it was changed, and office
    managers get a notification. Nothing changes until the code is entered.
  - **Receipts:** every payment under **Payments** on Billing has **Receipt (PDF)**: what was paid, when and how, and
    the invoices it went to. Invoices paid together in one payment are one receipt. Money taken from a
    prepayment has no receipt of its own.
  - **What pays for each property:** with more than one card or bank account on file, they pick which one pays
    for which of the properties they pay for (or leave it on their default). It's the same choice as **Pays
    with** on the property in the office.
  - **A resident who doesn't pay (a tenant):** a customer who is on a property as its **resident**, is the bill-to
    of nothing and has no invoices, prepayments, credits or cards of their own, signs in the same way and sees
    **services only**: the next service, the Services page from the day they moved in, the gate code and pets
    where they live, and their contact details. Their menu has no **Billing**: they see no balance, no invoices, no
    cards and no way to pay. The
    bill-to (the landlord) sees everything. A resident who is also the bill-to, or who has paid for something of
    their own, sees the full portal.
- **What happens when they pay:** a card payment marks the invoice **Paid** right away and emails the customer a
  receipt. A bank payment shows as **clearing** for about 4 business days, then **Paid** (with a receipt); if the bank
  returns it, it shows **failed** and the invoice still owes the amount. Stripe reports each payment to Crewdesk, and
  Crewdesk also checks clearing bank payments with Stripe every hour in case a report goes missing. Online payments go
  to Bigcapital like any other payment (to 1030 Card Processor Clearing).
- **Cards and bank accounts on file:** customers can keep a card or bank account with Stripe for later:
  - In the portal, **Billing → Payment Methods → Add a Card or Bank Account** (a button under their saved ones), or
    tick **Save this card or bank account for next time** when paying an invoice. They can pick the default and remove
    one there. The card and bank form never offers Stripe's **Link** (saving details behind an email code): it was
    confusing, so customers just type their card or pick their bank. The same goes for the invoice pay page, the card
    link and an estimate's card step.
  - On the customer's page, **Cards & bank accounts on file → Add a card** saves a card they read out to you over
    the phone (or use **New card** in the Add Payment box). Bank accounts need the customer's own authorization, so
    they add those in the portal.
  - **Cards for properties:** with several properties, **Properties** on a card ticks the ones that pay with it (a
    property manager paying from their own account); the rest use the default. **Pays with** in a property's
    Property Info box picks it there too.
  - The details stay at Stripe; Crewdesk shows only the kind, last 4 digits and expiry (e.g. Visa ·· 4242,
    expires 04/28). Removing one removes it from Stripe too.
  - **Add payment** on an invoice page charges a saved card or bank account (the property's card, or the default, or
    pick another). A card is paid at once; a bank payment clears in about 4 business days. A decline says why (e.g. not
    enough funds, or the card's bank wants the customer to approve it, in which case send them the invoice).
  - **Autopay** (**Preferred payment: Autopay credit card** or **Autopay ACH (bank account)**, the **Autopay** switch
    on the customer's page (in Customer Info and in Cards & Bank Accounts on File; they're the same setting), or **Pay
    automatically** in the portal): when an invoice is sent, its balance is charged right
    after, and the customer gets the invoice and a receipt. **Autopay credit card** charges only a card and **Autopay
    ACH** only a bank account: the property's own when it has one of that kind, else the customer's default of that
    kind, else their first. Nothing is charged until one of that kind is on file. Turning the Autopay switch on picks card or ACH
    from the customer's default method. A property with its own preferred payment (e.g. Check) isn't autopaid. If it
    doesn't go through, the invoice says why and stays owed (charge it again once fixed). Autopay turns off by itself
    (to card on file, or ACH on file) if the last card, or the last bank account, is removed.
  - **Set up autopay** (the button beside **Add a card** on the customer's page): sends the customer their own
    link, by **text**, **email** or both, or **Copy the link** to send yourself. The Text and Email boxes start
    ticked on the customer's **Preferred contact** (shown above them; when that way can't be used, the other one;
    someone who prefers a phone call starts with neither ticked), and you can change them. They open it on their phone or
    computer with **no sign-in**, add a card or bank account in Stripe's form, and press **Save and pay
    automatically** (the words they agree to are shown above the button) or **Save without automatic payments**.
    Nothing is pre-ticked, and nothing changes on their account until they save. If a card that still works is
    already on file, the page offers **Pay automatically with Visa ·· 4242** first, so they don't have to type it
    again. What they save becomes their default, and autopay follows it (card or ACH). If autopay was already on,
    it carries on with the new one. The link works for **30 days**; sending again reuses the same link. The page
    shows only your company's name, the customer's name and the label of what's on file.
    - **Only add a card or bank account** (the second choice in the box) sends the same page without the question
      about automatic payments, e.g. for a card that's about to run out. One exception: if the customer's preferred
      payment is already an **Autopay** one and nothing is on file, saving a card would start automatic payments, so
      the page asks them all the same.
    - **Nobody is put on autopay without saying so.** If a customer whose preferred payment is Autopay (new
      customers start on it) presses **Save without automatic payments**, their preferred payment changes to
      **Credit card on file** (or ACH on file): the card is there for you to charge when they ask, and it is never
      charged by itself. Their answer goes on the Autopay record.
    - **Whose card it is:** a property that pays with its own card, or has its own bill to email, can be sent a
      link of its own; the card saved through it becomes that property's card and the customer's default is left
      alone. Automatic payments agreed to on that link are set on the **property** (its own preferred payment),
      not on the customer's whole account.
    - **A tenant's card stays the tenant's.** On a property with its own **bill to email**, the card saved through
      its link pays for that property only: it is never the customer's default, never pays for the customer's
      other properties, doesn't count as the customer's own card on file, and isn't shown on the customer's own
      link. When the tenant saves a different card, the old one is taken off file.
    - Every time automatic payments are turned on (or declined) this way it goes on the **Autopay record** as "by
      the customer, from a link we sent them", with the words agreed to and their device.
    - The wording is the **Set up autopay (Crewdesk)** and **Add a card on file (Crewdesk)** email and text
      templates in Resources → Templates. In any email or text to one customer (an automation's, too), the tags
      **Set up autopay link** and **Add a card or bank account link** become that customer's own link; in an
      email to a whole list they stay the portal's address.
    - A bank account typed in by hand has to be confirmed first (Stripe makes a small deposit and emails them how);
      the page says so. It goes on file when they confirm it, with nothing more to do: if they pressed **Save and
      pay automatically**, automatic payments start then (what they agreed to is on the Autopay record from the
      moment they pressed it, as "A bank account, once it's confirmed"). If automatic payments were already on, they
      stay on the card that's on file until the bank account is confirmed.
  - **The Autopay record:** under the autopay tick on the customer's page, **Autopay record** opens the list of
    every time automatic payments were turned on or off: the date and time, who did it (the customer in the portal,
    on an estimate, on a pay link or from a set up autopay link; someone in the office, by name; or Crewdesk, when
    the last card was removed),
    the card or bank account, and, when the customer did it themselves, the exact words they agreed to and the
    device they did it from (its internet address and browser). It's what you show if a customer or their bank
    questions a charge. Entries are only ever added, never changed. Wherever a customer saves a card (the portal,
    paying an invoice, the card step on an estimate) there's a **Pay automatically** switch beside it, marked **On**
    or **Off**, with those words ("I authorize ... to charge the payment method I have on file automatically for each
    invoice when it is sent, until I turn automatic payments off"); it starts where their account stands and they
    can turn it off. On the portal's Billing page the switch shows once: while a card or bank account is being
    added, the form's own switch is the only one. A customer whose autopay was on
    before the record was kept shows "nothing yet" until the next change.
  - **A card its bank replaced:** when a card is renewed or reissued, the card networks usually pass the new
    expiry (and number) to Stripe. Crewdesk picks that up as it happens, checks cards that look recently expired
    each night, and asks Stripe once more before turning a card away as expired, so a renewed card keeps working
    and shows its new date. A card that really has expired is still refused, and the customer is asked for a new
    one.
  - **Card or ACH on file** (charged by the office): **Add Payment** starts on that kind of saved method. An ACH
    payer with no bank account saved starts on Check, since a bank account can't be typed in there. On a property,
    **Pays with** lists only cards, or only bank accounts, to match its preferred payment.
  - On the Customers list, the **Payment method on file** filter (card, bank account or none) and **Autopay**
    filter, and the **Card / bank on file** and **Autopay** columns.
- **Refunds:** every refund for a customer or a property is made from **the Payments box** on their page (see it
  under Billing); the same **Refund** is on the invoice page and on Billing → Payments. **Refund** (admins in
  Customers & billing) next to a card or bank payment sends
  all or part of it back through Stripe; choose the amount and reason and add a note for your records. Refunds made
  in Stripe's own dashboard come into Crewdesk too, usually within seconds (and an hourly check catches any that
  didn't). Either way, the payment shows what was refunded, when, why and whether it was done in Crewdesk or in
  Stripe, and the customer gets an email. Tick **Write it off** when refunding from Crewdesk (a goodwill refund) and a
  credit for the refunded amount goes on the invoice, so it stays paid. Otherwise the invoice owes the refunded amount
  again (**Partly paid** or **Unpaid**), for example when a customer paid with the wrong card; after a full refund you
  can **Void** the invoice if it won't be collected. A refund made in Stripe's dashboard always comes in as owed
  again; to write it off, **Add credit** on the invoice. In Bigcapital, each refund is its own entry on the day
  Stripe made it (see **Refunds in Bigcapital** below). Bank refunds show **on its way** until they finish
  (up to 5 business days); a refund that fails puts the payment back as paid. A bank payment still clearing can't
  be refunded until it clears. Stripe keeps its original fee on a refund.
  - **Cash, check and other payments:** **Refund** records that you paid it back, all or part: Crewdesk sends no
    money and no email. Enter the amount, the reason, how you paid it back and **the day you paid it back**
    (today unless you change it; not before the payment came in); **Write it off** works the same way.
    The payment shows the refund as **paid back by the office**, the invoice owes the amount again unless it's
    written off, and the customer sees it on the invoice in their portal. A payment with a
    refund on it can't be voided (refund the rest instead); **Void** stays for a payment entered by mistake.
  - **Refunds in Bigcapital: each refund is its own entry, dated the day it was refunded.** Cash and checks: the
    day you paid it back. Card and bank: the day Stripe made the refund (from Crewdesk or Stripe's dashboard; one
    still on its way counts). It's a journal that takes the amount out of the account the payment went into
    (**1020 Undeposited Funds** for cash and checks, **1030 Card Processor Clearing** for card and bank) and puts it
    back on **1200 Accounts Receivable** for the customer: the invoice is owed again, just as Crewdesk shows it.
    Income isn't touched by a refund (the invoice was the income, in its own month), so the books are right on an
    accrual basis; the income changes only if you then **Void** the invoice or **Add credit** to it. Its description says how
    it went back: the check number you entered, or the card or bank account and whether it was made in Stripe's
    dashboard. That's the entry to match your refund check, or the refund on your Stripe payout, to.
    - **The payment's own day still shows all that came in.** So the invoice keeps the right amount due, the
      payment in Bigcapital is replaced by one for what was kept, and a second journal on that same day carries
      the part later refunded, off Accounts Receivable. The two together are the full amount received, so a deposit
      or payout you've already matched doesn't change.
    - **A card or bank refund that fails** (or is cancelled) comes out of the books again, and the payment goes
      back to the full amount. One whose amount Stripe changes is posted again for the new amount.
    - A **write-off** still goes on as a credit note on the invoice, as before.
    - If Bigcapital can't take the entries, nothing there is changed: the payment shows **failed** on the
      invoice's page and it's tried again by itself.
    - Refunds made before this was added get their entries the next time the books are checked (within a few
      minutes). Refunds posted before December 21, 2026 went through the invoice's income accounts; the books check
      takes those entries out and posts them again through Accounts Receivable, on the same days, by itself.
    - **Prepayment refunds** are their own entries on the day they were refunded too, out of 2400 (see **Bigcapital
      (held until the work is done)** under Prepayments). A prepayment's own day isn't touched: it already counted all
      that came in.
- **View as customer:** the **eye** button at the top of a customer's page opens the portal exactly as they see it, in a new tab, for an
  hour. It's read-only: paying and changing details are turned off.
- **Fees:** Stripe charges about 2.9% + 30¢ per card payment and 0.8% (up to $5) per bank payment; the fee shows on
  each payment. Customers pay the invoice amount; there's no surcharge.

### Test Company

A separate company, named after yours with "(Test)", for trying things out without touching real customers or books.

- **Getting in:** owners, admins, managers and anyone with Customers & billing access click their initials at the top
  right, then **Open … (Test)**, on any page (also on the Customers page's **⋯** menu, and Settings → Company Info). No separate password: you switch in as yourself. While
  you're in it, a yellow **TEST** badge sits next to the company's logo or name in the top bar (with a yellow line under
  the bar); click it, or open your initials menu, for **Back to the real company**.
- **What's in it:** the sample customers are loaded the first time anyone opens it. Nothing else is copied: it has
  no employees, payroll or settings of its own beyond what you add. Its sign-ins never get email.
- **In the phone app:** owners, admins and managers tap **More → 🧪 Test company** to switch the app in (no password),
  and the yellow **TEST** mark sits by the logo while you're there. More then starts with what the test company is,
  today's route (below) and **Back to** your real company. Stop updates or photos still waiting for a signal have to
  reach the company they were taken in first, so switching waits until they've gone. If the app ever shows a company
  you've already left (the TEST mark still there after going back, say), tapping **Back to** or **Test company** again
  brings the screens up to date instead of an error.
- **Today's route:** in the test company, **Fill today's route** (More in the phone app, or the yellow **TEST** badge on
  the website) puts up to 10 stops at the sample customers on today, in driving order, on a truck called **Sample
  truck** with you on it. They're on Today in the app (with the map on version 1.2.0) and on the dispatch board,
  priced with the test company's first service that has products or a mix attached in its Price List (else its first
  chemical service, else its first service; a sample "Lawn treatment" is added if it has none), so the stops'
  **🧪 Chemicals** bring those in. The test company has its own Price List, products and mixes, apart from your real
  company's: copy yours in (below) or add them there to try the chemicals step. Try the stop
  buttons, photos and the route sheet as a tech would. **Fill today's route** again starts the day over, and **Clear
  it** takes the stops away; a stop you've started (on the way, arrived, stopped for now, completed or skipped) is
  left as it is. It only works in the test company, so the real schedule is never touched.
- **Copying your price list into the test company:** owners and admins of the real company, while in the test
  company, use **Copy (your company)'s price list** (More in the phone app, under today's route; or the yellow
  **TEST** badge on the website). **See what would be copied** lists it first and changes nothing; **Copy them in**
  brings your services and packages, with the products and mixes those services use, and every other active product
  and mix, so the sample stops' **🧪 Chemicals** and the **Add a product** and **Add a mix** menus work like the real
  thing. Anything the test company already has by the same name is left as it is and used instead. Product costs
  stay in the real company (everyone in the test company is an admin there, managers included), and nothing in the
  real company changes. Then **Fill today's route** again, so the stops use a service with its chemicals. Copying
  again only brings what's new. Managers (not admins) in the real company don't see the button.
- **Test payments:** connect Stripe in the test company with your Stripe **test keys** (Stripe → turn on Test mode →
  Developers → API keys). Then send a sample invoice and pay it from **Copy pay link**, or put your own email on a
  sample customer and sign in to the portal as them. Use card **4242 4242 4242 4242** (any future date, any CVC and
  ZIP), or **Test Institution** for a bank account. A yellow note on the pay page reminds everyone it's test mode.
- **Test books:** connect it to a test organization in Bigcapital (Settings → Integrations, with that
  organization's own API key), then click **Set up test books** to give it the same chart of accounts and
  preferences as your real books. This button only exists in the test company and is refused anywhere else.
- **Copying services and packages to the real company:** built your price list in the test company? Owners and
  admins, in the real company, go to Settings → Company Info → Test Company → **Copy services and packages** and
  click **See what would be copied**. The list shows the services, packages, products, mixes and application
  methods that would be added, and what's already here by the same name (case and extra spaces don't count), which is
  left exactly as it is. Nothing changes until you click **Copy**. The copied services bring the products and mixes
  they apply, at the same rates, with each new product's costs and labels. A product the real company already has is
  used as it is, and gains any rate the copied services need that it hasn't got. Package rounds on a service that
  was already here use the real company's service.
  Copying again only adds what's new since. Customers, work orders, estimate templates and visit forms aren't copied.
- **Starting over:** the owner can **Delete test company** (Settings → Company Info); everything in it goes, and
  the real company isn't affected. Creating it again starts fresh.

## Work Orders

A **work order** is scheduled work at a customer's property, like Homeworks' visits: "Round 3: fertilizer & weed
control", "Core aeration". (Work on your own trucks and equipment is a **repair order**, under Fleet.) Work orders
are numbered **WO-1001**, **WO-1002** and so on. Open them from **Schedule → Work orders**, the **Calendar**,
**+ New → Work order**, or the **Work orders** box on a customer's or property's page.

- **Making one** (Customers & billing managers). **Add work order** / **New work order** first asks **what type
  of work order**:
  1. **Waiting List Work Order:** no date yet. It waits on the waiting list until it's scheduled.
  2. **Package Work Order:** a season of rounds from a package. Each round becomes a work order on the waiting
     list in its own window (see Packages under the price list).
  3. **One Time Work Order:** one job on a date you pick.
  4. **Recurring Work Order:** the same job every so many days, weeks, months or years, until a date.

  Click one and its form opens underneath; the four types stay in a row above the form, so you can switch
  (switching to or from Package starts that form fresh). A work order made from an accepted estimate doesn't
  offer Package. The form for Waiting List, One Time and Recurring is laid out like Homeworks' visit form:
  - **Title or description**, the **customer** and their **property** (required), an optional **location** and a
    **color**.
  - **Billing:** **Invoice services**, **Level billing agreement** (the agreement's monthly invoices bill its services;
    see Level Billing), or **Don't invoice** (a free call-back, an estimate visit).
  - **Line items:** pick a service from the price list (it's priced for the property's lawn size, like invoices; the box under the description prices it from the front or back lawn only, or a size you type)
    or type a custom item; set the quantity, **budgeted hours** and rate. The total is what it bills.
  - **Scheduling** follows the type: a **One Time Work Order** has a date (also **More than one day** and **Set a
    time**); a **Recurring Work Order** repeats (see **Recurring work orders** below), and the form shows what
    it makes before you save; a **Waiting List Work Order** has no date, and its
    **window** (eligible from, due by) is under *Window, priority and appointment time*. **Budgeted hours** left
    blank is the line items' hours. (Adding a work order from a day on the Calendar asks the type in the form
    itself, starting on One Time.)
  - **Crew:** pick a **crew** to fill in its people, then tick or untick anyone (or skip the crew and just tick
    people). They get a notification, and a reminder the morning it's scheduled.
  - **Tags:** from the company's tag list (the same tags as customers and properties, kept in Settings →
    Lists & Fields → Tags), such as Callback, Warranty or Estimate.
  - **Notes for the crew:** gate, where to start, what to watch for.
- **Who sees what:** Customers & billing managers see, schedule and invoice every work order. Everyone else sees
  the ones they're on, without prices.
- **The crew's steps** (website or phone): **On my way** (only when it's switched on under Resources →
  Automations; it tells the customer you're heading over, once per stop), **Arrived (on site)**, then
  **Completed** (with optional notes), or **Skip** with a reason. The time from arriving to finishing is kept as **time on site**.
  A job that can't be finished today is **Stop for now** (after Arrived, with an optional reason): it reads **Not
  finished** everywhere (the work order, both dispatch boards, Close Out Day, the phone) with when it stopped and
  the time worked so far, until **Start again** (on the website or the phone). **Time on site** is the time worked
  in all its stretches, never the time it stood stopped; budgeted hours, planned versus actual, labor efficiency,
  job costing and the waiting list's learned times all use it. Moving a started job to any other day (Edit work
  orders, Reschedule, dragging it on the board, Close Out Day), or back to the waiting list, makes it not started
  there but keeps the minutes already worked; only a completed one can't change day. **Undo** reopens it
  (not once it's on an invoice). On a chemical work order, Completed asks what was applied: each product says
  which **treated area** it went on (Lawn, Trees & Shrubs, Bare Ground; its service line's to start with), and
  each area in use has its own **area treated** and **site**. Each area becomes its own chemical record.
- **Notes for the tech:** on a work order, **Notes for the Tech → Add a note** (Customers & billing managers). The
  note **pops up when the tech taps Arrived** (on the website or the phone), and shows on the work order while
  they're there. They tap **Got it**, and the box shows who read it and when.
  - **Applies to:** **This work order only**; or, on a work order from a package, **Master** (every work order from
    that package on this property, now and later) or **By service** (the package's work orders for the services
    you tick, such as only the shrub rounds). Notes for some of the package's services (rounds) are added in
    **Edit package → Notes for the tech** on the property; they show here with the services they're for, and
    changing one here keeps those services.
  - **Starts / Ends** (optional) make a note temporary: it shows only on those days ("gate code changed this
    week"). Leave both blank to keep it. A note outside its dates stays in the box, greyed, for the office.
  - **Delete** takes a note off every work order it's on and sends it to the [Recycle Bin](#recycle-bin), with
    who had read it.
  - **Change** or **Delete** a note from any work order it shows on; a Master or By service note changes or goes
    from all of them.
- **Route sheets:** a printable sheet of each tech's day. On the **Dispatch Board**, **Rt/Inv sheets** (route and invoice sheets) picks the day
  and whose (everyone with work that day, ticked to start) and opens a PDF with each tech's sheet on its own pages;
  printing everyone also adds a sheet of the work orders nobody is on. Anyone can print their own from **My Day →
  My route sheet**. Each stop, in the order of the tech's route on the dispatch board (else by time), shows:
  - a box to tick, **about when you'll arrive** (when the stop is on a route), the time, the work order number,
    the Map Code and the budgeted hours; the top of the sheet has the day in a line (start, lunch, back about);
  - the **property address**, the **customer** and any **tenants or residents**, with their **phone numbers**;
  - each **service** with its **sq ft** and treated area, and the service's notes for your team;
  - every **note**: notes for the tech (those in effect that day), the work order's notes, access notes, the gate
    code, pets and the property's notes.
  Skipped work orders are left off. A tech only ever gets their own sheet.
- **Door hanger bills:** for customers you can't send a bill to (no cell phone to text and no email address), the
  **Rt/Inv sheets** box lists **Door hanger bills**: the bill for each of their stops that day, to leave on the door.
  Each prints right after its tech's route sheet, in stop order, so the tech takes the stack and hangs them as they go.
  - **Who gets one:** a stop whose bill-to customer has no cell phone that can get texts and no email address, and
    who lives at the property (no billing address of their own, or that same address). Under the list, **other
    stops with no cell phone or email** says who doesn't get one and why: their bills go to an address elsewhere (so
    they're mailed there).
  - **Prepaid and autopay customers** get one too, as the record that the work was done. It shows what will pay it,
    exactly as sending the invoice will: any credit on their account (when credit is used automatically), then
    **Prepaid (PP-12)**, then **Charged to Visa ending 4242** (their autopay card or bank account) for the rest, and
    what's left to pay, usually **$0.00** with "Paid by your prepayment: nothing to pay" or "Paid by autopay (your
    card on file): nothing to pay". The list marks them **(prepaid)** or **(autopay)**. If an autopay charge is
    declined when the invoice is sent, it's handled like any failed payment (Billing → the needs-attention list).
  - **What it shows:** your invoice layout (Resources → Templates → Invoice Layout), with the **work order number**
    where the invoice number goes, since the invoice isn't made until after the service. It comes to exactly what
    that invoice will: the same lines, wording, discount and tax. It shows what they owe from before when your layout
    shows a previous balance, the due date from their terms, and the tear-off stub to send back with a check. When
    online payments are connected, the stub's **QR code** opens that service's page: what was done and, once the
    invoice is sent, a **Pay online** button.
  - **Ticked to start:** every bill not printed yet. One already printed shows when, and starts unticked, so printing
    the sheets again doesn't print it twice (tick it to reprint). A bill prints only with its tech's sheet.
  - **One at a time:** a work order's page has **Print door bill** (before it's completed and invoiced), for any
    customer.
  - **Afterwards:** when that work order's invoice is sent, it counts as delivered at the door: the auto-send
    schedule marks it **Left on the door** instead of adding it to **To mail**, and the **Send** box ticks **Left on
    the door** in place of Paper. That's only when the bill printed matches the invoice: if the work changed after
    printing (a service added on site), the invoice page says so, and it's mailed as before.
- **Before heading out (phone app):** **My work orders → My route sheet** shows the same sheet for **Today** or
  **Tomorrow**, so a tech can read every stop's notes before the day starts. The work order's notes and the notes for
  the tech stand out under **⚠️ WORK ORDER NOTES**, bold on highlighter yellow, as on the open stop; the property's
  access, gate code, pets and notes follow. Each service line ends with the part of the lawn to treat, in the
  service's own bold: **Lawn treatment · 6,800 sq ft, Lawn · Front lawn only** (or **Entire lawn**, **Back lawn
  only**, a size of your own like **Side Yard only**); the printed route sheet has it too. Tap an address for
  directions, or a phone number to call.
- **Photos & documents** (like Homeworks'): on a work order, drop files on the box or **Add** them: photos (JPG,
  PNG, HEIC, WebP, GIF), PDFs and short videos (MP4, MOV), up to 25 MB each and 40 per work order. Big photos are
  shrunk before they're sent. Click one to see it full size (← → to page through), add a **caption** (Before,
  After, problem spot…), **Download** or **Remove** it. The crew adds them from the phone (**Add photo**: take one or
  choose several). The crew on the work order and managers add them; whoever added one, or a manager, removes it.
  Everyone who can see the work order sees them. They're stored encrypted like other uploads.
  - **What a photo shows:** each photo can carry one label: **Before**, **After**, **Problem** or **Proof of
    service**. The tech picks it on the phone as they add the photo (or leaves it blank). In the office, open a
    photo and click a label under **What it shows** to set it, change it, or click it again to clear it. The
    label shows on the photo's tile, and once any photo has one, buttons above the photos show just that kind
    ("Problem · 2"), so the ones a tech flagged are quick to find.
  - **Photos taken with no signal:** the phone app keeps the photo and sends it by itself the next time the app
    is open with a signal. The office sees it then, with a line in the viewer saying when the tech really added
    it ("Added on the phone 12/7/26, 2:14 PM. It waited there for a signal and arrived 12/7/26, 5:02 PM"). A
    photo is added once however many times the phone has to try.
  - **Where a photo was taken:** from version 1.2.0 of the phone app (in the App Store from December 2026), a photo taken
    with the camera while the tech is clocked in saves where it was taken. The viewer then has **Where it was
    taken** (opens a map), how far that is from the property's pin, and **Far from the property** when it's
    more than 300 m away. Photos from version 1.1.0 carry no location, and neither do
    photos picked from the phone's library or taken off the clock.
- **Notes from the Field** (Schedule → Notes from the Field): what a tech tells the office from a stop in the
  phone app (**Note for the office**). They're for the office only: nothing a customer sees carries them. (The
  notes typed at **Completed** are different: a customer's service summary can include those, if you chose that.)
  - A note is about **This visit** ("customer asked about grubs, might want a quote") or **Every visit here**
    ("big dog, knock first"). The people who run the schedule get a notification when one arrives.
  - **To read** lists the ones nobody has dealt with, newest first, with who wrote it, when, the work order it came
    from (**From WO-…**, a link), the property and the customer. **Mark read** moves it to **Read** (**Not read yet** moves it back).
  - **Add to the property's notes…** is how a note reaches later techs. A box opens with the tech's words for
    you to reword for the next tech; saving puts it on the end of the property's **Access notes**, which show
    on every stop there in the phone app and on dispatch, and marks the note read. Nothing a tech writes shows
    to other techs until you do this, so a note about the customer stays with the office. A note can be added
    once; after that, edit the property's notes on its page.
  - **On the property's page:** a **Notes from the Field** box lists every note techs sent from stops at that
    property, newest first, read or not, with how many are still to read. Each starts with **From WO-… (date)**, a
    link to the work order it came from, and has the same **Mark read**, **Not read yet** and **Add to the property's
    notes…** buttons as the list. Office only (managers in Customers & billing), like the list.
  - **Where else they show:** a work order with notes has a **Notes from the Field** box (with **Mark read**).
    On New Dispatch a stop with an unread note has a yellow ✎ beside its name (hover to read it), and its Work
    View shows the note under **From the Field** until it's read. The tech who wrote one sees it under the stop
    in the app, as sent, read, or now in the property's notes.
- **Visit forms** (like Homeworks'): checklists and sign-offs the crew fills in on the work order. Pick them in the
  **Visit Forms** box when making or editing a work order (forms tied to a service are picked when that service is
  added); they're listed on the work order with whether each has been submitted. A form can be set so the work
  order can't be marked Completed until it's submitted. See **Visit forms** (Resources → Visit Forms).
- **The Work orders page:** **Show** Coming up, Waitlist, **Ready to invoice**, Completed, Skipped, All,
  **Callbacks** (return visits at no charge, newest first) or
  **Cancelled** (work orders kept when a customer, a property or a package was cancelled; All leaves them out)
  or **On hold** (the rounds of paused packages, for managers; All leaves these out too);
  filter by **Person**, **Crew**, **Tag** and **Search** (WO number, title or notes). Overdue open ones are marked;
  📎 shows how many photos and documents one has, and its tags show under the title.
- **Invoicing:** on a work order, **Create invoice** makes a draft invoice with its line items. Or choose
  **Show → Ready to invoice**, pick several and **Create invoices**: one draft per customer and property, each line
  with its work order's date in the **Service Date** column. Review and send them from Invoices as usual. Deleting a draft (or voiding an invoice) puts the work
  orders back in Ready to invoice.
  - **Who gets the invoice:** whoever was the property's **bill-to on the service date**. When a property changes
    hands, the work orders already made keep the old customer's name, but work done after the change is invoiced
    to the new bill-to, and work done before it to the old one. The note says "One went to (name), the bill-to on
    the service date", and the work order's Invoice line says who it was billed to. A work order made for someone
    who was never the property's bill-to (a resident paying for an extra of their own) is invoiced to them. With
    no bill-to on record for that day, the work order's own customer gets it. Check the customer on the draft
    before sending, as always.
- **Changing one:** **Edit** on the work order (a recurring one asks: just this one, or this and the later ones
  that aren't done; moving the date moves them all by as many days, and work orders the series makes later copy
  the change too). Put it **On the waitlist** to take its date off. **Delete** (one, or this and later; deleting
  "this and later" ends the series); work orders on an invoice stay. A **finished** work order can only be deleted
  by the owner, with [Deleting](#recycle-bin) turned on. A deleted work order goes to the [Recycle Bin](#recycle-bin), where the owner can put it back: it
  returns on its day with its lines, notes and photos, off any truck's route, and "this and later" comes back
  together with its series going again. The same goes for events deleted on the Dispatch board (each is its own
  item in the bin; a finished one stays unless the owner is deleting).
- **Recurring work orders:**
  - **How it repeats:** **Daily** (every N days, or every weekday), **Weekly** (every N weeks on the days you
    tick, such as Mon and Thu), **Monthly** (on a day of the month, or on the Nth weekday such as the second
    Tuesday; shorter months use their last day) or **Yearly**. Tap the **off-season** months to leave them out
    (such as Dec, Jan, Feb).
  - **How it ends:** **On** a date (up to three years; all made at once), **After** N work orders (up to 200), or
    **No end date**: the first year is made now, and Crewdesk keeps adding more so there's always a year ahead.
  - **The Recurring series box** on each of its work orders says how it repeats, how it ends, how many are to go
    and the next and last dates, with a badge (Running, Paused, Ending soon, Ended).
  - **Change how often or the end…:** the same choices as making one. Crewdesk works out what the change does
    before you save it. Only the end changed: a later end (or no end date) makes more after the last one, an
    earlier end takes off the open ones after it, and the rest stay as they are with the same numbers. How often
    changed: pick when it starts, and the open work orders from then on are replaced by new ones on the new days,
    copying the work order you're on. Work orders before then, and ones already started, done, skipped or
    invoiced, are never touched.
  - **Pause…** from a date takes its open work orders from then off and makes no more. **Resume…** makes them
    again from the date you pick, the way it repeats (a series of N makes the ones it still owes).
  - **Days to skip…** sets the days the work shouldn't be done on: tick **Skip holidays** (your holiday list in
    Team → Time off → Holidays, on the day each is observed) and add any dates of your own, such as the week a
    customer is away. Then choose what happens to a work order that lands on one: it **moves to the next working
    day** (a weekday visit never moves onto a weekend, and two of the series never land on the same day), or it
    is **left out**. Before you save, the box says what that does to the work orders already made ("2 work orders
    already made move: Mon May 31 to Tue Jun 1…"). Ones already started, done, skipped or invoiced are never
    moved. Every work order the series makes later follows the same days off, including the yearly top-up of a
    series with no end date. The Recurring series box shows **Days off** when there are any.
  - **A new series** can skip holidays from the start: tick **Skip holidays** under how it repeats. A visit that
    lands on one is made on the next working day. Add dates of your own afterwards with **Days to skip…**.
  - **Ending soon:** a series whose last work order is within 30 days and that makes no more shows **Ending
    soon** on its work orders and is listed on **My Day** (*Recurring work orders ending soon*), so it can be
    extended in time.
  - The customer's **Work orders** box lists their series on the **Recurring** tab, paused ones included, with
    the next date, how many to go and how each ends.
- **Callbacks:** a **callback** is a return visit, at no charge, to put right a service that's already been
  done ("the weeds along the back fence came back"). It's its own kind of work order, so callbacks can be counted
  and found.
  - **Making one** (Customers & billing managers): open the **completed** work order the customer is calling
    about and click **Make a callback…** in its **Callbacks** box. Say **why they're going back** and, if you
    like, pick a **day**; left blank, it goes on the **waiting list** as **high priority**.
  - **What it copies:** the same services at **$0**, with no trip charge, set to **Don't invoice** (so it never
    shows under Ready to invoice). Its title is "Callback: " and the first work order's title, and its notes
    name that work order, the day it was done and the reason. The crew from the first visit is on it; given a
    day, so are the same people.
  - **Where it shows:** a **Callback** badge beside the work order's name, on the waiting list and on Close Out
    Day. The callback's page links back to the work order it's for; that work order's **Callbacks** box lists
    every callback made for it, with its status and day. **Show → Callbacks** on the Work orders list shows
    them alone, newest first.
  - A callback can't have a callback of its own: make another from the first work order. If you do decide to
    charge for one, edit it, set **Billing** to **Invoice services** and price its lines.
  - A **re-treat** a customer asks for in the customer portal is a callback too, tied to the service it's about.
- **Correcting the times** (Customers & billing managers): when a tech forgot to tap **Arrived**, or tapped
  **Completed** hours later, click **Correct times…** beside **Times** on the work order (or **Times…** on
  Close Out Day). Set when they **arrived** and when they **completed** it (a work order still on site has only
  its arrival), and say why if you like. The page then says the times were corrected, by whom and when, and
  **what the phone first recorded** stays beside them, however many times they're corrected. The time the stop
  counts for (budgeted hours, planned versus actual, drive-time learning) is worked out again. A finish before
  the start, a time in the future, or a stop of more than 16 hours is refused. A job that's stopped for now can't
  have its times corrected until it's started again or completed; correcting one that was stopped and started again
  sets a single stretch from the new arrival to the new finish. **A chemical application record
  keeps its own start and stop times:** correct those on the record. Reopening a work order (**Undo**) clears
  the correction with the times.
- **On the calendar** they show first, with their price (managers), the day's **$ total** and the range's total.
  The **Invoice**, **On site**, **Tracked time**, **Crew** and **Product/Service** filters and the **Revenue** sorts work on them.
  The waitlist (hourglass) lists work orders with no date: drag one onto a day. **+** on a day asks **Work order**
  or **To-do**.

## Waiting List

**Schedule → Waiting list** (Customers & billing managers) holds every work order that needs doing but has no
date yet: one-time services, callbacks, accepted estimates and anything put **On the waitlist**. It's one page:
the views and filters on top, then the map, the week's workload, and the list. Select work orders on the map or
the list, then **Edit work orders** to schedule them.

- **Route stops ▾** (top right; the dispatch board has the same menu) puts the selected stops in order three ways:
  - **Manual:** left-click pins on the map (or tick rows) in the order to visit. Each pin shows its number as you go
    and the bar above the map lists them. **Right-click** a numbered pin to take it off: the stops after it move up
    one (zoom in to click single pins; **Start over** clears them all). Then **Pick day
    and truck**: Edit work orders opens with the route order **In the order picked**, so they go on that truck's
    day after its other stops, in the order you clicked them.
  - **Group stops:** select two or more stops first. They show on the map as one numbered route (purple), from
    the shop and back in the shortest-drive order, with the number of stops, the miles and the drive time.
    Nothing is scheduled. **Edit work orders** in that bar opens with that order kept; **Clear** takes the route
    away (so does changing the selection).
  - **Optimize route:** with stops selected, Edit work orders opens with **Optimize into the route**: pick the day
    and truck and they go on in the shortest-drive order along with the truck's other stops.

- **The window on each work order** (on the work order form, under **Window, priority and appointment time**):
  - **Eligible from:** its release date. Until then it's hidden (choose **Include not released yet** to see them).
  - **Due by:** when its window closes. It's flagged **Closing** 7 days before, and **Missed** after.
  - **Minimum days since the last service** (e.g. 21 between rounds): the list shows the first date it may be done.
    Scheduling it sooner asks for a reason, which is kept on the work order (**Scheduled early**).
  - **Priority** (low, normal or high) and an **appointment window** ("after 1 pm", or 9 am to 12 pm).
- **Badges** (the **Badges** button explains each): **Callback** (a return visit at no charge), **Missed**, **Closing**, **Too early**, **Needs card**,
  **High priority**, **Dog** (from the property's pets), **Text ahead**, **Email ahead** and **Call ahead**.
- **Filters** show as chips (✕ removes one): service, **tag**, **Map Code**, city, ZIP, priority, badge, **Truck**
  (the truck the work order is on, or **No truck yet**), **within X miles of a property**, due by and eligible by, plus
  the search box. (A property's own assigned truck is a filter on the **Properties** list; its new work starts on that
  truck, so on the waiting list **Truck** finds the same work.) Several of one kind
  match any of them (Round 3 or Round 4). They apply to the map and the list.
  - **Tag:** search the list and tick one or more tags (the number is how many on the list have it). It matches
    tags on the work order, the customer or the property.
  - **Map Code:** **is** lists every code (the ones drawn under Map Codes and any typed on a property on the
    list, with how many each has) plus **No Map Code**: tick one or several. **starts with** takes what you type
    (80 matches 801 and 802; several with commas between them).
- **Views:** ready-made ones (Closing or missed, High priority, Needs a card, Back from the schedule, Coming up)
  and your own: **Save view** keeps the filters, columns, column widths and sort, just for you or **shared with
  everyone**. In the view picker (the button with the view's name), each saved view has:
  - **Share:** shares one of your own views with everyone who uses the waiting list. Once it's everyone's, only
    an admin can delete it.
  - **Pin:** puts the view on **your own side menu**, under Schedule, just below Waiting List (a dispatch board
    view goes below Dispatch). Click it there to open the list on that view from any page. **Pinned** takes it
    off again. Pins are yours alone: sharing a view doesn't put it on anyone else's menu, and each person pins up
    to 8. If a pinned view is deleted, or stops being shared with you, it leaves your menu.
- **The map:** a pin per work order, colored by service, with a **red ring** when it's closing or missed. Nearby pins
  group into numbered circles (click one to zoom in). Click pins to select them, or **Group Selection** and drag a
  box around a neighborhood: every pin inside is ticked. The shape stays on the map so you can fit it to the
  streets: drag a **corner** to move just that corner; pull the **dot in the middle of a side** out to add a new
  corner there (the side bends into a point, like a triangle, instead of the whole side moving), and new dots appear
  on each side of it to keep shaping; **double-click a corner** to take it out (it keeps at least three); drag
  **inside** the shape to move it all. The ticks follow (pins you ticked by hand outside it are left alone). Around
  the shape the map drags as usual. **Done** (or Esc) takes it away and leaves the ticks. The map zooms to whatever the filters show. Drag its bottom edge to resize it, use **Full screen**
  (Esc leaves) or **Hide map**; it remembers your choice. Properties without a map location are counted above it.
  **Map Codes** (once some are drawn) shades each map code's area under the pins, dashed in its colour with its
  code in the middle; click it to switch the areas off or on. Your browser remembers the choice.
- **Workload:** each crew's booked hours for each day of the week (time on site plus the drive on its route)
  against its **hours per day** (set on the crew), with holidays marked. With work orders selected, click a day
  (or a crew's day) to schedule them into it.
  - **Approved time off counts.** When someone on a crew has approved time off (Team → Time off) on a day, the
    crew's box for that day says so ("Tad off", or "2 off"; hover for the names) and its day is shorter by their
    share: a one-person crew whose tech is off has **0 h** that day, a two-person crew with one off has half, and
    half a day off counts as half of that. Anything booked against a day with no hours shows red. Time off
    that's only been asked for, not approved, doesn't count. Crews with no people listed on them (Crews →
    Members) can't be matched to time off, so add the crew's people there.
  - **Edit work orders** warns as well: pick a crew and a day when one of them is off and it says who, and how
    many hours the crew has that day.
- **The list:** **Columns** picks and orders them: drag a column's name up or down to move it, **✕** hides it
  (Property stays first; **Reset** puts back service, MC, truck,
  eligible from, due by, est. hours, sq ft, price and badges); click a heading to sort. **Truck** is the truck the
  work order is on, with its colour (blank when it has none yet); it sorts by truck name. A view saved with the old
  **Assigned truck** column shows **Truck** in its place. The top row totals what's
  shown; the bar above adds up what's selected, with **By truck and service**.
  - **More columns to add:** **Balance** (what the customer owes on invoices that have been sent; it opens the
    customer), **Bill type** (how the work order is billed: Invoice, Level billing or Don't invoice),
    **Preferred payment** (the property's own, else its customer's), **Source** (how the customer found you), and
    **every custom field** you've added to properties or customers under Resources → Custom fields. So a
    property field called **Turf type** or **Irrigation** can be a column: add the field there, fill it in on the
    properties, then add the column here. Custom-field columns sort like the rest.
  - **Column widths:** drag the right edge of a heading to make its column wider or narrower (text that doesn't
    fit is cut short with …). **Double-click** the edge to set that column back; **Reset widths** sets them all
    back. Widths are remembered on this browser and saved with a view.
  - **Print these work orders** (in **More ▾** once work orders are ticked) opens a clean sheet of the ticked work
    orders with the columns on screen, a tick box on each line and the totals, and asks your browser to print it.
    If nothing opens, allow pop-ups for Crewdesk.
- **Text or email the customers of the ticked work orders:** tick work orders, then **More ▾ → Text customers…**
  or **Email customers…**. The same boxes as on the Customers page open above the list, addressed to those
  work orders' customers (each customer once, however many of their work orders are ticked). The same rules
  apply as there: a text goes only to customers who can be texted, and an offer only to those who agreed to
  offers; an email is kept under Customers → Bulk Emails. **Print these work orders** is in the same menu.
- **Estimated hours** fill themselves in. Hover them to see where they came from:
  - **0.5 ✎**: the budgeted hours typed on the work order (or its package round), for the first visit.
  - **~0.6** (with ~): no hours typed, so from the lawn size, using the service's **setup minutes** and **minutes
    per 1,000 sq ft** (set them on the price list, e.g. 5 + 3, so a 10,000 sq ft lawn is about 35 minutes), for
    the first visit.
  - **0.7**: once the property has a timed visit (Arrived to Completed) of the same services, its real times are
    used instead of either of those, from the very first one: an average of the last 5, recent ones counting more.
    From three visits on, one far off the usual (a breakdown, a Completed tapped hours late) is left out and marked
    **!**. Only visits that did the same services count, so a fertilizer-and-grub visit isn't timed by
    fertilizer-only ones. Techs need to tap **Start** on arrival for a visit to be timed.
  - **Side-by-side stops:** when a crew taps Arrived on two neighbors' yards at once (one tech or two), the second
    yard isn't charged the first yard's time. Each stop counts from the later of its Arrived and the crew's
    previous Completed (Arrived on both at 9:00, Completed at 9:30 and 10:00: half an hour each). Stops Completed
    within two minutes of each other share their time by lawn size (an hour shared by a 10,000 and a 5,000 sq ft
    lawn: about 38 and 22 minutes). The work order shows what it counts as beside its time on site.
  - **Two techs on one stop:** a second tech doesn't halve the time on a property, but it shortens it. Stop times
    are counted in one tech's minutes, using **Two techs take __% of one tech's time** (Settings → Company Defaults →
    Scheduling, 60% to start; three or more count as two). At 60%, a 24-minute stop with two techs counts as 40 for one
    tech, and a yard one tech does in 40 minutes is planned at 24 for two. How many techs: the people on the work
    order (when it was completed, for past stops), else its crew's headcount; with neither, one. Putting a work order
    with nobody on it onto a crew's day plans it for that crew. The lawn-size estimate is one tech's; typed hours are
    used as they are. Under the setting, **What two techs are actually taking** shows a running figure for the last
    30 days, 90 days and 12 months, with how many two-tech stops it's from and **Use** to take one. Each two-tech stop
    is compared with what one tech takes there: that property's own one-tech times for the same services, or else its
    lawn size, adjusted by how your one-tech stops compare with their lawn-size estimates; the middle figure is shown,
    so one odd stop doesn't swing it. Side-by-side stops and stops with three or more techs are left out. It updates as
    stops are completed (and every few minutes while the page is open); the setting only changes when you save it.
- **Edit work orders** schedules the selection in one step: the **date**, **truck**, **appointment window**
  (left empty, each keeps its own) and **route order** (**Optimize into the route**, **Add to the end**, **In the
  order picked**, or **Keep the current order**). It shows what it adds to that truck's day ("Adds 1.8 h on site + 14 min drive. Truck 2 Tue
  Nov 24: 5.3 of 8 h") and warns about holidays, missed windows, anyone reached after their time window, and
  ones that aren't eligible yet (those need a reason). A job that was started but isn't finished can be moved to
  any day too: it goes back to not started there, keeping the time worked (a skipped one re-opens). Options: **Also
  move their later services by as many days** (below), **Also make the truck the assigned truck** for those
  properties (the truck their future work orders, packages and recurring visits get by default; it only shows for
  properties that don't have that truck yet, and says which truck they have now; unticked, only these work orders
  change truck), and **Reschedule Notification, Email & Text** (each customer who wants one gets a text or an email,
  the way they asked, only when their day changes; pick the **Message** from the menu under it, worded by your
  templates under Resources → Templates; the ones to call are listed for you). A property's contacts who are
  ticked to receive its service notifications, such as a tenant, are told as well. Hold the pointer on the box to
  see how many are told each way. The truck's people for that day are put on any work
  order with nobody on it.
  The same window is on the Dispatch board, where it can also send work back to the waiting list.
- **More (on a selection):** set the **priority**, **Skip** (with why), or **Delete** (admins; ones on an invoice stay).
- **Back to waiting list:** on a scheduled work order, choose why (rain, wind, no access, customer asked, other) with
  a note. It goes back with its date cleared, and the reason shows on the list.
- **Card on file** (Settings → Company Defaults → Cards & Autopay, off to start): when it's on, work orders for a property with no
  card or bank account on file show **Needs card** and can't be scheduled. Turn it off
  for one customer (in their **Customer Info** box) or one property (in its **Property Info** box): switch on **Don't require a card on
  file for this customer** (on a property, **Card on File → Don't require one**), and a box opens for the reason
  (net 30, pays by check). It takes
  effect when you save the reason; switch it off to require a card again.
  - **It goes by the property.** A property that pays with its **own card** needs that card to still be good. A
    property whose invoices go to its **own bill to email** (a tenant or a property manager pays) needs a card of
    its own: the customer's doesn't cover it. Any other property is covered by any card or bank account of its
    customer's.
  - **What counts:** a card that has run out doesn't, and neither does one whose last charge failed, until a
    charge to it goes through, it's replaced, or you click **Works again** on Billing → Payments → Needs attention.
  - **Needs card on file** shows on the property's page (hover for why), in its Property Info box, and beside the
    property on the customer's page, whenever the requirement is on and that property isn't covered. To fix it,
    add a card on the customer's page, pick one under **Pays with**, or use **Set up autopay…** to send the
    customer a link.
- **Scheduling preferences:** in the **Customer Info** box on a customer's page, **Pre Visit Notification**: no notice, text ahead, email
  ahead or call ahead. On a property's page, its **assigned truck** and its own notification (or the same as the
  customer's). When you schedule work, move it to another day or send it back to the waiting list with **Notify
  customers by their preference** ticked, Crewdesk texts the ones who chose a text, emails the ones who chose an
  email (to the address on their account, as a service notice with no unsubscribe link), and lists the ones to
  call. Anyone it couldn't reach (no mobile number, no email address) is counted so you can call them instead.

## Close Out Day

**Schedule → Close Out Day** (Customers & billing managers) is the office's check on a day once it's over. It
opens on today; use the arrows or the date box for another day (not a day that hasn't come).

- **The day's numbers:** how many work orders were **on the schedule**, how many were **completed** (and what
  they come to), **not done**, **skipped**, how many have **times to check**, and how many aren't on an invoice
  yet (**To invoice**, with the amount). Callbacks are counted when there are any.
- **Not Done:** every work order still **open** or **on site** for that day (one stopped for now reads **Not
  finished**, with the crew's reason). Each has to be finished, skipped or moved before the day can be closed:
  - Open one to mark it **Completed** or **Skip** it (with a reason).
  - Or tick one or more, then **Move to that day** (pick the date; each keeps its crew, comes off its route, and
    one left on site or stopped for now goes back to open, keeping the time already worked), or **Back to the waiting list** with a reason (rain, wind, no access,
    customer asked, other). Neither tells the customer anything.
- **Completed:** each finished work order with when the tech **arrived** and **completed** it, the **time on
  site** against what was budgeted, who finished it, and whether it's **invoiced**. A yellow note marks times
  that look wrong:
  - **No arrival was recorded** (Arrived was never tapped).
  - **Under 2 minutes on site**.
  - More than **4 hours** on site, or more than **three times the budgeted time** when the stop ran over an
    hour.
  - **Finished on a different day** from the one it was scheduled for (not for a job stopped for now and started
    again on a later day: that was planned).

  On a job that was stopped for now, the time on site and these checks use the time worked, without the time it
  stood stopped. **Times…** on a row opens **Correct the Times** right there (see Work Orders → Correcting the times). The
  note goes once the times make sense.
- **Make draft invoices (N)** makes draft invoices for the day's finished work that isn't on one yet: one per
  customer and property, the same as Ready to invoice on the Work orders list. They are **drafts**: nothing is
  sent. Work orders set to Don't invoice (callbacks among them), and what a level billing agreement covers, are
  left out.
- **Skipped:** what was skipped, and why.
- **Close the day:** once nothing is left under Not Done, add a note if you like ("Rained out after 2 pm") and
  click **Close the day**. Closing records **who closed it, when**, and the day's numbers as they stood. You can
  close with times still flagged or work not yet invoiced; the page says so first. Closing **doesn't lock**
  anything: **Reopen the day** opens it again.
- **Other Days to Close Out:** days in the last two weeks that still have work orders nobody finished, skipped
  or moved. Once you've closed your first day, every later day that had work on it is listed until it's closed
  too. The same list is on **My Day** as **Days to Close Out**.

## Trucks & Crews

**Team → People → Trucks & Crews** (Customers & billing managers). A truck is what work orders go to: a name (like
"Truck 1" or "Spray truck"), who rides it (the lead first) and the vehicle it takes from Fleet. Crewdesk calls it a
**truck** everywhere: on the dispatch boards, the waiting list, work orders and the phone app.

- **Add truck:** a **name**, a **color** (it shows on work orders), the **lead**, **who rides** it, the **vehicle**
  (from Fleet), plus notes, **hours per day** (8 to start; the waiting list's workload strip measures its day
  against it) and the **usual start time** (8:00 AM to start). Arrival times on the dispatch boards and route sheets
  count from the start time. Changing it moves the truck's coming routes to the new time, except days that were
  given a time of their own.
- **On work orders:** pick the truck on the work order form and its people for that day are filled in (add or take
  off anyone). The truck shows on the work order, the Work orders list (with a **Truck** filter), the calendar and
  the phones of the people riding it.
- **Changing a truck's people:** when you save, **Also give this truck's open work orders (today on) the new people**
  (ticked unless you untick it) updates those work orders; past and finished ones keep who did them, and a day
  changed for the truck keeps its change.
- **Inactive** trucks aren't offered on new work orders. Deleting a truck leaves its work orders and their people as
  they are. Each truck card has **Work orders** to see that truck's.

### Change a Truck for One Day

Most days the same people ride the same truck. When someone covers another route, a vehicle is in the shop or a
helper rides along, change the truck for that day instead of editing the truck itself:

- On either dispatch board (one day showing), each truck shows its **vehicle** and **people** for the day. Click
  **Change for this day** under the truck's name.
- **Vehicle that day:** its own, or another from Fleet. One marked **In shop** or **Out of service** in Fleet, or
  already on another truck that day, says so.
- **Who rides that day:** **Take off for the day**, **Add someone for the day** (each person shows where they are
  that day; someone from another truck comes off it for the day, and it says when that would leave the other truck
  with nobody), and **Lead** to make someone the lead for the day. Someone with approved time off that day can't be
  added.
- **For:** just that day, or **through** a later day (up to 31 days, like a vehicle in the shop for a week). After
  that the truck goes back to its usual vehicle and people by itself.
- **Note for the board** (optional), like "F-250 at the shop for brakes".
- **What this changes** is worked out before you save: each truck affected (the one you changed, and any truck
  someone was taken from), its people before and after, how many of its work orders that day take the day's
  people, and the planned time (time on site for that many people, plus the route's driving) against its hours.
  Warnings show a truck with nobody, someone with the day off, a vehicle in the shop or on two trucks, and a truck
  going over its hours.
- **Picked by hand:** a work order whose people were picked by hand (they aren't the truck's people for the day)
  is left as it is and listed; tick **Give it the day's people too** to change it as well.
- **Save** puts the day's people on that day's open work orders (and to-dos) for each truck affected. The route
  keeps its order; arrival times are worked out again (with traffic timing on, the drives are timed again for the
  new stop times). **Put back to usual** undoes the change for those days.
- After that, the day stays changed: putting work on that truck that day (dispatch, Edit work orders, the waiting
  list, the work order form) gives it the day's people, and moving a work order with the truck's people to another
  day gives it that day's.
- The board marks a changed truck **Changed for this day** and shows anyone lent to another truck (crossed out,
  "→ Truck 2") or with the day off.
- **Phone app:** **Today** shows the truck you ride today, its vehicle and who's with you, and says when you're on a
  truck for today only. You see that truck's stops that day (and not your usual truck's). Route sheets follow too.

### Assigned Truck

Each property can have an **assigned truck**: the truck its work goes to unless you pick another.

- **Property Info** has **Assigned truck**. Changing it asks, when the property has work that could go with it,
  whether to also move its **packages** (with their waiting rounds), its **recurring work orders** (the ones from
  tomorrow on, and the ones made later) and its **waiting-list work orders**. Work orders already on a day stay where
  they are. **Just the property** changes only the property.
- **New work start on it:** a new work order for the property, a package started there (by hand or from an
  accepted estimate), an estimate's add-ons and requests from the customer portal all start on the assigned truck,
  with its people. You can still pick another truck for one.
- **Set it on many at once:** on the **Properties** list, tick properties (or **Select all that match** a search or
  filter, like a Map Code), then **Set assigned truck…**. Pick the truck (or **No assigned truck** to clear it): it
  says how many change and how many already have it, and offers the same ticks for packages, recurring and
  waiting-list work orders. The list has an **Assigned truck** column and filter.
- The waiting list's **Edit work orders** can still **make it the assigned truck** for the properties you're
  scheduling.
- **On the boards:** a work order that isn't on its property's assigned truck shows **Assigned truck: Truck 1**, so
  you can move it if you want.

## Dispatch Boards

There are two dispatch boards for now, both under **Schedule** (Customers & billing managers): **Dispatch**, built
from the Crewdesk plan (laid out like the waiting list), and **New Dispatch** with a **Beta** tag, a copy of
Homeworks' New Dispatch. They show the
same work orders, crews, routes and stop numbers, so a change made on one shows on the other. Use both; one will
be kept.

**How drive times are worked out:** to start, drive times and miles come from **real roads**: a routing service
works out the actual drive along the streets, which also gives the route's line on the map, turn-by-turn
directions when you print a route, and curbside arrival. Only map coordinates are sent to it, never names or
addresses. New routes also start with **curbside arrival** on (the truck pulls up on each stop's own side of the
street); any one route can be switched while you order it.

An admin can change both on the New Dispatch board: **View → Routing and capacity…**. **Estimates** work drive
times out from the straight-line distance instead, with nothing leaving Crewdesk (the board then says the times
are estimated, and curbside arrival is greyed out). If the routing service can't be reached, Crewdesk uses
estimates for that route so one can always be built. The free public OpenStreetMap service is used unless you
enter another server's address; it is meant for light use, so a busy company may want its own. The same window
sets each person's daily hours. Drive times (estimates or real roads), where routes start and end (your company address
unless you type another) and curbside arrival on new routes are also in Settings → Company Defaults → Scheduling.
A third choice, **Real roads with traffic**, also times each drive for the hour the crew makes it. It is off until
an admin turns it on: see **Drive Times With Traffic** below.

### Start Times, Arrival Times and the Day's Plan

Both boards work out about when a crew reaches each stop and when it gets back: the **start time**, any
**loading up**, the **drive** to each stop, the **minutes estimated at each stop**, and **lunch**.

- **Start time:** each crew has a **usual start time** (Team → People → Crews). To change **one day**, on the
  Dispatch Board click **starts 7:30 am** in the crew's heading and type the time; **Back to 7:30 am** returns to
  the usual one. On New Dispatch, click the time under **Start location** while building a route (a new route for
  one crew starts at that crew's time). A day's time can be set before the crew has any stops.
- **Loading up and lunch** (admins): **Settings → Company Defaults → Scheduling → The crew's day** (the Dispatch
  Board's **Day plan** shows it, and both boards link there). **Loading up** is the minutes at the shop before the truck leaves. **Lunch** is how
  long it is and the time it's due: it's put after the first stop that ends at or past that time. Both start at 0,
  so nothing changes until you set them. They move arrival times and the time back; they don't count against a
  crew's budgeted hours.
- **Where the times show:** the **Arrives about** column and each crew's heading ("starts 7:30 am, leaves 7:45 am,
  lunch 12:10 pm (30 min), back about 4:40 pm") on the Dispatch Board; the ETA column on New Dispatch; **route
  sheets** and the phone app's **Route Sheet** and work order list ("Stop 3 of 12, about 9:15 AM", to the nearest
  five minutes). Customers aren't sent these times.
- **These are estimates.** Drive times don't know about traffic unless **Real roads with traffic** is on (see
  **Drive Times With Traffic** below), and they can be corrected from your own crews' drives (see **Learn From
  Our Crews** below). A day is planned with the stop times known when that day began, so a stop
  that ran long doesn't quietly change the plan it's compared with.
- **Planned versus actual:** when a tech taps **Arrived**, the plan for that stop is kept. The Dispatch Board then
  shows when they arrived beside when the route said they would, and the crew's heading says how the day is going
  ("running 12 min behind"). **Planned vs actual** (top of the Dispatch Board, or Reports → Operations Reports)
  shows, by crew and day: how late the first stop was reached, the average arrival, the share within 15 minutes,
  the time at stops against the estimates, and the time between stops against the drive estimates. **What this
  says** puts it in a sentence: whether to move the start time, whether stops run longer than estimated, or
  whether the drives are the part that's off. **Show stops** lists each stop. A stop is compared when it was on
  a saved route and its tech tapped Arrived.

### Drive Times With Traffic

**Real roads with traffic** is a third choice under Drive times. Each drive is timed for the hour the crew makes
it: a 4:45 pm drive back to the shop is timed as a 4:45 pm drive, and a route that starts at 7:00 is timed
differently from one that starts at 9:30. It is off until an admin turns it on.

- **What it needs:** your own account with a traffic service, **HERE** or **TomTom**, and its API key. Crewdesk
  doesn't come with one. Before you sign up, check that the plan allows routing for field crews and how many
  requests it includes each month.
- **Turning it on (admins):** New Dispatch → **View → Routing and capacity…** → **Real roads with traffic**. Pick
  the service, paste its key and press **Test**. Test makes one small request between two public places in
  Oklahoma City and shows what the service answered, so a wrong key shows right away. Then **Save**. The key is
  stored encrypted and is never shown again; to replace it, type a new one. Each service has its own key, so
  changing the service needs that service's key.
- **What is sent:** map coordinates, the route's date, when the truck leaves and how long each stop takes. Never
  names or addresses.
- **What changes:** the drive times, and with them the arrival times and the time back, on both boards, route
  sheets and the phone app. A crew's heading shows how much is traffic: "+ 1.4 h drive (12 min of it traffic)".
  The line on the map, the miles, printed directions and the stop order from **Optimize** still come from the
  road server. For a day ahead, the service uses its usual traffic for that weekday and hour.
- **When a route is looked up:** when it's saved (a drag on the Dispatch Board, **Save order**, scheduling a work
  order onto a crew's day) and when its start time changes. While you build or reorder a route the times are road
  times, and the window says traffic is worked in when you save.
- **Update drive times:** some routes have no traffic times: ones copied to future weeks (those are saved on
  estimates), and ones saved while the service couldn't be reached. The crew's heading on the Dispatch Board then
  says **Road times, no traffic** with **Update drive times** beside it; on New Dispatch it's under **View**, one
  day at a time. Use it also after changing **loading up** or **lunch**, which don't re-time saved routes by
  themselves. Changing a crew's usual start time re-times its routes for the next two weeks.
- **The monthly limit:** **Most lookups a month** starts at 5,000. HERE counts one lookup for a whole route;
  TomTom counts one for each drive between stops, so a 10-stop route is about 11. At the limit Crewdesk stops
  asking until next month and shows road times, and the crew's heading says the limit was reached, so a busy
  month can't run up a bill. Set it to what your plan includes. The settings window shows this month's count.
- **If the service can't be reached,** or its answer doesn't fit the route, the route keeps its road times and
  nothing fails.
- **Switching back:** pick **Real roads** and save. Nothing more is sent. The key stays saved for next time.

### Learn From Our Crews

Crewdesk can correct its drive times from your own crews' drives. It is off until an admin turns it on, and it
changes nothing until there is enough history.

- **What it learns from:** each time a tech taps **Completed** at one stop and **Arrived** at the next stop on
  the route, the real time between the two taps is set beside the drive the route had planned. It needs saved
  routes (stops ordered on a dispatch board) and techs tapping at the stops, not at the end of the day.
- **What it works out:** two things. How long getting from one stop to the next takes **beyond the drive itself**
  (packing up, walking back to the truck, parking), in minutes; and how the **drive itself** runs against the
  map, as a percentage, for each weekday and part of the day (before 8 am, two-hour blocks to 6 pm, after 6 pm).
  A weekday or time of day with few drives of its own leans on the rest. Where a crew's drives between stops are
  all about the same length, the extra time is taken as packing up and parking, not as slow driving, so short
  hops can't stretch the long drive from the shop.
- **How much history:** at least **30 drives between stops, on 5 different days**, from the **last 8 weeks**.
  Until then the settings say how far it has got ("12 of 30 drives between stops, on 2 of 5 days") and nothing
  is corrected. Older drives drop out, so it follows the season.
- **What is left out:** a drive with lunch in the plan between the two stops; stops reached out of route order;
  a route that was re-planned between the two taps; a gap of more than 4 hours; and drives far off the rest (a
  long break or an errand on the way, or a tap made late). Two work orders at one address aren't a drive. The
  settings say how many were left out.
- **Turning it on (admins):** Settings → Company Defaults → Scheduling → **Learn from our crews' drives**. What has
  been learned shows on the Dispatch Board's **Day plan** and in New Dispatch's **View → Routing and capacity…**. It shows what has been learned in a sentence
  ("getting from one stop to the next takes about 2 min beyond the drive, and the drive itself takes 20% longer
  than the map says"), how far off the plan was on those drives with and without the correction, and the drive
  by time of day. Press **Correct drive times from our crews**. Turned on before there is enough history, it
  starts by itself once there is.
- **What changes:** drive times, and with them arrival times and the time back, on both boards, route sheets
  and the phone app. Routes already saved for today and later are corrected at once; new ones as they're saved.
  A crew's heading says how much: "+ 1.4 h drive (18 min added from crew history)". The minutes for packing up
  and parking go on drives between stops only, not the drive from the shop or back to it. Miles, the map line
  and the stop order from **Optimize** don't change. Days already worked keep the plan they were worked to.
- **It works with every way of timing drives** (Estimates, Real roads, Real roads with traffic), and each is
  learned on its own: after changing how drives are timed, it needs history made that way before it corrects
  again. With traffic on, the traffic service's time is corrected, so what's learned is what the service misses.
- **Limits:** the minutes added for packing up and parking are never more than 10 a drive, and the drive itself
  is never scaled below 60% or above twice what was measured. A few odd days can't run away with the plan.
- **Kept up to date:** it's worked out again every night. **Learn again now** does it on the spot. Crewdesk
  always learns from the drive as it was measured, never from its own corrected time, so it doesn't drift.
- **Nothing leaves Crewdesk.** It uses only your own crews' taps and your own routes.
- **Turning it off:** **Stop correcting drive times** in the same place. Saved routes for today and later go
  back to the drives as measured. What was learned is kept, and it keeps counting drives.
- **Planned vs actual** has a **Learning from our crews** line that says whether it's in use and what was
  learned. If **Time between stops** on that report runs well over plan, this is the setting that fixes it.

### Dispatch Board (From the Crewdesk Plan)

**Schedule → Dispatch** is the waiting list's page for the work that has a day. It's laid out the same way: the view
picker and filters on top, then the map, the week's workload, and the list. Select work orders on the map or the
list, then **Edit work orders** to move them.

- **Beside the title:** the view picker, the day arrows and date, **Today** and **Day / Week**, so the map gets
  more of the screen. **Badges**, **Day plan**, **Planned vs actual** and **Rt/Inv sheets** are on the right.
- **The view picker** switches between the two boards, **Waiting list** and **Dispatch board**, and
  holds this page's views: ready-made ones (Dispatch board, Not done yet, No crew yet, Done or skipped) and your
  own. **Save view** keeps the filters, columns and sort, just for you or shared with everyone.
- **The day:** the arrows and the date box pick the day; **Week** shows seven days at once. **Today** always opens
  today on its own (one day, even from the week view). Clicking a day in the workload strip opens that day.
- **Filters** show as chips (✕ removes one). They're the waiting list's (service, tag, Map Code, city, ZIP,
  priority, badge, **Truck** and so on) plus **Status**. **Truck** is the truck each work order is on that day. They apply to the map and the list.
- **The map:** each stop is a small **numbered pin in its crew's color** (the number is its place in the route; when
  several services are at the same address, the pin shows the first number), each crew's route is drawn as a line, and the shop is marked. Click pins to select them, or use **Group Selection** (a box you drag on the map, then shape or move; see the
  waiting list's map above). **Full
  screen**, **Hide map** and dragging the bottom edge work as on the waiting list. With **Waiting list pins**
  ticked, waiting-list services that match the filters show as **gray pins**: select them the same way and Edit
  work orders puts them on the day.
- **Workload:** each crew's hours for each day of the week, time on site plus the drive on its route, against its
  hours per day. The day you're looking at is highlighted. With work orders selected, clicking a day (or a
  crew's day) opens Edit work orders for that day.
- **The list** is grouped by truck or crew, each crew's stops in route order with the stop number first. Each
  crew's heading shows its truck and people, stops, square feet, and its day, e.g. "5.9 h on site + 1.4 h drive
  = 7.3 of 8 h" (red when over), when it starts, leaves and gets back (click **starts** to change that day's
  start time), and **To load** (the tank mix and products its
  open stops need, from Chemical Tracking). The **totals row** adds up what's shown; the selection's hours,
  square feet and dollars show above the list. **Columns** picks and orders the columns (drag a name to move it; Property stays first);
  besides the waiting list's there are **Arrives about**, **Status**, **Notes**, **Drive (min)**, **Truck**,
  **Technicians** and **Date**. Click a column heading to sort by it (the grouping goes away;
  **Group by crew** or the **#** heading brings it back).
- **Status and notes update on their own** every minute as crews start and finish (Open, On site, Done, Skipped).
  **Notes** opens the notes between the office and the crew on that work order.
- **Edit work orders** (the window): **Move to** the **Dispatch board** or the **Waiting list**.
  - Dispatch board: the **date**, **Assign to Truck** (or **Keep each one's truck**: each stays on the truck it's
    on now, and it says how many hours move to the new day), an **appointment window**, and the
    **route order**: **Optimize into the route**, **Add to the end**, **In the order picked** (after the truck's other
    stops, in the order you picked them; it lists them), or **Keep the current order**. Before you
    save it shows what that adds ("Adds 1.8 h on site + 14 min drive. Truck 2 Tue Nov 24: 5.3 of 8 h"), in red
    when the truck would be over, and lists anyone who would be reached after their time window. A started job
    that isn't finished can go to any day (it goes back to not started there, keeping the time worked). Options:
    make the truck the properties' **assigned truck** (only offered for properties that don't have it already),
    and **Reschedule Notification, Email & Text** (each customer gets a text or an email, the way they asked; the ones
    who want a call are listed for you; hold the pointer on it for how many each way). Only customers whose day
    changes are told: with the date left on the day they're already on, the box is greyed out. Ticked, a **Message** menu picks what they're told: **Reschedule** (the usual), **Moved for
    the weather** ("because of the weather"), **Moved at your request**, **We're running behind**, **Coming sooner**
    or **Better timing for your lawn**. Under it is the text as the first customer would get it, with the new day
    filled in. The line under the box names the message's templates, with a link to change them in Resources →
    Templates.
  - Waiting list: why (rain, wind, no access, customer asked, other) and a note. They come off their routes.
    **Tell customers it's put off, the way each asked** sends your **Back to the waiting list** email or text.
- **Drag a row** onto another row to change its place in the route, or onto another crew's heading (or its rows)
  to give it to that crew; in the week view that can also be another day. The crew's heading shows what the drop
  would do while you hold it there.
- **Route stops ▾** is the same menu as on the waiting list: **Manual** (left-click pins in the order to visit,
  right-click one to take it off, then pick the day and truck), **Group stops** (the stops as one numbered route on
  the map with the total drive, nothing scheduled) and **Optimize route** (pick the day and truck; shortest drive).
  See the waiting list above. It's in three places:
  - **At the right of the filter row** and **in the bar when rows are ticked:** it works on the selection.
  - **On a truck's heading:** it works on that truck's open stops that day. **Manual** starts with nothing picked,
    so you click that truck's pins in the new order, and **Pick day and truck** opens Edit work orders on that day
    and truck. **Group stops** shows that truck's stops as one route. **Optimize route** opens Edit work orders on
    that day and truck with **Optimize into the route**.
  - (The old Route Stops box, where you dragged a truck's stops into order, is gone. **Curbside arrival** for new
    routes is still the company setting under Settings → Company Defaults → Scheduling, and can be set per route in
    New Dispatch.)
- **Routes other ways:** drag rows on the board itself; click pins on the map in the order they should be
  visited and choose **More → Route in the order selected**; **Route stops ▾ → Optimize route** on a truck's heading to order its stops from the shop and back with the least
  driving; or click the **lock** by a stop number to keep that stop at its place, and Optimize route orders the others
  around it.
- **More** (on a selection): back to the waiting list, route in the order selected, lock or unlock, set the
  priority, skip (with why), or delete (admins).
- **Rain or wind:** tick the day's (or one truck's) open work orders and use **Edit work orders**: pick another
  day with the **Moved for the weather** message, or **Waiting list** with why (rain, wind…). (The separate Rain or
  wind day button is gone: Edit work orders does the same.)
- **Waiting list** (the last heading in the list): **Show them** lists the waiting-list services that match the
  filters under the day's work, so you can pick from them; filtering by Map Code shows them automatically.

### New Dispatch (Beta)

**Schedule → New Dispatch** is laid out like Homeworks' New Dispatch: a list or board of the day's events beside a
map. It shows work orders and to-dos. It's in Crewdesk's own colors, like every other page: blue for what's picked
and for the main button, and it follows the light and dark themes.

- **Top row:** **Day ▾** (day, week, month or your own dates), the date, the arrows and **Today** (today on its own,
  one day, from any view); **Table/Board**,
  **Split** or **Map**; the **waitlist** button; **Print**; a button to switch to the other board; and **View**.
- **Table or Board:** the table has a row per event; **Board** groups them into a column per crew or person with
  their hours against capacity, and you can drag a card to another column to reassign it.
- **+ Filter** adds filters (status, assignment, service, tag, Map Code and more) as chips; the search box finds
  events by name, customer or address.
- **View:** show or hide columns and drag them into order, choose the details on the board's cards, **Color events
  by…** (routing status, assignment, service, event type or weekday, with a legend on the map), show dispatch notes
  in the list, and **Routing and capacity…**.
- **A row's ⋮ menu** (or right-click a pin): open it, **Reschedule**, assign, **Move to waitlist**, **Duplicate**,
  **Unassign**, **Remove from route**, contact the customer by text or email, or **Delete**. Click the status to mark
  it Open, Complete or Skipped. Click a row to open the **Work View** panel with everything about it. Under the
  work order's tags, **Property:** lists the tags on the property itself, and hovering over a stop's pin on the map
  shows them too ("Property: Dog in yard, Locked gate").
- **Select** rows with the checkboxes, pins by clicking, or many pins with the **lasso** on the map. The bottom bar
  then offers the same actions for all of them. With nothing selected it shows the day's totals.
- **Also move their later services.** In **Edit work orders**, when a work order that's part of a recurring
  series or a package is given another day, a tick box offers to push what follows it by as many days, so the
  spacing between visits stays. What follows: in a series, its later work orders (the ones it hasn't made yet
  follow too); on a package, that property's later rounds. A later one that's already on the schedule changes
  its date; one still on the waiting list keeps waiting, with its **eligible from** and **due by** dates moved.
  For a round that was waiting and is scheduled **past the end of its window**, the later rounds move by the
  days it is late; scheduled inside its window, nothing needs to move. Work orders already started or done are
  never touched, and ones you move by hand in the same change go where you put them. Afterwards it says how
  many later services moved. Without the tick only the ones you selected move, as before.
  - **On one work order:** editing a package round's work order and giving it another day shows **Also move
    this package's later rounds by as many days** above Save. (A recurring series has its own choice there:
    just this one, or this one and the later ones.)
- **Route stops** (or **Assign**) builds a route from the selected events: drag the stops into order or use the
  arrows, pick where it starts and ends (the company address, a person's home, a custom address or a spot on the
  map), set the start time and how arrival times are shown, **Optimize** or **Reverse**, then **Save**. **Save and
  apply to future weeks** copies the order to the same weekday in the weeks ahead for visits that repeat. A route
  holds up to 100 stops.
- **Curbside arrival** (a tick box in the yellow bar while you order a route): the drive is planned so the truck
  pulls up on each stop's own side of the street. The route remembers it. It needs **Real roads** under
  **View → Routing and capacity** (or Settings → Company Defaults → Scheduling → Drive times); **Curbside arrival**
  in Settings → Company Defaults → Scheduling decides whether the box starts ticked (an admin sets it). Both dispatch boards share the routes, so a choice made on one shows
  on the other.
- **Moving a stop** to another day, another crew or the waitlist takes it off its route, and the rest renumber.
  Stops with no route show **00**.
- **Custom areas:** draw areas on the map, name and color them, and hide or show them; everyone sees the same ones.
- **Map Codes** (the map button left of Custom areas, once some are drawn): shades each map code's area under the
  pins and routes, dashed in its colour with its code in the middle. Click it to switch them off or on; your browser
  remembers the choice. The first dispatch board's map has the same **Map Codes** switch in its bar.
- **Pop the map out** (the last button at the top right of the map, also under **View**): the map opens in a
  window of its own, for a second monitor, with all its tools: address search, Map Codes, custom areas, the lasso,
  zoom, **Color events by**, and a **Map settings** button for trucks, route order and satellite view. The board
  gives the room to the list and shows a slim panel, **The map is open in its own window**.
  - **The two windows stay in step.** The day, filters, search and colors are the same in both. Tick rows on the
    board and their pins light up; click or lasso pins in the map window and the rows are picked on the board.
    **Zoom to location** on a row moves the map window.
  - **Building a route** works across both: start it on the board, and the map window shows the numbered stops and
    the route line. Click a pin there to add or remove a stop. Right-click a pin for its menu; **View** opens the
    work order panel in the map window.
  - **To get the map back:** **Bring it back here** on the board, the last button at the top right of the map
    window, closing the map window, or choosing **Map** on the board. In **Table** layout the board shows a note in
    the top row instead of the panel. **Show it** brings the map window to the front.
  - The board finds its map window again after a reload. If the board is closed or goes to another page, the map
    window says **No dispatch board is open with this map** and offers to open one. The window's size and place
    are remembered.
  - If nothing opens, the browser blocked the pop-up: allow pop-ups for the site and press the button again.
    Printing the map needs the map on the board, so bring it back first.
- **Waitlist panel:** the waiting list beside the day; add one to the day you're looking at.
- **Print:** the route map, turn-by-turn directions (with real roads on), or the list of stops.
- Not in this copy yet: custom-field columns.

## Calendar

**Schedule → Calendar** (Operations) shows everything with a date in one place, laid out like Homeworks'
calendar: **Work orders**, **To-dos**, **Repair orders** (by due date), **Time off** (approved), **Holidays** and **Shifts**.

- **Views:** **Day**, **Week** and **Month** (the menu by the date, or press **D**, **W** or **M**), and **‹ Today ›**
  to move (or the arrow keys, and **T** for today). Click the date for a month to jump to any day. The two buttons
  on the right of the toolbar switch between **calendar** and **list** (each day's events in rows).
- **The side panel:** the month (click a day to go there), **Sort events** (time, budgeted hours, customer A-Z,
  status or event type) and **Event types**: tick the ones to show (Shifts start hidden, since every shift for
  everyone fills the calendar fast). Point at a type and click the pencil to change its color (or any color with
  **+**); **High contrast** fills the cards with the color. **Color by event type** (brush) colors cards by type;
  turn it off to see each to-do in its own color. **Group by event type** (layers) puts each day's events under
  their type. Hide the panel with the button at its bottom (the toolbar's panel button brings it back).
- **Filter:** **+ Filter** adds a filter you can remove: **Status** (open or done), **Repeats** (recurring or
  one time), **Person**, **Customer** or **Tag** (the customer's tags, and a work order's own tags). **Search events** finds a title, customer,
  address, note or person.
- **Toolbar buttons:** the hourglass opens the **Waitlist** (work orders with no date and repair orders with no due date); the sliders choose
  what each card shows (time, address, customer, people, price, hours, photos, type, status, notes); the clock shows **budgeted
  hours by person** under each day; **…** has Add a to-do, Print, Export and Reset calendar settings.
- **Each day** shows how many events and the budgeted hours (to-dos and repair orders). The bottom shows the total
  for the range, **Print** and **Export** (a spreadsheet of the events shown).
- **Click an event** to see everything about it, then **Open** it, **Mark done** (to-dos) or **Complete** (repair
  orders), or **Move to** another date.
- **Drag and drop:** drag a to-do or repair order to another day to move it (a multi-day to-do keeps its length);
  drag one from **Unscheduled** onto a day to give it a due date. Whoever made a to-do or a manager can move it;
  fleet managers move repair orders.
- **Add a to-do:** point at a day and click **+** (or **Add to-do** in Day view); the form opens with that date.
- **Who sees what:** your own to-dos (managers everyone's), every repair order, your own time off (time-off and
  schedule managers everyone's), the published shifts (schedule managers drafts too) and the holidays.
- Your choices (view, sort, types, colors, card details) are kept for you in that browser.

## Custom Fields

Your own fields, like Homeworks' Custom Fields: "Gallons used" on work orders, "Grass type" on properties,
"Referred by" on customers, "Tag number" on equipment. Open **Resources → Custom fields** in the Operations menu
(or **Settings → Custom fields**). Owners and admins add and change them; everyone else sees and fills them in.

- **New field** (Homeworks' "Add New Field"):
  - **Applies to:** Customers, Properties, Work orders, To-dos, Invoices or Equipment.
  - **Field name / label.**
  - **Field type:** Text, Checkbox, Date, Decimal or Integer, as in Homeworks, plus **Dropdown** (a list of
    choices you type, one per line).
  - **Transferable field:** a new record copies this value from a field with the same name on the record it's
    made for:
    - a work order or to-do copies from its property, then its customer;
    - an invoice made from a work order copies from the work order, then the customer;
    - a property copies from its bill-to customer.
    For example, a work order field named Gate Code or Total ft fills from the property's field of the same
    name. Fields on work orders and to-dos named Front Yard Sq Ft, Back Yard Sq Ft, Total Sq Ft or Lawn Sq Ft
    also fill from the property's sizes, whatever those are called now.
  - **Default value:** what a new record starts with. A value typed in, or a transferred one, comes first.
- **In emails and texts:** a field on customers, properties, work orders or invoices can be filled into a message
  as a tag named after it, such as `{{CUSTOMER_FIELD_GATE_COLOR}}`. The tag pickers list them under **Your
  fields** (see **Templates → Tags**).
- **The list** shows each field's type, what it applies to, its default and Transferable, with **Applies to** and
  **Search** filters.
  - Click a name to rename it, or to change a dropdown's choices.
  - Type a default and click **✓** to save it, and tick **Transferable** on or off.
  - **Drag a field by its handle** (the six dots at the left) to change the order fields show in on forms and
    pages. A field moves among the fields for the same kind of record.
  - **Delete** removes one field, or tick several and **Delete selected**. Deleted fields' values stop showing
    everywhere.
  - **Crewdesk's own property fields** (Map Code, Front Lawn ft, Back Lawn ft, Other ft, Total ft, Gate Code,
    Pets, Access Notes, Notes) are in the list too, each with a line saying what Crewdesk uses it for. Rename
    them and move them like any field; they have no Delete, because Crewdesk needs them. To take one off the
    property page, hide it in the layout editor. A service can be priced from any **Decimal** or **Integer**
    field on properties (see **Priced from** under the price list).
- **Filling them in:** the customer, property, work order and to-do forms have a **Custom fields** box.
  - Each field has an input.
  - **Reset to defaults** puts the defaults back, and **Clear** empties them all.
  - Owners and admins also see **Add custom field**, which adds one without leaving the form.
  - On a new record the defaults are filled in. A transferable field left blank says where it will be filled from.
- **On each page:** customers, work orders, to-dos, invoices and equipment have a **Custom fields**
  card. Click **Edit**, change the values, then **Save custom fields**. A customer's fields are in their
  **Customer Info** box and a property's in its **Property Info** box instead: click a value there and it saves
  by itself.
  - Customers, properties and invoices: Customers & billing managers can change them.
  - Work orders: managers, or the crew on the work order.
  - To-dos: managers, whoever made it, or the people it's for.
  - Equipment: Fleet managers.
- **For the crew:** a work order's page and a to-do's sheet list the property's custom fields (yard sizes and
  so on) beside the gate code and access notes. The phone shows them on each work order (Today) and to-do (More → Tasks).

## To-dos

To-dos are tasks for the office or the crew, like Homeworks' to-dos: "call the HOA about the gate code", "fix
the sprinkler head at Jane's", "clean the sprayers every other Monday". Open them from **Schedule → To-dos** in the
Operations menu, the to-do button in the top bar, **+ New → To-do**, or the **To-dos** box on a customer's or property's page.

- **Adding one** (**Add to-do**), laid out like Homeworks:
  - **To-do title or description** (required).
  - **Customer:** pick a customer and one of their properties (people with Customers & billing access), and/or
    type a **Location** (the shop, a supplier, any address). Pick one of Homeworks' 15 **Colors** (Default, Boston
    Blue, Green, Bold blue, Blue, Turquoise, Light green, Bold green, Yellow, Orange, Red, Bold red, Purple, Gray,
    Dark Gray) to tell kinds of to-dos apart on the calendar.
  - **Scheduling:** **Single to-do** or **Recurring series of to-dos**.
    - A single to-do has a **Date**, **Multi-day?** (an end date), **Time** (start and optional end) and **Budgeted hours**.
    - A recurring series asks **How often will these to-dos be?**
      - **Daily:** every weekday (Monday to Friday) or every N days.
      - **Weekly:** every N weeks on the days you tick. It starts on the first ticked day on or after the
        starting date.
      - **Monthly:** on day D (shorter months use their last day), or on the first, second, third, fourth or
        last weekday you pick, every N months.
      - **Yearly:** on a month and day, or on the Nth weekday of a month.
    - Then how it ends:
      - **The last date you'll make a to-do** (up to 5 years ahead).
      - **Total number of to-dos** (up to 500).
      - **No end date**: they carry on. Crewdesk keeps to-dos made a year ahead and tops them up as time passes.
    - **Pause during off-season** skips the dates in a saved off-season, like Winter from December 1 to February
      28. **Add season** saves a new one (managers of to-dos or of customers).
    - The blue box says when the first to-do will be and when the last one will be.
  - The chart beside the date shows the **budgeted hours already booked** each week for the next five weeks
    (to-dos and work orders) for the people picked. The lighter part of a bar is the to-do you're adding, so you
    can spot a light week.
  - **To-do category:** pick one, or **Add new category** (managers). Categories also filter the To-dos page.
  - **Description / notes**.
  - **Employees:** pick a **Crew** (managers) to tick its people, then change them if needed; or tick people
    yourself. Nobody ticked means it's for nobody in particular; managers see it on the To-dos page. Without
    To-dos manager access you make to-dos for yourself.
  - **Photos / documents:** drop or pick photos, PDFs or short videos (MP4, MOV), up to 25 MB each. For a
    series they go on the first to-do.
- **Who sees what:** you see the to-dos that are for you and the ones you made. Managers (the **To-dos** area on
  the Permissions page) see everyone's and can give to-dos to anyone or a crew. People a to-do is for get a
  notification when it's given to them, and a reminder the morning it starts (turn these off under Notification
  settings → To-dos).
- **The To-dos page** lists them under **Overdue**, **Today**, **Tomorrow** and each later day, with how many
  and the budgeted hours for each day. Each one shows its category, ↻ for a series, **working** while someone's
  timer runs, and 📎 / 💬 counts of photos and notes. Filters: **Show** (To do or Done), **For** (managers:
  everyone, me, nobody assigned, or one person), **Through** (the next 2 weeks, month, 3 months or everything),
  **Category** and **Search**. Managers remove off-seasons under **Off-seasons** at the bottom, and keep the to-do
  categories (add, rename, remove) under Settings → Lists & Fields → **Drop-down Lists**. Removing a category keeps its to-dos.
- **Ticking off:** tick the box by a to-do (here, in the top bar's list, or on the phone). Untick it to undo.
  Done ones move to **Show: Done**, with who did it and when.
- **The to-do sheet** (Homeworks' "Work Order" view of a to-do): **Open to-do sheet** on a to-do, or click one in
  search, the calendar, a notification or the top bar.
  - A printable table: **Status**, when, **Type** (Single, or Recurring and how), category, customer, property,
    location, crew, employees, **Property notes** (gate code and access notes), **Visit notes**, **Notes for
    dispatcher**, **Budgeted hours**, tracked time, and who made it. Buttons: **Print**, **Directions**,
    **Edit to-do** and **Return**.
  - **Work tracking:** **Start work** starts a timer and **Stop work** keeps the time; start again to add more.
    **Done** (or **Mark done**) finishes the to-do and stops the timer. The calendar shows a to-do being worked
    on as on site, with its tracked time.
  - **Notes for the dispatcher:** **Add new note** leaves a note for the office: a cracked lid, a locked gate,
    parts to order. Whoever made the to-do and the people it's for get a notification. Whoever wrote a note, or
    a manager, can remove it.
  - **Photos & documents:** add more, open one to view, caption, download or remove it.
- **Editing:** **Edit to-do** on the to-do sheet (whoever made it, or a manager). Like Homeworks, **Delete** and
  **Complete** sit at the top while you edit. For a recurring to-do you choose **just this one** or **this one and
  the later ones** that aren't done. Moving the date moves the later ones by the same number of days.
  **Delete this and later** stops the series. A deleted to-do goes to the [Recycle Bin](#recycle-bin), where the
  owner can put it back.
- **Recurring to-dos** are made one per date (↻ marks them). A customer's or property's page and search show
  each series once, with how many more are coming.
- **Your page:** the **My Tasks** box lists your to-dos for the next week, along with repair orders and
  onboarding steps.
- **On the phone** (More → Tasks): your to-dos for the week, with the category and repeat, the address (tap for
  directions), gate code and notes. Buttons: **Start work** / **Stop work**, **Done**, **Add photo** and **Note
  for office**.

## Spray Mix Calculator

**Field → Spray Mix Calculator** on the website, and the **Spray Mix** tab in the phone app. It works from Chemical
Tracking's products and mixes, so the amounts in the tank come from the same rates techs record with.
1. **What you're mixing:** your saved tank mixes are listed as buttons, each with its products underneath. Pick
   one and its products come in together, each at the mix's rate, on the mix's spray method. Mixes are made in
   Chemical Tracking → Mixes (a name, its products and rates, and how it's sprayed); with none saved yet, the page
   says so. Or pick **Products I pick** and tick the products yourself: they're spread in columns across the box.
   Every product that can go in a tank is listed, including wettable granules measured in dry ounces (Celsius WG,
   say) and products with no rate saved yet; only products whose every rate is for the spreader are left out.
2. **How it's sprayed:** each spray method (Truck 2 gal, Truck 1.5 gal, Backpack 1 gal, ZSpray). A mix starts on its
   own method; any of them can be picked.
3. **Gallons in the tank:** the ground it covers is worked out from the method (100 gal at 2 gal per 1,000 sq ft
   covers 50,000 sq ft), and each product's amount from its rate per 1,000 sq ft (0.735 oz per 1,000 × 50 = 36.75 oz).
   The tank size is remembered for each method on that computer or phone.
4. **Rate for each product:** many labels give a range, so every product in the tank has its own rate choice: the
   **mix rate** (for a product in a saved mix), any **rate saved on the product** (Low, High, a spray method's own),
   or **Type a rate**: an amount, its unit (fl oz, pints, quarts, gallons, mL; oz, lb, grams) and per acre or per
   1,000 sq ft, for this tank only. Typing starts from the rate in use. A product's label maximum shows under it, and
   a rate over it says **Over the label maximum** in red. Nothing picked or typed here is saved.
- Each product shows the rate in use as it was typed ("2 pt per acre = 0.735 oz liquid per 1,000"), and a mix its
  notes. With more than one product, every other row is shaded yellow (also when printed), as on the original
  calculator.
- **Print** (top right of the bottom box) prints only that box (the products, their rates and the amounts in the tank), headed with the mix
  (or "Products picked"), the spray method and the date.
- **Saved rates are changed in Chemical Tracking → Products and Mixes** (admins and the people they add), not here.
- Everyone can use it. The office's **Property Measure** shows the gallons of spray a lawn takes at any spray method.

**The original Spray Mix Calculator** (Field → Original Spray Mix Calculator, and the **Original calculator** button
on the phone's Spray Mix tab) is kept working as it was, with its own mix sheets and per-acre rates, for the owner
and the people ticked **Can open the original Spray Mix Calculator** on the Permissions page. Its rates are separate
from Chemical Tracking's and never reach a chemical record. Among the people who can open it, admins (and the people
set to Admin in Original Spray Mix Calculator on the Permissions page) choose which employees can edit its products,
rates and sheets; every change is logged under **Change history**. Editors can change the order of the products:
drag a row up or down by its handle (⠿), or focus the handle and use the up and down arrow keys.

## Product Labels

Every product you apply can have its label on file, so whoever mixes or applies it can read it on the spot.
- **Adding a product (Chemical Tracking → Products → Add product):** the form asks only for what chemical records
  and Crewdesk use. At the top: the complete trade name, EPA registration number, type and signal word. **For chemical
  records** (what Oklahoma requires on each application record, OAC 35:30-17-21): the **targets** (the record's target
  pest), ticked from your list. Add a target right there, or **Edit list** to rename targets or take them off: a
  renamed target changes on every product ticked with it, and one taken off the list stays on the products that have
  it. Then the re-entry interval, any adjuvant or drift agent the label requires, the RUP mark, the label itself, and
  whether every application is recorded. Then what it's measured in, the label's maximum per application and its
  rates (see **Product Rates and the Chemicals Step** below); the **Note for the customer** (it goes in the
  after-application notice by email, text or printed door hanger, not on route sheets); and, optionally, what it's
  bought as and its cost, for the cost of each work order and budgets.
- **Uploading (Chemical Tracking → Products, admins and the people they add):** when you **Add product**, pick the
  label (a PDF or a photo) under **Product label**; it's uploaded when you save. For a product already on the list,
  open its **Edit** and use **Upload the label** (or **Upload a newer label**). Older labels are kept: each chemical
  record links the label that was current on its day. A product that keeps chemical records but has no label shows
  **no label** on the list.
- **Reading them:** **Field → Product Labels** lists every active product that has a label, with its EPA Reg. No.,
  signal word, re-entry interval and RUP mark; **Open label** opens it in a new tab. Everyone can open it. In the
  phone app it's the **📄 Product labels** button on the Spray Mix tab, and each product in the chemicals step (when
  completing a chemical work order) has a **📄 Label** link. A label opens through a link that works for 5 minutes,
  so the phone's own viewer can show it.

## Product Rates and the Chemicals Step

A rate is the product itself (not the water) for an area of lawn. Labels print rates **per acre** (the industry's
way) or **per 1,000 sq ft**; techs work per 1,000 sq ft in the field, because a backpack holds a gallon or two.
Crewdesk takes the rate either way and shows techs per 1,000 sq ft.

- **Measured in** (Chemical Tracking → Products → Add product or Edit): the unit techs see rates and amounts in:
  ounces liquid for liquids, pounds dry for granulars. Set it first.
- **Label max per application** and each **Rate**: type the number, its unit (fl oz, pints, quarts, gallons, mL;
  lb, oz, grams) and **per acre** or **per 1,000 sq ft**, as the label prints it. A new rate starts per acre. Under
  it Crewdesk shows what it comes to per 1,000 sq ft in the "Measured in" unit (2 pt per acre = 0.735 oz liquid per
  1,000 sq ft: 32 fl oz ÷ 43.56). It keeps what you typed, so it reads back the same way, and the product list and
  Services tab show both ("2 pt per acre = 0.735 oz liquid per 1,000"). A rate over the label max isn't saved.
  Changing **Measured in** later works every typed rate out again in the new unit.
- **Usually applied with:** leave it on **Any method** for most products: the water doesn't change the rate, and techs
  pick how they sprayed it in the field. Set a method only for a rate that belongs to one way of applying it (a
  stronger backpack spot rate). Add a second rate only when you really use a different amount (a High and a Low).
- **Rate from nitrogen** (fertilizers measured by weight): type the N % (the first number of the analysis: 24-0-11
  is 24) and the pounds of N per 1,000 sq ft, and **Add as a rate** adds the pounds of product (1 lb N from a
  24-0-11 = 4.17 lb).
- **Which holds** (Cost): what one jug, bag or box holds, in any unit of its kind ("2.5 gallons" for a 2.5 gal jug);
  Crewdesk shows it in the "Measured in" unit (320 oz liquid) and works out the cost per oz and per 1,000 sq ft.
- **Mixes** take rates the same way, per acre or per 1,000 sq ft, and show how much goes in each gallon of water.
- **Application Methods** only set the water (gallons of spray per 1,000 sq ft, or Dry). Changing a method's spray
  volume changes the water recorded from now on; product rates stay the same.

**The chemicals step** (phone app and website, when a chemical work order is marked **Completed**):
1. **Area treated (sq ft)** comes first, filled from the property's lawn size (or the line's front, back or other
   size). Every amount is worked out from it; change it and the amounts follow. Beside it, **Site** is the words
   the chemical record gives for where it was applied, such as "Front lawn" or "Beds along the back fence". Left
   empty, the record uses the service's site wording (Chemical Tracking → Services) or else the area's name. The
   kind of area (**Lawn**, **Trees & Shrubs** or **Bare Ground**) is something else: it comes from the work order's
   line, each product says which one it went on, and each kind in use gets its own size, site and record.
2. Each product the service applies is listed and marked **Used**, with its treated area, **how it was applied**,
   its **Rate per 1,000 sq ft** and the **Amount used** (rate × area ÷ 1,000), each with its unit, amounts to 2
   decimals. In the phone app the switch is green for **Used**; tap it and it turns red for **Not used**, and that
   product (or the whole mix) is left off the record.
3. **How it was applied:** a sprayed product shows every spray method (each of your spray volumes); a granular shows
   the spreader. **Other…** shows the rest. Picking another spray method keeps the rate (only the water changes),
   unless the product has a rate of its own for that method.
4. **Spray used (gal)** shows the gallons of spray that carried it, with the mix strength (ounces per gallon of
   water). Type the gallons actually sprayed and the amount is worked out from the mix. When a typed amount or
   gallons differ from the rate, it says what that works out to per 1,000 sq ft.
5. A rate (or what the amount works out to) **over the label max** shows in red, and **Mark completed** asks before
   saving it. The record keeps what was really applied.
6. **Add a product** or **Add a mix** for anything else, then **Mark completed**. In the phone app both are menus side
   by side: tap one for the list of every product (with its usual rate) or every mix (with its products), type part
   of the name to narrow it, and tap one to add it. One already on the step is marked **✓ added**. A mix comes in
   whole, each product at the mix's rate and applied the mix's way. With nothing in the company's list yet, the menu
   says so and where the office adds them (Chemical Tracking → Products or Mixes).
7. **Nothing came in?** When the work order's services have no products or mixes attached for its day, the step says
   so in yellow and names the services it looked at ("Nothing is attached to Round 1 in the Price List"). The office
   attaches them on the website: **Chemical Tracking → Services**. Until then, add what was applied with the menus.

## Weather

**Resources → Chemical Tracking → Weather** keeps the weather on chemical applications for the records. It's a tab
along the top of Chemical Tracking, after Customer notices. (It used to be under Field; old links to it still
work, and typing "weather" in **Search** finds it.)

**Who can use it:** the same people as the rest of Chemical Tracking: admins, and the people an admin adds on
Chemical Tracking's **Access** tab. Nobody else sees the Weather tab or the Weather box on a work order, managers
included; add a manager on the Access tab if they should handle it. Techs who aren't on that list never see or
enter weather: the phone only stamps the location when a work order is completed.

- **Which work orders:** tick **Chemical application** on a service in the price list (Resources → Products &
  services). Work orders with one of those services get the weather when they're completed. They show
  **chemical** in the price list.
- **Settings** (admins; **Change** at the top of the page):
  - **Automatic** (to start): wind speed and direction, gusts, temperature and the last 24 hours' rain come from the
    nearest **National Weather Service** station for the property's map location at the time it was completed. If
    the station hasn't reported yet, Crewdesk tries again every 15 minutes (for up to a week, which is as long as
    stations keep readings). A property with no map location uses the phone's location from when it was completed.
  - **Manual:** the office enters **the day's weather** once, and it goes on every chemical application completed
    that day, including ones completed after it's entered.
  - **Off:** nothing is recorded.
- **The list** shows completed chemical applications for the dates you pick, with **Needs weather** (still waiting,
  and why: not reported yet, no map location) and **All** tabs.
  - **Enter weather** / **Edit:** type the wind, direction, gusts, temperature, rain and a note. It's marked
    **Entered by the office** and kept as is.
  - **Look up:** gets it from the Weather Service now, replacing what's there.
- **The day's weather** (any mode): pick a day and enter it once. In automatic mode it fills in only that day's
  applications still waiting for weather; automatic and office readings are kept. **Delete this day's entry** takes
  it back off.
- **On the work order** (for the same people): a completed chemical work order's page has a **Weather** box with the reading, where it
  came from (the station and time, the day's entry, or who typed it), and the **GPS** stamp. The phone
  app adds the GPS stamp when **Completed** is tapped, if location is already allowed (it never asks just for this).
- **Undo** on a completed work order clears its weather; it's looked up again when it's completed again.

## Property Measure

Measure turf square footage from aerial photos, choosing photos taken in winter when the leaves are off.

1. Start typing the property's address under **Find a property**: after a few letters, matching addresses
   drop down, nearest your shop first (type a house number, or just a street name to see matching streets and
   how many addresses each has); pick one with the mouse, or the arrow keys and Enter. You can also type the full
   address (or paste a Google Maps link, or latitude, longitude) and click **Find**. Addresses come first
   from the State of Oklahoma's 911 address list (the most complete, including new streets), then from
   OpenStreetMap. The 911 list for your counties (Cleveland, Oklahoma and McClain to start) is kept in
   Crewdesk and refreshed every 30 days; admins can add or remove counties, and set the **Shop location**
   suggestions are measured from (it starts as the business address in Company settings), under **Photo and address
   sources (admins)**. Addresses in other Oklahoma counties are still found with **Find**, just more slowly.
   Type the address however you like: "3924 Knob Hill Ct", "3924 Knob Hill Court" or with the city, state and ZIP
   all find the same house in the 911 list (a "Ct" is a court, not Connecticut, and words in a street's name like
   Hill, Creek or Park are matched as they are). Only an address the 911 list doesn't have goes to the US Census or
   OpenStreetMap, which estimate the spot along the street and can be a house or two off.
   A red pin marks the house. If it's not quite on the house, drag it there; it's saved with the measurement
   and shows when you print or export. To check it's the right house, click **Google Maps** (with the map pin,
   after **Snap** under the aerial photo): it opens the address you found in Google Maps in a new tab, placed by
   Google on its own, to compare with the pin here.
2. Pick a photo under **Aerial Photo**. **Oklahoma 2025 leaf-off** (February–March 2025, 6-inch detail)
   is the default. **Find more photo dates here** lists older Esri photos of that spot with the date each
   was taken; the ones marked **Leaf-off** were taken December to March.
   **Look at this spot in** opens the same place in Google Maps, Google Earth (which has past photos
   under its clock button) or Apple Maps in a new tab, to compare. Their photos can't be traced here.
3. Click **Add Area** (or Add Front Area, Add Back Area, Measure Line). The button stays selected, so you can trace
   one outline after another; choose another button to switch, or click the selected one again (or press Esc) to
   stop. Stop drawing before dragging corners to adjust them. Click each corner of the turf. While drawing, a crosshair shows where the next
   point will go, with the line's compass bearing and length. With **Snap** on (next to Show points), the next
   point locks to square corners (90°), straight runs, 45° and, for the first edge, north–south or east–west;
   it snaps onto existing corners, finds the fourth corner of a rectangle, and closes the shape on the first
   point. A green tag says what it snapped to and the line turns solid. Turn **Snap** off for curved beds or
   odd shapes. On a phone or tablet, the crosshair starts in the middle of the map: move the map under it,
   drag the crosshair by its box, or tap a spot to move it there, then press **Drop Point** to place each
   point (tapping never places one by itself). Press **Finish** when done. While drawing, **Undo Point** takes off the last point (Ctrl+Z) and
   **Redo Point** puts it back (Ctrl+Y). Double-click, press Enter, or click the first
   point to finish. **Add Front Area** (blue) and **Add Back Area** (purple) work the same way and count
   toward the front or back yard. For beds, driveways, patios and the house, trace them as an area on top of
   the lawn you already traced: when you finish, you're asked whether it's a hole. Answer **OK** and it
   becomes a cut-out (red dashed): the part inside the lawn is cut out of it, and that area's size goes down;
   a hole that hangs past the edge only removes the overlapping part. In the **Measurements** list you can
   switch any outline between Area, Front, Back and Hole. **Measure Line** measures lengths
   such as a perimeter barrier.
4. To add to a finished measurement, click its **lock** button in the Measurements list: it reopens (an orange
   unlocked padlock) and you keep tracing from its last point, then close it again (right-click, Finish, Enter, or the
   unlocked padlock). It keeps its name, type and place in the list; **Cancel** puts it back as it was.
   Click a measurement on the map to adjust it: drag a corner to move it, drag a small dot between corners to
   add one, double-click a corner to remove it. **Right-click and drag** a corner of any measurement to move it, even
   while a drawing button is selected; a plain **right-click** while drawing closes the outline (like Finish). Turn **Show points** off (next to the drawing buttons, and while
   drawing next to Finish) to hide the points, both the dots you place while drawing and the corner squares and
   circles, so you can see the outline clearly; while they're hidden, finish a shape with Finish, Enter or a
   double-click. Your measurements stay in place when you switch photos, so you can trace
   on one photo and check on another.
5. **Total Area** is everything (plain, front and back areas, minus cut-outs) in square feet and acres, with
   **Total Front Area** and **Total Back Area** below it, and the gallons of spray it takes at any spray method
   (Chemical Tracking → Application Methods).
6. **Print** (top of the page) prints a one-page report: the photo with your outlines and sizes, the
   totals, the list of measurements, notes and the photo's source. **Export** saves the same thing as a
   **PDF report**, or the photo with outlines and totals as a **PNG** (best quality) or **JPEG** (smaller,
   for email and texts), or just the outlines as **KML** (opens in Google Earth) or **GeoJSON** (for GIS
   software). After you pick the type, a **Save As** box asks where to save it and what to call it (Chrome and
   Edge; Safari and Firefox save it like any download, wherever the browser is set to put downloads). The photo is
   saved as it's shown on the map, so zoom and pan to frame the property first.
7. Give it a name and **Save**. Everyone can open saved measurements under **Saved Measurements**; the
   person who saved one, or a Spray Mix manager, can change or delete it.

**New photos:** Oklahoma's statewide photos are found automatically. When the page is opened (at most twice a
day), Crewdesk checks OKMaps for newly released years; a new leaf-off year joins the list, is marked **New** for
60 days, and becomes the default. Esri's newest photos appear under **Find more photo dates here** as soon as Esri
publishes them. Admins can open **Photo and address sources (admins)** at the bottom of the Aerial Photo box to check now, or
to add other photos (a county's aerials, a paid service, or an Oklahoma release the automatic check doesn't
recognize) by WMS address and layer name, or a tile address with {z}/{x}/{y}.

Photos are from OKMaps (Oklahoma Office of Geographic Information), Esri World Imagery Wayback, and USDA
NAIP (summer photos, for comparison). Measurements are typically within a few percent, depending on the
photo and how carefully the edges are traced.

## Reminders & Reviews

**Marketing → Reminders & Reviews** (Customers & billing managers; admins change the choices) gathers the three
messages Crewdesk can send about a service by itself, the choices they follow, and the review report.

- **Ready-made messages:** **Service reminder**, **Service completed** and **Review request**, each with
  whether it's **On** or **Off** and **Open in Automations**, where you switch it on, reword it, and turn it off
  for one customer or property. All three ship **switched off**. Each goes by the customer's **preferred
  contact** (a text, an email or both).
- **Choices:**
  - **Reminder: give a two-hour arrival window from the planned route** (off to begin with). See Service
    reminder under Automations for what the reminder says with it on and off.
  - **Service summary: list the products applied** (on), **show what the crew wrote when they finished** (off)
    and **show the Before, After and Proof of service photos** (on). The summary never shows prices. It's the
    page a "service complete" message opens, and each finished service in the customer portal. A **Problem**
    photo, or one nobody labelled, is never on it.
  - **Review link:** your Google review page (or another site's). The same link the `{{REVIEW_PAGE}}` tag
    uses. Review requests don't go until it's set.
  - **Ask for a review after:** tick the services a review request should follow (a full program round, say,
    but not a one-off service call). With none ticked, it follows any service.
- **Once a season:** a customer is asked **once per calendar year**, however many services they get. If nothing
  could reach them (no mobile number and no email), it doesn't count as their one request. A customer who
  prefers a phone call isn't asked.
- **The wording asks everyone** for a review and gives your phone number in case something wasn't right. Review
  sites don't allow asking only your happy customers, so keep that if you reword it.
- **Review requests** (the report): how many were **asked** this season, how many **clicked the link**, the
  share that did, and how many went by text and by email; then each request with the customer, the work order it
  followed, when it was sent and when they clicked. The link in a request counts the click and then opens your
  review page. **Whether they left a review isn't known:** the review site doesn't tell Crewdesk. Pick another
  season at the top right once there's more than one.

## Portal Offers

**Marketing → Portal Offers** (Customers & billing managers) puts a service in front of your customers on their
portal's Home page, for a few weeks, at the price for their own lawn: fall aeration, a grub treatment, a one-time
clean-up. Nothing is emailed or texted by an offer; to announce one, send an email campaign that points at the
portal.

- **Making one:** **New offer**, then:
  - **Headline** and, if you like, a sentence under it.
  - **Service:** any service you offer. Its price for each lawn is worked out the usual way. For a service priced
    by lawn size, a lawn that isn't measured shows **Ask for a price** instead of a price.
  - **First and last day it shows.**
  - **When a customer taps Add it**, one of two:
    - **Put it straight on the waiting list:** a work order is made at the price they were shown and goes on the
      waiting list at once. You get a notification.
    - **Hold it for our approval first** (how a new offer starts): it lands under **Marketing → Website → Requests →
      To answer** and nothing is scheduled until you click **Approve: add to the waiting list** there.
  - **Discount:** none, **dollars off** or **percent off**, and optionally **only when added by** a day. The
    discount comes off the service's price (never off a trip charge). The customer sees the regular price
    crossed out beside the new one. After the discount's last day the offer carries on at the regular price.
  - **Who sees it:** leave it alone to show it to everyone it fits, or narrow it to properties with a **tag**,
    in a **Map Code**, or on a **package**. A property has to match one tick in each group you use.
- **It's saved switched off.** Turn it **On** in the list when you're ready. It shows from its first day to its
  last; switching it off takes it away at once.
- **Who it shows to:** customers who pay for a property (never a tenant, a lead or a cancelled customer), for
  each of their properties that fits and doesn't already have that service waiting, scheduled, on hold or done
  this year. So a round of their program is never offered to them twice.
- **What the customer sees:** a card on Home under **For Your Lawn** with the headline, the service and the
  address, the price (with the trip charge for their Map Code, and "plus sales tax" when it's taxed), the
  discount, and **Add it**. Tapping it asks once more ("Add Core Aeration at 123 Main St for $72.00?") before
  anything happens. Afterwards the card says where it stands: on your list to be scheduled, scheduled for a day,
  or waiting for you to confirm.
- **What you get:** a note on the customer's timeline with the price they were shown, a line under **Marketing →
  Website** with the badge **Added an offer**, and a notification. The work order's notes name the offer and the
  discount.
  - **The price is the one they were shown.** If you approve it a week later, after the discount has ended or the
    service's price has changed, the work order is still made at the price on their screen when they tapped.
  - With no price shown (an unmeasured lawn), it always waits for you, whatever the offer says: measure the lawn,
    then make the work order from the customer's page.
- **How it's doing**, in the list: **Would see it today** (how many properties it would show at right now),
  **Seen** (how many of those had their customer open the portal while it showed; staff using View as customer
  aren't counted), **Added** with the dollars added, and how many are **waiting for you**.
- **Removing an offer** leaves what customers added from it on the requests list and the waiting list.
- An offer a customer adds doesn't count toward the five requests a day they can send from the Services page.

## Website

**Marketing → Website** (managers, and anyone with the Customers permission) is where your public website and
Crewdesk meet. The new website keeps the look, the menu, the order of services and the wording of the site
you have now, as plain pages that load fast on a phone; this page decides what its forms do and what facts
it shows. Everything about the website is here, on four tabs (the old **Settings → Website** page is now the
**Getting requests** tab, and its address opens that tab):

- **Requests** (opens first): what the site sent in. The tab shows how many are waiting for an answer.
- **Getting requests:** the two switches, how visitors ask for service (the request form or the instant
  estimate), the instant estimate's template and largest lawn, and the service area with **Try an address**.
- **What the site shows:** office hours, towns served, the My Account link and the company facts it reads from
  Company Info, plus a link to **Hiring** for the job postings on its Employment page.
- **Lawn Tips:** the tips on the site's Lawn Tips page.

The tab you're on is in the page's address (for example `/marketing?tab=getting`), so a link or a bookmark opens
that tab. Which services customers can ask for in their **customer portal** is not here: that is in Settings →
Company Defaults → Portal.

**See the website preview** (top right) opens the new site at `/site-preview/` on your Crewdesk address. The
preview is hidden from search engines. Words highlighted in yellow are facts waiting for your yes, and the
link in the yellow bar lists every one of them, page by page. Until the site is published, its photos are
shown from your current website; the same list names each one.

### The two switches

Both are at the top of the **Getting requests** tab.

- **New customers: Taking new customers / Waiting list.** Decides what the site's estimate forms say: "Get
  An Estimate!" with a "Get My Free Estimate!" button, or "Join Our Waiting List" with a short line saying
  your routes are full. This replaces the pop-up on the old site. Click the one you want: the card says
  **Saved** with what the forms say now, and a link to the preview. The website follows at once, with nothing
  to rebuild: open or reload any page of it and the forms have changed. (A visitor who is already reading a
  page sees the change on the next page they open.)
- **Requests from the website: On / Off.** Off, the site's forms tell visitors to call and nothing is saved.
  On, each request lands here.

### The site's forms

Every form asks for a first and last name, a phone number and an email address, and has a box the visitor
can tick to agree to texts. Each one arrives here with a badge saying what it is:

| Form on the site | Where it is | Badge here |
|---|---|---|
| Get An Estimate! | Home page, every service page, Get Your Free Estimate Today! | Wants an estimate |
| The same form while the switch says Waiting list | The same places | Wants a spot |
| Contact Us | Contact Us page | Sent a message |
| Request Online Account | The old My Account page (gone now; requests sent before stay listed) | Wants an online account |
| Start Service | The old Start Service page (gone now: accepting an estimate starts service; requests sent before stay listed) | Wants to start service |
| Request a Service (not on the site: in the customer portal) | The portal's Services page | Asked in the portal |

The estimate form on a service page records that service; a Start Service request records the services they ticked.
A Contact Us message needs no street address. Every other form does.

### What happens to a request

A visitor fills in the form and taps the button once. The request is saved and they see your thank-you page.

- If the phone number belongs to a customer you already have, the request goes on **their** timeline.
- If not, Crewdesk adds a **lead** (source "Website") with a property at that address, and puts the request
  on the timeline as a note. A Contact Us message with no address adds the lead without a property.
- While the switch says Waiting list, a customer who asks for an estimate is tagged **Wants a spot**, so you
  can list everyone waiting from the Customers page.
- The note records whether they agreed to be texted, with the exact words they agreed to.
- Managers get a notification, such as "Website: someone wants an estimate" or "Website: someone sent a
  message".

The **Requests** tab has three lists. **To answer** lists requests nobody has dealt with, newest first, with what they asked for, the page they
were on and where they came from. Call, text or email them the way you do today, then click **Mark
answered**. **Answered** keeps them (click **Not answered yet** to move one back). **Usual wait for an
answer** is the middle value over the last 90 days.

**Make an estimate** on a request opens a new estimate for that customer and address. When they picked **Front
yard only** on the form, the button says so and the estimate starts with its **Yard** set to Front yard only, so
every lawn service is priced from the front yard.

**Held** is where Crewdesk puts a request that looks like it came from a program: one that filled in a box
people cannot see, or put a web link where a name or street belongs. Nothing is added to your customers for
a held request. **It's a real request** files it properly; **Delete** removes it.

### Getting requests: the request form or the instant estimate

The **Getting requests** tab (managers in Customers & billing) sets how the site's "Free estimate" buttons ask for
service. It used to be Settings → Website; that address now opens this tab.

- **How visitors ask for service: Request form / Instant estimate.** The request form is what the site does today:
  the visitor sends their details and the office answers. The instant estimate lets the visitor find their address,
  shade their lawn on the aerial photo, give their details, then see prices and accept online. Every "Free
  estimate" button follows this switch, and the site follows it at once (the next page a visitor opens). Click
  **Request form** to go back at any time.
- **Instant estimate** can only be chosen once it has everything it needs; until then the button is greyed and the
  card lists what's missing:
  - requests from the website switched on (the switch at the top of the same tab),
  - an estimate template for it to offer,
  - Map Code outlines for the area you serve.
  If one of these goes away later (the template is made inactive, say), the site goes back to the request form by
  itself.
- **Estimate template:** the template the instant estimate offers. Its program (always included) and add-ons are
  what visitors see, priced for the lawn they shade. Make or change one in Estimate Templates.
- **Prices for a lawn the customer shaded** come from each service's **Customer-measured price** on the Price List:
  the same as regular unless you set a percent or a rate matrix of its own (see Billing: Price List).
- **Largest lawn priced online:** 20,000 sq ft to start. A visitor who shades more than this is asked to send the
  request form instead, and the office prices it. Type a new number and click **Save**; **Back to 20,000** puts it
  back.
- **Service area:** an address is in the area when it falls inside one of your **Map Code outlines** (Settings →
  Lists & Fields → Map Codes). Visitors outside every outline are told you don't serve their address yet and get
  the request form. **Try an address** checks one the way a visitor's would be checked: *In the service area* or
  *Outside the service area*, with the address as found.
- **Address lookup and photos.** Addresses come from Oklahoma's 911 address list kept in Crewdesk, then the US
  Census lookup. The aerial photo is Oklahoma's newest leaf-off photo (OKMaps), passed through Crewdesk a piece at a
  time, and only for your service area, so the site never sends visitors to OKMaps and never shows photo of the
  rest of the state. Nothing a visitor types shows them what Crewdesk already knows about an address.

#### What the visitor sees

With **Instant estimate** chosen, every estimate form on the site starts with **See your price now** and a **Get My
Price Now** button (the form stays below it for anyone who would rather be measured), and the phone's **Free
Estimate** button goes straight to the instant estimate page (`/instant-estimate/`). Switch back to **Request form**
and the buttons and forms go back to how they were; the instant estimate page then sends visitors to the request
form.

The page has three steps, built for phones first:

1. **Address.** They type it and pick it from the suggestions. An address outside the service area is told "We
   don't serve … yet".
2. **Shade your lawn.** The aerial photo opens on their house (the red dot). They tap the corners of the **Front
   lawn**, then the **Back lawn**, and can shade the house, driveway or beds with **Leave out**. Tapping the first
   corner again (or **Done with this area**) closes an area. **Undo** takes back the last corner, **Start over**
   clears it all, and the photo moves with a drag and zooms with two fingers or the + and − buttons. A running
   count shows the square feet as they go. A lawn over the **Largest lawn priced online** is told so, with the
   request form, and can't go on. **I'd rather you measure it** goes to the request form.
3. **Your details.** First and last name, cell, email, and the text agreement. **See My Prices** makes the estimate
   (below) and opens it.

The estimate's page starts with "Your price is based on the lawn you shaded. All measurements are verified before
any service is scheduled.", then the program and add-ons with Accept, as any estimate. **Email me this estimate**
sends them a copy with your estimate email (Resources → Templates), the PDF and the link; asking again within ten
minutes sends nothing more. If they leave and come back to the instant estimate page within half an hour, their
address and shading are still there.

#### What an instant estimate makes in Crewdesk

When a visitor has shaded their lawn and given their name, cell and email, Crewdesk makes everything at once and
takes them straight to their estimate's own page (the same page a sent estimate opens, with Accept):

- **A new lead** (source Website), always, with the address they picked. If their phone or email is already a
  customer's, the request in Marketing → Website says so ("They may be the same person"). It is never put on that
  customer's account by itself, because the estimate's page shows the customer's name, email and address, and a
  visitor must only ever see what they typed themselves. When the office knows it's the same person, **Move it to
  (name)** on the request moves it (see *Moving it onto the existing customer* below).
- **The property**, with its pin at the address and its sizes from their shading: front, back and the total after
  any cut-outs. Their shading is saved as the property's measurement, marked as drawn by the customer.
- **The estimate**, from the template on the Getting requests tab: the program's rounds and the add-ons, priced for their lawn
  with each service's **Customer-measured price** (Price List). An add-on that can't be priced for their lawn is
  left off (a back-yard service when they shaded no back yard, or a lawn past that service's largest size). If the
  program itself can't be priced, the visitor is asked to send the request form instead, and nothing is made.
- **A note on their timeline** and a notice to the office ("Website: an instant estimate was made").
- If the same visitor goes back and fixes their shading within half an hour, the same estimate is re-priced instead
  of a second one being made.

**Nothing goes on the waiting list until the measurement is verified.** The office's estimate page says
"Measurement not verified", and once the customer accepts, **Start the Package** and **Make a work order** wait (the
office is told to verify the measurement). Accepting still makes them a customer. Each instant request in
Marketing → Website shows its estimate, what it comes to, whether it's been answered and whether the measurement
is verified, with a **Check the measurement** link to the check below. Lines priced from the customer-measured
price list are marked **Online price list** on the office's estimate page (a line keeps the mark until someone
changes its price).

#### Checking the measurement

An instant estimate's page in Crewdesk has a **Check the measurement** box. It shows the customer's shading over
the aerial photo with its sizes (front, back, other and the total), and, once there is one, your own measurement
beside it with how far it is from theirs, in square feet and percent ("+2,700 sq ft (+44%)").

- **Sign off their shading**: their shading is right as it is. It stays the property's measurement.
- **Re-measure in Property Measure**: makes a copy of their shading named "(name) (checked)" and opens it in
  Property Measure. Correct the outlines there and save; theirs stays as they drew it, for comparing. Come back to
  the estimate and the box shows your measurement and the difference. (If someone measures the property another
  way, such as **Measure this property**, that measurement shows here too.)
- **Verify with my measurement**: your measurement becomes the property's, with its sizes.

Verifying records who verified it, when, the size they shaded and the size checked, and the box then reads
"Measurement verified by (name) on (date): shaded A, checked B, (difference)". It releases the work:

- Already accepted: the package starts as accepting would have started it, when **Start packages when accepted**
  is on (Settings → Company Defaults, Estimates). When it's off, **Start the Package** or **Make a work order**
  comes back on the estimate.
- Not answered yet: nothing changes for the customer. When they accept, it starts as any estimate does.

**The price doesn't change by itself.** An accepted price stays as it is; when their shading was wrong, the box
shows **Edit prices** where the price can be changed: on the estimate while it can still be edited (then send it
again), or on the property's package once the package has started. A verified measurement can't be verified or
re-measured again from here; change the property's measurement from the property's page.

#### Moving it onto the existing customer

When the phone or email on an instant request is already a customer's, the request shows **Move it to (name)**.
After you confirm, the property, the estimate, the timeline notes, their text agreement, anything sent or said to
them so far (the estimate emailed or texted, calls, to-dos, files) and their tags go to that customer, and the new
lead is deleted. (The text agreement counts for that customer only when the number they typed is the
customer's own cell or other phone.) The request then says "Moved onto this existing customer".

It moves only a lead that has nothing else yet. If the lead already has an invoice, a payment, a prepayment, a
credit, level billing, a work order, a saved card or bank account, another property or estimate, or a started
package, Crewdesk says what it has and leaves it for you to move by hand.

A visitor is told instead of getting an estimate when the address can't be found or isn't in the service area,
when the shading isn't at their address, when nothing is shaded, or when the lawn is bigger than the **Largest lawn
priced online**.

### What the website shows

The site reads your name, phone, email, address, license number and Google reviews link from where you
already keep them (Settings → Company info, Chemical Tracking → Applicators, Templates); the **What the site
shows** tab lists them with links to change them there. The tab adds what only the website needs:

- **Office hours**, shown in the footer and on the Contact Us page, and given to Google.
- **Towns served.** The names appear across the site ("Proudly serving …"). ZIP codes are optional: with
  them, a request's ZIP fills in the town on the new lead. "Town for the mail" is only for a name the post
  office does not use, such as South Oklahoma City (Oklahoma City).
- **Customer login link**: where the site's **My Account** button goes. Leave it empty and it goes to your
  Crewdesk customer portal (see *Online Payments and the Customer Portal*); fill it in only to send customers
  somewhere else.

**Call or Text.** When texting is connected in Crewdesk, the site says so by itself: "Call or Text" beside
the phone number in the header, the footer and on Contact Us, and a **Text** button at the bottom of the
screen on phones, which opens a message to your number. Those texts arrive on the Texts page (see [Texting Customers](#texting-customers)).
If Crewdesk texts from a different number than the office phone, the site shows that number on a line of
its own. With texting not connected, the site says "call" only.

**My Account.** The **My Account** button beside the phone number at the top of every page opens the
customer portal, where customers sign in with a code by text (or email) and see their services and bills.
There is no separate My Account page any more: the menu is About, Services, Lawn Tips, Contact Us and
Employment, and the old site's /my-account/ address goes straight to the portal. Facebook is in the footer's
**Pro Spray** column.

**Years in business.** The site counts the years from January 2002 and turns the number over each January
by itself, along with the year in the copyright line. Nobody has to edit it.

Saving a change here rebuilds the preview, so it is there when you next open it.

**Job postings (Employment page).** The site's Employment page lists the job templates switched on under
**Hiring**. The card at the bottom of this tab opens Hiring, where you write and switch them on and off.

### Lawn Tips

**Lawn Tips** is in the website's top menu, between Services and My Account. Its page lists your tips, each
with a page of its own. Neither carries an estimate form: the Lawn Tips page is the list alone, and a tip's page
is the tip alone, set in the middle of the page (the phone's bottom bar still offers Free Estimate). You build them on the **Lawn Tips** tab of **Marketing → Website**, in
the same builder as your email templates, estimate layouts and invoices.

- **The list** shows every tip with whether it's **On the website** or **Hidden**, the seasons it's for, and
  who changed it last. **See it** opens the tip in the website preview; **Edit** (or the title) opens it.
- **The order is yours.** The website lists the tips top to bottom exactly as they are in this list, so keep
  the ones that matter now at the top. **Drag a tip by the six dots on its left** to move it up or down (with
  a finger too; or click the dots and press the up and down arrow keys). It is saved as you let go, the
  green line says where the tip now sits, and the website preview follows. A new tip starts at the top; a
  hidden tip keeps its place for when you show it again.
  The first time you open the list it starts with the three tips the site came with, so nothing on the site
  changes until you change something.
- **New tip** (or Edit) opens the editor:
  - **Title:** the heading of the tip's page and its link on the Lawn Tips page.
  - **Summary:** a sentence or two, 50 to 180 characters. It sits under the title on the Lawn Tips page and
    is what Google shows under the link. The count under the box turns orange outside that range.
  - **Good for:** tick the seasons the tip is for (spring is March to May, summer June to August, fall
    September to November, winter December to February). During those seasons the site marks it **In season
    now**. It doesn't move the tip: where a tip sits is the order you drag the list into. With no season
    ticked, the tip is for all year and is never marked.
  - **The tip:** the builder (see [Templates](#templates) for how it works). Drag **Title**,
    **Paragraph**, **List**, **Image**, **Button**, **Table**, **Divider**, **Spacer** or **Video** onto
    the page, or click one, and type right on the page. The **Rows** tab adds a row with two or more
    columns, for pictures side by side or a picture beside words; columns stack on a phone, and the phone
    button above the page shows how. What you change on that **Mobile** view (sizes, padding, colors, words, a
    picture) is for phones only, marked **Phones only**, as in the email builder; blocks are added and moved on
    Desktop. A phone visiting the site (700 pixels wide or less) sees the phone settings. New blocks start out in your website's own sizes and colors; what you
    change on a block (size, color, spacing, alignment) shows on the site as you set it. The site keeps its
    own width, typeface and background.
  - **Pictures:** add an **Image** block and drop a photo on it (or **Browse**). JPEG, PNG and GIF work. A
    photo is made web-sized as it uploads (1,600 pixels on its long side), so a phone photo is fine as it
    is. Set its width and alignment on the left, and type a few words in **Alternate text** saying what
    it shows (for people who can't see it, and for Google). **Image link** makes the picture a link. Only
    pictures you upload here go on the site: one given as another website's address is left off.
  - **Links and buttons:** to link to one of your own pages, type its address from the first slash (such as
    /weed-control/ or /free-estimate/); a link to another website needs the whole address, starting with
    https://. A button with no link is left off the site.
  - **Blanks the site fills in:** **Merge tags**, on the bar that shows while you type, puts in the towns
    you serve, your phone number, or " or text" (which shows only when your number takes texts), so a tip
    stays right when those change.
  - A tip written before the builder (the three the site came with) opens as blocks with the same words.
    HTML, Social, Icons and Menu blocks are for emails and aren't offered here.
  - **Address on the site:** made from the title (/lawn-tips/when-to-water/). Leave it alone once a tip
    is on the site: changing it breaks links to the old address, Google's included.
  - **Show it on the website:** untick to hide a tip without losing it, such as a winter tip you'll want
    again next year. Hidden tips have no page on the site.
- **Things worth a second look** appear in a yellow box above Save. They never stop you saving: a tip that
  calls a treatment "safe", "harmless" or "non-toxic" (say what's applied and when people and pets can go
  back on the lawn instead), a blank the site doesn't know, a tip that's only a few lines long, a picture
  with no Alternate text or from another website's address, or a button with no link.
- **Please check this one** marks a tip the site came with whose facts you were asked to confirm (the
  note is at the top of its editor). Saving the tip tells the website you've checked it, and takes it off
  the preview's list of things to confirm.
- **Save** shows in the website preview straight away, pictures included. **Delete** takes the tip and its
  page off the website; the tip goes to the [Recycle Bin](#recycle-bin), and comes back hidden if it is put back. Up to 60 tips. Once the website is published at its own address, a new or changed tip
  (and its pictures) goes onto it by itself a few minutes after you save: Crewdesk asks for the site to be
  rebuilt a minute after your last change (so several edits in a row make one rebuild), and the rebuild takes a
  couple of minutes. The same happens when the website's facts or job postings change.
- **Who can edit:** managers, and anyone with the Customers permission, the same as the rest of this page.

### Jobs

The site's Employment page lists the job templates that are switched **on** under Team → People → Hiring.
Each shows its whole posting and an **Apply Now!** button, and has a page of its own. The page no longer
lists any job of its own: what shows is what is switched on in Crewdesk.

The page keeps the look your Employment page has always had: one white card headed Employment
Opportunities, the job's title in bold, plain lines with the bullets set in, the line "By clicking the Apply
Now button below, you have read and agree to the requirements for this position", and the green **Apply
Now!** button in the middle. With a job on, the page opens "We have the following career opportunities open
at this time."

The posting itself is whatever you built for the job in Hiring's builder: the page shows the job title in bold
(unless you chose to place it yourself), then your posting with the fonts, sizes, colors and pictures you set.

- **With no job switched on**, the page says, in the same look: "All of our positions are currently filled.
  To be in line for the next available position, use the My Next Career button below." The green
  **My Next Career** button sits in the middle, where Apply Now! does, and opens
  the application for the next available position, and those applicants wait in Hiring on the
  **My Next Career** row.
- **With a job switched on**, the button stays below the jobs, for someone the open job doesn't suit.
- **To take the button off**, switch the My Next Career row off in Hiring. The page then asks the visitor
  to check back or contact you.
- **The application** asks for a name, email and phone, then the template's own questions, then shows what
  the applicant agrees to and a box to sign in with a finger or mouse. It can't be sent until every question
  marked * is answered and it is signed. The signed application is filed in Hiring as a PDF.
- A job switched on or off shows on the preview straight away. Once the site is published, the list of jobs
  follows Crewdesk within a minute; a job's own page appears the next time the site is built.

## Team

- The employee directory, with search and filters. Click a person to open their profile.
- **Add employee** (or **New hire** from Onboarding) creates someone; you can give them a password
  or send an invite email so they set their own. Resending an invite cancels the old link.
- A profile shows contact details, pay (managers and up), documents, time off, attendance,
  reviews, training, tasks and a **Clock in** box. Buttons at the top include Notifications and
  resetting two-factor.
- Phone numbers are formatted as (555) 555-5555 automatically.
- Marking someone inactive or terminated (with a reason, visible to managers) signs them out.
- **Assigned Equipment** (on the profile): the tablet, truck and anything else assigned to that person under
  **Fleet**, each with its type, make, model and serial number; click one to open it. The person sees their own;
  people and fleet managers see everyone's. To assign something, open it under Fleet, click **Edit** and pick the
  person under **Assigned to**. **Owners and admins** also get each tablet's **Passcode** here, hidden until
  **Show** is clicked (see *Tablets and passcodes* under **Assets**).
- **Employee Notes** (on the profile): the office's notes about that employee, newest first, each with who
  wrote it and when. Type one and click **Add note**; **Edit** rewords it, **Delete** removes it (to the
  [Recycle Bin](#recycle-bin), listed there without its words). **Only people
  with admin access to People see the box, and the employee never sees notes about themselves** (an admin doesn't
  see the notes on their own profile; the owner sees all).
- **Pay History** (on the profile, managers see it, admins change it): every pay rate with the date
  it started. **Add a raise or pay change** with the date it starts (today, a past date or a future
  date). Payroll pays each day at the rate in effect that day, so earlier pay periods keep the old
  rate and a raise in the middle of a pay period is split. A future raise takes effect on its day.
  Editing the pay rate in the profile form also records a change, starting on the date in
  **If pay changes, it starts on**. Remove an entry only if it was a mistake.

## Shifts

The **Shifts** page (Team side of the menu) is the work schedule.


- The week grid: one row per person plus **Open shifts** (anyone can claim them). Change the week
  with the calendar drop-down at the top.
- **Week / Month** (top right) switches to a **month calendar**: each day lists its shifts (start time
  and who), open shifts, time off (🌴) and paid holidays (🎉); your own shifts are outlined, drafts
  dashed. ‹ › and **Today** change the month; the Filters box applies too. Click a shift to edit it
  (managers) or pick up an open shift; click the **+** in a day to add a shift there; click a date
  to open that week in the week grid. **Change or delete shifts** works here too and starts with the
  month you're looking at. The choice is remembered on that computer.
- **📅 Subscribe in calendar** (Shifts page, everyone): a private link that puts your published
  shifts, approved time off and paid holidays in your own calendar: **Add to Google Calendar**,
  **Open in Apple Calendar / Outlook**, or **Copy link** (Google Calendar: **Other calendars + → From
  URL**). **Reset my link** stops an old link working.
- **+ Add shift** (top) or the faint **+** in any day opens **New shift**. Pick **Days** (tick any
  days of the week, or **Mon–Fri** / **Every day**), who, start and end time, position, job site,
  vehicle and notes. **Repeat** puts the same shifts on the following weeks too (days someone is
  already booked are skipped). An end time earlier than the start means the shift runs past
  midnight.
- Click a shift to edit or delete it. **Copy this shift to the same day for the next N weeks**
  copies it forward.
- **Change or delete shifts** changes or deletes every shift in a date range at once (this week,
  next week, this month, any dates; everyone's, one person's or open shifts; drafts and/or
  published): new start or end times, a different person, position, job site, vehicle or notes, or
  delete them all. It's all or nothing if someone would be double-booked.
- New shifts are **drafts** (dashed) that only managers see until you click **Publish**, which
  notifies everyone with shifts that week. **Copy last week** brings last week's shifts forward as
  drafts. **Templates** save shifts you use often.
- Double-booking is blocked. Approved time off, "can't work" availability and vehicles in the shop
  give warnings. Over 40 hours a week is flagged.
- Employees can claim open shifts. To be off for a scheduled shift, they request time off (**Time
  Off**); shifts can't be dropped from the schedule.
  Part-time staff set **My availability** (times they can't work).
- The **Filters** box searches by name, job title, department, position, job site, vehicle and
  status.
- **Phone app (Schedule → Shifts):** switch between **List**, **Week** and **Month** at the top. The
  week and month calendars show colored dots: blue = your shift, green = an open shift you can pick
  up, grey = approved time off, purple = paid holiday (today is circled). Tap a day to see its
  shifts underneath, with **Pick up this shift** on open shifts (to be off, request time off). ‹ › change week or month; tap
  the title to jump back to today. **Scheduled hours** totals your week or month and warns about weeks
  over 40 hours. Managers can switch to **Whole crew** and pick a person or **Open shifts**.
- **Subscribe in Calendar** (phone app, under the shifts): adds your published shifts, approved time
  off and paid holidays to your phone's calendar: **Add to iPhone Calendar** on iPhone, **Add to
  Google Calendar** (on Android and iPhone; Google Calendar asks you to confirm, sign in with the
  Google account your phone uses), or **Share link** for anything else. It updates by itself, about every hour. The link is private to you;
  **Reset my link** stops an old link working (then subscribe again). Draft shifts never appear.

## Time Clock

- Clock in and out on the website, the employee page's Clock in box, or the phone app (with GPS).
- **Lunch (unpaid):** **Lunch** clocks you out to lunch and **Back from lunch** clocks you in again, so lunch
  isn't paid. The punch shows **Out to lunch** on the timesheet, and the early clock-in rule doesn't stop
  you coming back. While you're out, **Done for the day** ends your day at the time you went to lunch. After 4
  hours out, the clock treats you as clocked out. Lunch during a shift doesn't count as leaving early on
  Attendance; if you never come back before the shift ends, it does.
- **Paid breaks:** **Break** and **End break** keep you on the clock (breaks are paid); they're recorded
  on the punch (**Paid breaks** on the entries list: how many and how long, with the times on hover).
  Clocking out or going to lunch ends a break.
- **Truck Tablets** (owners and admins, at the bottom of Time Clock): a reminder of how truck tablets work (there's
  nothing to set up; see [Phone App](#phone-app)): give each tablet a passcode of its own, and what to do about a lost
  tablet: open that person on the People page and use **Sign out everywhere**, which ends their sign-in on every device.
- **Usual lengths** (Attendance → Rules & settings → Lunch and Breaks): usually 30 minutes for lunch and 15
  for a break. The clock turns red past them; 0 shows no limit. Managers see who's on a break (amber) in **On
  the Clock Now**, and who's out at lunch under it.
- Owners and admins see who's on the clock now and weekly timesheets with overtime, can fix or add
  punches, and approve time. Under **Timesheets**, **Entries** lists someone's punches for the week: **Edit**
  changes the times (with a reason). **Delete** (the owner only, with [Deleting](#recycle-bin) turned on) removes one made by mistake: its hours come off the
  timesheet and it goes to the [Recycle Bin](#recycle-bin). To add a missed punch, or (the owner) to delete a whole
  day such as a no-show, use the Attendance calendar.
- **Who manages time:** everything beyond your own punches (everyone's timesheets and attendance, fixing,
  adding and deleting punches, approving time, location trails, job sites and the time clock alerts) takes
  **admin** in **Time clock**. Owners and admins have it; to give it to someone else, such as a crew lead, set
  Time clock to Admin for them on Settings → Permissions (or for a whole role in the Layout Editor).
  Everyone else sees only their own time and attendance.
- **Job sites & location rules:** set separately for clocking in and clocking out: Optional,
  Required, Required and flag if away from a job site, or Required at a job site. To add a job
  site, type the address and click **Find on map** (or paste a Google/Apple Maps link, type
  latitude, longitude, or use your current location), check it on the map, then **Add site**.
- **Location tracking (phone app):** location must be on and allowed to use the Crewdesk app; if
  it's off, the app shows **Location is required** with a button to allow it or open Settings
  (choose **While Using the App**). The app records where the phone is when clocking in and out, and
  every 5 minutes while the person is clocked in with the app open. Nothing is recorded off the
  clock or while the app is closed. Points are kept for 180 days.
- **Location trail** (owners and admins): on **Time Clock**, click **trail** next to someone in **On the
  Clock Now**, or **Location trail** on one of their entries. A map shows the day's route: green =
  clocked in, blue = every few minutes, red = clocked out (hover a dot for the time); change the
  **Day** to look at another date, and open the list for exact times and links to Google Maps.
  Gaps mean the app wasn't open or had no signal. Some states (for example New York, Connecticut
  and Delaware) require telling employees in writing that their location is monitored; add it to
  your handbook or onboarding documents.

## Attendance

- **Calendar** (opens first): each day coloured: green worked as scheduled, yellow late or left
  early, red no-show, blue called in sick, grey excused/time off; ⏰ means clocked in earlier than
  allowed; ✎ means changed by an owner/admin. Pick the person in the Filters box.
- **Click a day** to see its punches. Owners and admins can **Fix times** or
  **+ Add a missed punch**; the day's colour and points update and the timesheet changes too.
  Owners and admins can **Change status or points** (for example mark called in sick) with a note.
  Only the owner can **Delete** a punch (a duplicate, or one made by mistake), with [Deleting](#recycle-bin) turned on; it goes to the
  [Recycle Bin](#recycle-bin).
- **Delete day** (the owner only, with [Deleting](#recycle-bin) turned on): takes a day off someone's attendance, such as a no-show for a shift
  that was cancelled, or a day entered by mistake. It shows no status and carries no points, and its
  punches go with it (their hours come off the timesheet). Add a reason if you like. The shift
  stays on the schedule. The day goes to the [Recycle Bin](#recycle-bin) as one item: **Put back** there
  returns it as it was, punches included. A deleted scheduled day also shows as **Deleted** on the calendar
  (only owners and admins see it; **Show days → Deleted days** picks them out). Click it to see who deleted it
  and why; **Restore this day** there brings the day back as the schedule shows it, without its punches.
- **Report:** everyone's totals for a date range (on time, late, left early, no-shows, sick,
  excused, early clock-ins, on-time rate, points), with filters.
- **Rules & settings** (owners/admins change them): late buffer, leaving-early buffer, no-show
  time and alerts; the usual lunch and break length; clock-in early buffer (just note it, add points, or don't allow clocking in that
  early); attendance points for late, left early, no-show and sick; bigger points for very late or
  leaving very early; whether late and left early on the same day both count; how long points last;
  and point levels (for example 3 = verbal warning) that alert the owners and admins (anyone with admin in
  Time clock).

## Time Off

- **Request time off** (here or on the employee page): start, end, type and hours; it shows hours
  available. Managers approve or deny.
- Policies: hours earned per hour worked and/or awarded by date, rates that grow with years of
  service, caps and carryover limits.
- **Paid holidays** with rules (for example must work the scheduled day before and after; approved
  time off counts).

## Reviews & Discipline

Performance reviews and disciplinary actions. Drafts are visible to managers only until shared;
employees acknowledge each one. Filters and search at the top.

- **Review Program** (the box at the top, managers and up): lists who needs a review, with the
  due date and **Overdue** / **Due soon** status; tick **Show upcoming** to see later ones.
  **Start review** opens a new review with the person and review type filled in.
- **Set up review program** / **Edit program** (owners and admins): turn it on, then add, change or
  remove reviews. For each one: a name, the review type, **When** (once, X days after hire, like a
  90-day review; or recurring every X months, counted from the hire date, from their last review of
  that type, or from a set date for everyone), **Remind X days before**, which employment types it
  applies to (none ticked = everyone) and **Active**. **While overdue, remind again every X days**
  (blank = once). **Use the standard program** restores the 90-day and annual reviews.
- Reminders go to the person's manager and to owners/admins who manage reviews (under **Reviews**
  in notification settings) when a review is due soon and again while it's overdue. Clicking one
  opens a new review for that person. Writing a review of the matching type, dated up to 60 days
  before the due date or later, marks it done. People need a hire date on their profile. Reviews
  that were due before the program was first turned on aren't chased.

## Training

Courses with lessons and quizzes, assigned to people with due dates; progress tracking and
reminders. Managers create and assign courses.

## Documents

Company-wide, per-employee and per-asset documents, with e-signatures. Filters by category, who it
belongs to, signature status and date.

In the phone app, the **📄 Documents** button on the **More** tab opens the Documents page: your own
documents and company-wide ones (everyone, including managers, sees only theirs there). Tap one to
open it. Documents waiting for your signature appear in **Needs your signature** (on the More tab and
at the top of the Documents page): tap **1. Read it** to open the document, then **2. Sign**
(signing is only possible after opening it). Search and a **Needs a signature** filter appear when
the list is long.

**If a file won't open:** when a document, photo or attachment is listed but its contents are no longer in
Crewdesk's storage, opening it says **This file's contents are missing from storage, so it can't be opened**
rather than failing with an error. Trying again won't help; upload the file again if you have a copy. The same
message shows for any stored file: documents, attachments on customers and work orders, fuel receipts and product
labels.

## Pay & Tax Forms

Employees fill out W-4, I-9 Section 1 and direct deposit online; admins complete I-9 Section 2 and
see what needs entering in payroll.

Employees and managers open it from **Pay & Tax Forms** in the left menu. Owners and admins open it
with the blue **Pay & Tax Forms** button at the top right of the **Payroll** page (**← Back to
Payroll** returns).

## Onboarding

New-hire checklists (check off, upload and sign tasks), invite emails, and a list of what's waiting
on managers.

## Hiring

Team → People → Hiring. Job templates, the applications people sign, an applicant board for each
template, and one-click hire.

- **Job templates** are the jobs you hire for from time to time. Each keeps its posting and its
  **Employment application**. **New job template** starts one. A new template starts switched off.
- **The posting** is what the website shows for the job. It is built in the same builder as your email
  templates and lawn tips, so anything about it is yours to change:
  - click any line and type on it; drag **Title**, **Paragraph**, **List**, **Image**, **Button**,
    **Divider** or **Spacer** onto the page, or drag a block to move it; **Rows** gives columns, for a
    picture beside words;
  - click a block and set its **Font family**, **Font size**, **Font weight**, colors, alignment, line
    height and padding on the left. The trash and copy buttons delete and duplicate it;
  - **Settings → Default font** changes the typeface of the whole posting at once.
- **It starts in your website's own look.** Every block begins in the website's typeface (Open Sans) at
  the website's size (15) and greys, with headings as bold lines and buttons in the website's green, so a
  posting nobody has restyled looks like the rest of your Employment page. The font list offers the
  website's own typefaces first (Open Sans, Fauna One, Montserrat, Raleway, Playfair Display), then the
  standard ones. The builder draws the posting in those typefaces, as the website will.
- **A new template** starts with the usual headings (Job Responsibilities, Qualifications, What We Offer,
  The Ideal Candidate) and a line or two under each to type over. Crewdesk says so under the builder until
  they are replaced. **Start from: Lawn Care Technician – Weed Control & Fertilization** lays out a
  complete example posting instead.
- **Desktop and Mobile** above the posting work as in the email builder: design on Desktop, then what you
  change on **Mobile** (sizes, padding, colors, words) is for phones only, marked **Phones only** with **Use the
  computer's** to put it back. The website and **Preview posting** show phones the phone settings.
- **Show the job title in bold above the posting** is ticked to begin with: the website prints the Job
  title above what you built, as it always has. Untick it to place and style the title yourself with a
  Title block.
- **Under the posting** the website adds the line about the Apply Now button and the green **Apply Now!**
  button itself, so there is no need to add them. A button of your own needs a link, and can go to one of
  your own pages, such as /contact/.
- **Preview posting**, under the builder, shows the job as your website's Employment page will show it:
  the grey page and white card, the job title in bold (unless you switched it off), your posting, the line
  about the Apply Now button and the green **Apply Now!** button, all in the website's own styles. It
  shows the changes you haven't saved yet, and saves nothing. **Computer** and **Phone** switch between a
  computer's width and a phone's, so you can see columns stack. **Apply Now!** in the preview (or
  **Preview application** at the bottom) opens the application, as it does on the website. A link in the
  posting opens the website's preview in a new tab.
- **Pictures** are uploaded with the Image block and made web-sized as they upload. Give each a few words of
  **Alternate text**. A picture at another website's address is left off the site.
- A template written before the builder (opening words, sections and a closing line) opens in the builder
  laid out the same way, ready to change.
- **On the website** is the switch on each row. **On**: the job is listed on the website's Employment
  page (and on Crewdesk's own careers page) with Apply Now. **Off**: it comes off the site, and the
  template and its applicants stay here for the next time you hire for it.
- **My Next Career: next available position** is the first row and is always there. It is the
  application behind the website's **My Next Career** button, for people who want to be in line when
  nothing is open. Switch it off to take the button off the website. It starts switched on.
- **The employment application** starts with standard questions (address, eligibility to work, driving,
  work history, education, references). **Edit** a template to change, add or remove questions and
  sections, the same way a visit form is built: short and long answers, yes/no, a list to pick from,
  boxes to tick, a number, a date, an extra signature. **Required** means the application can't be sent
  without it. **Preview application** shows it as the applicant sees it. **Go back to the standard questions**
  undoes your changes.
- **What the applicant agrees to by signing** is the wording shown above the signature box.
  `{{COMPANY}}` becomes your company's name. The wording and questions that come with Crewdesk are a
  starting point: have whoever advises you on hiring read them. The standard application leaves out
  date of birth, Social Security number, marital status and health questions on purpose. A background
  check needs its own separate consent form; it is not part of this application.
- **Every application is signed.** The applicant signs on the screen. Crewdesk keeps the answers, the
  signature, the exact statement signed, the date and time, and the internet address it was signed from,
  and files a PDF of the whole application. Changing a template's questions later does not change an
  application already signed.
- **Applicants** opens a template's board (Applied, Screening, Interview, Offer, Hired, Rejected). Each
  card shows the phone, when and where they applied, and **Signed application (PDF)**. **Move to…** moves
  an applicant to another template, for example from the My Next Career row to a job that has opened.
- **Blank application** prints the template's application with lines to write on and a signature box,
  for someone applying on paper. **Add applicant** adds a person by hand; they have no signed application.
- **Delete…** on an applicant's card (the owner only, with [Deleting](#recycle-bin) turned on) is for one entered by
  mistake, or a duplicate. The applicant goes to the Recycle Bin with their signed application and can be put
  back. For anyone else you don't want on the board, move the card to **Rejected**, which keeps the record.
- **Hire** (on a card in Offer) makes the employee, starts the onboarding checklist and sends the invite,
  as before. Their signed application is copied into their documents as "Employment application".
- **Delete** shows on a template with no applicants (it goes to the [Recycle Bin](#recycle-bin), and comes back
  switched off if it is put back). One with applicants is switched off instead, so their applications stay on file.
- **Who sees it:** managers, and anyone given Hiring on the Permissions page. Applications are not shown
  to the crew.

## Payroll

- **Pay schedule:** how often you pay, when periods start, payday, and who approves (owners and
  admins). Pay periods show on a calendar.
- **Payroll Approval** (the blue button at the top right of the **Payroll** page; approvers who
  aren't admins get a **Payroll** link in the left menu that opens it; the yellow number is how many
  are waiting): review everyone's hours when a pay period ends and approve them before payday.
- **Export hours** for a pay period (CSV) and **Timesheets to approve**. When someone's pay changed
  during the period, the line says so (for example "$18.00/hr, then $20.00/hr from Mar 4") and the
  estimated gross uses each day's rate. In a week with two rates, overtime uses the blended
  (weighted average) rate, as federal law requires.
- **Extra Pay** (bonuses, commissions, reimbursements, other pay; owners and admins add it,
  managers can see it): on the **Payroll** page, the **Extra Pay for …** box below the hours
  table (**Add extra pay**: type, amount, date, note, and who: one person or tick several, with
  **Select all shown**), or on an employee's page in their **Extra Pay** box. It goes in the pay
  period its date falls in. Bonuses, commissions and other pay are added to the estimated gross;
  reimbursements are listed but not counted as wages. The CSV has Bonus, Commission, Other Pay and
  Reimbursements columns. Extra pay dated in an approved pay period isn't included until that period
  is reopened and approved again. **Delete** (the owner only, with [Deleting](#recycle-bin) turned on) takes off an entry made by mistake; it goes to the
  [Recycle Bin](#recycle-bin).
- **Approved pay periods are locked:** their figures are saved when approved, so a later raise or
  correction doesn't change them (you'll see a 🔒 note). To recalculate one, an admin clicks
  **Reopen for approval**, then it's approved again.
- **Deleting a pay period** (the owner only, with [Deleting](#recycle-bin) turned on): a pending pay period entered by mistake, such as one left over from
  testing, has a **Delete…** button on its row in **Pay Periods** and at the top of its own page. The box lists
  what is dated in that period, person by person: clock punches (how many, on how many days, and the hours) and
  extra pay. Then choose **Delete the pay period and these hours**, or **Delete the pay period only**.
  - Either way the pay period comes off every list, count and report, and Crewdesk doesn't record that
    period again. It goes to the [Recycle Bin](#recycle-bin) as one item; **Put back** there returns the pay
    period, waiting for approval again, with whatever was deleted with it.
  - With its hours, those clock punches and extra pay entries are deleted too, for everyone listed: they come off
    timesheets, attendance and payroll. A scheduled day whose punches go is marked deleted in attendance, so it
    doesn't read as a no-show. Approved time off and paid holidays aren't touched.
  - An approved period is reopened first (**Reopen for approval**), then deleted. One whose payroll was sent to
    the books has to come out of the books first.


## Accounting

Connects to Bigcapital (the company's accounting system). Customers, invoices and payments are sent as they happen
(see Billing under Customers & Properties). Approved pay periods can post as journal
entries (wages, bonuses and commissions to the wages account; reimbursements to the reimbursements
account if one is chosen) and completed repair orders as expenses, automatically or by hand. Set up the connection and
accounts in **Settings → Integrations** (payroll admins).

To work in Bigcapital itself, click **Accounting** under Payroll in the Team menu; it opens Bigcapital in a
new tab (until Bigcapital is connected, the link opens Settings → Integrations instead).

## Assets (Vehicles & Equipment)

- The fleet list with maintenance status; click an asset for details: meters (odometer, engine
  hours), documents, QR label, repair orders, inspections and **Preventive Maintenance Schedules**.
- **Tablets and passcodes.** Track each tablet (or phone) as an asset: **Add asset**, type **Tablet**, with its
  make, model and **serial number**, and pick who has it under **Assigned to**. A tablet's page leaves off the
  odometer, engine hours, registration, insurance and fuel boxes. Its **Passcode** box keeps what unlocks it:
  **Add passcode**, type it, **Save**. It is stored encrypted and shown as dots; **Show** shows it for half a
  minute, **Change** replaces it, **Remove** forgets it (none of these changes the tablet itself). **Only owners
  and admins see the Passcode box** (a manager's access to Fleet doesn't open it), and under it you can see who
  set it and who it was last shown to. The passcode stays with the tablet: assign the tablet to someone else and
  it shows on their profile instead. Any asset can have a passcode, for example a gate keypad.
- **Add schedule** opens the form (it turns into **Cancel** while open); **Save schedule** saves it:
  service name, every X miles / engine hours / days (whichever comes first), last
  service, **Assign to** (they get its reminders and repair orders made from it), optional
  **Remind … before** timing and **Notes** (oil type, part numbers, which shop…). Notes show under
  the service name; **Add note** / **Edit note** changes them later. **Create repair order** turns a
  due service into a repair order (its notes go in the repair order's description).
- **Reminder settings** (top of the Assets page): company default for how far ahead "due soon"
  reminders go out (miles, engine hours, days; blank = 10% of the interval) and an optional repeat
  every N days while overdue. Each schedule can override this with **Change** in its Reminder
  column. The Reminder column shows the timing each schedule uses, such as "500 mi / 18 days before (default)",
  and the boxes left blank name what they use (the company default, or 10% of the interval).
- **Maintenance History** (on each asset's page): every completed repair order and service, newest
  first, with the date, repair order number, what was done and notes, mileage / engine hours at the
  time, who did it and the vendor, and parts, labor and total cost. **Filters**: search (service,
  part, vendor, notes, repair order number, who did it), type (scheduled service, repair, from an
  inspection) and a date range; the totals update to match. **Export CSV** downloads what's shown
  (for a spreadsheet, resale or warranty records); **Print** opens a printable copy. **Add past
  service** (fleet managers) records older work, e.g. from paper records or receipts: what was done,
  date, odometer, hours, vendor, costs, notes, and optionally which schedule it was for (a newer one
  resets that schedule). Click a repair order number to open it, for example to correct its costs.
- **Fuel** (on each asset's page): **Log fuel** after each fill-up: date, fuel (Gasoline, Diesel,
  **CNG**, Propane, DEF, Other), amount (gallons, or GGE for CNG, as the CNG pump shows), price per
  gallon or total (enter any two and the third fills in), odometer and/or engine hours, station,
  **Filled to full**, notes and a receipt photo or PDF. The odometer/hours also update the asset's
  meters, which keeps mileage-based maintenance reminders current. The box shows fuel cost, gallons,
  average price, **fuel economy** (MPG, or gallons per engine hour for equipment) and fuel cost per
  mile or hour, with **Filters** (search, fuel type, dates), **Export CSV** and **Print**. Economy
  uses full fill-ups with a meter reading (miles since the last full fill ÷ fuel added), so tick
  **Filled to full** when you fill up all the way; DEF isn't counted as fuel. Whoever logged a fill-up
  can fix or remove it for 24 hours; fleet managers any time. **Receipt** opens the receipt.
- **Phone app:** **Log fuel** on the asset (from My vehicles or by scanning its QR label): tap the
  fuel type, enter gallons (or GGE) and the total, the odometer, and take a photo of the receipt.
- **Total Cost of Ownership** (on each asset's page): purchase price + all maintenance + all fuel,
  and the cost per mile (or engine hour) and per year since it was bought, plus what it costs to run
  (without the purchase price). Add **Purchase price**, **Purchase date** and **Odometer / Engine
  hours at purchase** with **Edit** on the asset.
- **Fuel & Costs** (blue button at the top of the Assets page, fleet managers): every asset for a
  period (this month, last month, this year, last 12 months, last year or custom dates): fuel used
  and cost, average price, fuel economy (and its usual), maintenance, total, miles or hours run,
  cost per mile or hour, and lifetime cost of ownership. Search, sort and **Export CSV**. Assets
  whose fuel economy is 15% or more worse than usual are flagged; check for maintenance problems or
  fuel going elsewhere.
- **Registration & insurance renewals:** enter each asset's **Registration expires** and
  **Insurance expires** dates (**Edit** on the asset). Reminders to renew go out before each date
  (default 30 and 7 days before) and again after it expires (default every 7 days) until the date is
  updated, so enter the new expiration date once it's renewed. The asset page shows **Expires in X
  days** (yellow) or **Expired** (red) under each date. **Reminder settings** (top of the Assets
  page) → **Registration & Insurance Renewals** (owners and admins): the days before (one or more,
  e.g. 60, 30, 7), how often to repeat once expired (blank = once), and **Who gets them** (tick
  people, e.g. the office manager; none ticked = everyone who manages the fleet).
- **Print QR labels:** scanning a label with any phone camera opens a page to inspect, log a
  reading or report an issue. Tick the equipment, pick a size and click **Print**:
  - **Large (4″ × 2″)** and **Small (2.6″ × 1″)** fill a sheet, for plain paper or adhesive label sheets.
  - **Thermal printer (50 × 30 mm)** prints each label (2″ × 1.18″) as a page of its own, edge to edge, in black only
    (a thermal printer has no grey). In the print box: **Destination** the label printer (such as the Nelko PM220);
    **More settings → Paper size** the 50 × 30 mm label (if it isn't listed, add it in the printer's **Printing
    Preferences** in Windows with **Width 50 mm** across the roll and **Height 30 mm** along it, then close and reopen
    Chrome); **Layout: Portrait**, **Margins: None**, **Scale:
    Default**. If a label comes out sideways or split across two labels, switch **Layout** to **Landscape**. Chrome
    remembers these for that printer. If the label prints small and off to one side with a blank label after it, the
    paper size is the wrong way round (30 mm across, 50 mm long): make it Width 50 mm, Height 30 mm in Printing
    Preferences, set it as the default and reopen Chrome. If each print feeds extra blank labels, the paper size is longer than one label:
    make sure it's 50 × 30 mm in the print box and set the same size as the default in the printer's Printing
    Preferences; if blanks still come out, press the printer's feed button once with the roll in so it finds the gap
    between labels. The QR and words print centred on the label, 1.5 mm in from each side and 29 mm tall in all, so a
    printer that can't print right to the edge (the PM220 prints 48 mm of the 50) still gets all of it on one label. (Crewdesk leaves the paper size to the printer: a size set by the page made
    Chrome lock Layout on landscape, and the PM220 printed the label sideways across two labels.)
  - The size you pick is remembered on that computer, so the one by the label printer opens on Thermal.
  - **Print label** on an asset's page opens the same screen with only that asset ticked.

## Repair Orders

- **New repair order** (managers) or **Report an issue** (everyone): asset, title, priority,
  description, assign to, and when it's due: a **date**, **mileage** and/or **engine hours**
  (whichever comes first).
- The **Due** column shows Upcoming / Coming due / Due now with how far off it is. The assignee and
  fleet managers are reminded as it comes due and when it's due.
- Click a repair order to update status, assignee, due point, labor, parts cost, vendor and notes.
  Completing one linked to a schedule resets that schedule. Critical issues take the asset out of
  service until completed.

## Inspections

Pre-trip / pre-use checklists, mostly done in the phone app. Any failed item opens a repair order
automatically.

- **Delete…** on an inspection's row (the owner only, with [Deleting](#recycle-bin) turned on) is for one entered
  by mistake, such as one done on the wrong vehicle. It goes to the Recycle Bin, named by its vehicle, day and
  result, and can be put back. A repair order it opened stays.

## Phone App

Location is required to use the app (it's recorded at clock in/out and every 5 minutes while
clocked in with the app open). Clock in and out, schedule and open shifts, time off, assigned vehicles, meter readings, fuel (with receipt photos),
inspections, issue reports, repair orders, work orders, to-dos, training, onboarding tasks and signing documents.
- **Tabs:** **Today** (where the app opens), **Customers**, **Schedule**, **Spray Mix**, **Fleet** and **More**. More holds
  **Tasks** (to-dos, repair orders, onboarding, documents to sign; its count shows on the More tab), the **Time
  Clock**, and what used to be the Me tab (My Info, attendance, reviews, documents, wiki, training, signing out).
  On a phone it also has the ways into what a tablet keeps in its side menu (**Open Crewdesk in the browser**, and
  **Measure a lawn** on version 1.2.0); a tablet's More doesn't repeat them.
- **Today:** your stops in route order with about when you'll reach each, under **Overdue**, **Today**,
  **Tomorrow** and the days after. The next stop (the one you're at, or the first still to do) is open with
  everything on it; the others are short cards with the customer, about when, the work and the address. Tap one
  to open it; **▾ Close** folds it again. Everyone riding a truck that day (its people on the Trucks & Crews page, or
  the day's people when the truck was changed for the day) also sees every stop on that truck, even ones they're not
  on, and can work them. The top of the list says which truck you ride today, its vehicle and who's with you.
- **Map** (version 1.2.0 on): today's stops in route order, each marked with its stop number (the open stop blue,
  done ones grey, the rest red), with where you are. On a phone tap **Map of today's stops** to show it; on a tablet
  it's above the stop list. Tap a number to open that stop. **⤢ Expand** at the map's corner opens it full screen;
  **⤡ Close** puts it back. iPhones and iPads use Apple Maps; Android shows the map once the company's Google Maps key is in
  the app (until then, each address still opens directions).
- **Weather** (top bar, on every tab, as on the website): the hour's weather and temperature at the business
  address, with a red dot when the National Weather Service has a warning out. Tap it for the forecast: warnings, now
  (wind, chance of rain, humidity), the next 12 hours, the days ahead (tap a day for the Weather Service's words), and
  links to its 7-day forecast, hourly graph and radar, and the company's own weather sites (Settings → Company Info).
  On a phone the company name leaves the top bar to make room (the
  logo stays, a little smaller), so everything fits on the smallest iPhone.
- **Clock status** (top bar, on every tab): **Clocked in** with your hours today (green), **On lunch** or **On
  break** with how long (amber, red once past the usual length), or **Clocked out**. On a phone it's just a ⏱️ in a
  ring of that colour (green, amber, red, or grey when clocked out). Tap it for the **Time
  Clock**: **Clock in**; **Lunch**, **Break** or **Clock out**; **End break**; **Back from lunch** or **Done for
  the day**. Lunch is unpaid (it clocks you out and back in); breaks are paid (you stay on the clock). Below are
  your hours this week and this pay period, with lunches and breaks marked.
- **On a tablet** (any screen at least 768 points wide): the tabs become a rail down the left side, and screens sit
  in a centred column. On a landscape tablet (900 points or wider) screens with a list sit in two panes, the list on
  the left and what's open beside it, each scrolling on its own:
  - **Today**: the stop list, and the open stop beside it; tap a stop to open it there. The heading stays put and the
    two columns scroll separately (pull the list down to refresh). Side by side is decided by the width of the Today
    page itself, so it stays right after the tablet is turned or the app comes back. The open stop's buttons go two
    to a row: **▶ Start** (or **■ Stop**, **Start again**) and **Skip**, then **🧪 Chemicals**, **🧭 Directions**, **🚚 On
    my way**, **Note for the office** and **Add photo**. The chemicals, or the reason for stopping or skipping, take
    the place of the Start and Skip buttons while you fill them in; a note or a photo opens under the buttons.
  - **Customers**: the search and its results, and the property beside them.
  - **Spray Mix**: the choices (the mix or products, how it's sprayed, the gallons), and **In the tank** beside them,
    so the amounts stay in view while you pick.
  - **Schedule**: opens on the **Week** (List and Month are still there), with the picked day's shifts beside it.
  - **Fleet**: the vehicles and equipment, and the one you tap beside them, with its pre-trip inspection (**Cancel**
    goes back to the vehicle), fuel, meter reading and issue report there too.
  - **Text Messages** and **Emails**: the conversations, and the open one beside them.

  Held upright, or on a phone, each opens on its own screen as before. From version 1.2.0 (App Store and Google
  Play) the app fills an iPad's screen and turns with the device, phones and tablets alike; on 1.1.0, iPads show an
  iPhone-sized window and the app stays upright.
- **Truck tablets:** nothing to set up. Any tablet with the Crewdesk app (an iPad or an Android tablet) works as a
  truck's tablet. Whoever runs the truck (the crew leader when a crew rides together) signs in on it the usual way
  (email, password and, if their role uses it, the two-factor code) and clocks in. **Today** shows their stops and
  every stop on the truck they ride that day: put someone on Truck 1 on the **Trucks & Crews** page and Truck 1's
  route is theirs when they sign in. Crew members clock in on their own phones as usual.
  - **The tablet's own passcode keeps it shut.** Crewdesk doesn't lock or ask for a PIN of its own: give each truck
    tablet a passcode in its settings (on an iPad: Settings → Face ID & Passcode), and it asks for that whenever it's
    picked up. (Tablets locked by Crewdesk's old PIN screen open with the PIN or password one last time.)
  - **Clocking out** on the tablet signs them out, so the next start is the usual sign-in. A tablet left signed in
    with nobody on the clock signs out after 30 minutes untouched. Signing in stays the same: email, password and, if
    their role uses it, the two-factor code.
  - **A lost tablet:** on the website, open that person on the People page and use **Sign out everywhere**.
- **Customers:** find a property by the customer's name, the street or a phone number (4 digits or more); with
  nothing typed, it lists the properties of your stops today in route order, each with its stop number, as on
  Today. A property shows the customer, the address (tap for
  directions), its tags and lawn size, how to get in (gate code, pets, access notes), its notes, **To do** (its open
  work orders, overdue ones included) and **History** (every visit with who did it, what was done, the chemicals put
  down and how many photos), with **Photos at this property**. **Call or text** lists the customer's numbers: **Call**
  dials it, and **Text** sends from the company's number, so it lands in the office's Text Messages on that customer.
  A number that replied STOP can't be texted. More (contacts, packages, estimates, the account) follows **Customers
  in the app** on the Permissions page. On a tablet the list stays on the left and the property opens beside it. An iPad
  can't place phone calls itself; **Call** there offers the iPhone it's paired with, if any.
- **Take a payment** (Admin in **Customers in the app**, and anyone who manages Customers & billing): on a
  property's **Account**. Tick the open invoices it pays (this property's are ticked to start; the amount follows
  them, and can be changed), then **Cash**, **Check** (with its number) or **Card on file** (Stripe set up; the
  property's card is picked to start), and confirm. It goes on the ticked invoices, oldest first; anything over
  stays on their account for the next invoices, as on the website's Add Payment. **Text pay link** texts the
  customer the link to pay an invoice online, the same text as the invoice's Send. Each payment is recorded as
  "Taken in the app" by whoever took it. **New card** (Stripe set up; app version 1.2.0 on): type the card into
  Stripe's card box (number, expiry, CVC, ZIP; the number goes to Stripe, never to Crewdesk) and charge it. **Keep
  this card on file for this property** is ticked to start; untick it for a one-time charge. If the bank wants to
  check the card, its own screen shows first.
- **+ New Lead** (Manager in **Customers in the app**, and anyone who manages Customers & billing): on the
  **Customers** tab, under Search. Type their name, a cell phone or an email, and the service address (city, state,
  ZIP; how they heard about us; a note for the office). Tick **They said yes to texts about their service** only if
  they did: it's recorded as their agreement, said in person, with who ticked it. If someone is already on file at
  that street or with that number, they're listed first (tap to open them) with **Not them: add the new lead**. The
  lead goes on the Customers list with the address as their property (a note says who added them in the app), and
  the property opens with **New estimate** ready.
- **New estimate** (Manager in **Customers in the app**): on a property's **Estimates**. Start from a template, or
  tick packages and services (or both); pick **Entire lawn**, **Front yard only** or **Back yard only** (whole-lawn
  services go on that yard; one that's already for its own part, like flea and tick in the back, keeps it). It's
  priced from the property's lawn the way the website's estimate form prices it, and the lines and total show as
  you pick. A property with no lawn size yet takes one typed in (the whole lawn, and the front and back if you know
  them): it's saved on the property with the estimate and noted in the estimate's office notes as typed in the app,
  not measured, and a size already on the property is never written over. A line the price list can't price stops it
  saving (it would go out at $0.00): finish that one on the website. **Send it** by text, email or both (only the
  ways that work for this customer are offered, with why not), or **Don't send yet** to save it as a draft for the
  office. Nothing is saved when the way picked can't send. With app version 1.2.0 a property with no size also offers
  **Measure it on the map** (below).
- **Measure the lawn** (Manager in **Customers in the app**; app version 1.2.0 on iPhone and iPad, and on Android
  once a Google map key is in place): on a property, under the address, or **Measure it on the map** in New estimate.
  Also the **Measure** tab (📐 on a tablet's side menu; **More → 📐 Measure a lawn** on a phone), which opens the
  map straight away where you are (allow location for Crewdesk; without it the map starts in Norman).
  - **The screen:** the aerial photo fills the screen, with the **same crosshair as the website's Measure page** (red
    lines, a green box and a green dot) in the middle. Across the top, a see-through bar with **‹ Back**, the
    **search field** in the middle, and the **Total lawn** in square feet as you measure (cut-outs taken off), with the
    front, back and cut-outs under it (on a phone, the totals are on a second line). Down the right side, a
    see-through bar of tools; some do their job at once, others open a small menu beside the bar (tap anywhere else
    on the map to close it).
  - **Search** (the field in the middle of the top bar): type an address (Oklahoma's 911 addresses first, as on the
    website, nearest the shop) or a customer's name; with nothing typed it lists today's stops. Pick one to move the
    map there, or press Search on the keyboard to look up what's typed (a Google Maps link or "latitude, longitude"
    work too). The field then shows the address (and the customer's name). Picking a customer's property opens its
    drawing on file, if it has one. If something is drawn already, it asks first: what's drawn belongs to the old spot
    and is cleared.
  - **Photos:** the same aerial photos as the website's Measure page: the newest **Oklahoma leaf-off** photo first
    (the default; trees bare, 6-inch), the company's own photo sources, the **USDA NAIP** summer photo, and **Apple
    satellite** (works anywhere, any zoom). **Find more photo dates here (Esri)** lists Esri's older photos of the
    spot, with when each was taken and **Winter** on the leaf-off ones. What's traced stays put when you switch. The
    photo's credit shows on the map. A chosen photo comes in piece by piece; Apple's own photo doesn't show under it,
    so a piece still on its way shows as an empty square (not a summer photo with leaves) until it arrives.
  - **The house pin:** a red pin marks the property being measured. Opening a customer's property puts it on the
    property's saved location (the website's Property Info → Pin Location); picking an address from the search puts
    it on that address. Saving to the Measure list keeps the pin with the measurement. If it's in the wrong spot, fix
    the property's Pin Location on the website.
  - **Front, Back, Other, Cut-out:** what you're tracing (the one with the blue ring). Front is blue, back purple,
    other lawn green and cut-outs red, as on the website.
  - **Tracing:** move the map until the crosshair sits on a corner and tap **＋ Drop point** (or tap the corner on
    the map). The corner goes exactly under the centre of the crosshair, and shows as a small ring drawn on the map. Dashed lines run from the last corner to the crosshair and back to the first, and the distance from
    the last corner shows beside the crosshair. Zoom right in for accuracy. The total counts the area as soon as it
    has three corners. **✓ Finish** closes it, and so does dropping a corner on the first one. **↶ Undo** takes off
    the last corner; with no corners placed, it asks, then takes off the last area.
  - **Snap** (the button under Photos; on to start, and the phone remembers the choice): while it's on, a corner
    lines up with what's already drawn when it's close: onto a corner already placed (this area's or another
    area's), a square corner, straight on from the last side, 45°, or the first side running north–south or
    east–west. The crosshair says which (**on corner**, **square corner**, **90°**, **straight**, **45°**,
    **N–S / E–W**, or **closes it** on the first corner), and the dashed line shows where the corner will really go.
    Tap **Snap on** to turn it off for curved beds and odd angles: each corner then goes exactly under the crosshair
    (one dropped right on the first corner still closes the area).
  - **Fix a corner:** tap a corner of the area you're tracing to pick it (it turns big and yellow). The bottom shows
    **Corner N picked** with **Move corner here** (move the map until the crosshair is where the corner belongs,
    then tap it) and **Remove**. Tap the corner again, or anywhere else on the map, to let go. Tapping the first
    corner once there are three or more closes the area instead. A moved corner only snaps onto other areas'
    corners.
  - **Area numbers:** each finished area has a number (1, 2, 3… in the order they were drawn) in a round badge of its
    colour in the middle of it on the map, and the same number on its card in **Areas**, so you can tell which is
    which. Removing one renumbers the rest; a reopened area keeps its number. When you're not tracing, tap a number on
    the map to open **Areas** at that area (while tracing, a tap there places a corner as usual).
  - **Areas** (the ☰ button, with how many there are): each finished area with its number, colour and size. Tap an
    area's name to outline it in yellow on the map (the list lets go when it closes).
    **Front, Back, Other, Cut-out** under it change what it is. **Reopen to change it** (**Reopen** on a phone)
    brings it back with all its corners, to add, move or remove corners; **✓ Finish** puts it back in its place,
    and **Put back as it was** at the top of the list drops the changes. **Remove** takes the area off (it asks
    first). Finish or undo the area you're tracing before reopening another.
  - **Save** (the green button at the bottom): a name (the customer or the address to start), and on a customer's
    property **Put the sizes on the property** (on to start): the drawing goes on the property as Property Info →
    Measurement does on the website and its sizes become the property's. A property that already has a measurement
    asks before using the new one (the old drawing stays on the website's Measure list). Off, or for an address
    that isn't a customer, it goes on the website's **Measure list** under that name, with the photo it was traced
    on. Saving again after more tracing updates the same one. **Done** goes back; **Keep measuring** carries on.
    An area still being traced with three corners or more is finished first. Leaving with something not saved asks
    first.
- **Updates:** the app updates itself. A new version is downloaded in the background and used the next time
  the app is opened; if the app was left open, a blue **Update** button shows at the top instead (tap it and the
  app restarts on the new version in a few seconds; save what you're in the middle of first). The bottom of the
  **More** tab shows the version and when it was last updated, with **Check for updates**. Now and then a change
  needs a new version from the App Store or Google Play; the office will say when.
- **Clock** (a tab of its own, beside Today): clock in and out, lunch and breaks, and your hours (see the Time Clock
  above). After signing in, or opening the app with a saved sign-in, it opens on **Clock** when you're clocked out
  (or out to lunch) and on **Today** when you're on the clock; clocking in moves you on to Today. Switching into or
  out of the test company doesn't count as signing in.
- **Work orders** (Today): yours for the next week with the customer, the address (tap it for directions), gate
  code, pets, the services, tags and notes, **Visit forms** to fill in and sign (tap one), **Add photo** (take one
  or choose several), and **▶ Start**, **■ Stop** and **Skip** (with a reason). **Add photo** first
  asks what the photo shows: tap **Before**, **After**, **Problem** or **Proof of service** (or none), then **Take
  photo** or **Choose photos**. Under the work order's own tags, **Property tags** lists the tags on the property
  itself (a dog, a locked gate). When the office has put a measurement on the property, its **lawn picture** (the
  lawn's outlines over the aerial photo) shows small to the right of the customer's info, on the stop and on the
  property's screen under **Customers**. **Tap it** to see it full size, with the front, back and total square feet
  and what each color means; pinch to zoom on an iPhone or iPad, and **Close ✕** to go back. **Open in browser**
  (under the full-size picture) opens the same picture in the phone's browser, where it can be pinched and dragged
  on any phone; that link works for 15 minutes, with no sign-in. **Note for the office** opens a box to tell the office something from the stop:
  type it, choose **This visit** or **Every visit here**, and **Send to the office**. Only the office sees it; it
  never goes to the customer. Your own notes show under the stop as sent, read, or added to the property's notes.
  **Photos at this property (N) →** opens every photo from the work orders there, newest first, with buttons to
  show just one kind (Problem, Before…); tap a photo to see it full screen with its work order and caption.
  - **The open stop, things not to miss:** a **WHAT TO TREAT** box lists each service with its part of the lawn:
    **Entire lawn**, or in red capitals **FRONT LAWN ONLY**, **BACK LAWN ONLY**, **OTHER LAWN AREA ONLY**, a size the
    company added, or a typed size (and **Trees & Shrubs** or **Bare Ground** when that's what it treats). The work
    order's notes and the office's notes for the stop are in a **⚠️ WORK ORDER NOTES** box in bold on yellow. The
    stop's card in **My stops** also says **FRONT LAWN ONLY** (or the like) in red.
  - **📞 Notice before the visit:** a customer (or property) set to **Text ahead**, **Call ahead** or **Email ahead**
    has 📞 by their name in **My stops**, and the open stop says **📞 Text ahead before the visit** (or Call or Email)
    in a blue box. With **On my way** switched on, a text-ahead customer is told by tapping **🚚 On my way**.
  - **The customer's name** (blue, at the top of the open stop) opens the property: its customer, contacts and
    history, as on the Customers tab. **🧭 Directions** opens the route in Apple Maps (Google Maps on Android).
  - **▶ Start** when you begin the job: a **Before you start** pop-up shows the part of the lawn (when it isn't the
    whole lawn), the work order's notes and the notes for the stop, and **Got it** marks the notes read. Nothing to
    say (the entire lawn, no notes): no pop-up. Start keeps the time (it's what Arrived used to be).
  - **■ Stop** when you're done there asks **Is the work order complete?** **Yes, it's complete** finishes it (with
    notes about the work if you like); **No, stop for now** keeps it on your list as not finished (below).
  - **🧪 Chemicals** (on a work order that applies chemicals): record what was applied at any point, with the same
    step as before (areas, products, how applied, amounts), and **Save chemicals**. It's kept on the device (the
    button then reads **Chemicals ✓ recorded**; tap it to look over or change them) and goes with the stop when you
    complete it. A chemical work order can't be completed without its chemicals: if they weren't recorded, **Yes,
    it's complete** opens the chemicals step first.
  - **Stop for now (not finished):** after **Start**, a job you can't finish (out of product, rain, the customer
    asked you to come back) can be left to come back to. Tap **■ Stop**, answer **No, stop for now**, say why if you like
    (**Ran out of product; back after lunch**), and tap **Stop for now**. It stays on your list with a **Not
    finished** badge and **Not finished · stopped at 10:40 AM · 25 min done**. When you're back, today or another
    day, open it and tap **Start again**: the time counts again from then, and the time it stood stopped is never
    counted. Then **■ Stop** → **Yes, it's complete** as usual (or **Skip** if it won't be finished). A stopped job
    doesn't become the next stop; the next one on your route does. It works with no signal too, like Start and Stop.
  - **No signal?** A photo you add is saved on the phone first. With a signal it goes up straight away; with
    none, the app says so and the stop shows **📤 2 photos on this phone, waiting for a signal**. They go up by
    themselves when Crewdesk is open with a signal: when you come back to the app, once a minute while it's
    open, or when you tap that line. They don't go up while the app is closed, so open it once you're back in
    range. If the office's server won't take a photo (the work order was deleted, or already has 40), the stop
    says why, with **Try again** and **Remove**.
  - **Work without signal:** **Start**, completing (with its notes and chemicals), **Skip**, a **Note
    for the office**, **Stop for now** and **Start again**, and **visit forms** (with their photos) work with no
    signal too. Each is saved on the phone and
    the stop changes straight away (Start puts it on site, completing or Skip finishes it), with **⏳ Waiting to send:
    Started, Completed** on it. Chemicals recorded with **🧪 Chemicals** stay on the device until the stop is completed. They go by themselves in the order you tapped them, the same way photos do, and are
    recorded at the time you tapped them, not when they arrive, so arrival times, the chemical record and the
    weather are right. A form's photos go first, then the form, then Completed. The day's stops are kept on the phone
    as well: opening Today with no signal shows them as they were last loaded, with **No signal: your stops as they
    were at 7:42 AM** and **Try again now**. Each of today's stops keeps its chemicals step and unfinished forms on the
    phone once a day while there's a signal, so they open without one. Only the person who tapped something sends it:
    on a truck tablet, the next person's sign-in doesn't send the last person's. If the office finished a stop before
    yours arrived, the stop says **Not sent: Completed. This work order is already completed**, with **Try again** and
    **Remove**; tell the office what you did there. **On my way** still needs a signal, because it tells the customer
    straight away. When the office has
  switched it on (Resources → Automations → **On my way (Crewdesk)**, switched off until you turn it on), each of
  today's stops also has **🚚 On my way**: tap it as you set off, confirm, and the customer is told you're on the
  way with the ready-made text (or email); a box says who was told (or that they prefer a call, with the number). Completing a chemical
  work order asks what was applied; each product there has a **📄 Label** link when its label is on file.
- **Product labels** (the **📄 Product labels** button on the Spray Mix tab): every product's label, to search and
  open before mixing or applying. See [Product Labels](#product-labels).
- **Text messages** (the 💬 by the bell, for the people picked to answer texts and Customers & billing managers):
  every conversation on the company's number, newest first, with unread ones marked. Tap one to read it and answer
  from the phone; **Mark unread** and **Mark done** are at the top. A notification for an incoming text opens its
  conversation. Pictures customers send show in the conversation, the 📷 button texts one back (take a photo or
  choose one), **Make it mine** takes the conversation so only you are told about its texts, and **Mine** in the
  list shows yours. On a landscape tablet the conversation opens beside the list (**Mark unread** closes it).
- **Emails** (the ✉️ beside the 💬, for Customers & billing managers once receiving emails is set up): the Emails
  inbox from the website, a conversation per customer, newest first, with **All**, **Unread** and **Needs a
  customer** (with how many) and a search. Tap one to read it (that marks it read); a long email shows its start
  with **Show all**. **Reply** under an email the customer wrote sends your answer from Crewdesk, the same as on the
  website. For emails from an address Crewdesk doesn't know, the conversation says **No customer is picked for these
  emails yet**: type a name or email in the box, tap the customer, and **File them**. They go on that customer's
  timeline, and later emails from the address go to them too. Attachments, the Trash and new emails are on the
  website. On a landscape tablet the conversation opens beside the list.
- **Office** (a tab on a tablet's side menu, for Customers & billing managers): opens Crewdesk's website in the
  browser (Safari on an iPad), which does everything the office does on a tablet. Sign in there once; the browser
  keeps you signed in. On a phone it's **More → 🖥️ Open Crewdesk in the browser**.
- **To-dos** (More → Tasks): yours for the next week with the category and repeat, the customer, the address (tap
  it for directions), gate code and notes; **Start work** / **Stop work** (time tracking), **Done**, **Add photo**
  and **Note for office** (a note for the dispatcher). **Quick add** makes one for yourself for today or tomorrow.
