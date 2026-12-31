# 3. Many satellites, one church

Status: accepted, January 2027

## Decisions

- **One tree of places: the church, hubs, satellites.** A satellite can also have satellites under it. Every person has one home satellite. Every event, ministry, location, D-group and GLC class belongs to one place.
- **A role is given at a place and counts there and everywhere under it.** A satellite administrator is the "Satellite Administrator" role at one satellite. A hub administrator holds a role at the hub. The system administrator holds one at the church. Permissions that reach everyone (`CHURCH_WIDE`: roles, church settings, GLC courses, backups) only count at the church.
- **Lists use `access.units(permission)`, single records use `access.can(permission, branchId)`.** The guard already checks routes marked `eventScoped` or `on`. Every other route with an id, and every list, has to do it in its query. A record of another satellite answers `NOT_FOUND`, so nothing hints that it exists.
- **The `X-Place` header narrows lists to one place.** It can never add anything. People with one place never see a choice.
- **An event at a hub or the church is for everyone under it.** Everyone sees those events next to their own satellite's (`access.audience`), and anyone can register for any published event with their one Church ID. Only people with rights at the event's own place manage it.
- **Names of other satellites show only where they matter:** next to a person from elsewhere (`otherSatellite`), on events for a hub or the church, on the public home page, and to people who work with more than one place.
- **Finding people from elsewhere needs `volunteer.cross`, or their full Church ID.** Search shows people of the user's own places first.
- **Volunteers do the work staff lists used to do.** Someone who serves at an event as `Registration` or `Check-in` gets that access, for that event only, until a day after they serve (`event_duties`). Whoever makes an event manages it, and so does anyone with `event.all` at its place.
- **Self-registration needs the QR code of the ID card,** scanned or read from a picture. A Church ID typed by hand is refused, so nobody registers someone else by their number. Staff at the door can still type one.
- **D-group leaders write down their meetings.** The date someone last came is worked out from those, and shown as a warning when a volunteer has not come for as many months as their satellite allows (3 unless changed). It never blocks.
- **GLC courses are the same for the whole church; classes belong to a satellite.** Someone completes a course when they attended enough sessions and finished its requirements.
- **PostgreSQL stays, on one server.** See `docs/runbooks/operations.md` for the load it was tested with.
