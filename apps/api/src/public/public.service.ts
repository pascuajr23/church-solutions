import { Inject, Injectable } from '@nestjs/common';
import type {
  Candidate,
  IssuedId,
  Parsed,
  PublicEvent,
  PublicEvents,
  PublicRegistration,
  PublicSatellite,
} from '@church/api-contract';
import { AttendeesService, type Match, QR_PREFIX } from '../attendees/attendees.service.js';
import { availability, type OpenEvent, RegistrationsService } from '../events/registrations.service.js';
import { audit } from '../lib/audit.js';
import { CONFIG, type Config } from '../lib/config.js';
import { seal, unseal } from '../lib/crypto.js';
import { Db, type Query } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import { isMinor, mask } from '../lib/people.js';
import { rateLimit } from '../lib/rate-limit.js';

const PUBLIC_PAGE = 12;
const SHARED_MS = 3000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Public callers see a masked name for adults and no name at all for minors. */
const publicName = (p: { firstName: string; lastName: string; birthDate: string | null }) =>
  isMinor(p.birthDate) ? null : mask(`${p.firstName} ${p.lastName}`);

@Injectable()
export class PublicService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
    @Inject(RegistrationsService) private readonly registrations: RegistrationsService,
  ) {}

  private readonly recent = new Map<string, { at: number; value: Promise<unknown> }>();

  /** Hundreds of people open the home page at the same moment, so they share an answer for a few seconds. */
  private shared<T>(key: string, load: () => Promise<T>): Promise<T> {
    const found = this.recent.get(key);
    if (found && Date.now() - found.at < SHARED_MS) return found.value as Promise<T>;
    if (this.recent.size > 500) this.recent.clear();
    const value = load();
    this.recent.set(key, { at: Date.now(), value });
    value.catch(() => this.recent.delete(key));
    return value;
  }

  satellites() {
    return this.shared('satellites', () =>
      this.db.query<PublicSatellite>(
        `SELECT id, name, address FROM branches WHERE is_active AND kind = 'satellite' ORDER BY lower(name), id`,
      ),
    );
  }

  /** With a satellite: its events and those above it. Without one: every event, but only the weekly services of the church and hubs. */
  events(satellite?: string, cursor?: string): Promise<PublicEvents> {
    if (satellite && !UUID.test(satellite)) throw new AppError('NOT_FOUND');
    return this.shared(`${satellite ?? ''}|${cursor ?? ''}`, () =>
      this.loadEvents(satellite ?? null, cursor ?? null),
    );
  }

  private async loadEvents(satellite: string | null, cursor: string | null): Promise<PublicEvents> {
    const here = `b.is_active AND ($1::uuid IS NULL OR e.branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = $1))`;
    const rows = await this.db.query<OpenEvent & Omit<PublicEvents['events'][number], 'availability'>>(
      `SELECT e.*, (SELECT extract(epoch FROM updated_at)::text FROM event_banners WHERE event_id = e.id) AS banner_version,
         (SELECT count(*)::int FROM event_sessions s WHERE s.event_id = e.id) AS session_count,
         (SELECT count(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered') AS registered_count
       FROM (SELECT e.id, event_code, e.name, location_text, starts_at, ends_at, reg_opens_at, reg_closes_at, capacity, status, branch_id,
               b.name AS branch_name, b.kind AS branch_kind
             FROM events e JOIN branches b ON b.id = e.branch_id
             WHERE status IN ('published', 'closed') AND NOT recurring AND ends_at > now() AND ${here}
               AND ($2::text IS NULL OR (b.kind <> 'church', starts_at, e.id) > (
                 SELECT cb.kind <> 'church', c.starts_at, c.id FROM events c JOIN branches cb ON cb.id = c.branch_id WHERE c.event_code = $2))
             ORDER BY b.kind <> 'church', starts_at, e.id LIMIT ${PUBLIC_PAGE + 1}) e
       ORDER BY branch_kind <> 'church', starts_at, id`,
      [satellite, cursor],
    );
    const weekly = cursor
      ? []
      : await this.db.query<PublicEvents['weekly'][number]>(
          `SELECT e.id, e.name, e.branch_id, b.name AS branch_name, location_text, (SELECT json_agg(json_build_object('name', w.name, 'weekday', w.weekday,
               'startTime', to_char(w.start_time, 'HH24:MI'), 'endTime', to_char(w.end_time, 'HH24:MI'), 'repeats', w.repeats,
               'nextAt', (SELECT min(s.starts_at) FROM event_sessions s WHERE s.weekly_time_id = w.id AND s.ends_at > now())) ORDER BY w.weekday, w.start_time, w.id)
             FROM weekly_times w WHERE w.event_id = e.id) AS times
           FROM events e JOIN branches b ON b.id = e.branch_id
           WHERE recurring AND status = 'published' AND ${here} AND ($1::uuid IS NOT NULL OR b.kind <> 'satellite')
           ORDER BY lower(e.name), e.id LIMIT 100`,
          [satellite],
        );
    const shown = rows.slice(0, PUBLIC_PAGE);
    return {
      weekly,
      nextCursor: rows.length > PUBLIC_PAGE ? shown.at(-1)!.eventCode : null,
      events: shown.map((e) => ({
        eventCode: e.eventCode,
        name: e.name,
        branchId: e.branchId,
        branchName: e.branchName,
        branchKind: e.branchKind,
        locationText: e.locationText,
        startsAt: e.startsAt,
        endsAt: e.endsAt,
        regOpensAt: e.regOpensAt,
        bannerVersion: e.bannerVersion,
        sessionCount: e.sessionCount,
        availability: availability(e),
      })) as unknown as PublicEvents['events'],
    };
  }

  async event(code: string): Promise<PublicEvent> {
    const [row] = await this.db.query<OpenEvent & Omit<PublicEvent, 'availability' | 'regOpensAt'>>(
      `SELECT e.id, event_code, e.name, description, location_text, starts_at, ends_at, timezone, reg_opens_at, reg_closes_at, capacity, status, branch_id,
         b.name AS branch_name, b.kind AS branch_kind, (SELECT extract(epoch FROM updated_at)::text FROM event_banners WHERE event_id = e.id) AS banner_version,
         (SELECT json_agg(json_build_object('name', s.name, 'startsAt', s.starts_at, 'endsAt', s.ends_at) ORDER BY s.starts_at, s.id)
          FROM event_sessions s WHERE s.event_id = e.id) AS sessions,
         (SELECT count(*)::int FROM event_registrations r WHERE r.event_id = e.id AND r.status = 'registered') AS registered_count
       FROM events e JOIN branches b ON b.id = e.branch_id WHERE event_code = $1 AND status <> 'draft' AND NOT recurring`,
      [code.toLowerCase()],
    );
    if (!row) throw new AppError('NOT_FOUND');
    const {
      eventCode,
      name,
      branchId,
      branchName,
      branchKind,
      description,
      locationText,
      startsAt,
      endsAt,
      timezone,
      sessions,
      regOpensAt,
      bannerVersion,
    } = row;
    return {
      eventCode,
      name,
      branchId,
      branchName,
      branchKind,
      description,
      locationText,
      startsAt,
      endsAt,
      timezone,
      sessions,
      regOpensAt: regOpensAt.toISOString(),
      bannerVersion,
      availability: availability(row),
    };
  }

  private claimFor(match: Match, event: OpenEvent): Candidate {
    const claim = JSON.stringify({ t: 'claim', a: match.id, e: event.id, x: Date.now() + 15 * 60_000 });
    return { displayName: publicName(match), claim: seal(this.config.appSecret, claim) };
  }

  /** A new person belongs to the satellite that holds the event, unless they choose another. Hubs and the church have no people of their own. */
  private async satelliteFor(q: Query, event: OpenEvent, chosen?: string) {
    const [satellite] = await q<{ id: string }>(
      `SELECT id FROM branches WHERE id = $1 AND kind = 'satellite' AND is_active`,
      [chosen ?? event.branchId],
    );
    if (!satellite)
      throw new AppError('VALIDATION_FAILED', { fields: { branchId: 'Choose your satellite' } });
    return satellite.id;
  }

  registerNew(code: string, body: Parsed<'publicNew'>, ip: string): Promise<PublicRegistration> {
    return this.db.tx(async (q) => {
      const event = await this.registrations.lockEvent(q, { code });
      this.registrations.assertOpen(event);
      const branchId = await this.satelliteFor(q, event, body.branchId);
      await this.attendees.lockPerson(q, body);
      const matches = await this.attendees.findMatches(q, body);
      const samePerson = matches.some((m) => m.samePerson);
      // Families often share one phone, so a contact match may be a different person. Same name and birth date may not.
      if (matches.length && (samePerson || !body.notMe)) {
        rateLimit('candidates', ip, 60, 600);
        throw new AppError('DUPLICATE_ATTENDEE_CANDIDATES', {
          candidates: matches.filter((m) => !samePerson || m.samePerson).map((m) => this.claimFor(m, event)),
          canCreate: !samePerson,
        });
      }
      const issued: IssuedId = await this.attendees.insert(q, body, { userId: null, branchId });
      await this.registrations.insert(q, event.id, issued.id, 'self', null);
      await audit(q, { ip }, 'attendee.self_registered', 'attendee', issued.id);
      return { status: 'registered', displayName: body.firstName, issued };
    });
  }

  registerReturning(code: string, body: Parsed<'publicReturning'>): Promise<PublicRegistration> {
    return this.db.tx(async (q) => {
      const event = await this.registrations.lockEvent(q, { code });
      if (!body.credential.startsWith(QR_PREFIX)) throw new AppError('SCAN_REQUIRED');
      const person = await this.attendees.resolve(q, body.credential);
      return this.finish(q, event, person, body.confirm);
    });
  }

  registerClaim(code: string, claim: string): Promise<PublicRegistration> {
    const opened = unseal(this.config.appSecret, claim);
    let parsed: { t?: unknown; a?: unknown; e?: unknown; x?: unknown } | null = null;
    if (opened) {
      try {
        parsed = JSON.parse(opened);
      } catch {
        parsed = null;
      }
    }
    if (
      !parsed ||
      parsed.t !== 'claim' ||
      typeof parsed.a !== 'string' ||
      typeof parsed.e !== 'string' ||
      typeof parsed.x !== 'number' ||
      !(parsed.x > Date.now())
    )
      throw new AppError('LINK_EXPIRED');
    const { a: attendeeId, e: eventId } = parsed;
    return this.db.tx(async (q) => {
      const event = await this.registrations.lockEvent(q, { code });
      if (event.id !== eventId) throw new AppError('LINK_EXPIRED');
      const [person] = await q<Match>(
        `SELECT id, church_id, first_name, last_name, birth_date FROM attendees WHERE id = $1 AND status = 'active'`,
        [attendeeId],
      );
      if (!person) throw new AppError('ID_NOT_FOUND');
      return this.finish(q, event, person, true);
    });
  }

  private async finish(
    q: Query,
    event: OpenEvent,
    person: Omit<Match, 'samePerson'>,
    confirm: boolean,
  ): Promise<PublicRegistration> {
    const displayName = publicName(person);
    await this.registrations.assertNotRegistered(q, event.id, person.id);
    this.registrations.assertOpen(event);
    if (!confirm) return { status: 'confirm', displayName };
    await this.registrations.insert(q, event.id, person.id, 'returning_id', null);
    return { status: 'registered', displayName };
  }

  /** The token itself is the key to the card, so its holder sees the full name. */
  async digitalId(token: string): Promise<Omit<IssuedId, 'id'>> {
    if (!token.startsWith(QR_PREFIX)) throw new AppError('ID_NOT_FOUND');
    const person = await this.attendees.resolve(this.db.query, token);
    return { churchId: person.churchId, displayName: `${person.firstName} ${person.lastName}`, token };
  }
}
