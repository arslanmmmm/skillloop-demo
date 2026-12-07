# SkillLoop: pilot feedback fixes, full report (22 Nov – 7 Dec)

**In short:** all 6 items from the 22 Nov pilot test are fixed and live on
https://skillloop-demo.vercel.app, together with fixes from two iPhone tests
and seven code-review passes.

- **Code:** 27 commits on `main` (45 files changed). Each passed `npm run build`
  and `npx oxlint` with 0 warnings and was checked at 375 px and on desktop.
- **Database:** 10 new migrations (009–018), all run on Supabase. A read-only
  safety check (`supabase/checks/verify_safety_rules.sql`) confirms every rule
  is in place.
- **Bug log:** 39 new entries, #25–63 in [bug-log.md](bug-log.md).

## 1. The 6 pilot items

### 1. Help request failed / missing posts (HIGH)
- **Cause:** a failed request showed its error only as a 2.8-second toast at the
  bottom of the screen, hidden behind the iPhone keyboard. Nothing was logged.
- **Missing posts:** no code path showed "posted" without the database saving
  it. Most likely, testers used the **Comment** box, whose button says
  "Posting…".
- **Fixed:**
  - Errors now appear inside the form, next to the button, and every error is
    logged.
  - On phones, messages appear at the top of the screen.
  - Plain messages for an unconfirmed email and a wrong password.
  - A saved post can no longer report "failed".

### 2. Subject filter hard to find (HIGH)
- A sticky row of subject chips under the header. It scrolls sideways on phones
  and wraps on desktop.
- The selected chip is filled, and the choice is remembered after Back and when
  you return to Feed.

### 3. Posting not obvious (MEDIUM)
- A large **Write an explanation** button on desktop, and a floating
  **+ Write** button on phones.
- An empty or filtered-out feed shows a prompt with the same button, and Write
  opens in the filtered subject.

### 4. Site felt laggy (MEDIUM)
- **Cause:** on start, the app made 3 requests one after another. It also
  reloaded the whole reputation view after every vote, and (already broken on
  `main`) kept reloading the profile every few seconds.
- **Fixed:**
  - Everything now starts in parallel (1 round trip).
  - Votes and comments come with the posts.
  - The connection to Supabase opens early.
  - Database indexes added, and needless re-renders removed.
- **Measured** (production builds, signed in, Math feed at 375 px, 3 reloads):

| | Before | After |
|---|---|---|
| Feed data ready | 1185 / 615 / 558 ms | 178 / 309 / 197 ms |
| Requests in the first 5 s | 19 | 11 |

- **Region:** Supabase answered through Cloudflare's Hong Kong edge in about
  55 ms once connected, which points to an Asian region. Confirm it in Project
  Settings → General.

### 5. Profile pictures (LOW)
- A **private** storage bucket: JPG, PNG or WebP only, up to 2 MB, and only
  signed-in users can see pictures.
- Pictures are cropped to 256 px in the browser, which also removes GPS data.
- When there's no picture, initials show in a coloured circle.
- Pictures appear in the feed, comments, profile, Help and chat.
- Only **admins** can remove someone else's photo (the owner's decision after
  the iPhone test).

### 6. Security Advisor
- The CRITICAL warning is fixed: the ratings view now runs with the viewer's
  rights, and helper averages still work.
- The "Auth RLS Initialization Plan" warnings are fixed in 28 access rules,
  plus 5 teacher checks, without retyping any of them.

## 2. iPhone tests

**First test (3 Dec):**
- After a finished chat you get a normal **Ask for help**, and old chats are
  under *Past chats*.
- The chat **opens with the message box visible** and keeps it **just above
  the keyboard**.
- Chrome's autofill bar is switched off on the message box.

**Second test:**
- Report and Block are now **small grey text on the right**, the same on phone
  and desktop. This design came from the ECC accessibility review.
- Only admins remove photos.
- The chat page can move a little, so Chrome's bottom bar comes back.
- Requests are re-checked every 20 s and chats every 10 s, in case live
  updates get lost.

## 3. Reviews (ECC agents)

Seven review passes in all: code, React (twice), accessibility (twice,
including the Report/Block design), security, database, silent failures and
performance. Main findings, all fixed:

- **"All" chip did nothing** after picking a subject (introduced during these
  fixes).
- **Live updates stopped silently** when a phone slept. The app now reloads
  when it reconnects and when you come back to the app, and shows
  "Reconnecting…" while live updates are down.
- **Errors shown only as toasts** (Accept/Decline, Resolve, rating): they now
  appear next to the button.
- **A slow profile answer could bring back a signed-out account's profile.**
  Only the newest answer now counts.
- **Database:** safer function settings, and teacher checks run once per query
  instead of once per row.
- **Accessibility:** a proper chat heading, focus that doesn't get lost, and
  messages announced as a log.
- **Security review:** no critical or high issues.

## 4. Safety rules that were missing on the live database

- The live access rules (from a `pg_policies` CSV export) were compared with
  the repo, then a read-only check, `supabase/checks/verify_safety_rules.sql`,
  was written. It now covers 19 rules.
- It found two parts of migration 006 that had never fully applied:
  - **Teachers could read and close reports about themselves.** Fixed in
    **014**.
  - **Teachers could send help requests, and students could ask teachers who
    weren't approved yet.** Fixed in **015**.

## 5. Scaling past 1000 rows (bug #54, PR #1)

- Start-up used to load **every** student, which would silently cut off at
  about 330 students (Supabase returns at most 1000 rows per request).
- It now loads only what each screen needs, and Help uses a database search
  (**017**) that ranks helpers exactly as before.
- This exposed a gap, the "no asking again after a decline" rule. It's now
  enforced by the database in **018**.

## 6. Migrations (all run on Supabase)

| # | What it does |
|---|---|
| 009 | Feed indexes |
| 010 | Ratings view runs with the viewer's rights (Security Advisor CRITICAL) |
| 011 | `auth.uid()` checks run once per query (28 rules) |
| 012 | Profile pictures: bucket, storage rules, `avatar_url` |
| 013 | Teacher/admin checks once per query, safer function settings, index |
| 014 | Teachers can't see or close reports about themselves |
| 015 | 006's help-request rules restored |
| 016 | Only admins remove someone else's photo |
| 017 | Database helper search (bug #54) |
| 018 | No asking again after a decline |

Every migration only adds or tightens rules, changes no data, is safe to run
twice, and was tested on a local copy of the database before it was run on
Supabase.

## 7. Still open

- **School code at sign-up:** anyone can create an account and see students'
  names, grades and photos. This should be done **before inviting more
  students**.
- **Photos uploaded straight to Supabase** (bypassing the app) keep their GPS
  data. The school code above reduces this risk.
- **Bug #60:** why live updates sometimes get lost. The 20-second re-check
  covers it for now.
- **A teacher with more than 1000 help requests** would still hit the row
  limit. That's unlikely for now.
- **Four indexes from 009 are now redundant.** Dropping them is safe but
  optional; they were left because no destructive SQL was wanted.
