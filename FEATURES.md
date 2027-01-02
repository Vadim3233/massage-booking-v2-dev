# VadMassage booking app: feature catalogue

Last updated: 27 December 2026 (The client pages in blue, light and dark; the health question before the way to pay).

This is a plain-English list of everything the app does today, grouped by area. Each entry says what the feature does, why it was built, where it was built (the pull request, or "PR", and any database change, called a "migration"), and what would need to become a **setting** if the same feature were offered to other therapists in a general app.

## How to use this from another project

Vadim is building a separate, general app for therapists. This file is the menu of features that can be carried over.

1. **Pick features by name.** In the other project, tell Claude something like: "Read FEATURES.md in the massage-booking-v2-dev repository and build *Confirm now, pay later* and *Edit hours* for my therapist app." The entry names below are meant to be quoted like that.
2. **Read the "For a general app" line first.** It lists what is specific to Vadim's business (his name, London, his prices, his rules) and should become an option each therapist sets, rather than being copied as it is.
3. **Go deeper when building.** Each entry points to its PR number(s) and migration file(s) in this repository. Many also name an ADR number: that is the matching entry in `docs/DECISIONS.md`, which has the full reasoning, the edge cases and what was found in review.
4. **Read LESSONS.md too.** It lists the bugs found in this app and the rule that avoids each one, grouped by area. Read the matching area before building a feature in the new app.
5. **Copy the idea, not the wording.** Client-facing text here is in Vadim's voice ("Warm wishes, Vadim"). A general app should let each therapist write their own.

Where the files are in this repository: screens in `src/client` (clients) and `src/admin` (Vadim's side), database changes in `supabase/migrations`, background jobs and the AI connector in `api` and `server`.

**Keeping this file current (standing rule):** whenever a feature ships, its entry here is added or updated in the same PR.

## What is specific to Vadim's business (at a glance)

These are the things that are written for Vadim today. In a general therapist app each should be a setting, with Vadim's choice as one example.

| Today, for Vadim | Make it a setting for |
| --- | --- |
| Mobile therapist: he travels to the client's home or hotel, with travel time between visits | Visit type: mobile only, own premises (clinic) only, or both |
| London areas with travel fees, the London congestion charge, UK postcodes | Service areas (or none), travel fee and extra charges per area, the postcode format of the country |
| British pounds, UK bank transfer (sort code and account number), UK tax year (6 April) | Currency, payment methods and their details, the tax year start |
| Bank transfer and cash only, no card payments | Which payment methods are offered (a card provider could be added) |
| Cash only once a client has had a paid visit, or is marked Trusted | Which payment methods a new client may use (cash for everyone, or after a first paid visit) |
| Session lengths of 60, 90 and 120 minutes, with his prices | Treatments, lengths and prices (already editable in the app) |
| 60 minutes of travel allowed around each visit | Travel buffer (or none for a clinic) |
| Free changes up to 24 hours before, and for 1 hour after booking; full price as late fee | Cancellation window, grace period and the late fee amount or percentage (most are already settings) |
| New client: 1 booking at a time; returning: 5; 40 days ahead; 2 hours' notice | Booking limits (already settings) |
| London time for every date and time | Time zone |
| Morning-of reminder email from 08:00 | Reminder timing (morning of, day before, hours before) |
| Receipts with his ISRM membership (Level 5 Soft Tissue Therapist, no. 9555), numbered VAD-YYYY-NNNN, no VAT | Professional body and membership number, receipt prefix, VAT on or off |
| "Warm wishes, Vadim" on every client message, and Vadim's photo and words on the booking page | Therapist name, sign-off, photo, welcome text, brand colours |
| One therapist, one diary | One or several therapists (not built here) |
| Telegram for his own alerts and as an option for clients | Which alert channels are offered (Telegram, email, WhatsApp, SMS) |

---

## 1. Client booking

### Online booking flow
- **What it does:** A client books from a phone in a few steps: choose the area, the treatment, how many people and how long, a day and time, their details and address, then how to pay. The price follows their choices on the screen and is worked out by the database, never by the phone. The treatment step shows no prices (just the treatments, so the client picks what would help); prices start on the people and length step. Back on the phone returns through the steps without losing anything typed.
- **Why:** The core of the business: clients book themselves without messaging Vadim.
- **Built in:** the foundation work before numbered PRs (migrations `20260923…` to `20260930…`: catalogue, scheduling, bookings and holds, quotes and finalising), then PR #8 and the design overhaul PR #11 (ADR-014, ADR-017, ADR-032).
- **For a general app:** the steps (area first suits a mobile therapist; a clinic would skip it), treatments, lengths and extras.

### A time is held while the client finishes
- **What it does:** Once a client picks a time it is held for them for a few minutes while they type their details, so nobody else can take it. Looking at other days never lets go of it.
- **Why:** Two people must never book the same time.
- **Built in:** foundation migrations `20260924104500_create_booking_hold_rpc.sql`, `20260928180000_booking_hold_extension.sql`; PR #92 (`20261120100000_own_hold_never_blocks.sql`) made sure a client's own held time never blocks them.
- **Only while they are on the page (30 Nov 2026, ADR-120):** closing the page, reloading it or going to another site lets the hold go at once (a keepalive request as the page closes; if it is lost, the hold still ends after its 20 minutes). The time and step are kept: a client who comes back (reload, back button) quietly gets the same time held again if it is free, or reads "Sorry, the time you chose was taken while you were away" with their details kept.
- **The Admin always comes first (30 Nov 2026, ADR-120):** a held time never stops the Admin (New booking, Move, Edit booking, a past appointment). It shows as a note, not a clash, and nothing is "paused" any more. Saving lets go of any hold the change overlaps, so that client is told at Reserve that the time was taken; they are never double booked. A hold it only makes "unusual" (too close for travel) is kept and refused at Reserve the same way. Migration `20261231100000_admin_over_holds.sql`. Special-price offers still count holds.
- **For a general app:** how long a hold lasts; whether staff bookings override client holds (here always yes).

### How times are offered (Chain and Flexible days)
- **What it does:** Times are worked out from working hours, existing bookings, blocked time and the travel time around each visit. A **Chain** day offers the time just before the first booking and just after the last, so the day stays one tidy run. When there is a gap between two bookings (for example after a cancellation or a move), a Chain day also offers it, for every length that fits with travel on both sides, at the times snug against a neighbour: straight after the travel from the booking before, or ending straight before the travel to the booking after. Times in the middle of a gap are not offered, so what is left stays in one piece. A **Flexible** day offers every half hour that leaves room for travel. An empty day can offer only a set first appointment ("At a set time") or any time in the hours.
- **Why:** A mobile therapist loses money on gaps; Chain keeps the day compact.
- **Built in:** foundation (`20260924071000_booking_availability_rpc.sql`, `20260928190000_owner_aware_availability.sql`, `20260930120000_weekday_start_1430.sql`), PR #29 (`20261031100000_schedule_mode.sql`, ADR-046); Chain-day gaps PR #172 (`20270103100000_chain_day_gaps.sql`, ADR-122, 11 Dec 2026). See `docs/HOW_TIMES_ARE_OFFERED.md`.
- **For a general app:** Chain or Flexible per day, the travel buffer, the half-hour step, whether Chain days offer gaps (here always, snug to a neighbour).

### First appointment released the day before
- **What it does:** A day that offers only a set first appointment can open up to any time in the hours if nobody has booked it by a chosen time the day before (for example 17:00).
- **Why:** Keeps the preferred start while not wasting a day nobody booked.
- **Built in:** PR #28, `20261030100000_anchor_release.sql` (ADR-045).
- **For a general app:** release time, or never.

### How many people (couples and groups)
- **What it does:** The booking asks "How many people?" first, then each person's length. One plain sentence says who, how long and the price (for example "2 people · 60 min each · £180"). Each person is a separate session, so two 60-minute sessions are never treated as one 120-minute one.
- **Why:** Couples book together, and the old app got the times and prices wrong.
- **Built in:** PR #68, PR #69 (Admin card), PR #70 (emails, `20261110100000_people_sentence_emails.sql`) (ADR-014, ADR-072 to 074). PR #92 makes the people step always ask again.
- **For a general app:** maximum people per visit; whether extra people are allowed at all.

### Extras
- **What it does:** Optional add-ons chosen during booking, priced on top, shown on the booking card.
- **Why:** Upsells such as longer focus or products.
- **Built in:** foundation (`20260923183500_payments_preferences_enhancements.sql`), editable in PR #8 (ADR-026); shown on calendar cards in PR #75.
- **For a general app:** the list of extras and their prices (already editable).

### Session preferences
- **What it does:** Optional notes on pressure, focus areas and similar, tucked behind one optional section on the review screen.
- **Why:** Lets Vadim prepare, without making the booking longer for clients who don't care.
- **Built in:** foundation (`20260928123500_refine_session_preferences.sql`), PR #11.
- **For a general app:** which preference questions to ask.

### Book as a guest, or sign in
- **What it does:** "Continue as guest" is the quick way on. Signing in and creating an account are plain buttons beside it and at the top of every booking page. A guest can change their mind and sign in before paying without losing their choices.
- **Why:** Many clients won't make an account; returning clients want their details remembered.
- **Built in:** foundation (`20260928151000_guest_checkout_identity.sql`, `20260927110000_activate_client_account.sql`), PR #20, PR #22 (ADR-038, ADR-040).
- **For a general app:** whether guests are allowed.

### Sign-up with a 6-digit code
- **What it does:** A new account is confirmed by typing a 6-digit code from an email, on the same page, instead of leaving to click a link.
- **Why:** Clients got lost leaving the booking to click an email link.
- **Built in:** PR #94 (no migration). See `docs/EMAIL_CODE_SIGNUP.md`.
- **For a general app:** nothing specific.

### Returning clients: details and address filled in
- **What it does:** A signed-in client's usual address is already chosen, and their name and phone are locked until they press "Edit my details". A regular is offered their usual booking. An account with nothing saved yet has open boxes, and if something is missing the page names the box (PR #185).
- **Why:** Fewer taps for loyal clients, and no accidental changes.
- **Built in:** PR #23, PR #25, PR #11 (ADR-041, ADR-042).
- **For a general app:** nothing specific.

### One address box, and a required postcode
- **What it does:** The address is one box that a whole address can be pasted into, with entry instructions and a label (for example "Home" or "Hotel") as small extra boxes. A separate Postcode box is required.
- **Why:** Four boxes were fiddly; the postcode decides the area and its fees.
- **Built in:** PR #54 (`20261104100000_single_address.sql`, ADR-059), PR #88 (postcode box, no migration), PR #77 (label hint "Home or Hotel").
- **For a general app:** address format of the country; a clinic needs no client address.

### Postcode check against areas
- **What it does:** Each area can list the postcodes it covers. A postcode in another area asks the client to choose that area (so the fees are right). A postcode in no area still books, but marks it for Vadim to confirm and tells the client not to pay yet.
- **Why:** Clients chose a cheap area and typed an address elsewhere.
- **Built in:** PR #87, `20261118100000_area_postcodes.sql` (ADR-082).
- **For a general app:** postcode format, and whether out-of-area is a request or a refusal (Vadim chose request).

### Minimum booking length per area
- **What it does:** An area can require a minimum total time at the address (for example 90 minutes for a far area). Shorter lengths are greyed out for clients. Couples' times add up. A per-client switch "No minimum booking" exempts a client. The Admin is never blocked, only shown a note.
- **Why:** Far trips are not worth a short session.
- **Built in:** PR #101, `20261124100000_area_minimum_booking.sql`.
- **For a general app:** minimum per area (already a setting); the offered values (90/120/180).

### Faded "wanted" times and "let me know" (replaces the old waitlist)
- **What it does:** Times that are not available are shown faded within working hours (plus up to 2 evening hours). Tapping one says "<time> on <day> isn't available, but in case anything changes, I can let you know", with one button. Vadim sees these in Waitlist and Visitors, and a cancellation alert names who wanted that time. Nothing is ever booked or messaged automatically.
- **Why:** The old five-field waitlist only appeared when a whole day was full, so almost nobody used it.
- **Built in:** first waitlist in PR #8 (`20261018100000_waitlist.sql`, ADR-028); replaced in PR #105 (`20261130100000_visitors_and_wanted_times.sql`, ADR-095).
- **For a general app:** how many evening hours to show faded (already a setting, 0 to 2), the wording.

### Booking several sessions, paying one at a time
- **What it does:** A returning client can book several sessions ahead but pays only for the next one. A later session's payment step says "Nothing to pay yet". It is confirmed by itself (a switch in Booking rules), and after the earlier session the client is sent the amount and bank details for the next. "Book another session" appears after booking and in Your bookings.
- **Why:** A client asked whether she had to pay for all her sessions at once.
- **Built in:** PR #111, `20261202100000_pay_one_session_at_a_time.sql` (ADR-097).
- **For a general app:** pay for each session separately, or all up front; automatic confirmation on or off.

### Links that open the booking part-way
- **What it does:** Links such as `/?area=chelsea&treatment=massage&minutes=60` open the booking with those choices made. More › Your booking link gives Vadim his own link to share.
- **Why:** Vadim sends clients straight to the right place from WhatsApp or social media.
- **Built in:** PR #11 (deep links, ADR-032).
- **For a general app:** the therapist's own link.

### Welcome text and "Choose your area" arrow
- **What it does:** The first booking screen shows Vadim's photo (cut out, on light blue), a gold "By Vadim" signature, a one-line rating strip that opens, three short points with a small picture each ("I come to you", "No drive home", "Strong or gentle"; Vadim's own words, and he can still replace them with his own text under More, Welcome message), a gift card row, and a blue "Choose your area" button at the bottom of a phone that scrolls down to the areas and goes away once they are in view. An area inside the congestion zone carries a small yellow tag with the extra. An about text he edits himself sits below.
- **Why:** A warm, personal first impression; on phones the areas were hidden below the welcome.
- **Built in:** PR #8 (`20261021100000_welcome_content.sql`), design refresh PR #106, arrow PR #112, welcome wording PR #141, gold signature PR #142, three points and the gift card row PR #182 (no migration).
- **For a general app:** photo, welcome text and about text (already editable), brand colours.

### "WhatsApp me" button
- **What it does:** A green "WhatsApp me" button at the bottom of the booking page (every step, under "A question, or something came up?"), at the bottom of the FAQ, and on each client's appointment page; the "Outside my usual route?" line under the areas becomes a WhatsApp me link (message starts "I live outside your usual areas… my postcode is"), and the client FAQ gets "How do I contact you?". It opens WhatsApp with a message already started; on an appointment page the message names the day, time and booking reference. Vadim types his number and switches it on or off in More › WhatsApp button; while it is off, or no number is saved, nothing shows and the old "Contact Vadim" link stays.
- **Why:** Clients should be able to reach Vadim quickly if something comes up (running late, a question before booking, parking), the way most UK clients already message small businesses.
- **Built in:** PR (this one), migration `20261223100000_whatsapp_button.sql`.
- **For a general app:** the number, the on/off switch and the starting messages; other businesses may want a phone or SMS button instead.

### Where the emails come from
- **What it does:** Booking pages say which address emails come from and to look in spam if one doesn't arrive.
- **Why:** Clients missed confirmation emails.
- **Built in:** PR #48.
- **For a general app:** the sending address.

### One-tap health check
- **What it does:** On the last page, right above the Reserve button: "Anything I should know? Tap only if one applies. If not, just book." Seven buttons (Pregnant, Heart or blood pressure, Blood clots or thinners, Injury surgery or implant, Skin infection or rash, Something else, Someone is under 18), each with one short follow-up and no typing. Nothing tapped means none apply. Green answers book as usual with a note for Vadim. Orange ones become a request: the time is kept and the client pays only after Vadim presses "Fine to go ahead". Red ones are not booked: the page says why and offers a later date. For several people the client taps who it is about: the person booking is shown by their own name, the others as Guest 2, Guest 3 or the names typed. Regulars see only "Anything changed since last time?" with No already chosen. Under 16, a parent or guardian ticks that they agree and will stay in the room; at 16 or 17, that an adult will be there. A booking Vadim or an AI app made asks when the client opens it.
- **Vadim's side:** a green or amber box on the booking (what was tapped, by whom, when), "Health note to check" on the card and in To check, a private note with his yes, all in the booking's History without naming anything.
- **Privacy:** every answer is a locked record (exact wording version, who, when) that can be added to but never changed, read only by the Admin and by the client signed in to their own account. Alerts, emails, Telegram, Google Calendar and family messages never name a condition. Cleared out 7 years after the last visit (26 for a child).
- **Why:** Vadim wanted to know what matters for a safe massage without a form or a signature. Fresha, Booksy, Acuity and others send long intake forms.
- **Built in:** PR (this one), `20270106100000_health_check.sql` (ADR-126).
- **For a general app:** the questions, the words and the colour of each answer (all held as data in `health_check_versions`), whether orange answers wait for a yes, ages and the adult rule, how long answers are kept, the trust line under the question.

---

## 2. Client account and self-service

### Your bookings (/account)
- **What it does:** A client sees their bookings and can cancel or move them without messaging Vadim. Inside the free-change window they must tick that they understand the exact late fee first. Each booking has one line saying where its money stands ("£90.00 · Paid", "Refund of £90.00 on its way", "Late fee of £90.00 due").
- **Why:** Routine changes shouldn't need a message, and the fee rule is applied the same way every time.
- **Built in:** PR #8 (`20261012100000_client_self_service.sql`, ADR-022), PR #44 (money line, ADR-052), PR #45 (cancelled date, ADR-053).
- **For a general app:** cancellation rules (already settings).

### Change who's coming, treatment or length (clients)
- **What it does:** From their booking page (signed in or from the email link) a client can add or remove a person, change a treatment, a name or a length, and choose a time that suits the new length. Only the usual chain-mode times are offered, worked out as if their own booking weren't there, and the current time stays chosen if it still fits. The new price and what it means for their money show before they save. They can't go below the area minimum, or change once the appointment has started. Vadim gets an alert for every change.
- **Why:** A couple where one person can't come shouldn't need a message to Vadim.
- **Built in:** this PR (`20261204100000_edit_booking_services.sql`, `src/client/account/ChangePanel.jsx`).
- **For a general app:** the free-cancellation window (already a setting).

### Open a booking from the email, with no sign-in
- **What it does:** The "See or change your booking" link in every email carries a private code that opens that one booking on any phone, for cancelling or moving it, without signing in.
- **Why:** Guests and clients Vadim added himself have no login.
- **Built in:** PR #18, `20261026100000_booking_access_link.sql` (ADR-037).
- **For a general app:** nothing specific.

### Add to calendar
- **What it does:** A confirmed appointment can be added to the client's own phone calendar.
- **Why:** Fewer missed appointments.
- **Built in:** PR #11.
- **For a general app:** nothing specific.

### Forgotten password page
- **What it does:** The reset link opens its own page to choose a new password, and offers to send a new link if the old one ran out.
- **Why:** The reset link used to land on the booking page, which confused people.
- **Built in:** PR #42 (ADR-051).
- **For a general app:** nothing specific.

### Receipts on the booking page
- **What it does:** A client downloads their PDF receipt from their booking page (see Receipts below).
- **Built in:** PR #85.

### Client FAQ (/faq)
- **What it does:** A page of plain answers for clients (booking, paying, changing, receipts). Numbers such as the cancellation window are read live from the settings, so they never go out of date. Linked from the welcome, the payment step and the account page.
- **Why:** Vadim wanted "everything possible explained".
- **Built in:** PR #109 (no migration, ADR-096). Content in `src/client/faq/faqContent.js`.
- **For a general app:** each therapist's own policy answers (refunds, missed appointments, what to prepare at home).

---

## 3. Payments and money

### Bank transfer or cash, chosen at the top of the payment step
- **What it does:** The payment step asks "How would you like to pay?" with two tiles. Bank transfer shows the bank details and a reference, and the client presses "I've made the bank transfer". Cash means paying at the appointment. A transfer is never marked paid just because the client says so; Vadim checks and confirms.
- **Moves on by itself:** after "None of these" the page glides slowly to this question, and after the choice to the Reserve button (ADR-136).
- **Why:** Vadim takes no card payments; a client missed the cash option when it was a small link.
- **Built in:** foundation and PR #8 (`20260929100000_provisional_payment_reservations.sql`, `20261007120000_admin_payment_review.sql`, `20261010100000_pending_until_admin_decides.sql`, ADR-005, ADR-015, ADR-019), PR #43, PR #96 (no migration).
- **For a general app:** payment methods offered, bank details format, whether cash needs approval.

### The session day is the bank transfer reference ("Sat 12 Dec")
- **What it does:** Wherever a client is asked to pay by bank transfer (payment step, confirmation, Your bookings, emails, Telegram, the Share booking message, WhatsApp reminders, the Wise line, the AI connector) the reference is the day of the session, e.g. "Sat 12 Dec", with a line saying it tells Vadim which session the money is for. Each session of a several-session booking has its own day. A reminder for several sessions asks for "12 Dec + 19 Dec", or "28 Nov to 26 Dec" for three or more. Extra time is paid with the same day. If the booking moves, the reference moves with it. Your bookings shows a "To pay" box (amount, bank details, the day) while a transfer is due. In client emails the old closing "Reference: VDM-..." line now reads "Booking reference: ...", so there is only one payment reference. The long booking reference (VDM-...) stays on receipts and for questions; gift vouchers keep GIFT-....
- **Why:** Clients never typed the long reference, so Vadim could not tell which session a payment was for. A short day is easy to type and fits the 18 characters UK banks allow.
- **Built in:** PR #170, `20270101100000_session_day_payment_reference.sql` (ADR-121). The same PR shows a later session of a several-session booking as "Payment awaited" in the Agenda, like any unpaid booking (it used to say "Paid after earlier session").
- **For a general app:** the reference style (session day, client name, booking code) as a setting.

### Pay with Wise (a button under the bank details)
- **What it does:** Vadim pastes his Wise payment link in More › Bank transfer details. Wherever clients see the bank details (payment step, booking confirmation, gift voucher payment, an extra still to pay on their booking page) a green "Have Wise? Pay with Wise" button with Wise's logo opens it, and a line says what to send and with which reference (Wise's link cannot carry them). It is still a bank transfer: "I've made the bank transfer", To check and Mark paid work as before, and receipts and Income say Bank transfer. Only a wise.com/pay/ link can be saved (checked in the app and the database). Empty box = no button.
- **Why:** Vadim's bank account is Wise; clients who use Wise can pay him in a couple of taps without typing bank details. On a personal Wise account the link is Wise-to-Wise (payers without Wise only see bank details), so it is a shortcut, not a card option. Card / Apple Pay would need a Wise Business account.
- **In messages too:** the WhatsApp payment reminders (single and "Remind about all"), the Share booking message (the standard wording shows the bank details and the Wise line while a transfer is due; custom wording via {bank details}) and every client email or Telegram message that gives the bank details (confirmed pay later, out-of-area confirmed, next session to pay, a change that cost more, extra time, gift voucher payment) add "Have Wise? Pay here: <link>" and "(please add the reference above)" under the bank details. The emails and Telegram get it as they are sent (server/notifications.js `withWise`), so no SQL changed (ADR-115).
- **Built in:** PR #162, `20261227100000_wise_pay_link.sql` (adds `p_wise_link` to `admin_save_bank_details`; the link is stored as `wise_link` inside the `bank_details` setting), ADR-113; messages in PR (this one), no SQL, ADR-115.
- **For a general app:** any "pay me" link (Wise, Revolut, PayPal.me, Monzo) shown beside the bank details, with the provider's own button colours and a host check.

### New clients pay by bank transfer; cash from their second visit
- **What it does:** A client who has not yet had a paid visit sees only Bank transfer at the payment step, with the line "For your first visit, please pay by bank transfer to secure your booking. I'll confirm it as soon as the money arrives. Cash is welcome from your second visit." The database refuses their switch to cash too (in the app, through an offer or through their AI assistant, which is told to offer the transfer). Returning clients see both, as before. On a client's page, "Paying" says whether they are new or returning, and "Trusted, allow cash" lets a new client pay cash (say, a friend of a regular). When Vadim presses "Confirm, pay later" or "Approve" (cash) on a client's first booking, the confirmation says nothing has been paid yet and the button reads "Confirm anyway". It never stops him, and he can still book or change anyone to cash himself.
- **Why:** As new clients start to come from Google, cash from a stranger means travelling to their home with nothing paid, and a late fee that can't be collected if they don't open the door.
- **Built in:** PR (this one), `20261209100000_new_clients_pay_by_transfer.sql`.
- **For a general app:** whether new clients may pay cash (on or off), what counts as returning (a paid visit whose time has passed, whether or not it was marked Completed), the Trusted switch, and the wording of the first-visit line.


### Regular clients count as returning without pressing Complete
- **What it does:** A client counts as returning (allowed up to 5 upcoming bookings instead of 1, and cash at the payment step) as soon as they have had one paid visit whose time has passed. Vadim no longer has to press "Mark completed" for that to happen; a completed visit still counts too.
- **Why:** Vadim rarely presses Complete, so every past visit stayed "confirmed" and the app treated even regulars as new. Jeannie, a regular with one session already booked, could not book two more Sundays: the last step said her first appointment was already reserved. Cash was hidden from regulars for the same reason.
- **PR / migration:** PR #129, migration `20261212100000_paid_visit_counts_without_complete.sql` (one shared check, `client_has_paid_visit`, now also used by booking).
- **For a general app:** what makes a client "returning" (a paid visit in the past, not a manual Complete step).
### Bookings wait for Vadim, never for a timer
- **What it does:** A booking waiting for payment keeps its time until Vadim confirms it or removes it. Nothing is cancelled automatically.
- **Why:** The business runs on loyalty; a client paying late must not lose their time.
- **Built in:** PR #8, `20261010100000_pending_until_admin_decides.sql` (ADR-019).
- **For a general app:** automatic expiry on or off (Vadim: off).

### Confirm now, pay later
- **What it does:** A bank-transfer booking can be confirmed while the money is still to come. Cards show two pills, one for the booking and one for the payment, and "Mark paid" is pressed later. The client gets an email (and Telegram if on).
- **Why:** Some clients book and pay later; there was no way to say "the appointment is on, the money is still to come".
- **Built in:** PR #83, `20261116100000_confirm_pay_later.sql` (ADR-081).
- **For a general app:** nothing specific.

### "Not yet": put off a payment you can't check yet
- **What it does:** A payment waiting for Vadim has a "Not yet" button that hides it until a chosen time (in 3 hours, tomorrow 09:00, or the day before the appointment). Nothing changes for the client.
- **Why:** Keeps the To check list clear when the bank hasn't shown the money yet.
- **Built in:** PR #35 (ADR-048).
- **For a general app:** the reminder choices.

### Change how a confirmed booking is paid
- **What it does:** "Change to cash" or "Change to bank transfer" on a confirmed booking. A paid booking stays paid, the receipt is corrected, and the client is not notified.
- **Why:** Clients pick the wrong method or pay at the door.
- **Built in:** PR #110, `20261201100000_switch_payment_method.sql`.
- **For a general app:** nothing specific.

### Payment reminders by WhatsApp
- **What it does:** Vadim can send a friendly payment reminder as WhatsApp text (or copy it). When a client owes for several sessions, one reminder lists each with date, time, length and amount. Available on the To check cards, the booking page and the client's page.
- **Why:** Clients who pay later sometimes forget; naming each session lets them check their bank.
- **Built in:** PR #79, PR #99 (no migrations).
- **The amount stands out (2026-11-24):** the total is on its own line in bold with a money sign ("💷 *Total to pay: £495.00*"; one session: "💷 *To pay: £90.00*"). See "Amounts to pay stand out" in section 4.
- **For a general app:** the reminder wording.

### Late fees and refunds
- **What it does:** Cancelling or moving more than 24 hours ahead, or within an hour of booking, is free. Inside 24 hours it is still allowed, but the full price is recorded as a late fee due, which Vadim can lower or waive. A no-show records the full price unless he chooses less. Before cancelling, a box says exactly what happens to the money ("you keep £45.00, refund £45.00"). A refund is recorded from the card once sent, keeping its amount and date. Money moves outside the app.
- **Why:** Clear, consistent rules, while loyal clients can be treated kindly.
- **Built in:** PR #8 (`20261011100000_booking_lifecycle.sql`, `20261009110000_keep_paid_at_on_refund.sql`, ADR-021), PR #57 (ADR-062), PR #65 (`20261108100000_money_groundwork.sql`, ADR-070), PR #50 (wording).
- **For a general app:** free window (hours), grace after booking, late fee as full price or a percentage, no-show fee.

### Cash received from the card
- **What it does:** A cash booking can be marked "Cash received" straight from its calendar card.
- **Why:** Fewer taps after a session.
- **Built in:** PR #65, `20261108100000_money_groundwork.sql` (ADR-070).

### Unpaid bookings show in To check from the moment they're confirmed
- **What it does:** To check also lists confirmed bookings whose transfer or cash hasn't been recorded. Since 2026-11-23 a confirmed bank-transfer booking not paid yet shows straight away, in a calm grey section at the bottom, "Coming up · not paid yet" (the next 8 weeks, so a weekly repeat series does not fill the list; soonest first, "Confirmed · not paid yet · in 6 days", Received and View, no Not yet, no reminder). These never count in the To check badge or the "need you" total; the summary line ends "· 3 coming up £430.00". When the session ends the booking moves up to Needs you as before. If the client presses "I've paid" before the session, it needs Vadim at once ("Client says paid, check your bank"), with Received on the Agenda card too. An extra still owed on a paid booking shows under Coming up too. Cash is left out until the session is over (it is paid on the day). A client who owes for a past session and has an unpaid one coming has two cards: gold for what is owed now, grey for what is coming.
- **Why:** Pay-later bookings used to vanish from view once confirmed, and Vadim wanted to see what is still to be paid as soon as he confirms, without being nagged about it before the session.
- **Built in:** PR #97, `20261121100000_overdue_payments_to_check.sql`; coming up: `20261228100000_to_check_coming_up.sql` (ADR-114).
- **For a general app:** Fresha and Square show unpaid appointments only in reports or a filtered calendar; here the coming ones sit in the same To check list, quietly, and turn into a task only when the money is actually late.

### Receipts (PDF, for insurance claims)
- **What it does:** A receipt is made automatically when a booking is marked paid, numbered without gaps (VAD-2026-0001…). It is an A4 PDF with the practitioner's credentials, one line per treatment, extra, travel and congestion charge, how and when it was paid. Business details are set in More › Receipt details. A refunded or cancelled booking keeps its receipt, stamped REFUNDED or VOID. Vadim can correct the words but never the amounts. It can be emailed, sent on WhatsApp or downloaded by the client.
- **Why:** Clients asked for receipts, then needed more detail for insurance claims.
- **Built in:** PR #13 (`20261023100000_booking_receipts.sql`, ADR-034), PR #85 (`20261117100000_receipt_pdf.sql`).
- **For a general app:** professional body, membership number and title; receipt number prefix; VAT registration; business address.

### Income
- **What it does:** More › Income shows money received by week, month, year or UK tax year, with a CSV download. Under the big "Paid so far" figure, a short statement like a bank's splits the period into **Paid** (in the bank or cash in hand), **Overdue** (sessions done, or late fees, not paid yet), **Upcoming** (booked, not paid yet) and **Expected** (what it all adds up to if everyone pays); it only appears when something is overdue or upcoming. The month is a calendar in the same three colours: green shaded by income for paid, rose red with the amount for overdue, dashed green for upcoming; a day with some money paid and some not shows the paid amount with the rest under it ("+£125") and a dot. A list of all overdue payments opens each booking. "Your hour" shows what each working hour earned, counting travel time, by area and by month.
- **Why:** Vadim wanted to see what he earns, and what his time is really worth once travel is counted.
- **Built in:** PR #66 (`20261109100000_income.sql`, ADR-071), PR #104 (`20261129100000_income_calendar_hourly.sql`, ADR-094), Paid / Overdue / Upcoming statement and overdue days on the calendar (PR #137, 15 Nov 2026), with `20261218100000_income_owed_gaps.sql` so extra still to pay after an edit, a gift voucher booking part paid, and a late fee on an early cancellation each land in the right bucket. Paid days now also show their unpaid part (19 Nov 2026, no SQL).
- **For a general app:** tax year start, currency; travel counting only for mobile therapists.

### No travel fee for a chosen client
- **What it does:** A switch on a client's page (Prices section) removes the travel fee from their new bookings. The congestion charge still applies. Since 21 Nov 2026 it also reaches bookings already made: while the switch is on, the client's page lists their upcoming bookings that still have a travel fee (all ticked) with "Remove the travel fee", and any booking still to happen has a "Remove travel fee" button. The money follows the Edit booking rules: not paid yet, the client pays less; paid, the difference becomes "Refund due" until Record refund sent (anything still owed is reduced first); a transfer the client says they sent but Vadim has not checked counts as not paid yet (they pay less; if the full amount arrives he sends the difference back); a receipt already made is corrected. The client gets an email (and Telegram) with the new price unless Vadim unticks it, and the booking's History shows "Travel fee removed". Refused once the appointment has started, or when a gift voucher paid for the travel.
- **Why:** Vadim wanted to treat certain regulars kindly. A client (Fash) booked before he switched it on, and the booking kept its £20 travel fee.
- **Built in:** PR #91, `20261122100000_no_travel_fee.sql`; existing bookings: PR (21 Nov 2026), `20261225100000_remove_travel_fee.sql` and `20261226100000_travel_fee_said_sent.sql`.
- **For a general app:** nothing specific (only relevant with travel fees). Competitors (Fresha, Booksy) only allow a manual price edit per appointment; tying it to the client switch is the improvement.

---

## 4. Messages and notifications

### Alerts to Vadim (in the app, Telegram and email)
- **What it does:** New online bookings, "I've paid", cash requests, cancellations and moves by clients reach Vadim in the app, on Telegram and by email, each with a link to the exact booking. His own actions never alert him. Failed sends are retried. An alert stops being new once opened, or once the booking is dealt with. Since 2026-11-16 the Alerts page shows each alert as two short lines (what happened in bold, e.g. "Transfer made"; then who, which day and the amount, with an icon for cash, bank, gift voucher or booking); tapping opens the full message and an Open button. The short wording is read from the alert's title in the app (`src/admin/alertSummary.js`), so an alert it does not know keeps its own title.
- **Why:** He must know at once when a client does something.
- **Built in:** PR #8, `20261013100000_notifications.sql` (ADR-023), PR #34, PR #139 (compact two-line alerts, no SQL). Setup in `docs/NOTIFICATIONS_SETUP.md`.
- **For a general app:** which channels, the therapist's own Telegram or email.

### New booking card, and alerts ranked red, orange and green
- **What it does:** A new online booking shows as a card at the top of every calendar view (Day, 3 days or Week, Month, Agenda) with who, when, where and the price, until Vadim opens it or taps "Seen it"; one that needs his yes stays until he decides. The booking also has a "New" tag in the lists. Alerts are ranked: red "Needs you" (requests waiting for a yes, transfers to check, cash requests, refunds to send) stays at the top until done; orange is what a client did that he has not seen; green is history. The red number on Alerts counts only red and orange. Alerts opens on "New", and "Clear all" clears everything that only needed to be seen.
- **Why:** In his own live test Vadim could not see that a booking had come in: it was one line among 79 alerts, most about bookings long dealt with.
- **How:** red is worked out from the booking or voucher itself, never from whether an alert was opened, so it cannot be cleared by mistake and goes by itself once done. Dealing with a booking anywhere marks its alerts read. "Seen" is kept in the database, so it is the same on every device.
- **Built in:** `20270107100000_new_booking_card.sql` (ADR-127). Screens: `src/admin/NewBookings.jsx`, `useNewBookings.js`, `newBooking.js`, `alertRank.js`, `Alerts.jsx`.
- **For a general app:** what counts as red for each business, and whether a new booking shows to everyone in a team or only to the therapist booked.

### Alerts as a record, and every booking's History
- **What it does:** The Alerts page is now the record of everything that happened to bookings, clients and gift vouchers, newest first: what, when, and who did it (a Client / You / Automatic / Buyer label; "Client · via AI" for a booking made through their AI assistant). Things a client did keep an orange ring until read; what Vadim did and what the app did by itself (reminders, receipts, next repeat booking) show too, quieter. Changes show old → new on the line (a move's old and new time, a price, cash ↔ bank transfer, an address, a phone number). "late" marks a move, change or cancel inside the free-cancellation time; "not sent" marks a message to the client that failed. Several changes by the same person to the same booking within 10 minutes read as one line ("Moved · 3×"). Filters: New, Everything, Bookings, Money, Gifts, By me, plus a name search and Show older. Tapping a line shows the full message, the three things before it on the same booking and Open booking. Each booking page has a History section at the bottom with its whole story, oldest first. When Vadim moves a booking he can add an optional "why", shown in the History. A client who asked to move two or more of their last five bookings gets a note on their client page.
- **Why:** Vadim wanted to see when a booking was booked, changed or moved, and by whom, instead of alerts that only cover what clients did.
- **How:** nothing new had to be recorded for most of it: every action already wrote an event with who did it (`event_outbox` + `command_requests`) since the first booking (18 Oct 2026), and this reads them back. New from now on: changes to a client's name, email or phone, and notes added. Deleting a client (only possible with no bookings) removes their lines too.
- **Built in:** PR (this one), `20261220100000_activity_record.sql` (ADR-107). Screens: `src/admin/Alerts.jsx`, `BookingHistory.jsx`, `ActivityParts.jsx`, wording in `activityLine.js`, reading in `activityApi.js`. Before the SQL is applied the page falls back to alerts only.
- **For a general app:** which actions show, the free-cancellation time used for "late", the 10-minute merge window, and whether staff members get their own label (for a team, "You" becomes each person's name).

### Emails to clients
- **What it does:** Clients are emailed when a booking is confirmed, moved, cancelled or refunded, in both plain text and a branded version that matches the booking pages, with a button to see or change the booking. Every email says who, how long and the price in the same sentence as the screens.
- **Why:** Clear, trustworthy messages that look like the business.
- **Built in:** PR #8, PR #49 (ADR-055), PR #70 (ADR-074).
- **For a general app:** brand name, colours, sending address.

### Amounts to pay stand out in client messages
- **What it does:** Wherever a client message shows money, the amount is easy to spot. WhatsApp payment reminders put the total on its own line in bold with a 💷 ("💷 *Total to pay: £495.00*"), the Share booking message has the price in bold, client Telegram messages have the amount in bold, and client emails have it bold and bigger. An old price ("it was £150.00", "instead of £90") is left plain so the client never mistakes it for what to pay.
- **Why:** Vadim wanted clients to see at a glance how much to pay.
- **Built in:** PR (this one), ADR-116, no migrations. Shared helper `src/lib/moneyEmphasis.js`.
- **For a general app:** the currency sign, the emoji, and how big the email amount is.

### Morning reminder
- **What it does:** On the morning of a confirmed appointment (from 08:00, at least an hour before) the client gets one reminder email with the time and address.
- **Why:** Fewer missed appointments.
- **Built in:** PR #27, `20261029100000_day_of_reminders.sql` (ADR-044).
- **For a general app:** when to remind (Vadim chose the morning of the day only), the wording.

### Reminder the day before
- **What it does:** Between 17:00 and 21:00 the day before a confirmed appointment the client gets one email: time and address, "Please have 2 large towels ready", and "Feeling unwell or a new rash? Just reply and we'll move it, no fee." It waits if another email about the booking went out in the last two hours.
- **Why:** Things that change from day to day (a cold, a rash) are asked the day before, not when booking.
- **Built in:** PR (this one), `20270106100000_health_check.sql` (ADR-126). Setting `client_day_before_minutes` (1020 = 17:00).
- **For a general app:** on or off, the time, what to have ready, the "no fee when unwell" promise.

### Send reminder (WhatsApp reminder of an appointment)
- **What it does:** On a confirmed appointment that has not started, the share button on the booking has "Send reminder", and today's and tomorrow's Agenda cards have a small "Remind" beside Directions. It shows a friendly reminder written out for Vadim ("Hi Richard! Just a friendly reminder of your massage today 😊", the day and time in bold, address, treatment and length, the money, the free-cancellation time while it is still free, the "Add it to your calendar" link, "See you at 14:00!", "Warm wishes, Vadim") with WhatsApp client, Share… and Copy. The money line follows the booking: paid ("✅ Paid, thank you"), covered by a gift voucher, cash to have ready, a transfer being checked, an extra still owed, a later session paid after an earlier one ("Nothing to pay yet"), or the amount in bold with the bank details, the Wise line and the session-day reference while a transfer is due. Above the message it says what the client already got ("Emailed automatically today at 08:00", "You opened a reminder in WhatsApp today at 11:40"), counting only what was sent since the booking last moved, so a reminder is not sent twice. Opening it leaves a quiet line in the booking's History ("Reminder · WhatsApp opened", shared or copied); nothing is sent by the app itself. In History and Alerts the automatic morning email now reads "Morning reminder email".
- **Why:** Vadim wanted to remind a client on the day and had no button for it (13 Dec 2026). Booking apps (Fresha, Booksy, Setmore, Square, Timely, Acuity) send automatic email or SMS reminders; this adds the personal WhatsApp touch with payment details and the calendar link, and knows what the automatic email already did.
- **Built in:** PR (this one), `20270104100000_appointment_reminder.sql` (History line only; the reminder works without it).
- **For a general app:** the wording, which days get a quick Remind button (today and tomorrow here), whether to mention the free-cancellation time, an optional automatic day-before reminder (offered, not chosen).

### Client updates on Telegram
- **What it does:** A client can press "Get updates on Telegram" and from then on gets every booking message there too, from a bot just for clients. /stop turns it off. Vadim can also send a client a one-time Telegram link from their page.
- **Why:** Many clients prefer messages to email.
- **Built in:** PR #36 (`20261028100000_client_telegram.sql`, ADR-049), PR #47, PR #78 (`20261113100000_admin_telegram_link.sql`, ADR-078).
- **For a general app:** the therapist's own bot.

### Family alerts on Telegram (for Vadim's wife)
- **What it does:** Vadim's wife gets a short Telegram message when a booking is confirmed, moved or cancelled: the day, the times and when he will likely be home that day (end of the day's last booking plus its travel time). Unconfirmed requests and past bookings say nothing. The messages are in Spanish, with emojis, and each ends with one of 100 funny love lines (Vadim's own nine, plus ones he approved, 20 of them Andalusian for Seville and Olivares), in a mixed order: every line once before any repeats. They never include the client's name, address, phone or price. She connects from a one-time link Vadim makes in More › Family alerts and sends her on WhatsApp; she presses Start in Telegram. /stop in the chat, or Switch off on the page, ends it. More than one person can be connected.
- **Why:** She wants to know when he is working and when he will be home, without seeing clients' private details.
- **Built in:** PR #118 (`20261206100000_family_telegram_alerts.sql`). Uses the clients' Telegram bot, so nothing new to set up. Server: `server/familyAlerts.js` (sent by the every-minute sender), `server/telegramWebhook.js` (family links start with `family_`). Page: `src/admin/SettingsFamilyAlerts.jsx`.
- **For a general app:** the language, the love lines (the `family_love_lines` table), how much detail to show, and who the alerts are for (partner, assistant, receptionist).

### Sign-off "Warm wishes, Vadim"
- **What it does:** Every client message ends "Warm wishes, Vadim".
- **Why:** Vadim's chosen voice, with his full name.
- **Built in:** PR #103, `20261125100000_sign_off_vadim.sql`.
- **For a general app:** the therapist's name and sign-off.

### Share a booking on WhatsApp
- **What it does:** A share button on a booking sends its details to the client's WhatsApp chat (or the phone's share sheet, or Copy). It never includes private notes or internal details. The wording can be changed in More › Share message, with fixed blanks such as {date} and {address}, and says until when the client can cancel for free.
- **Layout (Nov 2026):** the standard message is in short groups with small icons so it reads at a glance: greeting; 📅 date and time (bold), 📍 address, 💆 treatment and price; 💷 what to pay and how, in bold ("To pay: £193.00 by bank transfer", "Cash at your appointment: £193.00", "Paid, thank you"); while a transfer is still due, the short bank details (name, sort code, account, reference) and the "Have Wise? Pay here" line; the free-cancellation line; 🗓 add to calendar; sign-off. Lines with nothing to say drop out, so a paid booking has no bank details.
- **Why:** Vadim talks to most clients on WhatsApp. The old one-paragraph message was a lot to read, and clients paying by transfer had to look elsewhere for the bank details.
- **Built in:** PR #58 (ADR-063), PR #61 (`20261106100000_share_message.sql`, ADR-066), PR #67 (`20261106110000_cancellation_terms.sql`), PR #76 (warmer standard wording), groups with icons + bank details while due in PR (this one), no SQL, ADR-119.
- **For a general app:** the wording (already editable), the messaging app used.

### Add-to-calendar link in the share message
- **What it does:** The share message has an "Add it to your calendar: <link>" line (the `{calendar}` blank). The link opens a small page on the booking site showing the date, time and address, with two buttons: **Add to iPhone, Outlook or other calendar** (a calendar file) and **Add to Google Calendar**. The page is read fresh each time, so a moved booking gives the new time and a cancelled one says it was cancelled. The link uses the booking's long random id, so nobody can guess another client's link.
- **Why:** Clients get the message on WhatsApp and want the appointment in their phone's calendar with one tap.
- **Built in:** PR #115 (`20261203100000_share_message_calendar.sql`, only needed for using `{calendar}` in custom wording; the standard message works without it). Server: `api/calendar.js`, `server/calendarLink.js`, short address `/calendar/<id>` in `vercel.json`.
- **For a general app:** the event title ("Massage with Vadim"), the time zone (London), the site address.

### Client's first name in the share message
- **What it does:** The share message greets the client by first name: "Hi Sarah! Thank you so much for booking with me, I'm looking forward to seeing you." (In November 2026 Vadim dropped "really" from this line to keep it simple.) If no first name is saved it says "Hi! Thank you...", never "Hi !". Custom wording (More › Share message) can put the `{name}` blank anywhere.
- **Why:** A personal greeting feels warmer than a plain "Hi!".
- **Built in:** PR #117 (`20261205100000_share_message_name.sql`, only needed for using `{name}` in custom wording; the standard message works without it).
- **For a general app:** nothing Vadim-specific; first name only (not the full name), by choice.

### Asking clients for a Google review
- **What it does:** Once a session is over and paid, the booking shows "Ask for a Google review" with the message ready: WhatsApp the client, Copy message, or Mark as asked. The message greets the client by first name, hopes they enjoyed their last session and are still feeling the benefit, and gives the Google review link, signed "Warm wishes, Vadim". Each client is asked only once: afterwards every booking of theirs says "Review asked · 12 Nov · by WhatsApp", with Ask again and Not asked after all. In More › Google reviews he keeps the link, rewords the message ({name}, {link}) and can switch on "Ask automatically": then the app emails the client (and sends it on Telegram, if they use it) at 11:00 two days after a paid session, only for sessions from the last two weeks, and never to anyone already asked. The switch starts off.
- **Why:** Google reviews help new clients find him; asking right after a good session, once, is when people say yes.
- **Built in:** PR #124 (`20261208100000_google_review_invites.sql`, needed for the card and the settings page; until it is applied they stay hidden). Web addresses in emails are now pressable links.
- **For a general app:** the review link (or links for other review sites), the wording, how many days after the session, the send time, and whether to ask automatically.

---

## 5. Admin: calendar and schedule

### Agenda and Day view
- **What it does:** The Agenda lists the days ahead with their bookings; the Day view shows one day with bookings, travel and free time. Every day shows its working hours. Blocked time and special days are shown. Switches show every day, or cancelled bookings. "Earlier appointments" loads past days without jumping, and pressing Calendar returns to today. A "Needs you" box shows what waits for Vadim.
- **Why:** The diary is the screen Vadim uses most, on his phone.
- **Built in:** PR #8, PR #26 (ADR-043), PR #33, PR #35, PR #41 (ADR-050), PR #56 (`20261105100000_day_hours.sql`, ADR-061), PR #98.
- **For a general app:** nothing specific.

### Week and Month views (like Google Calendar)
- **What it does:** The Calendar has four tabs: Day, Week, Month and Agenda (on a phone, Week shows 3 days). **Month** is a wall-calendar grid, Monday first, with UK week numbers. Each day shows its hours (special hours in a yellow label, days off sunny, time away as a dark bar), its bookings as "14:30 Sarah K." in the colour of where they stand (green paid, grey payment awaited, yellow to check, rose red session done but not paid), blocked time and open special-price offers, then "+2 more". A thin green bar shows how full the day is. On a computer, tapping a line opens the booking and the date opens the Day view. On a phone the month fills the screen with tall days and coloured labels ("14:30 Fash"); pinch with two fingers (or Day size in View options) to make the weeks taller or shorter; tapping a day opens its bookings in a card from the bottom. **Week** is a time grid: white is working hours, each booking is a box as long as the visit, travel shows either side when ticked, and tapping Free offers that time at a special price, as in the Day view. **View options** ticks: Days off (untick to leave out weekdays that are empty days off), Travel time (Week), Blocked time, Cancelled bookings. **Hours only** hides everything but each day's working hours, so they can be read at a glance. In Hours only, tapping a day still to come opens its Edit hours grid, and Save comes back to the month or week. Calendar in the bottom bar opens the view used last on that device (the Agenda the first time). Keys on a computer: D W M A change view, T is today, the arrows move. No money per day (Income has that).
- **Quick hours:** in Hours only, tapping a day's hours opens From / To drop-downs and a Day off tick, saved at once through the Edit hours command (bookings, their travel and named blocked time stay; a short break already in the day stays). If a booking sits outside the new times it says the day will run longer for it. "More options" opens the full Edit hours grid.
- **Why:** Vadim wanted to see his month and week the way Google Calendar shows them, with names on the days, and to check his working hours clearly.
- **Built in:** this PR (no SQL, ADR-112). `src/admin/MonthView.jsx`, `WeekView.jsx`, `CalendarViewParts.jsx`, `calendarHooks.js`, rules in `calendarGrid.js` (tested in `calendarGrid.test.js`), styles in `calendarViews.css`. Rules and mockup: https://claude.ai/artifact/JRQTi4CebpbP5ybCVnoddm
- **For a general app:** first day of the week (Monday or Sunday) and the time format should be settings; the status colours follow the brand.

### Booking colours
- **What it does:** Booking boxes are green when settled and yellow while waiting on money or on Vadim, the same everywhere; words always carry the meaning too.
- **Why:** See at a glance what needs attention.
- **Built in:** PR #55 (ADR-060), brighter yellow in PR #182 (ADR-128).
- **For a general app:** colours follow the brand.

### A cheerful day off in the Agenda
- **What it does:** A day off (the usual day off, or a special day off) shows in the Agenda as a warm sunrise card with a smiling sun and "Day off!", instead of a grey line. A special day off shows its reason too. Each card has a short happy line ("Your hands have earned a rest.") that changes with the date, so a weekly day off says something different every week. Tapping it opens that day, as before.
- **Why:** Vadim said the grey "usual day off" line felt sad and didn't look like a day off.
- **Built in:** PR #128 (no SQL). Lines in `src/admin/dayOffCheer.js`.
- **For a general app:** let each therapist edit the happy lines (or switch them off), and use their own name and colours.

### Working hours, special days and blocked time
- **What it does:** Vadim sets his usual week, special days (a day off or different hours for one date, starting from the usual week) and blocked time over any range of dates and hours (a holiday, "Friday 14:00 to Monday 09:00"). Before saving he is warned which bookings would clash, by name; nothing is moved automatically.
- **Why:** He changes his hours himself, without the database.
- **Built in:** PR #8 (`20261014100000_schedule_control.sql`, `20261019200000_block_ranges.sql`, ADR-024, ADR-031), PR #9, PR #21 (ADR-039), PR #32.
- **For a general app:** nothing specific.

### Free one day from a block over several days
- **What it does:** Tap a block that covers several days (say "Christmas Holidays", 23 Dec to 2 Jan). Its days show as ticked pills. Untick Mon 28 and tap "Free 1 day": that day opens again with its normal (or special) hours, and the rest stays blocked as two blocks with the same label and notes. The sheet says what the freed day will be like before saving. Untick every day and it offers to remove the whole block.
- **Also:** in the Day view, a booking that sits inside blocked time, outside the day's hours or on a day off gets a small amber line ("Inside your "Christmas Holidays" · Outside your hours (14:30–18:30)"). Vadim can still book there; the line just makes it visible.
- **Why:** Vadim wanted to work one day of his Christmas break without re-making the block by hand, and a booking he had added inside the break went unnoticed.
- **Built in:** PR (this one), ADR-125, no SQL.
- **For a general app:** nothing specific.

### Day settings for one date
- **What it does:** Every day has a Day settings page: hours, Chain or Flexible, first appointment and its release, blocked time, all for that one date. Saving goes back to where it was opened.
- **Why:** Change one day without touching the usual week.
- **Built in:** PR #30 (ADR-047), PR #73 (ADR-077).

### Edit hours: tap half-hours on or off
- **What it does:** "Edit hours" in the Day view shows the day as half-hour blocks: mint is working, empty is off. Tap one, or hold and slide to change several. A Day off switch closes the day. Booked times and travel are locked. Save shows only while editing. On a phone, a swipe scrolls.
- **Why:** The fastest way to open or close parts of a day on a phone.
- **Built in:** PR #81 (`20261115100000_day_grid.sql`, ADR-080), PR #82, PR #86.
- **For a general app:** the block size (half hour).

### Special-price offers for a free time
- **What it does:** In the Day view, Vadim taps a free time and makes an offer: the length, the start, his price (say £55) and when it stops being offered. An offer can also use the travel time either side of the free time, since Vadim decides how much travel he needs (a 30-minute gap between two hours of travel can still take a 60-minute offer). He can choose Usual price instead, and the message becomes a friendly heads-up with no price ("Hi! I have one slot left on Sunday 15 November, 17:00 to 18:00, for a 60-minute massage at your home. Would you like it? You can book it here: <link>"). An "Add travel fee" tick puts the area's travel fee and congestion charge on top (otherwise the price is all-in). He gets a ready WhatsApp message with a link ("A 60-minute massage at your home for £55 instead of £80. First to book gets it: <link>") to send to anyone. Whoever opens the link chooses their area and treatment and books as usual, with the time, length and price fixed. The price is all-in (no travel fee, congestion charge or extras). The first to book gets it; after that, or once it closes or is stopped, the link says the time has gone and shows the normal booking page. Until then the offer shows as a gold "Special offer" block in the day, where he can send it again, change the price or closing time, or stop it. The booking is marked "Special price". The normal booking page doesn't change. Clients can't change a special-price booking online.
- **Why:** A client moved a booking and left a gap; Vadim wanted to fill gaps like that quickly at a discount.
- **Built in:** PR #121 (`20261207100000_special_price_offers.sql`, ADR-098); using travel time and the Usual price choice added the same day; the Add travel fee tick in `20261210100000_offer_travel_fee.sql`.
- **For a general app:** whether the price includes travel (all-in here), who can use the link (anyone with it here), the closing-time choices, and the message wording ("at your home" suits a mobile therapist).

### Gift vouchers
- **What it does:** Anyone can buy a massage as a present at /gift, with no account. The page shows a live preview of the voucher and a few short steps: the gift (60 minutes, 90 minutes "Most loved", 2 hours, or a massage for two at 60 minutes each, at today's prices), one of eleven designs, each one of Vadim's own pictures used as the card itself with the buyer's words laid on top (since 19 Nov 2026; pictures in `public/gift-voucher-*.webp`, positions in `src/client/gift/giftArt.js`): Navy and gold (matches the booking page's gift card, always first), Christmas night, Wrapped present, Gold foil, Black and gold, Any occasion, and five occasion cards where the big words are part of the picture and the name sits on a line under them ("For Sarah, from Tom"): Birthday balloons, Birthday cake, For him, Anniversary, New baby. The Christmas ones come next in November and December. Long names and messages get smaller to fit. The voucher says "Book at booking.vadmassage.com" so it can be used without scanning. Migration `20261222100000_gift_navy_gold_design.sql`), a personal message (22 ready messages in 8 occasions, signed "Love, <name> x", and all editable), how much travel to include (one-tap cards built from the area charges: "Just the massage" for the areas with no charge, one card per lower charge such as "Congestion charge included" up to £18, and "Everything included" for any area, marked "Not sure? Choose this"; each card lists its areas, the page says Vadim only visits these areas, and "Not in these areas? Message Vadim before buying"), any extras (like Extra strong, paid by the voucher, shown on it and chosen automatically at booking), how it arrives (the buyer gives it themselves, or it is emailed on a chosen day, titled "Sonia, Vadim has sent you a gift 🎁" and sent from "Vadim", with a tip for the buyer that some inboxes put it in Promotions or Junk), and the buyer's details, with a terms tick box (only in Vadim's areas, 12 months, refundable within 14 days of buying if unused, one visit for the massage shown with no money or credit left over if a shorter one is chosen). They pay by bank transfer with a GIFT- reference and can press "I've made the transfer". Vadim marks it paid in More › Gift vouchers; the buyer is emailed the voucher's link. The voucher page (/gift/<code>) opens like a present: one of Vadim's own envelope pictures with "Vadim sent you a gift", "For Sonia" in script and a gold "Open your gift" (tapping the envelope opens it too; since 20 Nov 2026, pictures in `public/gift-envelope-*.webp`). The envelope matches the voucher design (ivory with a gold bow for Navy and gold, Gold foil, Black and gold, Birthday balloons and New baby; blush pink with a wax seal and a lily for Any occasion, Birthday cake and Anniversary; sage green for Christmas night, Wrapped present and For him; `src/client/gift/giftEnvelopes.js`), and the whole page, Surprise and voucher included, takes that paper colour with gold buttons. Then "Surprise!" with party-style confetti (a big pop from below the middle plus a burst from each side, little paper squares and dots that tumble, drift down and fade; a canvas in `src/client/gift/Confetti.jsx`, off when the phone asks for less motion) and the voucher to print or save as a PDF (it prints alone, landscape), send on, or book. Sending it on (since 20 Nov 2026, so a buyer can send it personally from their own email; under "Sending it to Sonia yourself?", as the person it is for sees this page too): "Send by email" opens the buyer's own email app with a ready message ("Sonia, a gift for you 🎁", the gift link, signed with their name), "Send on WhatsApp", "Share…" (the phone's own share menu, shown only where the phone has one) and "Copy gift link" (if the phone will not copy, the link is shown selected; a share the browser refuses copies the link instead). Booking: a gold "Book my massage" button above and under the voucher, and the voucher itself is tappable, each opening the booking with the code filled in (since 20 Nov 2026, because the QR code cannot be scanned on the phone showing it); "Copy code" next to the code (if the phone will not copy, the code is selected to copy by hand). The voucher has a QR code for printed vouchers that opens the booking with the code. Booking with it: the length and people are set, a longer massage costs only the difference, the voucher pays the massage and the travel it covers, and with nothing left to pay the booking is confirmed straight away. An area's minimum booking doesn't apply. A booking cancelled in good time gives the voucher back. Inside the free-cancellation hours a client can't move a gift booking online and cancelling uses the voucher up (Vadim can give it back); a late fee only counts what the client paid on top of the voucher; a gift booking can't be moved past the voucher's end. Vouchers last 12 months with a reminder a month before the end. Vadim can also make a voucher for cash, mark one used, or cancel an unpaid one; the page shows what was sold in the last 12 months. Sharing: the buying page's link sits at the top of Gift vouchers and on Your booking link (Copy link, Send on WhatsApp with a seasonal message); a client's page has "Send gift voucher link" (their WhatsApp, greeted by first name) and lists the vouchers they bought (matched by email); the booking page shows "Looking for a present? Give a massage as a gift voucher". Tracking: Find a voucher (code typed any way, GIFT- reference, name or email; a full code not found says so), a History on each voucher (bought or made, paid, emailed, booked by whom and for when, used, ended), an "Ended unused" group, and Download the list (CSV).
- **Moves on by itself:** after each finished choice the page glides slowly to the next step; it stays still where several can be ticked or something is typed next (ADR-136).
- **Records (since 19 Nov 2026):** the buyer gets a PDF receipt with its own numbers (GV-2026-0001…, only the last 4 letters of the code; stamped REFUNDED after a refund), from their gift page or More › Gift vouchers › Receipt. The person who uses a voucher gets a normal receipt saying "Paid with gift voucher (ending XXXX)" and "Paid by you". Income counts a voucher's money once, at what the buyer paid, when it is used (the session's day), marked used, or ends unused (its last day); never when refunded. A Gift vouchers box on Income and at the top of More › Gift vouchers shows used, ended unused, sold, refunded and held (paid, not yet used). Every voucher stays listed forever, with a History of who did what and when (buyer, client, You, Automatic), a status pill, "Refunded, cancel it" with the amount sent back, "Money arrived after all", and a fuller spreadsheet (receipt, state, booked by, session, refund). Buyer emails link back to their gift page. At the bottom of the booking page's navy header, a large "Give the Gift of Wellness" card (a picture of a navy gift card with a gold bow, `public/gift-card.webp`, then "Treat someone special to a massage in the comfort of their home." and a gold "Choose a Gift Card" button; the whole card links to /gift; redesigned to Vadim's reference on 19 Nov 2026), with a Show/Hide switch in More › Gift vouchers. Straight under it, "Have a gift card? Enter your code" opens a code box and starts the booking with the voucher (moved up from under the areas on 19 Nov 2026, so people holding a printed voucher find it at once).
- **Why:** Vadim wanted Christmas gift vouchers that feel special to receive, and buyers who don't have to think about travel fees or what to write.
- **Built in:** PR #131 (`20261214100000_gift_vouchers.sql`, ADR-101), sharing the link and tracking PR #132 (no SQL), area cards, extras, terms and late-change rules PR #133 (`20261215100000_gift_voucher_extras.sql`, ADR-102), end-to-end fixes PR #135 (`20261216100000_gift_voucher_fixes.sql`, ADR-104: paying the rest of a gift booking, the address in the booking email, a voucher ends at the end of its printed day and comes back after a cancellation with at least 30 days, More time / Change details / Refunded, cancel it), the sender shown on the voucher ("From Anna" when the message does not already say "Love, Anna x") PR #136 (no SQL); the buyer cancels before paying or asks for a refund within 14 days from their gift page, with "Refund to send" / Refund sent for Vadim (`20261217100000_gift_buyer_cancel.sql`, ADR-105), also PR #136. Records, receipts, Income counting and the booking-page gift card (`20261221100000_gift_voucher_records.sql`, ADR-108). Mockup: https://claude.ai/artifact/ETJRknEigT3JDa5ZTgNsQY
- **For a general app:** the gifts on sale (lengths, for two), how travel is covered (per area / flat "anywhere" / not included), validity (12 months), payment (bank transfer only here; card payment would replace "Mark paid"), the designs and ready messages, and whether an area's minimum booking applies to vouchers.

### Google Calendar copy
- **What it does:** Vadim's bookings are copied to a "VadMassage bookings" Google Calendar, with travel as events and each booking's address as its location (works offline, with directions). Titles never include private details. Connected from More › Google Calendar.
- **Why:** He wanted his bookings beside his personal calendar.
- **Built in:** PR #64 (`20261107100000_calendar_sync.sql`, ADR-067 to 069), PR #72 (`20261112100000_calendar_address.sql`, ADR-076). Setup in `docs/GOOGLE_CALENDAR_SETUP.md`.
- **For a general app:** calendar name; which details go into events.

---

## 6. Admin: bookings

### New booking (by Vadim)
- **What it does:** One numbered page: client, treatment, length, area, time and payment. The client's usual choices fill in (even the area of a client whose bookings were all cancelled). The client's name opens their page and the booking waits. It says exactly which detail is missing. It opens from the small "+ New" button at the bottom right of the Calendar. After each choice made by touch or mouse the page glides slowly to the next step, or first to a missing address or area (ADR-135); a touch or scroll stops it.
- **Why:** Vadim books many clients himself from WhatsApp messages.
- **Built in:** PR #8 (`20261008120000_admin_new_booking.sql`), PR #10, PR #59 (ADR-064), PR #60 (ADR-065), PR #93.
- **For a general app:** nothing specific.

### Show all times (any time, never a double booking)
- **What it does:** Under the usual times, "Show all times" lists every half hour of the day. Choosing an unusual one says what is being set aside (a shorter gap, outside hours, a day off, blocked time). A time that overlaps another booking can never be chosen. Works for new bookings and for moving one.
- **Why:** Vadim knows more than the rules (neighbours, a longer day), but a double booking must never happen.
- **Built in:** PR #14 and #15 (`20261024100000_admin_any_time.sql`, ADR-035), PR #80 (`20261114100000_admin_reschedule_any_time.sql`, ADR-079). Since 30 Nov 2026 (ADR-120) a time a client is holding is never greyed or paused: it is named in a note above "Show all times".

### Record an appointment that already happened
- **What it does:** "It has already happened" lets Vadim enter a past appointment (up to a year back), paid or not, by bank or cash.
- **Why:** To bring in sessions from before the app, or ones he forgot to enter.
- **Built in:** PR #52, `20261027100000_admin_past_bookings.sql` (ADR-057).

### Confirm, cancel, move, complete, no-show
- **What it does:** Every change goes through one safe action that records who did what and when; repeated taps never do it twice. Status and payment are separate, and each step is guarded so impossible changes can't happen.
- **Why:** Money and appointments must always be right and traceable.
- **Built in:** PR #8 (`20261009100000_booking_status_guard_and_audit.sql`, `20261011100000_booking_lifecycle.sql`, `20261019100000_cancel_reason_optional.sql`, ADR-018, ADR-021).

### Edit booking: people, treatments, lengths and time in one step
- **What it does:** "Edit booking" changes who is coming (1 to 4 people), each person's name, treatment and length, and the date and time, in one step, with the new price and money outcome shown before saving. Unchanged people keep their booked price; changes use today's prices; travel and extras stay. Outside the free-cancellation window the price follows the change both ways; inside it the price never goes below what was booked unless "Lower the price anyway" is ticked. Paid and cheaper: "Refund to send" until Record refund sent. Paid and dearer: "£X still to pay" until "Mark extra received". A refund already sent is never undone, and the receipt is corrected. The client gets an email and Telegram message unless unticked.
- **Why:** A booking for two where one person can't come had to be cancelled and rebooked.
- **Built in:** this PR (`20261204100000_edit_booking_services.sql`, `src/admin/EditBooking.jsx`, rules in the Claude Doc "Changing a booking: the rules").
- **For a general app:** nothing specific.

### Extra time when a client stays longer
- **What it does:** Once a session has started (and for up to 7 days after), "Add extra time" adds +15, +30, +45, +60, +90 or +120 minutes (up to 2 hours in all) for one person of the booking. Today's card shows an "Extra time" button in place of Directions (and in place of Cash received while the session is still running). The price is suggested from an hourly extra-time rate (More › Services and prices › Extra time, empty = each treatment's own 1-hour price), pro rata and rounded to £1, and can be changed or set to no charge. The booking's own price (offers, gift voucher part, travel) never changes: the extra is its own line on the bill, the client's page and the receipt. Not paid yet: it is added to what they pay. Paid: "Cash now, received", or "Ask for it by bank transfer", which emails the client the bill with the bank details, shows "£X still to pay" with an "Ask for the extra" WhatsApp button, puts it in To check once the session is over, and lets the client press "I've sent it" (Vadim gets an alert). If it runs into the next booking, a warning offers a "running late" WhatsApp to the next client. "Remove" undoes it unless its money already came in (cash, a received transfer, a bill paid). A booking with extra time cannot be edited, moved, cancelled or marked no-show until the extra time is removed. A bank transfer the client says they sent is checked first, and a refund to send is recorded first, before extra time can be added. The client page notes "Stayed longer N times".
- **Why:** Clients often ask to stay longer on the day, and there was no quick way to record the time and the money.
- **Built in:** this PR (`20261219100000_extend_session.sql`, `src/admin/ExtendDialog.jsx`, `src/admin/extendApi.js`, ADR-106; rules page https://claude.ai/artifact/HGN5X9hhYLp47QgBTYpuCQ).
- **For a general app:** the hourly rate, the 15-minute steps, the 2-hour and 7-day limits, and whether the next client gets a running-late message should be settings.

### Edit address on a booking
- **What it does:** Vadim can change the address of a booking still to come. A different area brings its fees and a new total, which is refused once money has been paid or a transfer declared. The client is emailed.
- **Why:** Clients move between home and hotel, or typed the wrong address.
- **Built in:** PR #87 (ADR-082).

### Edit contact details on a booking, and open the client from it
- **What it does:** A booking's Contact section has Edit contact details: the client's name, phone and email in the same form and with the same strict phone check as the client page, saved to the client's record. A saved number that looks wrong is shown in red on the booking too. If the client's email is changed, the booking says that its messages still go to the email it was booked with. The client's name at the top of a booking is a link to their client page (Back returns to the booking).
- **Why:** Vadim could see a wrong phone number on a booking but could not find where to fix it.
- **Built in:** this PR (no database change; `src/admin/ContactEdit.jsx`).
- **For a general app:** nothing specific.

### Repeating bookings
- **What it does:** A booking can repeat weekly, every 2 to 4 weeks (up to 12), monthly on the same weekday, or on chosen dates. The slot is kept free; a real booking is made about a week before each date, asking for payment then. Vadim can cancel some dates, or everything still to come.
- **Why:** Regulars book the same slot; a year of real unpaid bookings would clutter the diary.
- **Built in:** PR #8 (`20261020100000_repeating_bookings.sql`, `20261020200000_series_settings.sql`, ADR-030), PR #53 (`20261103100000_repeat_patterns.sql`, ADR-058).
- **For a general app:** how many days before each date the booking is made (already a setting, 7). Not built: clients setting up repeats themselves.

### To check
- **What it does:** One list of everything waiting for Vadim: transfers to check, cash requests, bookings outside the areas and unpaid sessions after the appointment, with Verify, Approve, Not yet and reminder buttons. Since 2026-11-16 each client is one card, closed to a short line (name, total owed, how many, how long the oldest has waited), the client waiting longest first. Tapping it opens a slim line per booking with its own buttons and View. The card ends with one combined WhatsApp reminder ("Remind about all 3") and, when every item is a plain unpaid session, "All 3 received", which marks each one paid in one go after a confirmation listing the sessions and the total (each is recorded exactly as if Received was pressed on it; one that changed meanwhile is skipped and named; sessions put off with Not yet are left out). Sections: Needs you, Reminder set (everything put off with Not yet), Waiting for the client, Coming up · not paid yet (confirmed bank-transfer bookings before their session, since 2026-11-23).
- **Why:** One place for everything that needs him. Cards per booking were a full screen each; regulars who pay monthly made the list very long.
- **Built in:** PR #8 (`20261007120000_admin_payment_review.sql`, `docs/ADMIN_PAYMENT_REVIEW.md`), PR #35, PR #97, PR #139 (compact client cards, no SQL).
- **For a general app:** nothing specific. Competitors (Square, Fresha) list unpaid items per customer but do not settle several sessions in one tap.

---

## 7. Admin: clients

### Client directory and profile
- **What it does:** Search clients; each page shows contact links (call, WhatsApp, email), a summary (visits, money paid, next and last visit, fees and refunds due), details, saved addresses, private notes, booking history, Telegram, repeats and a switch for online booking. A client needs only a first name.
- **Why:** Look someone up, see what they owe, correct details without the database.
- **Built in:** PR #8 (`20261015100000_admin_clients.sql`, ADR-025), PR #51 (`20261101100000_client_name_only.sql`, ADR-056).
- **For a general app:** nothing specific.

### Client base stats: numbers, tags and "Worth a look"
- **What it does:** The top of Clients shows four numbers: how many clients (and how many were active in the last 90 days), new clients this month compared with last month, how many first-timers came back for a second visit, and the usual gap between visits for regulars. Search and the client list come straight after, so finding someone needs no scrolling. Every client in the list gets a tag and a short line (visits, how often, last and next visit). Buttons above the list show only **Regular**, **New**, **Quiet** or **Lapsed** clients. Further down, "Worth a look" has three lists: **Gone quiet** (regulars well past their usual gap, most overdue first, with a WhatsApp Message button), **New, not back yet** (first visit in the last two months and nothing booked since) and **Most loyal** (top five by visits or by money spent). A client's own page shows their tag, a note when they have gone quiet ("About 8 weeks overdue… usually books every ~3 weeks") with a Send a message button, their usual gap, time since the last visit, their rank by visits, visits in the last 12 months, and a small bar for each month.
- **How the tags are decided (all automatic):** New = first visit in the last 60 days. Lapsed = no visit for 6 months and nothing booked. Quiet = 3 or more visits, nothing booked, and more than twice their usual gap (at least 4 weeks) since the last visit. Regular = 3 or more visits otherwise. A visit is a completed booking, or a confirmed one whose day has passed; cancelled and no-show bookings don't count, and a booking for two people is one visit.
- **Why:** Vadim wanted to see his client base at a glance and know whom to message, without scrolling past it to search.
- **Built in:** PR (this one), `20261211100000_client_base_stats.sql` (ADR-099). Nothing is stored: the numbers are worked out from the bookings each time.
- **For a general app:** the tag thresholds (60 days for New, 6 months for Lapsed, twice the usual gap for Quiet) and the 90 days for Active could become settings.

### When a client books (client page)
- **What it does:** A card on each client's page, under the visits chart: one sentence ("Usually Monday mornings, around 10:00"), circles for each day of the week with the number of visits, and morning / afternoon / evening boxes. After about a year it names the months they come most. If they tried to book a time that was full, it says which (from Visitors). When they have a usual day and nothing booked, **Book their usual** opens New booking for them on the next one. With 1 or 2 visits it shows one line only ("Both visits so far were on a Friday evening").
- **Why:** Vadim wanted to know each client's habits, to offer them their usual slot and message them at the right moment. It works with the Quiet note above it: send a message, then book their usual day.
- **Built in:** PR #130, `20261213100000_busy_times.sql` (ADR-103).
- **For a general app:** where morning ends (12:00) and evening starts (17:00).

### Phone number checks (booking and Admin)
- **What it does:** When a client types their phone number on the booking details step, the app checks its length as they leave the box: a UK mobile has 11 digits starting 07 (other UK numbers 10 or 11), and a number from another country starts with + (or 00) and its country code. If it looks wrong, a gentle note says what (for example "one digit too many") and asks them to double-check, but **never stops the booking**: Vadim corrects the number later if needed. Only something that cannot be a phone number at all (fewer than 7 or more than 20 digits) stops the step, as before. The empty box shows "Example: 07700 900123" in light slanted text, so it is not mistaken for a number already filled in, and a short hint sits under the box. In the Admin's own client forms the same check must pass before saving. A client page whose saved number looks wrong says so in red and points to Edit details.
- **Why:** A client registered with one extra digit, so Vadim could not reach him. Vadim did not want a new obstacle in the booking journey.
- **Built in:** PR #114 (no database change; the database still accepts 7 to 20 digits).
- **For a general app:** the home country (UK, 11 digits) should be a setting.

### Same person? Combine two profiles
- **What it does:** Profiles sharing an email or phone are listed as "Might be the same person". Vadim compares them side by side and combines them, or says they are different people (remembered). Nothing is ever combined by itself.
- **Why:** A guest who later signs up, or a client entered twice.
- **Built in:** PR #12, `20261022100000_same_person_clients.sql` (ADR-033).

### Delete a client with no bookings
- **What it does:** A client with no bookings can be deleted after a clear question. A client with bookings cannot (their money records stay); online booking can be switched off instead.
- **Why:** Clear test and duplicate profiles without losing records.
- **Built in:** PR #16, `20261025100000_admin_delete_client.sql` (ADR-036).

### Per-client price switches
- **What it does:** A Prices section on a client's page with "No travel fee" and "No minimum booking". They apply to new bookings; "No travel fee" can also be taken off their upcoming bookings (see "No travel fee for a chosen client").
- **Why:** Kindness to regulars.
- **Built in:** PR #91, PR #101 (see sections 1 and 3).

---

## 8. Settings Vadim changes himself (More)

### Find a page in More: search and sort
- **What it does:** At the top of More are a search box and a Sort button. Typing W lists Waitlist, Working hours and so on; other words work too ("holiday" finds Working hours, "price" finds Services and prices). Sort offers By group, Most used, A to Z, and My order, where arrows move a page up or down.
- **Why:** The list has grown to about twenty pages, and Vadim opens the same few every day.
- **Good to know:** Each phone or computer remembers its own choice, and newer habits count more than old ones.
- **Built in:** the blue Admin PR (ADR-133), no migration.
- **For a general app:** copy as is; only the list of pages and the extra search words change.

### Light and dark
- **What it does:** More › Light and dark sets how the Admin looks on that phone or computer: Same as my phone (the start), Always light or Always dark. It changes at once, also in other open tabs.
- **Why:** Vadim wanted to choose for himself and not only follow the phone.
- **Good to know:** Each device remembers its own choice. Client pages always follow the client's own phone. Printing is always light.
- **Built in:** the light and dark PR (ADR-134), no migration.
- **For a general app:** copy as is; the same choice could be offered to clients.

### Services, prices, extras and areas
- **What it does:** Add, change, hide and reorder treatments (with their lengths and prices), extras, and areas (travel fee, congestion charge, postcodes, minimum booking). New prices apply to new bookings only.
- **Why:** He changes prices without a developer.
- **Built in:** PR #8 (`20261016100000_business_settings.sql`, ADR-026), PR #87, PR #101.
- **For a general app:** already settings; the "congestion charge" field is London-specific and should be a general "extra charge per area".

### Bank details
- **What it does:** Account name, bank, sort code and account number, shown only to clients who are booking.
- **Built in:** PR #8 (ADR-026).
- **For a general app:** bank details format per country.

### Booking rules
- **What it does:** Days ahead clients can book (40), hours of notice (2), free-cancellation window (24 hours), grace after booking (60 minutes), booking limits for new (1) and returning (5) clients, days before a repeat session is made (7), evening hours shown faded (0 to 2), and "Confirm later sessions automatically".
- **Why:** He wanted to change the rules himself; the screens and the FAQ read them live.
- **Built in:** PR #8 (`20261017100000_booking_rules_settings.sql`, ADR-027), PR #105, PR #111.
- **For a general app:** already settings; Vadim's numbers are the defaults.

### Welcome, share message, receipt details, booking link, Google Calendar
- **What it does:** The text clients read first, the share message wording, the details printed on receipts, his own booking link and the calendar connection.
- **Built in:** see the matching entries above.

### Admin Help (More › Help)
- **What it does:** Short "how do I…" answers for Vadim, grouped like the app.
- **Built in:** PR #109 (no migration). Content in `src/admin/helpContent.js`.

---

## 9. Insight

### Visitors
- **What it does:** More › Visitors shows how many people opened the booking page and how many booked, where people stop, the times people wanted but couldn't get, and "Worth a message": known clients who looked at times and didn't book. No cookies; visits are kept 90 days, with a privacy line in the page footer.
- **Why:** Vadim wanted to know who looked and why they didn't book.
- **Built in:** PR #105, `20261130100000_visitors_and_wanted_times.sql` (ADR-095).
- **For a general app:** how long visits are kept; privacy wording for the country.

### Income
- See section 3.

### Busiest times (Income)
- **What it does:** A section at the bottom of More › Income that looks at every visit since the first one. Four answers at the top: best day, quietest day, busiest time of day, and **How full** (how much of the working hours were booked in the last 4 weeks: treatment plus the travel before it, out of the hours set for each day). Then **Ideas for this week**, each with a button: the next **quiet day** with its free time, the regulars who usually book on that weekday and are due (with a WhatsApp Message button), and a way to open the day to send a special price offer; **times people wanted when full** (from Visitors, last 90 days) with Edit hours for that day; and the **next bank holiday**. Tabs rank **Days**, **Times** (with a week grid of mornings, afternoons and evenings, marking times wanted when full), **Months** and **Holidays** (each bank holiday against a normal day of the same weekday), by bookings, income or How full. Days with no bookings at all are never called the quietest. Early on, it says plainly that months and holidays need a full year. A switch sends **"Your week"** to Vadim's Telegram at about 8:00 every Monday with the same ideas (off until he switches it on).
- **Why:** Vadim wanted to know when he is busiest, to decide when to work, take days off and send special offers, and asked for it to work with the rest of the app. Booking apps show similar reports (SalonIQ's utilisation gave "How full"; Fresha's off-peak offers and Booksy's slow-day messages led to the quiet-day idea); this one adds the demand that got away (wanted times), bank holidays, each regular's usual day, and a one-tap way to act on each idea.
- **Built in:** PR #130, `20261213100000_busy_times.sql` (ADR-103). Bank holidays are worked out from the rules (New Year, Easter, May, August, Christmas, with substitute days), so they never need typing in; one-off royal holidays are not included.
- **For a general app:** the country's public holidays; where morning ends and evening starts; the Monday message time.

---

## 10. Booking through a client's own AI assistant

### AI assistant connector
- **What it does:** A client can add VadMassage to their own AI assistant (Claude or ChatGPT; since ADR-118 sign-in is allowed only for these and assistants on the client's own computer), sign in with their usual account, and ask it to see free times, get a price, book (1 or 2 people), pay by transfer or cash, and see their bookings. Every action runs through the same rules as the website, and the assistant must get a clear yes before booking. A help page is at `/book-with-ai`.
- **Why:** Clients increasingly ask their AI to do things for them.
- **Built in:** PR #89, `20261119100000_ai_assistant_bookings.sql` (ADR-083). Existing clients only for now.
- **For a general app:** connector name, who may use it (existing clients only or anyone), maximum people.

### Booking guide, Yes / No card, move and cancel through the assistant
- **What it does:** The connector now teaches the client's assistant how to book the way Vadim would (a built-in guide, "How to book with Vadim": start from the usual booking, only real free times and prices, area minimums, first visit by bank transfer, no health details, what to say after booking). The client can also move or cancel a booking through their assistant. Before anything changes, the client always says yes: in apps that can show one (Claude on paid plans, since 24 Nov 2026), a Yes / No card with the day, time, address, total or late fee; everywhere else, the assistant first gets a preview and a one-time code and may only use the code after the client says yes. Late fees, gift-voucher rules and refunds are the app's own; the card says them plainly. In Alerts and the booking History, a move or cancel made this way reads "Moved / Cancelled through their AI assistant" (Client · via AI).
- **Why:** New MCP features (Skills over MCP, elicitation cards, version 2026-07-28) let a connector ship its own instructions and ask the person before risky steps. Booking apps like Fresha, Booksy and Square let clients move and cancel themselves with an "are you sure?" step; this gives the same through the client's own AI.
- **Built in:** PR (this one), `20261229100000_ai_assistant_changes.sql` (ADR-117). Works with old and new assistants alike.
- **For a general app:** the guide's wording (therapist's name, tone, rules), whether move/cancel through an assistant is allowed, and whether late cancels are allowed there.

### More › Book with AI (share the link)
- **What it does:** An admin page under More › What clients read with the client link (/book-with-ai), a Copy link button, a "Send on WhatsApp" button with a short ready-made message signed "Warm wishes, Vadim", Open the page, and the connector address (/mcp) with its own Copy button for anyone who asks. A note reminds that it is for clients with an account and a saved address, and that the admin account can't be used to try it.
- **Why:** Vadim had no place in the app to find the link to send clients. Same pattern as the gift voucher link (copy, WhatsApp, open).
- **Built in:** same PR as above, no SQL.
- **For a general app:** the WhatsApp message wording.

---

## 11. Look and feel

### One design for clients and Admin
- **Clients and Admin:** one calm blue design in two lightings that follows the phone's own light or dark setting. The layout, letters, main button, signature and gift card stay the same; only the page, the words and the quiet greys change. The main button is the same blue in both, everything else you can tap is a deeper (by night, lighter) blue, and choices are plain rows between thin lines instead of boxes. Gold is only for the signature, the gift card, the star and the congestion tag.
- **The Admin:** the same blue, light and dark. Main buttons, the chosen tab or day and the page you are on share the client pages' blue; a new booking is a soft blue card; More and the client list are plain rows. Cards stay where they hold a booking, a payment or an alert, because their colour says what needs Vadim.
- **Everywhere:** colours that carry a meaning always come with words: green = settled, yellow = waiting for Vadim or for money, rose red = overdue or lost, grey = quiet (cancelled, or in the Week and Month calendar a payment still to come). A special-price offer has a dashed blue edge on the calendar. There is no brown (Vadim's choice, 22 Dec 2026).
- **Type and motion:** Inter throughout; Playfair Display on the vouchers. The choices on each booking step come in one after another, softly, over about a second and a half; one step fades away before the next fades in, and a tap changes colour gently. All switch off for people who ask for reduced motion. The example in an empty box goes away as soon as the box is tapped.
- **Why:** A warm, premium first impression, and screens that feel like one product.
- **Built in:** PR #11 (ADR-029, ADR-032), PR #46 (ADR-054), PR #106 (design refresh), PR #108 (Admin in the same style), navy and gold, then the blue client pages with light and dark, in PR #182 (ADR-128, ADR-129), then the Admin in the same blue (ADR-132). No migration.
- **For a general app:** brand colours, fonts, logo and photo. All colours are named in one file (`src/index.css`), and a test checks that words stay readable, so a therapist could be offered a few ready-made schemes (deep green, sea teal and plum were drawn too).

---

## 12. Behind the scenes

### Daily backup to Vadim's PC
- **What it does:** A scheduled task copies the database to his PC every day, with a recovery guide.
- **Why:** The free Supabase plan keeps no backups.
- **Built in:** PR #37, PR #84 (scripts in `scripts/`).
- **For a general app:** a managed backup instead of a PC script.

### Alarms on Vadim's phone
- **What it does:** Tells Vadim on Telegram (or by email if Telegram is down) when a page breaks on a client's phone, when a message is given up on after 5 tries, when Google Calendar disconnects, or when an automatic job keeps failing. A public health page (`/api/health`) lets a free outside checker ring him within minutes if the app, or its message sender, stops.
- **Why:** The live audit of 27 Dec 2026 found all of these failed in silence.
- **Built in:** PR #184, migration `20270109100000_alarms_and_two_step.sql`, ADR-131.
- **For a general therapist app:** where alarms go (Telegram, email) becomes a setting; the health page works as it is.

### Talk to Claude: the diary run by voice
- **What it does:** Vadim connects his own Claude once and then says what he wants: "book Anna for 60 minutes on 12 January at 5", "off on Tuesday from 3", "who owes me?". It books (also new clients), changes and cancels, takes time off (hours, holidays, separate days), opens time again, changes one day's hours, makes special-price offers, and tells him his day, free times, income and who owes. It shows every change first and waits for his yes. What he leaves out comes from the client's last booking.
- **Security:** two-step sign-in is required; only one Claude, which he allowed, gets in; it can do only a fixed list of things; 20 changes a day; ends after 30 days unused; everything it changed is listed in More › Talk to Claude, with Disconnect; Telegram warnings.
- **Also:** time off and days off now go to his Google Calendar too, wherever they are made.
- **Why:** clients text him while he works; telling Claude is quicker than filling in the booking form.
- **Built in:** migration `20270110100000_talk_to_claude.sql`, `server/aiConnector/adminTools.js`, `src/admin/SettingsTalkToClaude.jsx`, ADR-137.
- **For a general therapist app:** one connection per therapist, and the limits (20 a day, 30 days) as settings.

### Two-step sign-in for the Admin
- **What it does:** More › Two-step sign-in: as well as the password, signing in asks for a 6-digit code from a phone app. A spare phone can be added. New Admin passwords need 12 characters.
- **Why:** A password alone opened every client's name, address and health answers.
- **Built in:** PR #184, same migration, ADR-131. Checked in the database, not only on the screen.
- **For a general therapist app:** required for every therapist, not a choice.

### Test copy
- **What it does:** Each update's preview link uses a separate database with made-up clients, with a yellow TEST COPY strip on every page.
- **Why:** Previews used to share the live database, so a test booking was a real one.
- **Built in:** PR #184, `docs/TEST_COPY.md`, ADR-131.
- **For a general therapist app:** set this up on day one, before the first real client.

### Site check every half hour
- **What it does:** A GitHub check confirms every half hour that the live site and database answer.
- **Built in:** PR #38 (`.github/workflows/site-check.yml`).

### Safety rules in the database
- **What it does:** Every booking and payment change is recorded in a history nobody can edit; every table states its own permissions; clients only ever see their own data.
- **Why:** Money records must be trustworthy and private.
- **Built in:** `20260923184500_command_audit_outbox.sql`, PR #8 (ADR-018), PR #71 (`20261111100000_explicit_table_grants.sql`, ADR-075). See `docs/SAFETY_NET.md`.

### Security limits (holding times, AI sign-in, protected pages)
- **What it does:** One internet connection (or one AI assistant's account) can hold at most 4 times at once, so a script cannot block the whole calendar. The AI-assistant consent page only offers Allow to Claude, ChatGPT or an assistant on the client's own computer, and says where the client goes back to. The Admin, account, consent and password pages cannot be framed by another site.
- **Why:** Found in the 29 Nov 2026 security check: anyone could hold every free time with made-up browser keys, and a fake "assistant" could trick a client into handing over their sign-in.
- **Built in:** PR (this one), migration `20261230100000_security_hold_limits.sql`, ADR-118. Replaces the stale PRs #90 (consent part) and #95.
- **For a general therapist app:** the hold limit (4) could be a setting; the list of known assistants would need updating as new ones appear.

---

## Not built yet (ideas on record)

- Half-hour sessions for extra people in a group booking (for example 1.5 h + 30 min).
- A "next booking" alert with one-tap directions after a session ends.
- Clients setting up repeating bookings themselves.
- Open PRs not merged: #7 (admin audit plan), #74 (slow sign-in way out), #90 (security fixes; consent check now done in ADR-118), #95 (replaced by ADR-118).
