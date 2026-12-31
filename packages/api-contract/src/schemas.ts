import { z } from 'zod';
import { PERMISSIONS, type Permission, REPEATS } from './codes.js';

const text = (max: number) => z.string().trim().min(1, 'Required').max(max);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
const password = z.string().min(12, 'Use at least 12 characters').max(200);
const email = z.email('Enter a valid email').trim().toLowerCase().max(200);
const reason = text(500);
const permission = z.enum(Object.keys(PERMISSIONS) as [Permission, ...Permission[]]);
const code6 = z.string().regex(/^\d{6}$/, 'Enter the 6 digits');

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[\d\s()-]{7,20}$/, 'Enter a valid phone number');

const birthDate = z.iso
  .date('Enter a birth date')
  .refine((d) => d >= '1900-01-01' && d <= new Date().toISOString().slice(0, 10), 'Check the birth date');

const guardian = z.object({
  name: text(120),
  phone: phoneSchema,
  consent: z.literal(true, 'The parent or guardian must agree'),
});

const person = z.object({
  firstName: text(80),
  lastName: text(80),
  birthDate,
  phone: phoneSchema.nullish().or(z.literal('').transform(() => null)),
  email: email.nullish().or(z.literal('').transform(() => null)),
  guardian: guardian.nullish(),
});

/** How someone presents themselves: scanned QR text, or a typed or barcode-scanned Church ID. */
const credential = z.string().trim().min(5).max(200);

const session = z
  .object({
    /** Left out for a new session. */
    id: z.uuid().optional(),
    name: optionalText(80),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
  })
  .refine((s) => s.endsAt > s.startsAt, { path: ['endsAt'], error: 'Must be after the start' });
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time');
const weeklyTime = z
  .object({
    id: z.uuid().optional(),
    name: optionalText(80),
    /** 0 is Sunday. */
    weekday: z.number().int().min(0).max(6),
    startTime: clock,
    endTime: clock,
    repeats: z.enum(REPEATS).default('weekly'),
    /** A date it is held, for every two weeks. */
    firstDate: z.iso.date().nullish(),
  })
  .refine((t) => t.endTime > t.startTime, { path: ['endTime'], error: 'Must be after the start' })
  .refine(
    (t) => t.repeats !== 'biweekly' || (t.firstDate && new Date(t.firstDate).getUTCDay() === t.weekday),
    {
      path: ['firstDate'],
      error: 'Choose a date on that day of the week',
    },
  );
const serviceDate = { weeklyTimeId: z.uuid(), serviceDate: z.iso.date() };

export const schemas = {
  login: z.object({ email, password: z.string().min(1).max(200), code: code6.optional() }),
  changePassword: z.object({ currentPassword: z.string().min(1).max(200), password }),
  setPassword: z.object({ token: z.string().min(20).max(200), password }),
  mfaCode: z.object({ code: code6 }),
  passwordOnly: z.object({ password: z.string().min(1).max(200) }),

  createUser: z.object({ email, attendeeId: z.uuid(), roleIds: z.array(z.uuid()) }),
  updateUser: z.object({
    attendeeId: z.uuid().optional(),
    status: z.enum(['active', 'inactive']).optional(),
    roleIds: z.array(z.uuid()).optional(),
  }),
  saveRole: z.object({ name: text(60), permissions: z.array(permission) }),
  createBranch: z.object({
    name: text(120),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2,5}$/, 'Use 2 to 5 letters'),
  }),
  saveLocation: z.object({
    name: text(120),
    address: optionalText(170),
    seats: z.number().int().min(1).max(100_000).nullish(),
    isActive: z.boolean(),
  }),
  updateBranch: z.object({ name: text(120), isActive: z.boolean() }),
  settings: z.object({
    churchName: text(120),
    privacyNotice: text(10_000),
    privacyContact: text(200),
    about: z.string().trim().max(3000).optional(),
  }),

  createAttendee: person.extend({
    consent: z.literal(true, 'Consent is needed to keep this record'),
    branchId: z.uuid().optional(),
    forceReason: reason.optional(),
  }),
  eraseAttendee: z.object({ churchId: text(40), reason }),
  mergeAttendee: z.object({ duplicateId: z.uuid() }),
  updateAttendee: person.extend({
    status: z.enum(['active', 'inactive']),
    branchId: z.uuid(),
  }),

  saveEvent: z
    .object({
      name: text(150),
      description: optionalText(5000),
      locationText: optionalText(300),
      /** Replaces locationText with the name and address of a listed location. */
      locationId: z.uuid().nullish(),
      sessions: z.array(session).min(1).max(50),
      regOpensAt: z.iso.datetime(),
      regClosesAt: z.iso.datetime(),
      capacity: z.number().int().min(1).max(100_000).nullable(),
      branchId: z.uuid().optional(),
      checkinOpensMinutesBefore: z.number().int().min(0).max(43_200).optional(),
      checkinClosesMinutesAfter: z.number().int().min(0).max(43_200).optional(),
      version: z.number().int().optional(),
    })
    .refine((e) => e.sessions.every((s) => e.regClosesAt <= s.startsAt), {
      path: ['regClosesAt'],
      error: 'Must be at or before the first session',
    })
    .refine((e) => e.regOpensAt < e.regClosesAt, {
      path: ['regClosesAt'],
      error: 'Must be after registration opens',
    }),
  saveRecurringEvent: z.object({
    name: text(150),
    description: optionalText(5000),
    locationText: optionalText(300),
    /** Replaces locationText with the name and address of a listed location. */
    locationId: z.uuid().nullish(),
    weeklyTimes: z.array(weeklyTime).min(1).max(20),
    branchId: z.uuid().optional(),
    version: z.number().int().optional(),
  }),
  changeServiceDate: z.discriminatedUnion('change', [
    z.object({ ...serviceDate, change: z.enum(['skip', 'restore']) }),
    z
      .object({
        ...serviceDate,
        change: z.literal('move'),
        startsAt: z.iso.datetime(),
        endsAt: z.iso.datetime(),
      })
      .refine((s) => Date.parse(s.endsAt) > Date.parse(s.startsAt), {
        path: ['endsAt'],
        error: 'Must be after the start',
      }),
  ]),
  eventAction: z.object({ action: z.enum(['publish', 'close', 'reopen', 'cancel', 'archive']) }),
  eventStaff: z.object({ userIds: z.array(z.uuid()).max(200) }),

  assignVolunteer: z.object({
    attendeeId: z.uuid(),
    role: text(80),
    sessionIds: z.array(z.uuid()).min(1).max(200),
    /** Also on dates they said they cannot serve. */
    anyway: z.boolean().optional(),
  }),
  /** A JPEG, PNG or WebP picture in base64, or null to take it away. */
  banner: z.object({
    image: z
      .string()
      .regex(/^[A-Za-z0-9+/]+=*$/)
      .max(1_400_000, 'This picture is too large')
      .nullable(),
  }),
  /** For every session of the event. */
  volunteerNeeds: z.object({
    needs: z
      .array(z.object({ role: text(80), needed: z.number().int().min(1).max(500) }))
      .max(50)
      .refine(
        (n) => new Set(n.map((x) => x.role.toLowerCase())).size === n.length,
        'Each role can be listed once',
      ),
  }),
  takeSlot: z.object({ sessionId: z.uuid(), role: text(80) }),
  readNotices: z.object({ ids: z.array(z.uuid()).min(1).max(200) }),
  volunteerChange: z.object({
    sessionId: z.uuid(),
    /** Another open slot in the same event, or null to step down. */
    to: z.object({ sessionId: z.uuid(), role: text(80) }).nullable(),
    reason,
  }),
  removeVolunteer: z.object({ attendeeId: z.uuid(), sessionId: z.uuid() }),
  saveDgroup: z.object({
    name: text(120),
    meeting: optionalText(200),
    /** Left out: whoever creates it leads it, and changes keep the leader. */
    leaderId: z.uuid().optional(),
    branchId: z.uuid().optional(),
  }),
  /** `move` takes the person out of the D-group they are in now. */
  addDgroupMember: z.object({ attendeeId: z.uuid(), move: z.boolean().optional() }),
  removeDgroupMember: z.object({ attendeeId: z.uuid() }),
  /** The signed-in person, or members of a D-group they lead. */
  registerMine: z.object({
    eventId: z.uuid(),
    attendeeIds: z.array(z.uuid()).min(1, 'Choose at least one person').max(200),
  }),
  cancelMine: z.object({ eventId: z.uuid(), attendeeId: z.uuid() }),

  /** Null leaves the D-group they are in. */
  joinDgroup: z.object({ dgroupId: z.uuid().nullable() }),

  saveMinistry: z.object({
    name: text(80),
    roles: z
      .array(text(80))
      .min(1, 'Add at least one role')
      .max(50)
      .refine(
        (r) => new Set(r.map((x) => x.toLowerCase())).size === r.length,
        'Each role can be listed once',
      ),
  }),
  ministryMember: z.object({
    attendeeId: z.uuid(),
    roles: z.array(text(80)).max(50),
    /** Only for people who manage every ministry. */
    isHead: z.boolean().optional(),
  }),
  removeMinistryMember: z.object({ attendeeId: z.uuid() }),
  availability: z.object({
    /** The days they can serve. 0 is Sunday. */
    weekdays: z.array(z.number().int().min(0).max(6)).max(7),
    away: z
      .array(
        z
          .object({ from: z.iso.date('Enter a date'), to: z.iso.date('Enter a date') })
          .refine((d) => d.to >= d.from, { path: ['to'], error: 'Must be on or after the first day' }),
      )
      .max(50),
  }),

  register: z.object({
    attendeeId: z.uuid().optional(),
    credential: credential.optional(),
    overrideReason: reason.optional(),
  }),
  checkIn: z.object({
    /** May be left out when the event has one session. */
    sessionId: z.uuid().optional(),
    method: z.enum(['qr', 'barcode', 'manual']),
    credential: credential.optional(),
    attendeeId: z.uuid().optional(),
    stationLabel: z.string().trim().max(60).optional(),
    overrideReason: reason.optional(),
  }),
  checkInRequest: z.object({ sessionId: z.uuid().optional(), attendeeId: z.uuid(), reason }),
  decision: z.object({ approve: z.boolean() }),
  reason: z.object({ reason }),

  publicNew: person.extend({
    phone: phoneSchema,
    consent: z.literal(true, 'Please agree to the privacy notice to continue'),
    notMe: z.boolean().optional(),
  }),
  publicReturning: z.object({ credential, confirm: z.boolean() }),
  publicClaim: z.object({ claim: z.string().min(20).max(500) }),
  digitalId: z.object({ token: credential }),
};
export type Schemas = typeof schemas;
export type SchemaName = keyof Schemas;
export type Body<N extends SchemaName> = z.input<Schemas[N]>;
export type Parsed<N extends SchemaName> = z.output<Schemas[N]>;
