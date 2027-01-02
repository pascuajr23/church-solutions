# Roadmap

What is live, what comes next, and what waits on a decision.

## ✅ Live

- [x] Church ID with QR code and barcode, on phones and printed cards
- [x] Public home page, sign-up for oneself or a family, guardian consent
- [x] One scanner for check-in and check-out, by camera or USB scanner
- [x] Self check-in station, phone check-in, check-in by name
- [x] Offline check-in with review of refused scans
- [x] Undo at the scanner
- [x] Events of every kind from one form: sessions, whole days, capacity, notices
- [x] Conferences and retreats: fees, rooms, buses, tables
- [x] Volunteer teams, rotations, availability
- [x] People: family, D-groups, ministries, GLC, care, bulk actions, CSV import, merge
- [x] Ministries, D-groups, GLC classes, join and care requests, absence alerts
- [x] Satellites and hubs, roles from permissions
- [x] Reports by event, session and date; head count PDF; filled Word and Excel forms
- [x] Growth analytics by life stage, age group, sex and satellite
- [x] Member view: own events, serving, D-group, classes, parent cards, data download
- [x] Life stages with logos
- [x] Light and dark themes
- [x] Password links by email, forgot password
- [x] Hourly backups to Cloudflare R2 with a restore drill
- [x] Volunteer check-in with role greetings and streak celebrations
- [x] Camera scans near and far on every phone, with sounds and full-screen results
- [x] Child check-out lists the adults who may take them
- [x] Scoped roles with exceptions per person
- [x] Debug menu and About for system administrators

## 🔜 Next, in five releases

Each release ships whole: the staff screens, what members see, the reports, the permissions and the tests, in one update.

### Release 1: Events in minutes

For event leads who set up the same conference, retreat or class every year.

- [x] **Copy an event** with its sessions, teams, reminders, banner, volunteer needs and, at the same place, the people who run it; registrations, check-ins and who serves on which date stay behind
- [x] **Event templates**: keep any event as a template, start a new event from one under "Start from a template"; each satellite sees its own
- [x] **Move every session at once**: pick a new first start and all sessions follow, keeping their times and length
- [x] **Satellite teams**: build a team once, such as a music band, and put it on the dates of any event at that satellite; who cannot serve is left off and listed
- [x] **Setup checklist** on each draft event: what is still missing before it is published
- [x] **Rooms and places per session**: a session can have its own room and its own limit, such as breakouts; tick several and set both at once. The room shows in bookings, and check-in stops when the session is full unless an override is approved
- Permissions: copying and templates follow who may make events; only someone who manages volunteers at the satellite changes its teams

### Release 2: Clean records

For admins and satellite staff who keep the people list right.

- [x] **Data quality page** per satellite: how many records are complete, with each gap counted and linked to the people who have it
- [x] **Duplicate review**: likely pairs side by side with what differs marked; keep one and merge with the existing merge, or mark "not the same person" so the pair stops coming back
- [x] **Family gaps**: children with no guardian record, children nobody may pick up by card, and guardians with no phone or email
- [x] **Fix in place**: fill a missing birth date, phone or email straight from the list, and any missing detail from the person's overview; nothing already there is overwritten
- [x] **Member prompt**: members see what is missing on their own record, fill in their phone and email, and are told to ask the office for their birth date
- [x] **Quality trend** on the Data quality page: the last 12 weeks, saved each week someone opens the page
- Done when: every satellite can reach zero open duplicates and see its gaps shrink week to week

### Release 3: Safe kids rooms

For NxtGen leads and kids room volunteers.

- [x] **Ratio warnings** on the live room dashboard: adults to children per room by age group, amber near the limit, red past it, with the limits set per room
- [x] **Care notes**: allergies, medical and custody notes on a child, shown at check-in and check-out only to staff allowed to see them, and on the parent card
- [x] **Pickup log**: who took each child, when, at which scanner, and refused pickups, by child and by event
- [x] **Room capacity**: stop check-in to a full room and point to the next open one
- [x] **End-of-service sweep**: children still checked in after a session ends, with their guardians' numbers
- [x] **Kids report**: head count, ratio breaches and pickups per service, in the PDF and Excel exports
- Rooms are named like the scanner station at their door; adults in a room are counted by hand on the board, and a breach is counted per room and session.
- Done when: a kids lead can run a full Sunday from the room dashboard and answer "who picked up this child" in seconds

### Release 4: Sunday-proof

For every check-in station on the busiest hour of the week.

- [ ] **Philippines route**: pages and scans served without passing through the US relay, measured before and after. Waiting: both servers, the app and the public edge, are in the US for now; until there is one in the Philippines, each request adds about 0.35 s
- [x] **Station health**: each offline station shows scans waiting to sync, last sync time and connection state; admins see every station on one page
- [x] **Sync conflicts**: refused and duplicate scans from offline stations gathered for one review
- [x] **Sunday load test**: every satellite's peak at once, with pass marks for scan time and page load, run before each release
- [x] **Status page for staff**: live, degraded or down, with the last backup and restore drill
- Stations and Status are in the account menu. The Sunday load test is `load/run.mjs --sunday`, in the operations runbook; it passed on 2 January 2027 (scans 209 ms, pages 606 ms at p95, no errors).
- Done when: a full Sunday peak passes the load test and scans answer in under a second from the Philippines

### Release 5: No one slips away

For pastors, care team and D-group leaders.

- [x] **Attendance patterns** per person, from D-group meetings: regular, slipping, away, back; shown on the person and as lists per satellite
- [x] **Care list**: a member missing D-group meetings goes to their leader first (a notice, and Reached them on My D-group); if the leader cannot be told or has not reached them within a month, they go on the pastors' call list, assigned to someone to call. Volunteers missing their last 2 meetings are flagged when assigned
- [x] **Volunteer rest**: volunteers serving too many weeks in a row, flagged in rotations before the schedule is set
- [x] **D-group health**: how often each group meets, members joining and leaving, quiet groups, by leader and satellite
- [x] **Leader view**: each D-group leader sees their own members' attendance and who needs a visit
- [x] **Growth report**: retention and return rates added to growth analytics and the monthly report
- [x] **Messages**: every email, text and in-app notice in a message log apart from the audit log; texts through PhilSMS only for one first-timer thank-you and the password fallback on the third reset ask, each in one SMS unit, with a daily cap and units left on System status; everything but password emails can be turned off (My account, the person's record, STOP replies, the report email's Stop link); notices that reach nobody go on a To call list on the Care page; phone numbers and emails checked when entered, with a Data quality list of old ones to fix. Texts go out once PhilSMS approves the sender ID
- Weekly services are not tracked. Patterns come from the person's D-group meetings in the last year, counted in meetings their group held: new (joined within 4 weeks), back (came to the last meeting after missing 3 or more), slipping (missed the last 2 or 3), away (4 or more), regular. The care list and the leader view are on the Care page and My D-group; D-group health is on My D-group for those who manage D-groups; retention and return are on Analytics and in the report
- Done when: a pastor can open one page and see who needs care this week, and who is caring for them

## ⏸️ Waiting on a decision

- [ ] Text, email and in-app notifications beyond password links
- [ ] First-timer follow-up, which needs notifications first

## ❌ Not planned

- Child security tags: pickup uses the Church ID of an authorized adult instead
