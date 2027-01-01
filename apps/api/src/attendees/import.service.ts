import { Inject, Injectable } from '@nestjs/common';
import { type AttendeeDetail, ERRORS, type ImportRow, type Parsed, schemas } from '@church/api-contract';
import { UsersService } from '../admin/users.service.js';
import { toCsv } from '../lib/csv.js';
import { normalizePhone } from '../lib/people.js';
import { audit } from '../lib/audit.js';
import { Db } from '../lib/db.js';
import { AppError } from '../lib/errors.js';
import type { Ctx } from '../lib/route.js';
import { DgroupsService } from '../dgroups/dgroups.service.js';
import { MinistriesService } from '../ministries/ministries.service.js';
import { AttendeesService } from './attendees.service.js';

export const COLUMNS = [
  'church_id',
  'first_name',
  'last_name',
  'birth_date',
  'phone',
  'email',
  'guardian_name',
  'guardian_phone',
  'dgroup',
  'ministries',
  'staff_roles',
] as const;
type Column = (typeof COLUMNS)[number];
const MAX_ROWS = 1000;

/** Rows of cells. Quotes, doubled quotes, CRLF and a leading byte order mark, as Excel and Google Sheets write them. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const src = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') ((cell += '"'), i++);
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') (row.push(cell), (cell = ''));
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      (row.push(cell), rows.push(row), (row = []), (cell = ''));
    } else cell += c;
  }
  if (cell || row.length) (row.push(cell), rows.push(row));
  return rows;
}

/** "Worship: Singer, Guitar; Ushers" */
export function parseMinistries(cell: string) {
  return cell
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const [name, roles = ''] = part.split(':');
      return {
        name: name!.trim(),
        roles: roles
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean),
      };
    });
}

const list = (cell: string) =>
  cell
    .split(';')
    .map((r) => r.trim())
    .filter(Boolean);

function messageOf(e: unknown) {
  if (!(e instanceof AppError)) throw e;
  const fields = Object.values(e.extra.fields ?? {});
  return fields.length ? fields.join(' ') : (e.extra.title ?? ERRORS[e.code][1]);
}

@Injectable()
export class ImportService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(AttendeesService) private readonly attendees: AttendeesService,
    @Inject(DgroupsService) private readonly dgroups: DgroupsService,
    @Inject(MinistriesService) private readonly ministries: MinistriesService,
    @Inject(UsersService) private readonly users: UsersService,
  ) {}

  private assertMay(
    ctx: Ctx,
    branchId: string,
    permission: 'attendee.create' | 'attendee.read' = 'attendee.create',
  ) {
    if (!ctx.actor.access.can(permission, branchId)) throw new AppError('NOT_FOUND');
  }

  private async satellite(branchId: string) {
    const [branch] = await this.db.query<{ code: string }>(
      `SELECT code FROM branches WHERE id = $1 AND kind = 'satellite'`,
      [branchId],
    );
    if (!branch) throw new AppError('NOT_FOUND');
    return branch.code.toLowerCase();
  }

  /** What the names in a file can point to at this satellite. Ministries of its hub and the whole church count too. */
  private async choices(branchId: string) {
    const [dgroups, ministries, roles] = await Promise.all([
      this.db.query<{ id: string; name: string }>(
        'SELECT id, name FROM dgroups WHERE branch_id = $1 ORDER BY lower(name)',
        [branchId],
      ),
      this.db.query<{ id: string; name: string; roles: string[] }>(
        `SELECT id, name, ARRAY(SELECT name FROM ministry_roles r WHERE r.ministry_id = m.id ORDER BY position) AS roles FROM ministries m
         WHERE branch_id IN (SELECT ancestor_id FROM branch_tree WHERE descendant_id = $1) ORDER BY lower(name)`,
        [branchId],
      ),
      this.db.query<{ id: string; name: string }>('SELECT id, name FROM roles ORDER BY name'),
    ]);
    return { dgroups, ministries, roles };
  }

  private async notes(branchId: string) {
    const { dgroups, ministries, roles } = await this.choices(branchId);
    const note = (text: string) => ['# ' + text];
    return [
      note(
        'Lines starting with # are ignored. Leave church_id empty for new people: the system gives them one.',
      ),
      note('birth_date as YYYY-MM-DD, e.g. 1990-01-31. Under 18 needs guardian_name and guardian_phone.'),
      note('ministries: Ministry: Role, Role; Other ministry. staff_roles: Role; Role (needs an email).'),
      note(
        'People with a church_id only get what is new in their row: a D-group, ministries, roles or a sign-in.',
      ),
      note('D-groups here: ' + (dgroups.map((g) => g.name).join('; ') || 'none yet')),
      note(
        'Ministries here: ' +
          (ministries.map((m) => `${m.name}: ${m.roles.join(', ')}`).join('; ') || 'none yet'),
      ),
      note('Staff roles: ' + roles.map((r) => r.name).join('; ')),
    ];
  }

  async template(ctx: Ctx, branchId = '') {
    this.assertMay(ctx, branchId);
    const code = await this.satellite(branchId);
    return {
      filename: `people-template-${code}.csv`,
      content: toCsv([[...COLUMNS], ...(await this.notes(branchId))]),
    };
  }

  /** Everyone at the satellite in the template's columns, to add to and upload again. */
  async export(ctx: Ctx, branchId = '') {
    this.assertMay(ctx, branchId, 'attendee.read');
    const code = await this.satellite(branchId);
    const people = await this.db.query<Record<Column, string | null>>(
      `SELECT a.church_id, a.first_name, a.last_name, a.birth_date::text AS birth_date, a.phone, a.email,
         a.guardian_name, a.guardian_phone,
         (SELECT g.name FROM dgroup_members m JOIN dgroups g ON g.id = m.dgroup_id WHERE m.attendee_id = a.id) AS dgroup,
         (SELECT string_agg(mi.name || CASE WHEN cardinality(mm.roles) > 0 THEN ': ' || array_to_string(mm.roles, ', ') ELSE '' END,
            '; ' ORDER BY lower(mi.name))
          FROM ministry_members mm JOIN ministries mi ON mi.id = mm.ministry_id WHERE mm.attendee_id = a.id) AS ministries,
         (SELECT string_agg(DISTINCT r.name, '; ') FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
          WHERE u.attendee_id = a.id AND u.status = 'active' AND ur.branch_id = $1) AS staff_roles
       FROM attendees a WHERE a.branch_id = $1 AND a.status = 'active'
       ORDER BY lower(a.last_name), lower(a.first_name), a.id`,
      [branchId],
    );
    await audit(this.db.query, ctx, 'attendee.exported', 'branch', branchId, {
      after: { count: people.length },
    });
    return {
      filename: `people-${code}-${new Date().toISOString().slice(0, 10)}.csv`,
      content: toCsv([
        [...COLUMNS],
        ...people.map((p) =>
          COLUMNS.map((c) => p[c.replace(/_(\w)/g, (_, l: string) => l.toUpperCase()) as Column] ?? p[c]),
        ),
        ...(await this.notes(branchId)),
      ]),
    };
  }

  async import(ctx: Ctx, { branchId, csv, check, consent }: Parsed<'importPeople'>): Promise<ImportRow[]> {
    this.assertMay(ctx, branchId);
    if (!check && !consent)
      throw new AppError('VALIDATION_FAILED', {
        fields: { consent: 'Confirm that everyone agreed to have their details kept.' },
      });
    const [header, ...lines] = parseCsv(csv);
    const at = new Map(header?.map((h, i) => [h.trim().toLowerCase(), i]));
    const missing = ['first_name', 'last_name', 'birth_date'].filter((c) => !at.has(c));
    if (missing.length)
      throw new AppError('VALIDATION_FAILED', {
        title: `The file needs the template's columns. Missing: ${missing.join(', ')}.`,
      });
    const rows = lines
      .map((cells, i) => ({ line: i + 2, cells }))
      .filter(({ cells }) => cells.some((c) => c.trim()) && !cells[0]?.trim().startsWith('#'));
    if (rows.length > MAX_ROWS)
      throw new AppError('VALIDATION_FAILED', {
        title: `One file can hold up to ${MAX_ROWS} people. Split it into smaller files.`,
      });
    const choices = await this.choices(branchId);
    const results: ImportRow[] = [];
    const seen = new Map<string, number>();
    for (const { line, cells } of rows) {
      // A leading apostrophe is how our own exports keep Excel from turning +63 numbers into formulas.
      const get = (c: Column) => (cells[at.get(c) ?? -1] ?? '').trim().replace(/^'/, '');
      // The same person twice in one file: only the first line counts.
      const keys = [
        get('church_id') && 'id:' + get('church_id').toUpperCase(),
        `${get('first_name')}|${get('last_name')}|${get('birth_date')}`.toLowerCase(),
        get('phone') && 'phone:' + normalizePhone(get('phone')),
        get('email') && 'email:' + get('email').toLowerCase(),
      ].filter(Boolean) as string[];
      // People already saved may share a phone or email, as families do, so only their Church ID must be unique.
      const earlier = (get('church_id') ? keys.slice(0, 1) : keys)
        .map((k) => seen.get(k))
        .find((l) => l !== undefined);
      if (earlier !== undefined) {
        results.push({
          line,
          name: `${get('first_name')} ${get('last_name')}`.trim(),
          status: 'duplicate',
          message: `Same person as line ${earlier} of this file.`,
        });
        continue;
      }
      keys.forEach((k) => seen.has(k) || seen.set(k, line));
      results.push(await this.row(ctx, branchId, line, get, choices, !!check));
    }
    return results;
  }

  /** The person a church_id names, if they are this satellite's and the name matches. */
  private async existing(branchId: string, churchId: string, get: (c: Column) => string) {
    let found;
    try {
      found = await this.attendees.resolve(this.db.query, churchId);
    } catch {
      return `No one has the Church ID ${churchId}.`;
    }
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    if (!same(found.firstName, get('first_name')) || !same(found.lastName, get('last_name')))
      return `Church ID ${churchId} belongs to someone with another name. Change names on their page.`;
    const detail = await this.attendees.get(found.id);
    if (detail.branchId !== branchId) return `${churchId} belongs to another satellite.`;
    return detail;
  }

  private async row(
    ctx: Ctx,
    branchId: string,
    line: number,
    get: (c: Column) => string,
    choices: Awaited<ReturnType<ImportService['choices']>>,
    check: boolean,
  ): Promise<ImportRow> {
    const name = `${get('first_name')} ${get('last_name')}`.trim() || '(no name)';
    const skip = (message: string): ImportRow => ({ line, name, status: 'skipped', message });
    const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
    const notes: string[] = [];

    let known: AttendeeDetail | undefined;
    let person: Parsed<'createAttendee'> | undefined;
    if (get('church_id')) {
      const found = await this.existing(branchId, get('church_id'), get);
      if (typeof found === 'string') return skip(found);
      known = found;
    } else {
      const guardianName = get('guardian_name');
      const parsed = schemas.createAttendee.safeParse({
        firstName: get('first_name'),
        lastName: get('last_name'),
        birthDate: get('birth_date'),
        phone: get('phone'),
        email: get('email'),
        // Staff confirm for the whole file that the guardians agreed.
        guardian: guardianName ? { name: guardianName, phone: get('guardian_phone'), consent: true } : null,
        consent: true,
        branchId,
      });
      if (!parsed.success)
        return skip(
          [
            // One message a column: a wrong date would otherwise also say it is out of range.
            ...new Map(
              parsed.error.issues
                .map((i) => {
                  const field = i.path
                    .map((k) => String(k).replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()))
                    .join(' ');
                  const hint = field === 'birth_date' ? 'Use YYYY-MM-DD, e.g. 1990-01-31' : i.message;
                  return [field, `${field || 'row'}: ${hint}`] as const;
                })
                .reverse(),
            ).values(),
          ]
            .reverse()
            .join('. '),
        );
      person = parsed.data;
    }

    // Every name is checked before anyone is added, so a typo never leaves half a record.
    const dgroupName = get('dgroup');
    let dgroup: { id: string; name: string } | undefined;
    if (dgroupName && known?.dgroup) {
      if (!same(known.dgroup.name, dgroupName))
        notes.push(`Already in the D-group ${known.dgroup.name}. Move them on their page.`);
    } else if (dgroupName) {
      const found = choices.dgroups.filter((g) => same(g.name, dgroupName));
      if (found.length !== 1)
        return skip(
          found.length
            ? `Two D-groups are called ${dgroupName}.`
            : `No D-group here is called ${dgroupName}.`,
        );
      dgroup = found[0];
    }
    const ministries: { id: string; name: string; roles: string[] }[] = [];
    for (const w of parseMinistries(get('ministries'))) {
      const current = known?.ministries.find((m) => same(m.name, w.name));
      const adds = w.roles.filter((r) => !current?.roles.some((x) => same(x, r)));
      if (current && !adds.length) continue;
      const m = choices.ministries.find((m) => same(m.name, w.name));
      if (!m) return skip(`No ministry here is called ${w.name}.`);
      const unknown = w.roles.filter((r) => !m.roles.some((x) => same(x, r)));
      if (unknown.length) return skip(`${m.name} has no role ${unknown.join(', ')}.`);
      ministries.push({ id: m.id, name: m.name, roles: [...(current?.roles ?? []), ...adds] });
    }
    const roles: { roleId: string; branchId: string }[] = [];
    const roleNames = list(get('staff_roles'));
    if (known?.staffRoles) {
      if (roleNames.some((r) => !known.staffRoles!.some((x) => same(x, r))))
        notes.push('Already has a sign-in. Change their roles on the Users page.');
    } else
      for (const r of roleNames) {
        const role = choices.roles.find((x) => same(x.name, r));
        if (!role) return skip(`There is no staff role ${r}.`);
        roles.push({ roleId: role.id, branchId });
      }
    const email = known ? known.email : person!.email;
    if (roles.length && !email) return skip('Staff roles need an email to sign in with.');
    if (roles.length && !ctx.actor.access.can('user.manage', branchId))
      return skip('You may not give staff roles here.');

    const changes = [
      dgroup && `D-group ${dgroup.name}`,
      ...ministries.map((m) => m.name),
      roles.length && 'a staff sign-in',
    ].filter(Boolean) as string[];
    const message = (prefix: string) =>
      [changes.length && `${prefix} ${changes.join(', ')}.`, ...notes].filter(Boolean).join(' ') || undefined;
    const duplicate = (candidates: ImportRow['candidates']): ImportRow => ({
      line,
      name,
      status: 'duplicate',
      message: 'We may already have a record for this person. Add them by hand if they are someone else.',
      candidates,
    });

    if (check) {
      if (known)
        return {
          line,
          name,
          status: changes.length ? 'ready' : 'unchanged',
          message: message('Will add'),
          attendeeId: known.id,
          churchId: known.churchId,
        };
      const matches = await this.attendees.findMatches(this.db.query, person!);
      return matches.length
        ? duplicate(this.attendees.candidates(ctx, matches))
        : { line, name, status: 'ready', message: message('With') };
    }

    let attendeeId: string;
    let done: ImportRow;
    let credential: string | undefined;
    if (known) {
      attendeeId = known.id;
      done = {
        line,
        name,
        status: changes.length ? 'updated' : 'unchanged',
        attendeeId,
        churchId: known.churchId,
      };
    } else {
      try {
        const issued = await this.attendees.create(ctx, person!);
        attendeeId = issued.id;
        // Their new card is the proof a D-group leader needs to add them.
        credential = issued.token;
        done = { line, name, status: 'added', attendeeId, churchId: issued.churchId };
      } catch (e) {
        if (e instanceof AppError && e.code === 'DUPLICATE_ATTENDEE_CANDIDATES')
          return duplicate(e.extra.candidates);
        return skip(messageOf(e));
      }
    }
    const problems: string[] = [];
    const attempt = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        problems.push(`Not added to ${what}: ${messageOf(e)}`);
      }
    };
    if (dgroup)
      await attempt(dgroup.name, () => this.dgroups.addMember(ctx, dgroup.id, { attendeeId, credential }));
    for (const m of ministries)
      await attempt(m.name, () => this.ministries.setMember(ctx, m.id, { attendeeId, roles: m.roles }));
    if (roles.length)
      await attempt('staff', async () => {
        done.setupToken = (await this.users.create(ctx, { email: email!, attendeeId, roles })).token;
      });
    const text = [message(known ? 'Added' : 'With'), ...problems].filter(Boolean).join(' ') || undefined;
    return problems.length ? { ...done, status: 'warning', message: text } : { ...done, message: text };
  }
}
