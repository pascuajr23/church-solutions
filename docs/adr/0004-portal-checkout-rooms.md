# 4. Members' own things, child check-out, room bookings and analytics

Status: accepted, January 2027

## Decisions

- **One sign-in for everyone.** Members and staff use the same sign-in page and land on Events. There is no separate portal: a member's notices, children, room bookings, serving and GLC classes are under Events, Mine, and their phone and email under My account. Analytics is in the account menu. Members get their account like staff do: an administrator makes it, with no role, and gives them the one-time password link. Nobody signs up by themselves. Volunteers too: giving someone the Volunteer role makes their account and the link.
- **Notices live in the app.** There is no email or text message. The app writes a notice when a child is checked in or out, when a parent authorizes someone, and when a room booking is decided.
- **Members change only their phone and email.** Names and birth dates stay with staff, because the Church ID card is printed from them.
- **Every event chooses what it needs: registration, check-in, check-out.** One-off events start with registration and check-in. Weekly services start with none, and never have registration, since it belongs to an event rather than a date. Without registration, whoever comes is checked in, and the name search finds anyone from the event's place and the places under it.
- **Check-out is for children, with the adult's own Church ID.** Staff link a child to the parent's own record. The parent, and anyone the parent authorizes under Events, Mine, by full Church ID, may check the child in and out. Someone authorized must be at least the minimum age in church settings, 16 unless an administrator changes it. It is checked when they are authorized, so changing it later removes no one. Check-in accepts a typed ID. Check-out needs the QR code scanned, so a number someone overheard is not enough. There are no pickup codes.
- **Room bookings.** Members ask for a room at their own satellite or the places above it. Whoever manages the rooms there approves, and their own bookings are approved at once. A booking cannot overlap an approved booking, an event, a weekly service or a GLC class in the same room.
- **Analytics are for administrators.** `analytics.view` is given to satellite and hub administrators and counts only the places they hold it for.
