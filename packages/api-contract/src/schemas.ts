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
const count = z.number().int().min(0, 'Enter 0 or more').max(100_000, 'Too many');
const code6 = z.string().regex(/^\d{6}$/, 'Enter the 6 digits');

/**
 * A Philippine mobile (0917 123 4567, +63 917 123 4567) or landline (02 8123 4567), or a number from abroad written
 * with its + country code. Texts only ever go to Philippine mobiles.
 */
export const isValidPhone = (v: string) => {
  if (!/^\+?[\d\s().-]+$/.test(v)) return false;
  const digits = v.replace(/\D/g, '');
  if (/^(0|63)?9\d{9}$/.test(digits)) return true; // mobile
  if (/^(0|63)[2-8]\d{7,9}$/.test(digits)) return true; // landline with area code
  return v.startsWith('+') && !digits.startsWith('63') && /^[1-9]\d{7,14}$/.test(digits);
};
export const phoneSchema = z
  .string()
  .trim()
  .max(30)
  .refine(isValidPhone, 'Enter a mobile number like 0917 123 4567, or +country code for abroad');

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
  sex: z.enum(['male', 'female']).nullish(),
  /** Asked when they sign up: their first time at this church. */
  firstVisit: z.boolean().nullish(),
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
    /** A room of its own; empty follows the event. */
    locationId: z.uuid().nullish(),
    /** How many may check in to it; empty follows the event. */
    capacity: z.number().int().min(1).max(100_000).nullish(),
  })
  .refine((s) => Date.parse(s.endsAt) > Date.parse(s.startsAt), {
    path: ['endsAt'],
    error: 'Must be after the start',
  });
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

/** A role counts at one place and everywhere under it. */
/** Only one ministry's, life stage's and/or location's events (and that ministry or location). See LIMITS. */
const limit = z
  .object({
    ministryId: z.uuid().nullish(),
    lifeStageId: z.uuid().nullish(),
    locationId: z.uuid().nullish(),
  })
  .transform((l) => ({
    ministryId: l.ministryId ?? null,
    lifeStageId: l.lifeStageId ?? null,
    locationId: l.locationId ?? null,
  }))
  .refine((l) => !!(l.ministryId || l.lifeStageId || l.locationId), 'Choose at least one limit.');
const grant = z.object({ roleId: z.uuid(), branchId: z.uuid(), limit: limit.nullish() });
const optionalId = z.uuid().nullish();

export const schemas = {
  login: z.object({ email, password: z.string().min(1).max(200), code: code6.optional() }),
  changePassword: z.object({ currentPassword: z.string().min(1).max(200), password }),
  setPassword: z.object({ token: z.string().min(20).max(200), password }),
  mfaCode: z.object({ code: code6 }),
  forgotPassword: z.object({ email }),
  emailLink: z.object({ token: z.string().min(20).max(200) }),
  // No role: testing as the head of the ministry in limit, with what heading it brings.
  viewAs: z
    .object({ roleId: z.uuid().nullable(), branchId: z.uuid(), limit: limit.nullish() })
    .refine((v) => v.roleId || v.limit?.ministryId, 'Choose a role, or a ministry to head.'),
  // A permission given to one person, or taken away from them (allow false, never with a limit), at one place.
  saveException: z
    .object({
      permission: z.string().max(60),
      branchId: z.uuid(),
      allow: z.boolean(),
      limit: limit.nullish(),
      note: z.string().trim().max(200).nullish(),
    })
    .refine((v) => v.allow || !v.limit, 'Taking a permission away is for the whole place.'),
  passwordOnly: z.object({ password: z.string().min(1).max(200) }),
  // Counted by hand at an event without check-in. First-timers are among the men and women counted.
  headcount: z
    .object({
      male: count,
      female: count,
      firstTimersMale: count,
      firstTimersFemale: count,
      newBelievers: count,
      notes: optionalText(500),
    })
    .refine((h) => h.firstTimersMale <= h.male, {
      path: ['firstTimersMale'],
      error: 'Cannot be more than the men counted',
    })
    .refine((h) => h.firstTimersFemale <= h.female, {
      path: ['firstTimersFemale'],
      error: 'Cannot be more than the women counted',
    }),

  createUser: z.object({ email, attendeeId: z.uuid(), roles: z.array(grant).max(50) }),
  updateUser: z.object({
    attendeeId: z.uuid().optional(),
    status: z.enum(['active', 'inactive']).optional(),
    /** Replaces the roles at places where the signed-in person may give roles. Roles elsewhere stay. */
    roles: z.array(grant).max(50).optional(),
  }),
  saveRole: z.object({ name: text(60), permissions: z.array(permission) }),
  createBranch: z.object({
    name: text(120),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2,5}$/, 'Use 2 to 5 letters'),
    kind: z.enum(['hub', 'satellite']),
    /** The church, a hub or a satellite it falls under. */
    parentId: z.uuid(),
  }),
  saveLocation: z.object({
    name: text(120),
    address: optionalText(170),
    seats: z.number().int().min(1).max(100_000).nullish(),
    isActive: z.boolean(),
    /** Needed for a new location, and ignored afterwards. */
    branchId: z.uuid().optional(),
  }),
  updateBranch: z.object({
    name: text(120),
    /** New Church IDs only: each ID keeps the prefix it was given. */
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2,5}$/, 'Use 2 to 5 letters')
      .optional(),
    address: optionalText(300),
    contact: optionalText(200),
    dgroupWarningMonths: z.number().int().min(1).max(24),
    /** Only for people who manage satellites. */
    isActive: z.boolean().optional(),
    kind: z.enum(['hub', 'satellite']).optional(),
    parentId: z.uuid().optional(),
  }),
  settings: z.object({
    churchName: text(120),
    privacyNotice: text(20_000),
    privacyContact: text(200),
    about: z.string().trim().max(3000).optional(),
    terms: z.string().trim().max(20_000).optional(),
    /** The youngest someone may be when authorized to check a child out. */
    pickupMinAge: z.number().int().min(0).max(18).optional(),
  }),

  createAttendee: person.extend({
    consent: z.literal(true, 'Consent is needed to keep this record'),
    branchId: z.uuid().optional(),
    forceReason: reason.optional(),
  }),
  importPeople: z.object({
    branchId: z.uuid(),
    csv: z.string().max(1_000_000, 'The file is too big. Split it into smaller files.'),
    /** Only report what would happen, and save nothing. */
    check: z.boolean().optional(),
    consent: z.literal(true, 'Confirm that everyone agreed to have their details kept').optional(),
  }),
  eraseAttendee: z.object({ churchId: text(40), reason }),
  mergeAttendee: z.object({ duplicateId: z.uuid() }),
  notDuplicates: z.object({ firstId: z.uuid(), secondId: z.uuid() }),
  /** Only empty fields are filled; the rest is left as it is. */
  fillAttendee: z.object({
    birthDate: birthDate.optional(),
    sex: z.enum(['male', 'female']).optional(),
    phone: phoneSchema.optional(),
    email: email.optional(),
  }),
  lifeStage: z.object({ name: text(60) }),
  setSex: z.object({ sex: z.enum(['male', 'female']) }),
  clientError: z.object({ message: z.string().trim().max(300), page: z.string().trim().max(200) }),
  setStatus: z.object({ status: z.enum(['active', 'inactive']) }),
  setBranch: z.object({ branchId: z.uuid() }),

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
      /** What people see it as. Regular services and D-group events are made their own way. */
      kind: z.enum(['event', 'conference', 'retreat', 'other']).optional(),
      /** What each person pays, for conferences and retreats. Null: free. */
      fee: z.number().min(0).max(1_000_000).nullable().optional(),
      /** The life stage it is for, such as NXTGEN or B1G; its logo shows on sign-up and self check-in. Omitted: unchanged, or on a new event the creator's own. */
      lifeStageId: z.uuid().nullable().optional(),
      /** Start from this event: its roles needed and banner come along. */
      copyFrom: z.uuid().optional(),
      /** A short note everyone sees on the event, such as a change of time. Omitted: unchanged. */
      notice: z.string().trim().max(500).nullable().optional(),
      version: z.number().int().optional(),
    })
    .refine((e) => e.sessions.some((s) => Date.parse(e.regClosesAt) <= Date.parse(s.endsAt)), {
      path: ['regClosesAt'],
      error: 'Must be before the event ends',
    })
    .refine((e) => Date.parse(e.regOpensAt) < Date.parse(e.regClosesAt), {
      path: ['regClosesAt'],
      error: 'Must be after registration opens',
    }),
  /** A D-group leader's private event, such as a fellowship night; it waits for approval. */
  dgroupEvent: z
    .object({
      name: text(150),
      description: optionalText(5000),
      locationText: optionalText(300),
      locationId: z.uuid().nullish(),
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
    })
    .refine((e) => Date.parse(e.endsAt) > Date.parse(e.startsAt), {
      path: ['endsAt'],
      error: 'Must be after the start',
    }),
  decideEvent: z.object({ approve: z.boolean(), note: optionalText(500) }),
  saveRecurringEvent: z.object({
    name: text(150),
    description: optionalText(5000),
    locationText: optionalText(300),
    /** Replaces locationText with the name and address of a listed location. */
    locationId: z.uuid().nullish(),
    weeklyTimes: z.array(weeklyTime).min(1).max(20),
    branchId: z.uuid().optional(),
    /** The life stage it is for, such as NXTGEN or B1G; its logo shows on sign-up and self check-in. Omitted: unchanged, or on a new event the creator's own. */
    lifeStageId: z.uuid().nullable().optional(),
    /** Start from this event: its roles needed and banner come along. */
    copyFrom: z.uuid().optional(),
    /** A short note everyone sees on the event, such as a change of time. Omitted: unchanged. */
    notice: z.string().trim().max(500).nullable().optional(),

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
  eventTemplate: z.object({ template: z.boolean() }),
  eventAction: z.object({ action: z.enum(['publish', 'close', 'reopen', 'cancel', 'archive']) }),

  assignVolunteer: z.object({
    attendeeId: z.uuid(),
    role: text(80),
    sessionIds: z.array(z.uuid()).min(1).max(200),
    /** Also on dates they said they cannot serve. */
    anyway: z.boolean().optional(),
  }),
  /** A JPEG, PNG or WebP picture in base64, or null to take it away. */
  reminder: z.object({
    title: z.string().trim().min(1).max(120),
    body: optionalText(2000),
    public: z.boolean(),
    image: z
      .string()
      .regex(/^[A-Za-z0-9+/]+=*$/)
      .max(1_400_000, 'This picture is too large')
      .nullable(),
  }),
  banner: z.object({
    image: z
      .string()
      .regex(/^[A-Za-z0-9+/]+=*$/)
      .max(1_400_000, 'This picture is too large')
      .nullable(),
  }),
  volunteerNeeds: z.object({
    needs: z
      .array(
        z.object({
          role: text(80),
          needed: z.number().int().min(1).max(500),
          /** Empty: every session. Otherwise only these, such as one week with a guest instrument. */
          sessionIds: z.array(z.uuid()).max(200).default([]),
        }),
      )
      .max(50)
      .refine((n) => {
        const all = n.flatMap((x) =>
          (x.sessionIds.length ? x.sessionIds : ['']).map((id) => `${x.role.toLowerCase()}|${id}`),
        );
        return new Set(all).size === all.length;
      }, 'Each role can be listed once, and once more for each date that differs'),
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
  /** `credential` is their scanned QR code. Leaders need it, so nobody is added by typing their Church ID. */
  addDgroupMember: z.object({
    attendeeId: z.uuid(),
    credential: z.string().max(100).optional(),
    move: z.boolean().optional(),
  }),
  removeDgroupMember: z.object({ attendeeId: z.uuid() }),
  /** The signed-in person, or members of a D-group they lead. */
  registerMine: z.object({
    eventId: z.uuid(),
    attendeeIds: z.array(z.uuid()).min(1, 'Choose at least one person').max(200),
  }),
  cancelMine: z.object({ eventId: z.uuid(), attendeeId: z.uuid() }),

  dgroupMeeting: z.object({
    metAt: z.iso.datetime(),
    topic: text(200),
    notes: optionalText(2000),
    /** Members who came, and the leader. */
    attendeeIds: z.array(z.uuid()).min(1, 'Choose who came').max(200),
  }),

  saveGlcCourse: z.object({
    name: text(120),
    description: optionalText(2000),
    position: z.number().int().min(1).max(1000),
    requirements: z.array(text(200)).max(50),
    minAttendance: z.number().int().min(0).max(100),
    isActive: z.boolean(),
  }),
  saveGlcClass: z.object({
    /** These two cannot change later. */
    courseId: z.uuid(),
    branchId: z.uuid(),
    name: text(120),
    teacherId: optionalId,
    locationId: optionalId,
    locationText: optionalText(300),
    sessions: z
      .array(
        z
          .object({
            id: z.uuid().optional(),
            topic: optionalText(200),
            startsAt: z.iso.datetime(),
            endsAt: z.iso.datetime(),
          })
          .refine((s) => Date.parse(s.endsAt) > Date.parse(s.startsAt), {
            path: ['endsAt'],
            error: 'Must be after the start',
          }),
      )
      .min(1)
      .max(100),
  }),
  glcClassStatus: z.object({ status: z.enum(['open', 'finished', 'cancelled']) }),
  /** By ID for people found in the search, or by scanning or typing the Church ID of anyone, from any satellite. */
  glcEnroll: z
    .object({ attendeeId: z.uuid().optional(), credential: credential.optional() })
    .refine((x) => x.attendeeId || x.credential, 'Choose a person'),
  glcEnrollment: z.object({
    attendeeId: z.uuid(),
    status: z.enum(['enrolled', 'completed', 'dropped']).optional(),
    requirementsDone: z.array(text(200)).max(50).optional(),
    /** Completes the course although attendance or requirements are missing. */
    anyway: z.boolean().optional(),
  }),
  /** The full list of who came to one session. */
  glcAttendance: z.object({ sessionId: z.uuid(), attendeeIds: z.array(z.uuid()).max(1000) }),

  downloadBackup: z.object({ name: text(100), password: z.string().min(1).max(200) }),

  /** Null leaves the D-group they are in. */
  joinDgroup: z.object({ dgroupId: z.uuid().nullable() }),
  joinMinistry: z.object({
    roles: z.array(text(80)).max(50),
    message: z.string().trim().max(500).optional(),
  }),
  decideJoin: z.object({ approve: z.boolean() }),
  saveTeam: z.object({
    name: text(80),
    /** Kept for every event at the event's satellite, such as a music band, not only this one. */
    shared: z.boolean().optional(),
    members: z.array(z.object({ attendeeId: z.uuid(), role: text(80) })).max(200),
  }),
  recordGlc: z.object({
    courseId: z.uuid(),
    finished: z.boolean(),
    /** When they finished, if known. */
    finishedOn: z.iso.date().nullish(),
  }),
  applyTeam: z.object({ sessionIds: z.array(z.uuid()).min(1).max(200) }),
  buildRotation: z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }),
  answerServing: z.object({ accept: z.boolean() }),
  offerSwap: z.object({ attendeeId: z.uuid() }),
  myCare: z.object({
    kind: z.enum(['prayer', 'care']),
    body: text(2000),
    privacy: z.enum(['team', 'pastors']),
  }),
  careNote: z.object({
    body: text(5000),
    privacy: z.enum(['team', 'pastors']),
    followUpOn: z.iso.date().nullable(),
  }),
  logCare: z.object({
    attendeeId: z.uuid(),
    kind: z.enum(['prayer', 'care']),
    body: text(2000),
    privacy: z.enum(['team', 'pastors']),
  }),
  updateCare: z.object({
    status: z.enum(['open', 'praying', 'followed_up', 'closed']),
    notes: z.string().trim().max(4000).nullable(),
  }),

  saveMinistry: z.object({
    /** Needed for a new ministry, and ignored afterwards. */
    branchId: z.uuid().optional(),
    name: text(80),
    /** The life stage it serves, so its head's events take that life stage. Omitted: unchanged. */
    lifeStageId: z.uuid().nullable().optional(),
    /** Start from this event: its roles needed and banner come along. */
    copyFrom: z.uuid().optional(),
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

  register: z
    .object({
      attendeeId: z.uuid().optional(),
      credential: credential.optional(),
      overrideReason: reason.optional(),
      /** The scanned card of someone who may allow what the signed-in person may not, always with a reason. */
      approvedBy: credential.optional(),
    })
    .refine((b) => !b.approvedBy || b.overrideReason, { path: ['overrideReason'], error: 'Give a reason' }),
  checkIn: z
    .object({
      /** May be left out when the event has one session. */
      sessionId: z.uuid().optional(),
      method: z.enum(['qr', 'barcode', 'manual']),
      credential: credential.optional(),
      attendeeId: z.uuid().optional(),
      stationLabel: z.string().trim().max(60).optional(),
      overrideReason: reason.optional(),
      approvedBy: credential.optional(),
      /** Saved on the device without a signal, and sent later: a refusal is kept for review. */
      queuedAt: z.iso.datetime().optional(),
      deviceId: z.uuid().optional(),
    })
    .refine((b) => !b.approvedBy || b.overrideReason, { path: ['overrideReason'], error: 'Give a reason' }),
  stationHeartbeat: z.object({
    deviceId: z.uuid(),
    label: z.string().trim().max(60).optional(),
    waiting: z.int().min(0).max(100_000),
    lastSyncAt: z.iso.datetime().nullable(),
    online: z.boolean(),
  }),
  uploadReportTemplate: z.object({
    name: text(120),
    fileName: z
      .string()
      .trim()
      .regex(/\.(docx|xlsx)$/i, 'Choose a Word (.docx) or Excel (.xlsx) file')
      .max(200),
    /** The file, base64. About 1 MB at most. */
    content: z.string().max(1_400_000, 'The file is too big. Keep it under 1 MB.'),
    branchId: z.uuid().optional(),
  }),
  registrationDetails: z.object({
    payment: z.enum(['unpaid', 'paid', 'waived']),
    paidAmount: z.number().min(0).max(1_000_000).nullable(),
    /** A room, a bus, a table: wherever they are put. */
    assignment: optionalText(80),
  }),
  groupCheckIn: z.object({ sessionId: z.uuid(), attendeeIds: z.array(z.uuid()).min(1).max(200) }),
  checkInRequest: z.object({ sessionId: z.uuid().optional(), attendeeId: z.uuid(), reason }),
  decision: z.object({ approve: z.boolean() }),
  reason: z.object({ reason }),

  publicNew: person.extend({
    phone: phoneSchema,
    consent: z.literal(true, 'Please agree to the privacy notice to continue'),
    notMe: z.boolean().optional(),
    /** Their satellite. Needed when the event is for a hub or the whole church. */
    branchId: z.uuid().optional(),
  }),
  /** A first-timer at a self check-in station: the same details as signing up online. */
  selfCheckInNew: person.extend({
    phone: phoneSchema,
    consent: z.literal(true, 'Please agree to the privacy notice to continue'),
    notMe: z.boolean().optional(),
    branchId: z.uuid().optional(),
    sessionId: z.uuid().optional(),
  }),
  /** Only the QR code on the ID card, so nobody registers someone else by typing a number. */
  publicReturning: z.object({ credential, confirm: z.boolean() }),
  digitalId: z.object({ token: credential }),

  myProfile: z.object({
    phone: phoneSchema.nullish().or(z.literal('').transform(() => null)),
    email: email.nullish().or(z.literal('').transform(() => null)),
  }),
  /** Which messages someone gets. Password emails always go, as they are how one signs in. */
  myMessages: z.object({
    texts: z.boolean().optional(),
    notices: z.boolean().optional(),
    reports: z.boolean().optional(),
  }),
  personMessages: z.object({
    texts: z.boolean().optional(),
    notices: z.boolean().optional(),
    reports: z.boolean().optional(),
  }),
  assignCare: z.object({ userId: z.uuid().nullable() }),
  /** The full Church ID of the person who may pick the child up. */
  addPickup: z.object({ churchId: credential, relation: text(60) }),
  removePickup: z.object({ attendeeId: z.uuid() }),
  checkOut: z.object({ back: z.boolean().default(false) }),
  /** The full Church ID of the parent or guardian. */
  linkGuardian: z.object({ churchId: credential }),
  /** The ID of the adult at the NxtGen desk, scanned or typed. */
  nxtgenLookup: z.object({ credential }),
  /** Registration is for one-off events only. Check-out is for children, at a desk of its own. */
  eventOptions: z.object({
    registration: z.boolean(),
    checkin: z.boolean(),
    checkout: z.boolean(),
    /** People check themselves in by scanning the door's QR code with their own phone. */
    phoneCheckin: z.boolean().optional(),
  }),
  phoneCheckIn: z.object({ code: z.string().max(40) }),
  kidRooms: z.object({
    rooms: z
      .array(
        z
          .object({
            name: text(60),
            capacity: z.int().min(1).max(500).nullable(),
            /** Children for each adult, such as 4 for toddlers. */
            perAdult: z.int().min(1).max(50).nullable(),
            minAge: z.int().min(0).max(17).nullable(),
            maxAge: z.int().min(0).max(17).nullable(),
          })
          .refine((r) => r.minAge === null || r.maxAge === null || r.minAge <= r.maxAge, {
            path: ['maxAge'],
            error: 'At least the youngest age',
          }),
      )
      .max(30),
  }),
  roomAdults: z.object({ sessionId: z.uuid(), room: text(60), adults: z.int().min(0).max(100) }),
  childCare: z.object({
    allergies: z.string().trim().max(500).nullable(),
    medical: z.string().trim().max(500).nullable(),
    custody: z.string().trim().max(500).nullable(),
  }),
  nxtgenDropOff: z.object({
    credential,
    /** Left out: the session held now. */
    sessionId: z.uuid().optional(),
    room: text(60),
    childIds: z.array(z.uuid()).min(1, 'Choose a child').max(20),
  }),
  /** Only a scanned QR code, so nobody takes a child home by typing someone else's number. */
  nxtgenPickUp: z
    .object({
      credential: credential.optional(),
      /** Chosen by name from who may take the child, instead of a scanned card: needs checkin.by_name. */
      adultId: z.uuid().optional(),
      childIds: z.array(z.uuid()).min(1, 'Choose a child').max(20),
      /** A ministry head's scanned card: lets someone else take the child, or releases them with nobody named. */
      approvedBy: credential.optional(),
      overrideReason: reason.optional(),
      /** The scanner's name, for the pickup log. */
      stationLabel: z.string().trim().max(60).optional(),
    })
    .refine((b) => !(b.credential && b.adultId), {
      path: ['credential'],
      error: 'Scan the adult, or choose them',
    })
    .refine((b) => b.approvedBy || b.overrideReason || b.credential || b.adultId, {
      path: ['credential'],
      error: 'Scan the adult taking them',
    })
    .refine((b) => !b.approvedBy || b.overrideReason, { path: ['overrideReason'], error: 'Give a reason' }),
  /** Staff check out children still inside: one left behind, or everyone at the end of the service. */
  nxtgenRelease: z.object({ childIds: z.array(z.uuid()).min(1).max(500), reason }),
  weeklyReport: z.object({ on: z.boolean() }),
  requestBooking: z
    .object({ title: text(120), startsAt: z.iso.datetime(), endsAt: z.iso.datetime() })
    .refine((b) => Date.parse(b.endsAt) > Date.parse(b.startsAt), {
      path: ['endsAt'],
      error: 'Must be after the start',
    }),
};
export type Schemas = typeof schemas;
export type SchemaName = keyof Schemas;
export type Body<N extends SchemaName> = z.input<Schemas[N]>;
export type Parsed<N extends SchemaName> = z.output<Schemas[N]>;
