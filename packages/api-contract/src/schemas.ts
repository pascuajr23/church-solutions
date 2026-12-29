import { z } from 'zod';
import { PERMISSIONS, type Permission } from './codes.js';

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

export const schemas = {
  login: z.object({ email, password: z.string().min(1).max(200), code: code6.optional() }),
  changePassword: z.object({ currentPassword: z.string().min(1).max(200), password }),
  setPassword: z.object({ token: z.string().min(20).max(200), password }),
  mfaCode: z.object({ code: code6 }),
  passwordOnly: z.object({ password: z.string().min(1).max(200) }),

  createUser: z.object({ email, fullName: text(120), roleIds: z.array(z.uuid()) }),
  updateUser: z.object({
    fullName: text(120).optional(),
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
  updateBranch: z.object({ name: text(120), isActive: z.boolean() }),
  settings: z.object({ churchName: text(120), privacyNotice: text(10_000), privacyContact: text(200) }),

  createAttendee: person.extend({
    consent: z.literal(true, 'Consent is needed to keep this record'),
    branchId: z.uuid().optional(),
    forceReason: reason.optional(),
  }),
  eraseAttendee: z.object({ churchId: text(40), reason }),
  updateAttendee: person.extend({ status: z.enum(['active', 'inactive']), branchId: z.uuid() }),

  saveEvent: z
    .object({
      name: text(150),
      description: optionalText(5000),
      locationText: optionalText(300),
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
      regOpensAt: z.iso.datetime(),
      regClosesAt: z.iso.datetime(),
      capacity: z.number().int().min(1).max(100_000).nullable(),
      branchId: z.uuid().optional(),
      checkinOpensMinutesBefore: z.number().int().min(0).max(43_200).optional(),
      checkinClosesMinutesAfter: z.number().int().min(0).max(43_200).optional(),
      version: z.number().int().optional(),
    })
    .refine((e) => e.endsAt > e.startsAt, { path: ['endsAt'], error: 'Must be after the start' })
    .refine((e) => e.regClosesAt <= e.startsAt, {
      path: ['regClosesAt'],
      error: 'Must be at or before the event start',
    })
    .refine((e) => e.regOpensAt < e.regClosesAt, {
      path: ['regClosesAt'],
      error: 'Must be after registration opens',
    }),
  eventAction: z.object({ action: z.enum(['publish', 'close', 'reopen', 'cancel', 'archive']) }),
  eventStaff: z.object({ userIds: z.array(z.uuid()).max(200) }),

  register: z.object({
    attendeeId: z.uuid().optional(),
    credential: credential.optional(),
    overrideReason: reason.optional(),
  }),
  checkIn: z.object({
    method: z.enum(['qr', 'barcode', 'manual']),
    credential: credential.optional(),
    attendeeId: z.uuid().optional(),
    stationLabel: z.string().trim().max(60).optional(),
    overrideReason: reason.optional(),
  }),
  checkInRequest: z.object({ attendeeId: z.uuid(), reason }),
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
