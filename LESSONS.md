# VadMassage booking app: lessons learned

Last updated: 2 January 2027 (live audit: alarms, two-step sign-in, test copy).

`FEATURES.md` says **what** the app does. This file says **what went wrong** while building it, **why**, and the **rule** that stops it happening again. It is written for Vadim's separate therapist app: before building a feature there, read the lessons for that area here, so the new app starts with the fix instead of the bug.

Each entry has:
- **What went wrong:** what Vadim or a client actually saw.
- **Why:** the real cause, in plain words.
- **Rule:** what to do from now on, here and in any new app.
- **Where:** the pull request ("PR") that fixed it, and the decision record (ADR, in `docs/DECISIONS.md`) when there is one.

**Keeping this file current (standing rule):** every pull request that fixes a bug adds or updates its entry here, in the same PR. See `AGENTS.md`.

## The ten rules to remember most

If you read nothing else, read these. Each one comes from a real bug below.

1. **Never rely on someone pressing a button to make the app work.** Vadim never presses "Complete", so anything that waited for it silently broke. Work it out from facts the app already has (paid, and the time has passed).
2. **Work out "how much is still to pay" in one place**, and use it everywhere: screens, emails, reminders, marking paid, fees. Vouchers, part payments, extras and removed fees all broke code that assumed "the client pays the whole price".
3. **A date that ends something ends at the end of that day, in London time.** Not at the time of day it was bought, and not in server (UTC) time.
4. **The owner always comes first.** Nothing a client is doing (a held time, an open page) may stop Vadim booking.
5. **A client's own held time must never block that same client.**
6. **A change that has money attached is locked** until the money is sorted: no cancelling, moving or removing it quietly.
7. **Test on a real phone,** with a finger, on a slow connection, in Gmail and on an iPhone. Several bugs only showed there.
8. **Tests must not depend on today's date or the time of day.** Fix the date inside the test.
9. **After building, a separate fresh reviewer tries to break it.** Almost every "fresh audit" found real bugs before clients did.
10. **Database changes go live in the right order,** and are checked on the live database afterwards, not just written.

---

## 1. Who can book, and which times are offered

### Regular clients were treated as new clients
- **What went wrong:** Jeannie, with two paid visits behind her, could not book a second future session, and regular clients were not offered cash. 16 clients were affected.
- **Why:** "Returning client" meant "has a booking marked Completed". Vadim never presses Complete, so in the live database no booking had ever been completed, and everyone counted as new.
- **Rule:** decide things from facts the app records by itself. A past visit counts when it is paid and its time has passed. Never make a rule depend on an extra button the owner may not press.
- **Where:** PR #129, ADR-100.

### A client's own held time blocked her
- **What went wrong:** Chowee held Thursday 15:00 as a guest, then signed up in a new tab. The page offered her 12:30, which was only possible because of her own hold; pressing it released the hold, 12:30 stopped being valid, and she was refused, round and round until the hold ran out.
- **Why:** the list of free times counted her own hold as someone else's booking, while the "hold this time" step did not. The two parts of the app used different rules.
- **Rule:** "which times are free" and "can I hold this time" must use exactly the same rule, and a person's own hold never counts against them. Every time shown must be one that can really be taken.
- **Where:** PR #92.

### Vadim could not book because of a client's held time (his own test)
- **What went wrong:** Vadim could not book a client on Wed 2 Dec because 19:00 was held on the booking page. The person holding it was Vadim himself, testing.
- **Why:** a client's hold on the booking page blocked the Admin the same way a real booking does, and a hold lasted for minutes even after the page was closed.
- **Rule:** the owner can always book over a hold (only real bookings block). A hold lasts only while the client is actually on the page. If the owner takes the time, the client is told kindly "that time has just been taken", never double booked. When releasing holds, release only the ones that really overlap, or you set off a chain reaction.
- **Where:** PR #169, ADR-120.

### A freed time in the middle of the day could never be booked
- **What went wrong:** on Sunday 13 Dec a client moved from 14:00 to 19:30. The freed 14:00 was never offered to anyone.
- **Why:** "Chain" days only offered times at the two ends of the day's run of bookings, never the gaps inside it.
- **Rule:** when a booking is moved or cancelled, check that the time it frees can be offered again. Test "cancel in the middle" as well as "book at the end".
- **Where:** PR #172, ADR-122.

### "This clashes with a booking" when it did not
- **What went wrong:** changing a day's hours warned about a clash with a booking that sat well inside the hours.
- **Why:** the check included the hour of travel before the first booking, which often falls before the day opens.
- **Rule:** working hours only have to hold the treatment itself. Travel time matters for blocked time and for fitting bookings together, not for "is this inside my hours".
- **Where:** PR #32.

### Anyone could hold every free time
- **What went wrong:** found in the security check, not by a client: a script could hold every free time again and again with made-up browser keys, so nobody could book.
- **Why:** holding a time had no limit per person or connection.
- **Rule:** anything a visitor can do without signing in needs a limit (here: 4 held times at once per internet connection, or per account for AI assistants).
- **Where:** PR #167, ADR-118.

### A safety question could be walked round (found before it went live)
- **What went wrong:** the new health check stopped a client at the front door but had side doors. Adding a person and answering "none" took away a note Vadim had still to look at. "Nothing has changed" skipped back past a booking for a child to the parent's older answer, and could carry a "not now" answer into a new booking. Payment details for a later session, an extra or a voucher still went out as if all was fine.
- **Why:** each path was checked on its own. Nobody asked "what else can change this, or send a message about it, while we wait?"
- **Rule:** when something waits for the owner's yes, only the owner may end the wait, whatever the client does next. List every message and every button that touches that booking and check each one while it waits. "Same as last time" may only use the very latest answer.
- **Where:** found by the independent check, fixed in the same PR as the feature (ADR-126).

## 2. Money and payments

### A gift voucher booking with something left to pay could not be marked paid
- **What went wrong:** "Verify transfer", "Paid", "Cash received" all stopped with "Payment amount needs review" on voucher bookings. Clients saw the whole price as still to pay, alerts named the whole price, a no-show suggested a fee on money the voucher had paid.
- **Why:** each of those places worked out the amount on its own, assuming "the client pays the full price".
- **Rule:** one calculation of "what is still to pay", used by every screen, email, reminder, fee and check. When a new way of paying is added (voucher, part payment, extra time, removed fee), walk through every place that names an amount.
- **Where:** PR #135 (9 fixes), ADR-104; again in PR #143 (Edit booking on a voucher cheaper than the voucher) and PR #139 (alerts).

### A voucher ended at the wrong time, or came back already ended
- **What went wrong:** a voucher stopped working at the time of day it was bought, not at the end of the day printed on it. A voucher given back after Vadim cancelled (for example when ill) could come back already expired.
- **Why:** the end was worked out from the moment of payment, not from the printed day, and giving it back did not add time.
- **Rule:** an end date means 23:59:59 London time on that day. When something is given back through no fault of the client, it comes back with time left (here, at least 30 days).
- **Where:** PR #135, ADR-104.

### The travel fee could not be removed while a transfer was only "said sent"
- **What went wrong:** Fash pressed "I've sent it" but would pay later; Vadim could not take the travel fee off.
- **Why:** the app treated "client says sent" as if the money had arrived, and refused to change a paid amount.
- **Rule:** money "said sent" is not money received. Treat it as unpaid for changes, and tell the client plainly what to do if they already sent the old amount.
- **Where:** PR #160.

### Clients did not type the long payment reference
- **What went wrong:** Vadim could not tell which session a transfer was for, especially with several sessions paid one at a time.
- **Why:** the reference (VDM-...) was long, and clients skip things that look like codes.
- **Rule:** a payment reference must be short and meaningful to the client (here, the session day: "Sat 12 Dec"), and fit every bank's reference box (18 characters in the UK).
- **Where:** PR #170, ADR-121.

### The Income calendar hid money still to come
- **What went wrong:** Sun 22 Nov had one paid and one unpaid £125 booking; the calendar showed only £125.
- **Why:** each day square showed one amount: paid if anything was paid, otherwise what was owed.
- **Rule:** when a day (or a client, or a month) can be part paid and part not, show both parts. Check every summary with a mixed example.
- **Where:** PR #144.

### Admin messages left out the Wise link and bank note
- **What went wrong:** WhatsApp reminders and the share message sent from the Admin had old bank details, without the saved note or the Wise link.
- **Why:** they read the bank details with a function that only answers clients. For the Admin it returned nothing, and the app quietly fell back to old built-in details.
- **Rule:** when a function returns nothing, do not quietly use an old fallback; check who is allowed to call it. Test messages from the Admin's side as well as the client's.
- **Where:** PR #164, ADR-115.

### Money could be undone after it had changed hands
- **What went wrong (found in review):** a booking with extra time could still be cancelled, moved or marked no-show, and extra time paid in cash could be removed.
- **Why:** the new money part was added without locking the actions that would leave it orphaned.
- **Rule:** once money is attached to something, lock the actions that would break the link, both on screen and in the database.
- **Where:** PR #138, ADR-106.

### Income counted voucher money twice
- **What went wrong (found in review):** a future voucher session was counted in "Expected" twice.
- **Why:** voucher money was counted when bought and again when used.
- **Rule:** decide once when each kind of money counts as income (vouchers: when used, marked used or ended unused) and count it only then.
- **Where:** PR #143, ADR-108.

## 3. Messages and emails

### Gift emails showed "{link}" instead of a button
- **What went wrong:** in Gmail and iPhone Mail, the gift recipient saw the text `{link}` and had nothing to press.
- **Why:** the email builder only turned `{link}` into a button when it was on the same line as other text. The plain-text version was fine, so the bug hid.
- **Rule:** look at every email as the client will see it, in Gmail and on an iPhone, not just the plain text. Test each template's placeholders.
- **Where:** PR #150.

### Gift emails landed in Promotions or Junk
- **What went wrong:** the test gift email went to Gmail's Promotions tab.
- **Why:** a generic subject and sender name look like marketing.
- **Rule:** personal subject ("Tom has sent you a gift"), a person's name as the sender, and a tip to the buyer to tell the recipient to check Promotions or Junk.
- **Where:** PR #154, ADR-110.

### The recipient's email said "at ." with no address
- **What went wrong:** "Your appointment is booked ... at ." on gift bookings.
- **Why:** the address was read from a place gift bookings did not fill in.
- **Rule:** every message that uses a blank must have a test where that blank comes from each kind of booking (normal, gift, Admin-made, AI-made).
- **Where:** PR #135.

### Bold marks broke inside names and receipts
- **What went wrong (found in review):** making the amount bold (`*£125*` for WhatsApp) put stray stars inside a bold treatment name and into receipts.
- **Why:** the bold marks were added to text that was already formatted or was meant to stay plain.
- **Rule:** add formatting at the last moment, only for the channel that uses it, and keep receipts plain.
- **Where:** PR #165, ADR-116.

### "Reference:" was mistaken for the payment reference
- **What went wrong:** with a new short payment reference, the old "Reference: VDM-..." line at the bottom of messages could be typed into the bank instead.
- **Rule:** never use the same word for two different things in client messages. Here it became "Booking reference".
- **Where:** PR #170, ADR-121.

## 4. Screens and phones

### Edit hours would not scroll on Android
- **What went wrong:** on Vadim's phone, the Edit hours screen would not scroll past 14:00.
- **Why:** the half-hour blocks caught every finger movement (so you could slide across them), so a swipe never scrolled the page.
- **Rule:** on a phone, a swipe scrolls. Sliding to select needs a press-and-hold first. Test with real touch, not a mouse.
- **Where:** PR #86, ADR-080.

### "Telegram updates" appeared many times on a client's page
- **What went wrong:** the same box repeated, more copies each time something on the page changed.
- **Why:** three parts of the page shared the same internal name (React "key"), which confuses React.
- **Rule:** parts side by side on a page each get their own key. An automatic test now checks every screen for this.
- **Seen again:** the booking page's times (27 Dec 2026, in the preview only): the second part with the same name was in another file, where the test does not look. So the times have a name of their own ("times-" and the date), and any part handed in from another file needs one too.
- **Where:** PR #134, PR #182.

### Clients could not find the cash option
- **What went wrong:** a client said there was no way to pay cash. There was, as a small link far below the bank details.
- **Rule:** a real choice is shown as a choice, at the top ("How would you like to pay? Bank transfer / Cash"), never as a small link at the bottom.
- **Where:** PR #96.

### "Earlier appointments" made the list jump
- **What went wrong:** loading the month before pushed today out of view; Calendar then jumped to the oldest day.
- **Rule:** when adding things above what the person is looking at, keep their place. A "home" button always goes back to today.
- **Where:** PR #98.

### A slow page was never announced to screen readers
- **What went wrong:** opening an Admin page moved focus to the hidden heading of the page just left.
- **Why:** the app looked for the heading before the new page had arrived.
- **Rule:** wait for the new page to be visible (by time, not a fixed number of frames: phones on slow connections take seconds).
- **Where:** PR #31.

### The gift QR code could not be used on the recipient's own phone
- **What went wrong:** in the iPhone test, the recipient opened the gift on the same phone that would need to scan its QR code.
- **Rule:** anything shown on a phone needs a tap-able button and a Copy button, not only a QR code.
- **Where:** PR #155.

### An example phone number looked like a number already filled in
- **What went wrong:** the empty Contact number box on the booking page showed "07700 900123" in bold, like typed text. A client could think their number was already there. The gift pages did the same with "Mum", "Anna" and a sample code.
- **Why:** the example was a bare value with no word saying so, and it took the heavy weight of the box's label.
- **Rule:** an example inside a box starts with "Example:" and looks lighter than what a person types.
- **Where:** PR #179.

### The booking page became too large on an iPhone
- **What went wrong:** in Vadim's iPhone test on 22 December 2026, the page after the contact details was zoomed in and cut off on the right, and had to be zoomed out by hand.
- **Why:** an iPhone zooms in whenever a box with text smaller than 16px is tapped, and stays zoomed on the next page. The boxes were meant to be 16px, but a stronger rule made them copy their label's 14px.
- **Rule:** text in every box is at least 16px, checked in the browser (the real size on screen, not the one written in the code).
- **Where:** PR #179.

### A new booking was lost among 79 alerts
- **What went wrong:** Vadim got the Telegram message about a booking, but could not see it in the app. The Alerts number said 79 and the booking was one line in the list.
- **Why:** an alert was only "read" when opened on the Alerts page. Confirming, checking a payment or cancelling elsewhere left its alert unread, so the number only ever grew and stopped meaning anything.
- **Rule:** a number on a badge counts only what still needs the person, and goes down by itself when the thing is dealt with, wherever that happens. What needs action is worked out from the booking itself, not from whether a message was opened. The most important event of the business gets its own place on the first screen. And when a list of what needs doing cannot be loaded, say so: an empty list must never look like "all clear".
- **Where:** ADR-127, `20270107100000_new_booking_card.sql`.

### The person booking was called "Guest 1"
- **What went wrong:** the client had already given their name, but "Who is it?" offered "Guest 1" and "Guest 2".
- **Why:** names were only used when typed again on the preferences step.
- **Rule:** never ask for, or hide, something the client has already told us.
- **Where:** PR #179.

### A full details page said "Please fill in everything"
- **What went wrong:** on 28 December 2026 Vadim signed in on his phone with an account that had never booked. Every box on "Your details" was filled in, but Continue only said "Please fill in everything that is not marked optional". Also, a new client typing a phone number had the box locked after the first digit, until they pressed "Edit my details".
- **Why:** the account had no name yet, so loading its saved details failed. The email on the screen came from the sign-in, but the booking's own copy of it was still empty, and that copy was the one checked. The lock looked at what was in the boxes, not at what was saved on the account.
- **Rule:** check the same value the person sees. A message about something missing names the box. Lock a box only for what is really saved, never for what is being typed. A new account with nothing saved is normal, not an error. Test typing key by key, not only pasting.
- **Where:** PR #185.

## 5. Database changes and going live

### Supabase stopped giving new tables their permissions automatically
- **What went wrong:** a database rebuilt from scratch could not reach bookings, payments or the email queue.
- **Why:** from 30 Oct 2026 Supabase no longer grants access to new tables by itself; most tables had relied on it.
- **Rule:** every database change that creates a table states that table's permissions itself, in the same file. A test checks it.
- **Where:** PR #71, ADR-075.

### Two database changes had the same number
- **What went wrong:** two migrations were both numbered `20261120100000`.
- **Why:** two pieces of work were built at the same time and picked the same number.
- **Rule:** before opening a PR, check that the new migration number is not already used on main.
- **Where:** PR #102.

### The app and the database must go live in the right order
- **What went wrong (avoided):** the new booking page sent something the old database function refused; deploying the page first would have broken availability.
- **Rule:** say in each PR which goes first. Usually the SQL is applied before the PR is merged, and the app should still work (quietly, with less) if the SQL is not there yet.
- **Where:** PR #92.

### Editing an old copy of a database function undid later changes
- **Rule (learned during the gift voucher fixes):** before changing a database function, copy it from the live database (checked by fingerprint), not from an older file, so the change does not quietly wipe out a later fix.
- **Where:** PR #135, PR #129.

### Checking that SQL is really live
- **What went wrong:** after Vadim ran SQL, functions looked "different" from the files even though they were applied.
- **Why:** the Supabase SQL Editor changes spaces, and Vadim pastes copies without comments. Big files are also over the Editor's size limit.
- **Rule:** compare live functions after removing comments and spaces. Split large SQL into parts under about 30 KB, numbered in order, and say "safe to run again" only when it is.
- **Where:** full SQL audit 15 Nov 2026; part files in every large PR since #133.

### A test link that used the real clients
- **What went wrong:** every update's Vercel preview link was joined to the live database. A test booking there would have been a real one.
- **Why:** the database settings in Vercel were ticked for Production and Preview together, on the first day, before there were real clients. Nobody looked again once the app went live.
- **Rule:** make a separate test copy before the first real client. Mark it on every page, and make a preview refuse to build if it points at the live database.
- **Where:** PR #184, ADR-131, `docs/TEST_COPY.md`. Found in the live audit of 27 December 2026.

### A half-hourly check that ran five times a day
- **What went wrong:** the site check was believed to run every half hour. GitHub really ran it four or five times a day, with gaps of up to eight hours. The every-minute sender could also have stopped with nobody told.
- **Why:** nobody compared the plan with the list of real runs, and the check asked only "does the door answer?", not "did the work happen?".
- **Rule:** an alarm is not finished until you have seen it run on time and seen it go off. Every automatic job leaves a "last ran at" mark, and something outside the app watches it.
- **Where:** PR #184, ADR-131.

## 6. Tests

### Tests that failed only at certain times, or on Wednesdays
- **What went wrong:** tests failed between 23:30 and midnight, or only when run on a Wednesday, while the app was fine.
- **Why:** test bookings were made "a few hours from now" (which could cross midnight) or "38 days from now" (a Saturday, a closed day, when run on a Wednesday).
- **Rule:** tests set their own date, time and working hours, and put things back afterwards. Never depend on when the test runs.
- **Where:** PR #19, PR #24; also the Edit booking test made hour-independent in PR #151.

### A fix is only proven by a test that failed before it
- **Rule:** for every bug, first write a test that shows the bug (fails on the old code), then fix it. Most PRs above say "fails without the fix".

## 7. Security

### Fake AI assistants and framed Admin pages
- **What went wrong (found in the security check):** anyone could register a fake "AI assistant" with any name for the AI booking sign-in, and another website could show the Admin pages inside its own page.
- **Rule:** only allow known assistants (here Claude and ChatGPT) and check where the client is sent back to. Admin, account and password pages refuse to be shown inside other sites.
- **Where:** PR #167, ADR-118.

## 8. How the work is done

These are not bugs in the app, but lessons about how to build it.

- **A fresh reviewer finds what the builder misses.** "Fresh audit" fixes caught real problems in almost every big feature: gift vouchers (#135, #143), extra time (#138), To check (#139, #163), alerts (#139, #140), removing travel fees (#159), bold amounts (#165), the AI connector (#166), security (#167), holds (#169), payment references (#170) and chain gaps (#172).
- **Write the "what ifs" before building.** Most money bugs were a "what if" nobody wrote down: what if a voucher pays part, the client says they paid but hasn't, the session is cancelled after extra time, the owner never presses Complete.
- **Try it on real test data on the live site, on real phones.** The gift test on Vadim's wife's iPhone found the Promotions tab and the QR problem.
- **Real names help.** Each bug report above started from a real person and a real day ("Jeannie, Sun 6 Dec"). Keep that habit: it makes the cause easy to find.
