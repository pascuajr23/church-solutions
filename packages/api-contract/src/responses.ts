import type { Permission } from './codes.js';

export type EventStatus = 'draft' | 'published' | 'closed' | 'cancelled' | 'archived';
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface Me {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
  permissions: Permission[];
  mfaEnabled: boolean;
  csrfToken: string;
}
export interface Role {
  id: string;
  name: string;
  isSystem: boolean;
  permissions: Permission[];
}
export interface User {
  id: string;
  email: string;
  fullName: string;
  status: 'active' | 'inactive';
  mfaEnabled: boolean;
  lastLoginAt: string | null;
  roles: { id: string; name: string }[];
}
/** Shown once. The token goes after # in the link, so it never reaches server logs. */
export interface OneTimeLink {
  id: string;
  token: string;
}
export interface Branch {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
}
export interface PublicSettings {
  churchName: string;
  privacyNotice: string;
  privacyContact: string;
}
export interface AuditEntry {
  id: string;
  createdAt: string;
  actorName: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  reason: string | null;
  before: unknown;
  after: unknown;
}
export interface AttendeeSummary {
  id: string;
  churchId: string;
  firstName: string;
  lastName: string;
  status: 'active' | 'inactive' | 'merged' | 'erased';
  isMinor: boolean;
}
export interface Guardian {
  name: string;
  phone: string;
  consentAt: string;
  consentBy: 'self_declared' | 'staff';
  verifiedAt: string | null;
}
export interface Attendee extends AttendeeSummary {
  birthDate: string;
  age: number;
  phone: string | null;
  email: string | null;
  branchId: string;
  branchName: string;
  guardian: Guardian | null;
  consentRecordedAt: string;
  createdAt: string;
}
export interface AttendeeDetail extends Attendee {
  history: {
    eventId: string;
    eventName: string;
    startsAt: string;
    registered: boolean;
    checkedInAt: string | null;
  }[];
}
/** A possible duplicate. Names are masked for public callers and hidden for minors. */
export interface Candidate {
  id?: string;
  churchId?: string;
  displayName: string | null;
  claim?: string;
}
export interface IssuedId {
  id: string;
  churchId: string;
  displayName: string;
  token: string;
}
export interface ChurchEvent {
  id: string;
  eventCode: string;
  name: string;
  description: string | null;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  regOpensAt: string;
  regClosesAt: string;
  capacity: number | null;
  status: EventStatus;
  branchId: string;
  branchName: string;
  checkinOpensMinutesBefore: number;
  checkinClosesMinutesAfter: number;
  version: number;
  registeredCount: number;
  checkedInCount: number;
  /** The signed-in user can open this event's dashboard, registrations and scanner. */
  assigned: boolean;
}
export type Availability = 'open' | 'not_open' | 'closed' | 'full' | 'cancelled';
export interface PublicEvent {
  eventCode: string;
  name: string;
  description: string | null;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  regOpensAt: string;
  availability: Availability;
}
export interface PublicRegistration {
  status: 'confirm' | 'registered';
  /** Masked, and null for a minor. */
  displayName: string | null;
  issued?: IssuedId;
}
export interface Registration {
  id: string;
  attendeeId: string;
  churchId: string;
  firstName: string;
  lastName: string;
  isMinor: boolean;
  channel: 'self' | 'assisted' | 'returning_id';
  registeredAt: string;
  checkedInAt: string | null;
}
export interface AttendanceRecord {
  id: string;
  attendeeId: string;
  churchId: string;
  firstName: string;
  lastName: string;
  checkedInAt: string;
  method: 'qr' | 'barcode' | 'manual_search' | 'staff_override';
  stationLabel: string | null;
  checkedInBy: string | null;
  overrideReason: string | null;
  status: 'valid' | 'voided';
  voidReason: string | null;
  voidedBy: string | null;
  voidedAt: string | null;
}
export interface CheckInResult {
  status: 'CHECKED_IN';
  displayName: string;
  checkedInAt: string;
}
export interface CheckInMatch {
  attendeeId: string;
  displayName: string;
  idEnding: string;
  checkedInAt: string | null;
}
export interface CheckInRequest {
  id: string;
  attendeeId: string;
  displayName: string;
  reason: string;
  requestedBy: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
}
export interface Dashboard {
  registered: number;
  attendedRegistered: number;
  notAttended: number;
  attendedUnregistered: number;
  attendancePercent: number;
  pendingRequests: number;
}
export interface Archive {
  id: string;
  createdAt: string;
  filename: string;
  rowCount: number;
  automatic: boolean;
}
/** RFC 7807 problem details. */
export interface Problem {
  type: string;
  title: string;
  status: number;
  code: string;
  requestId?: string;
  fields?: Record<string, string>;
  /** DUPLICATE_CHECKIN: first check-in. NOT_REGISTERED: who was scanned. */
  displayName?: string;
  attendeeId?: string;
  checkedInAt?: string;
  /** DUPLICATE_ATTENDEE_CANDIDATES. When canCreate is false, staff must help. */
  candidates?: Candidate[];
  canCreate?: boolean;
}
