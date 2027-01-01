# Church Solutions

**One Church ID for every person, every event, every satellite.** Register once, then sign up, check in, serve and grow with the same card, at the door, at a kiosk or on a phone.

[![CI](https://github.com/pascuajr23/church-solutions/actions/workflows/ci.yml/badge.svg)](https://github.com/pascuajr23/church-solutions/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[Install](docs/INSTALL.md) · [Roadmap](docs/ROADMAP.md) · [Operations](docs/runbooks/operations.md) · [Decisions](docs/adr)

---

## What it does

### 🪪 One ID for everyone

- A permanent **Church ID** with QR code and barcode, on a phone or printed as a credit-card-size card
- The same card checks in adults, children and their guardians
- A lost card gets a new QR code; the Church ID stays the same
- **Digital ID page** anyone can open again from any phone

### 📝 Sign-up and registration

- Public home page with upcoming events for each satellite
- Sign up with or without an account, for yourself or your whole family
- Guardian consent for anyone under 18, and a privacy notice agreed to before any record is made
- First-timer, sex and life stage asked once, used everywhere

### ✅ Check-in at the door

- **One scanner** for check-in and check-out: scan once to come in, again to leave
- Camera on iPhone and Android, or a USB card scanner
- **Self check-in station** for kiosks, with a screen that stays awake
- **Phone check-in** from a QR code at the entrance
- Check in by name when someone forgets their card, as a permission of its own
- **Works offline**: scans are kept and sent when the signal returns, and refused ones are kept for staff to review
- Undo a mistaken check-in right at the scanner
- Children go home only with an adult allowed to pick them up

### 📅 Events

- Services, conferences, retreats, classes and D-group meetings from one event form
- Sessions, whole-day events, capacity, registration windows and notices
- Conference extras: fees, rooms, buses and tables, kept off public pages and badges
- Volunteer teams and rotations per event, with availability and days away
- Live room dashboard while an event runs

### 👥 People

- One record per person, with family, D-group, ministries, GLC classes and care in tabs
- Search by name, scan a card or pick from the list; bulk actions on many at once
- Import people in bulk from a CSV template, with duplicates found and merged
- Print labels, reissue QR codes, merge duplicates, erase on request

### 🤝 Ministries, D-groups and growth

- Ministries with roles, heads, schedules and monthly rosters
- D-groups with leaders, members, meetings and attendance
- GLC classes with requirements and completion
- Join requests, care requests and pastoral care notes, private to pastors where needed
- Absence alerts when someone stops coming

### 🏛️ Satellites and roles

- A church of many satellites, grouped under hubs, each with its own people and events
- Roles built from fine-grained permissions, held at one place or everywhere
- A person can have many roles; staff see only what their role needs

### 📊 Reports and analytics

- Attendance reports by event, session or date, with a head count PDF
- Fill the church's own Word or Excel report forms from an event, ready to print
- Growth analytics: attendance trends, first-timers, age groups by sex, life stages and satellites
- Room bookings calendar

### 🙋 For members

- Their own events, registrations, serving schedule, D-group and classes
- Parent cards to check their children in and out
- Download everything the church keeps about them

### 🔒 Safety and privacy

- Built for the Philippine Data Privacy Act: consent, right of access, correction and erasure
- Plain-language privacy notice, terms and cookie page, editable by the church
- One session cookie and no tracking; two-step sign-in available
- Every important change written to an audit log
- Password links by email, private backups every hour, and a restore drill that proves they work
- Light and dark themes, screen-reader labels and keyboard use throughout

---

## Built with

| Part     | Technology                                                                                               |
| -------- | -------------------------------------------------------------------------------------------------------- |
| Web app  | React 19, TanStack Query, React Router, Vite                                                             |
| API      | NestJS, PostgreSQL 17                                                                                    |
| Contract | One table of endpoints, permissions and [zod](https://zod.dev) rules shared by both, with `openapi.json` |
| Hosting  | Docker Compose, hourly backups to Cloudflare R2                                                          |

| Folder                  | What it holds                                      |
| ----------------------- | -------------------------------------------------- |
| `packages/api-contract` | Every endpoint, its permission and its input rules |
| `apps/api`              | API and SQL migrations                             |
| `apps/web`              | Public pages, staff pages and the door scanner     |
| `infra`                 | Dockerfile, Compose stack and backups              |
| `docs`                  | Install guide, roadmap, decisions and runbooks     |

## License

[MIT](LICENSE)
