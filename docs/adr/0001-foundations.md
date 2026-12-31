# 1. Foundations

Status: accepted, December 2026

## Decisions

- **NestJS, React and PostgreSQL in one repository, shipped as one container plus a database.** One church, one product and a very small team do not need more moving parts.
- **Plain SQL through `pg` instead of an ORM.** The rules that matter most (no double registration, no double check-in, no overbooking) rely on partial unique indexes, `ON CONFLICT` and row locks, which are clearest as SQL. Every query uses parameters.
- **One contract table instead of a hand-written OpenAPI file.** The API reads its paths, permissions and validation from it, so the documentation cannot disagree with the code.
- **Church ID is `PREFIX-XXXXX-XXXXX-X`.** Ten random Crockford base32 characters and a check character. The prefix belongs to the satellite where someone first registered (`CH` for the main church) and never changes. The part after the prefix is unique across all satellites, so an ID still works if the prefix is left out or mistyped.
- **The personal QR code holds a random token, stored hashed.** A lost QR code can be cancelled without changing the Church ID. Changed by [ADR 2](0002-one-person-many-roles.md): an encrypted copy is now kept too, so a card can be reprinted.
- **Digital ID links keep the token after `#`,** so it is never sent in a URL or written to a log.
- **Staff passwords are set through one-time links** that an administrator passes on, until an email provider is chosen.
- **The app's database user cannot delete people, registrations or attendance, or change the audit log.**

## Consequences

- The production domain is part of every printed event QR code. Personal QR codes do not contain it.
- Rate limits are kept in memory, so running more than one app container needs a shared store first.
