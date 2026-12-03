# SkillLoop bug log

Bugs 1–9 are from Report 4 (weeks 7–8). Bugs 10 onward are from weeks 9–10.
Severity: High = wrong data or security, Medium = error or broken flow a student hits, Low = cosmetic or rare.

| # | Bug | How found | Severity | Status |
|---|-----|-----------|----------|--------|
| 1 | Line breaks in explanations collapsed into one paragraph | Manual test (Report 4) | Low | Fixed (8d746ad) |
| 2 | Header wider than the screen at 320–375px; Write and Sign out cut off | Manual test on phone width (Report 4) | Medium | Fixed (79d29dd) |
| 3 | Title over 120 characters showed a raw database error | Manual test (Report 4) | Medium | Fixed (d59e07e) |
| 4 | Double-click on Helpful: raw duplicate-key error, count showed 0 but 1 vote saved | Manual test (Report 4) | Medium | Fixed (cc24d8d) |
| 5 | Explanation over 4000 characters showed a raw database error | Manual test (Report 4) | Medium | Fixed (36d1034) |
| 6 | iPhone zoomed in when tapping a form field (text under 16px) | Manual test on iPhone (Report 4) | Low | Fixed (29f48a3) |
| 7 | Tabs and buttons 36–39px tall, below the 44px tap target | Manual test on phone width (Report 4) | Low | Fixed (c327f4d) |
| 8 | One 515 KB JavaScript bundle; app loads every profile, post, vote and comment at once | `npm run build` output (Report 4) | Medium | Fixed (Step 6: pages and libraries load separately, largest file 259 KB; posts load 20 at a time with only their votes and comments) |
| 9 | oxlint: 3 warnings (only-export-components ×2, set-state-in-effect) | `npx oxlint` (Report 4) | Low | Fixed (Step 7: 0 warnings) |
| 10 | Double-click on Accept/Decline sent two updates; second showed "This request was already answered" | Code review + double-click test (Step 1) | Medium | Fixed (Step 1) |
| 11 | Double-click on Send request sent two requests; raw duplicate-key error | Code review + double-click test (Step 1) | Medium | Fixed (Step 1) |
| 12 | Raw database errors shown in help requests, comments, replies, delete, edit profile, onboarding and sign-in | Code review (Step 1) | Medium | Fixed (Step 1) |
| 13 | Help requests and their status do not update until the page is reloaded | Two-account test (Step 1) | Medium | Fixed (Step 2, Supabase Realtime) |
| 14 | Double-click on Reply posted the same reply twice (no database rule stops duplicate replies) | Double-click test (Step 1) | Medium | Fixed (Step 1) |
| 15 | Double-click on Comment sent two ratings; raw duplicate-key error | Double-click test (Step 1) | Low | Fixed (Step 1) |
| 16 | Database accepts a help request to a student who does not teach that subject (app never offers it, but the API allows it) | Two-student database test (Step 1) | Low | Fixed (Step 5: database rejects it, check_help_request_safety) |
| 17 | Load-error banner showed raw text ("JWT issued at future") and a developer-only setup hint to students | Two-account test after Supabase project was restored (Step 1) | Low | Fixed |
| 18 | On iPhone, opening the keyboard in a long chat makes the top bar and message box jump; the box hides behind the keyboard for 1–2 s; the chat also jumps when a new message arrives | Real-phone screen recordings (Step 2) | Medium | Fixed |
| 19 | No tab is highlighted on the chat page (it belongs to Help) | Real-phone screenshot (Step 2) | Low | Fixed |
| 20 | Keyboard closes after every Send, so each message needs an extra tap on the text box; sent messages only appear after the server replies | Real-phone test by student tester (Step 2) | Medium | Fixed |
| 21 | Text typed while the previous message was still sending was wiped when that send finished | Code review while fixing #20 (Step 2) | Medium | Fixed |
| 22 | A student could create a help request that was already "accepted" and open a chat with anyone without the helper agreeing (the database did not check the status of new requests) | Code review of the request rules (Step 3) | High | Fixed (Step 3: new requests are forced to pending) |
| 23 | After a request was resolved, the student could not ask the same helper about the same subject again (the card kept showing the old request) | Student tester, two-account test (Step 3) | Medium | Fixed |
| 24 | Help page became a long mixed list: every request ever sent or received was shown above and below the helper search | Student tester, two-account test (Step 3) | Medium | Fixed |
| 25 | Help request failed silently on iPhone: the error only showed in a 2.8 s toast at the bottom, hidden behind the keyboard, and the real error was not logged | Pilot test, 22 Nov | High | Fixed (error shown inside the request form; every error is logged to the console; phone toasts moved to the top) |
| 26 | If refreshing reputation failed after a post was saved, the form said it failed, so the student could post it again | Pilot test, 22 Nov (code trace) | Medium | Fixed (the saved post counts as success; the refresh error is only logged) |
| 27 | A new help request could appear twice (Realtime event and insert reply both added it) | Pilot test, 22 Nov (code trace) | Low | Fixed |
| 28 | Sign-up with email confirmation on showed a developer message ("Turn it off in Supabase Auth settings"); "Email not confirmed" and "Invalid login credentials" were shown raw | Pilot test, 22 Nov (code trace) | Medium | Fixed (plain messages for students) |
| 29 | Profile load error showed a developer hint (run schema.sql) to students | Pilot test, 22 Nov (code trace) | Low | Fixed (hint only in development) |
| 30 | Subject filter was a dropdown inside the page that students did not notice (2 of 5 testers); tapping the Feed tab also reset it | Pilot test, 22 Nov | High | Fixed (sticky row of subject chips under the header, scrolls sideways on phones; last choice remembered) |
| 31 | Students did not see how to post an explanation (only a small "Write" tab); empty or filtered feed gave no way to start | Pilot test, 22 Nov | Medium | Fixed (big "Write an explanation" button on desktop, floating "+ Write" button on phones, empty feed shows the same button; Write starts in the filtered subject) |
| 32 | App felt laggy on phones: on start it waited for the profile before loading data, then loaded each feed page in two steps (posts, then votes and comments) — 3 round trips in a row before the feed showed | Pilot test, 22 Nov (code trace + timing) | Medium | Fixed (profile, app data and first feed page start together; votes and comments come with the posts; preconnect to Supabase: 1 round trip. Measured, production build, signed in, Math feed at 375 px, 3 reloads: feed data ready 1185/615/558 ms before → 178/309/197 ms after; requests in first 5 s 19 → 11) |
| 33 | Every vote reloaded the whole reputation view (all posts × all votes) | Pilot test, 22 Nov (code trace) | Low | Fixed (reputation updated locally after a vote) |
| 34 | No indexes for the feed, review and profile lists (filter + newest first) | Pilot test, 22 Nov (schema review) | Low | Fixed (migration 009) |
| 35 | Security Advisor CRITICAL: view helper_rating_summary ran with its owner's rights (security definer view) | Supabase Security Advisor (pilot test, 22 Nov) | High | Fixed (migration 010: view is security_invoker; averages come from a function in a private schema the API does not expose; tested: other students still see averages, not single ratings) |
| 36 | Advisor warning "Auth RLS Initialization Plan": auth.uid() re-run for every row in 28 policies | Supabase Advisor (pilot test, 22 Nov) | Low | Fixed (migration 011 wraps it as (select auth.uid()); tested: policies identical apart from the wrap) |
| 37 | Students asked for profile pictures (only initials existed, all the same colour) | Pilot test, 22 Nov | Low | Done (private `avatars` bucket, jpg/png/webp up to 2 MB, cropped to 256×256 in the browser which also removes GPS data; initials in a per-person colour as fallback; teachers/admins can remove a student's picture from the feed or a report; migration 012, policies tested locally) |
| 38 | Avatar links: one network error hid all pictures for ~1 h, and a page left open over an hour lost its pictures for good | Code review of #37 | Medium | Fixed (failed links retried after 15 s; an expired link is renewed, at most once a minute) |
| 39 | Early feed request: a failed one broke the first feed load, and after a quick sign-out/sign-in it could be reused for the next account | Code review of #32 | Medium | Fixed (falls back to a normal request; cleared on sign-out and after 10 s) |
| 40 | A teacher could remove an admin's picture when the admin's role was "student" | Code review of #37 | Low | Fixed (migration 012: admins are excluded from teacher removal) |
| 41 | The app reloaded the profile on every repeated SIGNED_IN event from Supabase (seen every 1–3 s in the test browser, and each time a phone brings the tab back), re-rendering the whole app | UI check after pilot fixes (network log) | Medium | Fixed (profile reloads only when the account changes) |
| 42 | Subject chips: on desktop the row ran off the edge; on phones the selected chip was not scrolled into view; a subject opened from a link or Back was not remembered | UI check at 375 px and desktop | Low | Fixed (chips wrap on desktop; instant scroll to the selected chip; subject on screen is remembered) |
| 43 | Profile header squeezed into a narrow column at 375 px once the photo controls were added | UI check at 375 px | Low | Fixed ("Edit profile" gets its own row on phones) |
| 44 | After a finished chat the helper card kept showing the old request and an "Ask again" button; students wanted a fresh "Ask for help" with old chats kept for review | iPhone test, 3 Dec | Medium | Fixed (resolved requests leave the card; "Past chats with …" opens them under Requests → Past chats; declined still blocks asking again) |
| 45 | Chat on iPhone: the message box was below the first screen (had to scroll to find it) and was hidden by the keyboard while typing | iPhone test, 3 Dec (screenshots) | High | Fixed (on phones the chat fills the screen above the keyboard, only messages scroll; Report/Block hide while typing; no autofill bar on the message box) |
