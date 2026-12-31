# 2. One person, many roles

Status: accepted, December 2026

## Decisions

- **Everyone is one church record with one Church ID.** Attendee, staff, volunteer, D-group member and D-group leader are things a record can be, not separate lists. Every account belongs to a record and takes its name from it; the upgrade makes one for accounts that had none.
- **Volunteers and event staff are different.** Event staff can open the event in this app. Volunteers are people assigned to serve at a session, and need an account only to sign up by themselves.
- **Volunteers ask, heads decide.** Each event lists how many people every session needs per role. A signed-in person can ask for an open slot, a move, or to step down. The head of the ministry that has the role, or someone who manages the event, approves.
- **A role name belongs to one ministry.** That is how a request finds its head. Only members who have the role are offered it. Roles that belong to no ministry are open to everyone, and the event's manager decides.
- **Leading is a fact about a person, not a staff role.** Whoever leads a D-group can register its members for events. Whoever leads a ministry can make events and staff them (the `user_permissions` view). Both end when they stop leading.
- **Anyone can start or join a D-group.** Without search rights, people add others by full Church ID only, so accounts cannot browse the church's members.
- **The home page is public.** It lists published events and weekly services. Drafts never show.
- **Check-in belongs to a session, registration to the event.** Every event has at least one session. Someone registers once and can check in once per session.
- **A recurring event is an event with weekly times.** The app plans its dated sessions 26 weeks ahead. They take volunteers, but no registration or check-in.
- **Events keep a copy of their location's name.** Renaming a location updates current and coming events, and finished ones keep the old name.
- **D-groups form a tree without storing one.** A person is a member of at most one D-group and can lead any number. A D-group sits below the one its leader is a member of. Changes that would make a loop are refused.
- **Leaders see the D-groups below them but change only the ones they lead.** They see names and Church IDs, not contact details.
- **ID cards can be reprinted by people with that permission.** The QR token is kept encrypted with `APP_SECRET`, which is not in the backups, so a copied database alone cannot produce anyone's card. Every reprint is in the audit log. Codes issued before this have no copy, and need a new code once.
