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
  /** The church record this account belongs to. Null only for older accounts nobody has linked yet. */
  attendeeId: string | null;
  churchId: string | null;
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
export interface Location {
  id: string;
  name: string;
  address: string | null;
  /** Events held here cannot register more people than this. */
  seats: number | null;
  isActive: boolean;
}
/** A time at which a listed location is taken by an event. */
export interface Booking {
  locationId: string;
  eventId: string;
  /** Null for someone else's draft. */
  eventName: string | null;
  sessionName: string | null;
  startsAt: string;
  endsAt: string;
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
  dgroup: { id: string; name: string } | null;
  volunteerRoles: string[];
  /** Null without an active staff account. */
  staffRoles: string[] | null;
}
export interface AttendeeDetail extends Attendee {
  history: {
    eventId: string;
    eventName: string;
    startsAt: string;
    registered: boolean;
    checkedInAt: string | null;
  }[];
  /** Upcoming sessions they serve at. */
  volunteering: {
    eventId: string;
    eventName: string;
    sessionId: string;
    sessionName: string | null;
    startsAt: string;
    role: string;
  }[];
  leads: { id: string; name: string }[];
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
export interface EventSession {
  id: string;
  name: string | null;
  startsAt: string;
  endsAt: string;
  checkedInCount: number;
}
export interface WeeklyTime {
  id: string;
  name: string | null;
  /** 0 is Sunday. */
  weekday: number;
  /** HH:MM */
  startTime: string;
  endTime: string;
}
export interface Volunteer {
  sessionId: string;
  attendeeId: string;
  churchId: string;
  displayName: string;
  role: string;
  /** They can sign in and read their notices. Otherwise someone has to tell them. */
  hasAccount: boolean;
}
export interface VolunteerNeed {
  role: string;
  /** People needed in this role at each session. */
  needed: number;
}
export interface VolunteerRequest {
  id: string;
  attendeeId: string;
  displayName: string;
  sessionId: string;
  /** Their role now. Null when they are no longer assigned there. */
  role: string | null;
  /** Null when they want to step down. */
  toSessionId: string | null;
  toRole: string | null;
  reason: string;
  requestedAt: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedBy: string | null;
}
export interface ServingSlot {
  eventId: string;
  eventName: string;
  locationText: string | null;
  sessionId: string;
  sessionName: string | null;
  startsAt: string;
  endsAt: string;
  role: string;
}
export interface VolunteerNotice {
  id: string;
  kind: 'assigned' | 'role_changed' | 'removed' | 'approved' | 'declined';
  eventName: string;
  sessionName: string | null;
  startsAt: string;
  /** The role this is about. For an approved move, the new session and role. */
  role: string;
  createdAt: string;
}
export interface MyVolunteering {
  /** False when the account has no church record yet, so they cannot take slots. */
  linked: boolean;
  /** Unread, newest first. */
  notices: VolunteerNotice[];
  /** Every upcoming event, also where they do not serve. */
  events: { id: string; name: string; locationText: string | null; startsAt: string }[];
  /** Upcoming sessions they serve at, each with their latest request unless it was approved. */
  assignments: (ServingSlot & {
    request: Pick<VolunteerRequest, 'toSessionId' | 'toRole' | 'reason' | 'status'> | null;
  })[];
  /** Upcoming slots that still need people, including at sessions where they already serve. */
  open: (ServingSlot & { left: number })[];
}
/** D-groups form a tree: a person is a member of one D-group at most, and can lead any number of them. */
export interface DgroupSummary {
  id: string;
  /** The D-group in which this one's leader is a member. Null at the top of the tree, or when the user may not see it. */
  parentId: string | null;
  /** The signed-in user can add, move and remove members: they lead it, or manage every D-group. */
  canEdit: boolean;
  name: string;
  meeting: string | null;
  branchId: string;
  branchName: string;
  /** Null after the leader's details were erased. */
  leaderId: string | null;
  leaderName: string | null;
  memberCount: number;
}
export interface Dgroup extends DgroupSummary {
  members: {
    attendeeId: string;
    churchId: string;
    firstName: string;
    lastName: string;
    isMinor: boolean;
    joinedAt: string;
  }[];
}
export interface ChurchEvent {
  id: string;
  eventCode: string;
  name: string;
  description: string | null;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  /** Set when the place comes from the list of locations. */
  locationId: string | null;
  timezone: string;
  /** Held every week, with volunteers but no registration or check-in. startsAt is then the next session. */
  recurring: boolean;
  /** In time order. For recurring events: the last 30 days and the weeks already planned ahead. */
  sessions: EventSession[];
  /** Empty unless recurring. */
  weeklyTimes: WeeklyTime[];
  /** Null only for recurring events. */
  regOpensAt: string | null;
  regClosesAt: string | null;
  capacity: number | null;
  status: EventStatus;
  branchId: string;
  branchName: string;
  checkinOpensMinutesBefore: number;
  checkinClosesMinutesAfter: number;
  version: number;
  /** People assigned to it, for weekly services from now on. */
  volunteerCount: number;
  registeredCount: number;
  /** People, however many sessions each of them attended. */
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
  sessions: Pick<EventSession, 'name' | 'startsAt' | 'endsAt'>[];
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
  sessionId: string;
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
  sessionId: string;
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
