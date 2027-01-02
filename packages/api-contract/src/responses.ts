import type { Permission, Repeats } from './codes.js';

export interface ScopeLimit {
  ministry: { id: string; name: string } | null;
  lifeStage: { id: string; name: string } | null;
  location: { id: string; name: string } | null;
}

export type EventStatus = 'draft' | 'published' | 'closed' | 'cancelled' | 'archived';
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
export interface Me {
  id: string;
  email: string;
  fullName: string;
  attendeeId: string;
  roles: string[];
  /** At the chosen place, or anywhere when none is chosen. */
  permissions: Permission[];
  home: { id: string; name: string };
  /** The church, hubs and satellites where they have a role, parents first. One or none: there is nothing to choose. */
  places: Place[];
  mfaEnabled: boolean;
  csrfToken: string;
  /** A system administrator testing the app with one role at one place. */
  viewingAs: { role: string; place: string; limit: string | null } | null;
  /** The debug menu's choices: only for system administrators, and there while they test as another role. */
  debug: {
    roles: { id: string; name: string; permissions: Permission[] }[];
    places: { id: string; name: string }[];
    /** For limiting the role, or heading a ministry. branchId says where each is. */
    ministries: {
      id: string;
      name: string;
      branchId: string;
      lifeStageId: string | null;
      lifeStage: string | null;
    }[];
    lifeStages: { id: string; name: string }[];
    locations: { id: string; name: string; branchId: string }[];
    version: AppVersion;
  } | null;
}
/** The commit that is running, and since when. Times are ISO strings; `commit` is "dev" outside a release. */
export interface AppVersion {
  commit: string;
  subject: string;
  committedAt: string | null;
  builtAt: string | null;
  startedAt: string;
}
export type BranchKind = 'church' | 'hub' | 'satellite';
export interface Place {
  id: string;
  name: string;
  kind: BranchKind;
  parentId: string | null;
  /** They may make events here. */
  makesEvents: boolean;
  /** They may give accounts and roles here. */
  managesAccounts: boolean;
  /** They may make ministries here. */
  makesMinistries: boolean;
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
  /** The church record this account belongs to. */
  attendeeId: string;
  churchId: string;
  /** Their own satellite. */
  branchName: string;
  roles: {
    id: string;
    name: string;
    branchId: string;
    branchName: string;
    /** What the role is limited to, if anything. */
    limit: ScopeLimit | null;
  }[];
  exceptions: UserException[];
}
/** A permission given to one person, or taken away from them, on top of their roles. */
export interface UserException {
  id: string;
  permission: Permission;
  branchId: string;
  branchName: string;
  allow: boolean;
  limit: ScopeLimit | null;
  note: string | null;
  grantedBy: string | null;
  grantedAt: string;
}
/** Shown once. The token goes after # in the link, so it never reaches server logs. */
export interface OneTimeLink {
  id: string;
  token: string;
  emailed?: boolean;
}
export interface Branch {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  kind: BranchKind;
  parentId: string | null;
  address: string | null;
  contact: string | null;
  dgroupWarningMonths: number;
}
export interface Location {
  id: string;
  branchId: string;
  branchName: string;
  name: string;
  address: string | null;
  /** Events held here cannot register more people than this. */
  seats: number | null;
  isActive: boolean;
}
/** A time at which a listed location is taken by an event. */
export interface Booking {
  locationId: string;
  /** Null for a GLC class or a room booking. */
  eventId: string | null;
  /** Null for someone else's draft. */
  eventName: string | null;
  sessionName: string | null;
  startsAt: string;
  endsAt: string;
}
export interface PublicSettings {
  churchName: string;
  /** Shown on the home page. Empty until someone writes it. */
  about: string;
  privacyNotice: string;
  privacyContact: string;
  terms: string;
  noticeVersion: number;
  /** The youngest someone may be when authorized to check a child out. */
  pickupMinAge: number;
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
  /** Set only for people from another satellite. */
  otherSatellite?: string | null;
  /** When they last came to a D-group. Null when never. */
  lastDgroupAt?: string | null;
  /** They have not been to a D-group for as many months as their satellite allows. */
  dgroupLate?: boolean;
}
export interface Guardian {
  name: string;
  phone: string;
  consentAt: string;
  consentBy: 'self_declared' | 'staff';
  verifiedAt: string | null;
  /** Their own church record, once staff linked it. Then they and whoever they name may check the child out at events. */
  record: { id: string; name: string; churchId: string } | null;
}
export interface Attendee extends AttendeeSummary {
  /** Null until someone fills it in, on records made from an account. */
  birthDate: string | null;
  age: number | null;
  sex: 'male' | 'female' | null;
  phone: string | null;
  email: string | null;
  branchId: string;
  branchName: string;
  guardian: Guardian | null;
  consentRecordedAt: string | null;
  createdAt: string;
  dgroup: { id: string; name: string } | null;
  ministries: MyMinistry[];
  /** Null without an active staff account. */
  staffRoles: string[] | null;
}
/** What a record may be missing, as the people list filters name them. */
export type DataGap =
  | 'no-birth'
  | 'no-sex'
  | 'no-phone'
  | 'no-email'
  | 'no-guardian'
  | 'no-pickup'
  | 'guardian-no-contact'
  | 'bad-contact'
  | 'duplicates';
export interface DataQuality {
  places: {
    branchId: string;
    branchName: string;
    people: number;
    complete: number;
    gaps: Record<DataGap, number>;
    /** The last 12 weeks that were counted, oldest first; a week is counted when someone opens the page. */
    weeks: { week: string; people: number; complete: number }[];
  }[];
}
/** Two active records that are likely the same person. */
export interface DuplicatePair {
  first: Attendee;
  second: Attendee;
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
  glc: GlcRecord[];
  /** Linked through guardians: their parent or guardian, their children, and children of the same guardian. */
  household: { id: string; churchId: string; name: string; relation: 'guardian' | 'child' | 'sibling' }[];
}
/** One GLC class a person is or was in. */
export interface GlcRecord {
  classId: string;
  className: string;
  courseName: string;
  satelliteName: string;
  status: 'enrolled' | 'completed' | 'dropped';
  completedAt: string | null;
  attended: number;
  /** Sessions held so far. */
  held: number;
  sessionCount: number;
  requirements: string[];
  requirementsDone: string[];
  nextAt: string | null;
  locationText: string | null;
}
export interface GlcCourse {
  id: string;
  position: number;
  name: string;
  description: string | null;
  requirements: string[];
  /** Percent of the class sessions someone must attend. */
  minAttendance: number;
  isActive: boolean;
}
export interface GlcClassSummary {
  id: string;
  courseId: string;
  courseName: string;
  branchId: string;
  branchName: string;
  name: string;
  teacherId: string | null;
  teacherName: string | null;
  locationId: string | null;
  locationText: string | null;
  status: 'open' | 'finished' | 'cancelled';
  startsAt: string;
  endsAt: string;
  nextAt: string | null;
  sessionCount: number;
  studentCount: number;
}
export interface GlcClass extends GlcClassSummary {
  requirements: string[];
  minAttendance: number;
  sessions: { id: string; topic: string | null; startsAt: string; endsAt: string; attendeeIds: string[] }[];
  students: {
    attendeeId: string;
    churchId: string;
    displayName: string;
    /** Set only for people from another satellite. */
    otherSatellite: string | null;
    status: 'enrolled' | 'completed' | 'dropped';
    requirementsDone: string[];
    completedAt: string | null;
  }[];
}
export interface DgroupMeeting {
  id: string;
  metAt: string;
  topic: string;
  notes: string | null;
  attendeeIds: string[];
  recordedBy: string | null;
}
/** A device running the scanner, as it last reported. */
export interface Station {
  deviceId: string;
  eventId: string;
  eventName: string;
  satelliteName: string;
  label: string | null;
  staff: string | null;
  waiting: number;
  lastSyncAt: string | null;
  seenAt: string;
  /** connected: heard from in the last 2 minutes and online; offline: it said so; silent: not heard from since seenAt. */
  state: 'connected' | 'offline' | 'silent';
}
export interface SyncConflict {
  id: string;
  eventId: string;
  eventName: string;
  station: string | null;
  attendeeId: string | null;
  who: string | null;
  code: string;
  title: string;
  scannedAt: string;
  sentAt: string;
  staff: string | null;
  reviewedAt: string | null;
  reviewedBy: string | null;
}
export interface SystemStatus {
  /** Down is never answered: the page shows it when this cannot be reached. */
  state: 'live' | 'degraded';
  reasons: string[];
  checkedAt: string;
  databaseMs: number;
  lastBackupAt: string | null;
  drill: BackupDrill | null;
  errorsLastHour: number;
  stations: { connected: number; offline: number; waiting: number };
  conflictsToReview: number;
  /** Texts cost money: how many went today (Manila), the daily cap, whether texting is set up, and (system admins only) PhilSMS units left. */
  texts: { today: number; limit: number; on: boolean; unitsLeft: number | null };
}
export interface MessageLogEntry {
  id: string;
  channel: 'sms' | 'email' | 'notice';
  /** first_timer, password_reset, password_link, report or notice. */
  purpose: string;
  recipient: string;
  attendeeId: string | null;
  body: string;
  status: 'sent' | 'failed' | 'opted_out';
  detail: string | null;
  createdAt: string;
}
export interface BackupDrill {
  checkedAt: string;
  file: string;
  ok: boolean;
  /** People found in the restored copy. */
  people: number | null;
}
export interface RecentError {
  at: string;
  where: 'server' | 'screen';
  what: string;
  page: string | null;
  requestId: string | null;
  user: string | null;
}
export interface BackupFile {
  name: string;
  bytes: number;
  savedAt: string;
}
export interface MyMinistry {
  id: string;
  name: string;
  roles: string[];
  isHead: boolean;
}
/** A possible duplicate, shown to staff only. */
export interface Candidate {
  id?: string;
  churchId?: string;
  displayName: string | null;
}
export interface IssuedId {
  id: string;
  churchId: string;
  displayName: string;
  token: string;
}
/** One line of an imported file. 'warning': they were added, but not everything in the row was. 'ready': a check found nothing wrong. 'updated'/'unchanged': a row with a Church ID. */
export interface ImportRow {
  line: number;
  name: string;
  status: 'ready' | 'added' | 'updated' | 'unchanged' | 'warning' | 'duplicate' | 'skipped';
  message?: string;
  attendeeId?: string;
  churchId?: string;
  /** Given staff roles: the one-time link token for setting their password. */
  setupToken?: string;
  /** 'duplicate': who they may already be. */
  candidates?: Candidate[];
}
export interface EventSession {
  id: string;
  name: string | null;
  startsAt: string;
  endsAt: string;
  checkedInCount: number;
  /** A room and limit of its own; empty follows the event. */
  locationId: string | null;
  locationName: string | null;
  capacity: number | null;
  /** Which date of which weekly time this is. Empty for one-time events. */
  weeklyTimeId: string | null;
  serviceDate: string | null;
  /** The usual start, when this date was moved. */
  movedFrom: string | null;
}
export interface WeeklyTime {
  id: string;
  name: string | null;
  /** 0 is Sunday. */
  weekday: number;
  /** HH:MM */
  startTime: string;
  endTime: string;
  repeats: Repeats;
  /** Every two weeks is counted from here. */
  firstDate: string | null;
}
export interface Volunteer {
  sessionId: string;
  attendeeId: string;
  churchId: string;
  displayName: string;
  role: string;
  /** They can sign in and read their notices. Otherwise someone has to tell them. */
  hasAccount: boolean;
  /** When they last came to a D-group. Null when never. */
  lastDgroupAt?: string | null;
  /** They have not been to a D-group for as many months as their satellite allows. */
  dgroupLate?: boolean;
  /** Set only for people from outside the event's place. */
  otherSatellite?: string | null;
  /** Picked by a rotation and not yet said yes. */
  answer: 'pending' | 'accepted';
  /** Scanned in at this session. Null when the event has no check-in. */
  checkedIn?: boolean | null;
  /** Weeks in a row they served just before this one. From 4, they need a rest. */
  weeksInARow?: number;
}
/** What filling a month did. */
export interface ReportTemplate {
  id: string;
  name: string;
  fileName: string;
  branchName: string;
  /** Only where they export reports themselves; templates from above are used, not removed. */
  canDelete: boolean;
}
export interface ReportTemplateFile {
  fileName: string;
  content: string;
}
/** A session a D-group leader can check their members in to, and who already is. */
export interface GroupCheckInSession {
  sessionId: string;
  eventId: string;
  eventName: string;
  sessionName: string | null;
  startsAt: string;
  endsAt: string;
  checkedIn: string[];
}
export interface GroupCheckInResult {
  checkedIn: number;
  already: number;
}
/** Things that wait for someone to say yes. */
export interface Approvals {
  events: {
    id: string;
    name: string;
    startsAt: string;
    endsAt: string;
    locationText: string | null;
    dgroupName: string | null;
    proposedBy: string;
  }[];
  /** Volunteer requests waiting, by event. */
  volunteers: { eventId: string; eventName: string; waiting: number }[];
}
/** A saved team, put on any dates in one go. */
export interface VolunteerTeam {
  id: string;
  name: string;
  /** Belongs to the satellite, so every event there has it; otherwise only this event. */
  shared: boolean;
  members: { attendeeId: string; displayName: string; role: string }[];
}
export interface TeamResult {
  assigned: number;
  /** People left off, with why, to sort out by hand. */
  skipped: { displayName: string; reason: string }[];
}
export interface RotationResult {
  assigned: number;
  /** Slots nobody free could fill, to fill by hand. */
  short: { startsAt: string; sessionName: string | null; role: string; missing: number }[];
}
/** Someone asked to take another's place, or was asked. */
export interface SwapOffer {
  id: string;
  sessionId: string;
  eventName: string;
  sessionName: string | null;
  startsAt: string;
  role: string;
  fromName: string;
  toName: string;
  /** The signed-in person is asked. */
  incoming: boolean;
}
export interface VolunteerNeed {
  role: string;
  /** People needed in this role at each session. For its sessions, a dated need replaces the one for every session. */
  needed: number;
  /** Empty: every session. Otherwise only these. */
  sessionIds: string[];
}
export interface VolunteerRequest {
  id: string;
  attendeeId: string;
  displayName: string;
  /** When they last came to a D-group. Null when never. */
  lastDgroupAt?: string | null;
  /** They have not been to a D-group for as many months as their satellite allows. */
  dgroupLate?: boolean;
  sessionId: string;
  /** Their role now. Null when they are no longer assigned there. */
  role: string | null;
  /** They ask to serve there, and are not assigned yet. */
  signup: boolean;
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
  kind:
    | 'assigned'
    | 'role_changed'
    | 'removed'
    | 'approved'
    | 'declined'
    | 'signup_declined'
    | 'cancelled'
    | 'moved';
  eventName: string;
  sessionName: string | null;
  startsAt: string;
  /** The role this is about. For an approved move, the new session and role. */
  role: string;
  createdAt: string;
}
export interface MyVolunteering {
  /** False while their church record is not active, so they cannot serve. */
  linked: boolean;
  /** Unread, newest first. */
  notices: VolunteerNotice[];
  /** Every upcoming event, also where they do not serve. */
  events: { id: string; name: string; locationText: string | null; startsAt: string }[];
  /** Upcoming sessions they serve at, each with their latest request unless it was approved. */
  assignments: (ServingSlot & {
    /** A rotation picked them; they say yes or no. */
    answer: 'pending' | 'accepted';
    request: Pick<VolunteerRequest, 'toSessionId' | 'toRole' | 'reason' | 'status'> | null;
  })[];
  /** Slots they asked for, waiting for a ministry head. */
  signups: ServingSlot[];
  /** Upcoming slots in roles they can do that still need people, including at sessions where they already serve. */
  open: (ServingSlot & { left: number })[];
  ministries: (MyMinistry & { /** Requests waiting for them as the head. */ pending: number })[];
  availability: { weekdays: number[]; away: { from: string; to: string }[] };
}
/** NXTGEN, Elevate, B1G and so on: church-wide, each with its own logo. */
export interface LifeStageRef {
  id: string;
  name: string;
  /** Changes with every new logo, and null without one. */
  logoVersion: string | null;
}
export interface LifeStage extends LifeStageRef {
  /** The signed-in person heads a ministry of this life stage, so their new events take it. */
  mine: boolean;
  /** Ministries and events that use it. */
  used: number;
}
export interface MinistrySummary {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  roles: string[];
  heads: string[];
  memberCount: number;
  /** The signed-in user leads it, or manages every ministry. */
  canEdit: boolean;
  /** Requests waiting for an answer. Always 0 without canEdit. */
  pending: number;
  lifeStageId: string | null;
  /** The signed-in user may choose its heads. */
  manages: boolean;
  /** The signed-in user may delete it. */
  deletable: boolean;
}
export interface Ministry extends MinistrySummary {
  members: {
    attendeeId: string;
    churchId: string;
    displayName: string;
    roles: string[];
    isHead: boolean;
    hasAccount: boolean;
    lastDgroupAt: string | null;
    dgroupLate: boolean;
  }[];
}
/** Upcoming sessions of every running event in one month, as one ministry sees them. */
export interface MinistrySchedule {
  sessions: (Omit<ServingSlot, 'role'> & {
    needs: VolunteerNeed[];
    volunteers: { attendeeId: string; displayName: string; role: string }[];
    /** Members who said they cannot serve then. */
    away: string[];
    /** Members who serve at another session at the same time. */
    busy: string[];
  })[];
  /** Waiting for an answer, in any month. */
  requests: (Omit<VolunteerRequest, 'status' | 'decidedBy'> & {
    eventName: string;
    startsAt: string;
    toStartsAt: string | null;
  })[];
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
/** What everyone who is signed in sees, to choose one to join. */
export interface OpenDgroup {
  id: string;
  name: string;
  meeting: string | null;
  leaderName: string | null;
  memberCount: number;
  /** The signed-in person is a member. */
  joined: boolean;
  /** They asked to join, and the leader has not answered yet. */
  requested: boolean;
}
/** A prayer or care request, as the person who asked sees it. */
export interface MyCareRequest {
  id: string;
  kind: 'prayer' | 'care';
  body: string;
  privacy: 'team' | 'pastors';
  status: 'open' | 'praying' | 'followed_up' | 'closed';
  createdAt: string;
}
/** As the care team sees it. */
export interface CareRequest extends MyCareRequest {
  attendeeId: string;
  name: string;
  churchId: string;
  phone: string | null;
  branchName: string;
  notes: string | null;
  updatedAt: string;
  updatedBy: string | null;
}
/** A ministry someone may ask to join. */
export interface OpenMinistry {
  id: string;
  name: string;
  branchName: string;
  roles: string[];
  heads: string[];
  /** They are already in it. */
  joined: boolean;
  requested: boolean;
}
/** Someone asking to join a D-group or a ministry. */
export interface JoinRequest {
  id: string;
  kind: 'dgroup' | 'ministry';
  targetId: string;
  targetName: string;
  attendeeId: string;
  name: string;
  churchId: string;
  roles: string[];
  message: string | null;
  requestedAt: string;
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
/** One row in the list of events. */
export interface EventSummary {
  id: string;
  name: string;
  /** What people see it as: a regular service, a conference, a D-group's own event and so on. */
  kind: 'event' | 'conference' | 'retreat' | 'service' | 'other' | 'dgroup';
  /** D-group events wait for approval before anyone is invited. */
  approval: 'approved' | 'pending' | 'declined';
  branchId: string;
  branchName: string;
  branchKind: BranchKind;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  recurring: boolean;
  status: EventStatus;
  sessionCount: number;
  weeklyTimes: WeeklyTime[];
  capacity: number | null;
  registeredCount: number;
  bannerVersion: string | null;
  assigned: boolean;
}
/** An event kept to start new ones from. */
export interface EventTemplate {
  id: string;
  name: string;
  kind: ChurchEvent['kind'];
  recurring: boolean;
  branchName: string;
  sessionCount: number;
}
export interface ChurchEvent {
  id: string;
  eventCode: string;
  name: string;
  /** What people see it as: a regular service, a conference, a D-group's own event and so on. */
  kind: 'event' | 'conference' | 'retreat' | 'service' | 'other' | 'dgroup';
  /** D-group events wait for approval before anyone is invited. */
  approval: 'approved' | 'pending' | 'declined';
  /** What each person pays. Null: free. */
  fee: number | null;
  description: string | null;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  /** Set when the place comes from the list of locations. */
  locationId: string | null;
  timezone: string;
  /** Held every week, with volunteers but no registration or check-in. startsAt is then the next session. */
  recurring: boolean;
  /** Offered under "Start from a template" when making an event. */
  template: boolean;
  /** People register first. Never for recurring events. */
  registration: boolean;
  /** People are checked in at each session. */
  checkin: boolean;
  /** Children are checked in, and checked out only to an authorized adult. */
  checkout: boolean;
  /** People may check themselves in with their own phone, from the QR code at the door. */
  phoneCheckin: boolean;
  /** In time order. For recurring events: the last 30 days and the weeks already planned ahead. */
  sessions: EventSession[];
  /** Empty unless recurring. */
  weeklyTimes: WeeklyTime[];
  /** Coming dates without a service, by their usual start. */
  skippedDates: { weeklyTimeId: string; serviceDate: string; name: string | null; startsAt: string }[];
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
  /** Changes with every new banner photo, and null without one. */
  bannerVersion: string | null;
  /** The life stage it is for, with its logo. */
  lifeStage: LifeStageRef | null;
  /** A short note for everyone, with when it was last changed. */
  notice: string | null;
  noticeAt: string | null;
  /** The signed-in user manages this event. */
  assigned: boolean;
  branchKind: BranchKind;
  /** What the signed-in user may do at this event, also through volunteer duty. */
  may: Permission[];
  /** Who made it. */
  managedBy: string | null;
}
/** What the signed-in person can register for, and for whom. */
export interface EventReminders {
  reminders: {
    id: string;
    title: string;
    body: string | null;
    hasPhoto: boolean;
    public: boolean;
    createdAt: string;
  }[];
  /** The signed-in person and their children who are going: their own room or bus, seen by nobody else here. */
  mine: { name: string; assignment: string | null; payment: 'unpaid' | 'paid' | 'waived' }[];
  canEdit: boolean;
}
export interface CareNote {
  id: string;
  attendeeId: string;
  name: string;
  body: string;
  privacy: 'team' | 'pastors';
  followUpOn: string | null;
  followedUpAt: string | null;
  writtenBy: string;
  writtenAt: string;
}
export interface PublicGuide {
  name: string;
  startsAt: string;
  locationText: string | null;
  reminders: EventReminders['reminders'];
}
export interface MyRegistrations {
  people: { attendeeId: string; displayName: string; isMe: boolean }[];
  events: {
    id: string;
    name: string;
    description: string | null;
    /** A short note for everyone, such as a change of time. */
    notice: string | null;
    locationText: string | null;
    startsAt: string;
    endsAt: string;
    regOpensAt: string;
    availability: Availability;
    /** Places left, or null without a limit. */
    left: number | null;
    /** Which of these people are registered. */
    registered: string[];
  }[];
}
/** One session of an event, for a calendar. */
export interface CalendarEntry {
  /** A session of a GLC class, which is no event. Only its students, its teacher and the GLC heads there get it. */
  glcClassId: string | null;
  eventId: string | null;
  eventName: string;
  sessionId: string;
  sessionName: string | null;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  status: EventStatus;
  recurring: boolean;
  /** The signed-in person serves there. */
  serving: boolean;
}
export type Availability = 'open' | 'not_open' | 'closed' | 'full' | 'cancelled';
export interface PublicSatellite {
  id: string;
  name: string;
  address: string | null;
}
/** What anyone can see on the home page: whole-church events first, then by date. */
export interface PublicEvents {
  events: (Omit<PublicEvent, 'description' | 'sessions' | 'timezone'> & { sessionCount: number })[];
  /** For the next page of events. */
  nextCursor: string | null;
  weekly: {
    id: string;
    name: string;
    branchId: string;
    branchName: string;
    locationText: string | null;
    times: (Omit<WeeklyTime, 'id' | 'firstDate'> & { nextAt: string | null })[];
  }[];
}
export interface PublicEvent {
  eventCode: string;
  name: string;
  branchId: string;
  branchName: string;
  branchKind: BranchKind;
  description: string | null;
  locationText: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  sessions: Pick<EventSession, 'name' | 'startsAt' | 'endsAt'>[];
  regOpensAt: string;
  bannerVersion: string | null;
  /** The life stage it is for, with its logo. */
  lifeStage: LifeStageRef | null;
  /** A short note for everyone, with when it was last changed. */
  notice: string | null;
  noticeAt: string | null;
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
  payment: 'unpaid' | 'paid' | 'waived';
  paidAmount: number | null;
  assignment: string | null;
  branchName: string;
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
export interface SelfCheckInNew extends CheckInResult {
  /** Their new Church ID and QR code, to save on their phone or print. */
  issued: IssuedId;
}
/** What was counted by hand at one date of an event without check-in. First-timers are among the men and women. */
export interface SessionHeadcount {
  sessionId: string;
  male: number;
  female: number;
  firstTimersMale: number;
  firstTimersFemale: number;
  newBelievers: number;
  notes: string | null;
  recordedBy: string | null;
  updatedAt: string;
}
export interface ReportDate {
  sessionId: string;
  name: string | null;
  startsAt: string;
  attended: number;
  volunteers: number;
}
export interface HeadCount {
  total: number;
  male: number;
  female: number;
  /** Records without it filled in. */
  unknown: number;
}
export interface ReportSummary {
  eventName: string;
  /** Null: every date of the event. */
  session: { name: string | null; startsAt: string; endsAt: string } | null;
  attended: HeadCount;
  /** Said it was their first time when they signed up, and this was the first time they were checked in. */
  firstTimers: HeadCount;
  volunteers: number;
  /** Everyone checked in, by their age on the day, youngest first. */
  ageGroups: AgeGroupCount[];
  /** Null: no child was checked in to a kids room. */
  kids: KidsReport | null;
}
/** Kids rooms at a service, or over every date of the event. */
export interface KidsReport {
  children: number;
  pickedUp: number;
  /** Checked out by staff with a reason, with no adult named. */
  released: number;
  refused: number;
  /** Rooms at a session with more children than their adults may watch. */
  breaches: number;
  rooms: {
    sessionStartsAt: string;
    room: string;
    children: number;
    /** Null: nobody counted the adults. */
    adults: number | null;
    perAdult: number | null;
    breach: boolean;
  }[];
}
export interface CheckOutResult {
  displayName: string;
  /** Null: checked back in. */
  checkedOutAt: string | null;
}
export interface CheckInResult {
  status: 'CHECKED_IN';
  /** For taking it back right away with undoCheckIn. */
  attendanceId: string;
  displayName: string;
  checkedInAt: string;
  /** What they serve as at this session, for greeting them. Null when not assigned. */
  volunteerRole: string | null;
  /** Sessions of a recurring event attended in a row, this one included. 0 when the event is not recurring. */
  streak: number;
  /** A child's allergies, medical and custody notes, for kids staff. Null when there are none or they may not see them. */
  care?: ChildCare | null;
}
export interface ChildCare {
  allergies: string | null;
  medical: string | null;
  custody: string | null;
}
export interface KidRoom {
  name: string;
  capacity: number | null;
  perAdult: number | null;
  minAge: number | null;
  maxAge: number | null;
  /** Children in it now. */
  children: number;
  /** Adults the room's lead counted at this session. Null: not counted yet. */
  adults: number | null;
}
export interface KidBoard {
  /** The session held now, or the last one today. Null: none today. */
  session: { id: string; name: string | null; startsAt: string; endsAt: string } | null;
  rooms: KidRoom[];
  /** Still checked in after their session ended, with who to call. */
  stillHere: {
    childId: string;
    name: string;
    room: string;
    sessionEndedAt: string;
    guardian: string | null;
    guardianPhone: string | null;
  }[];
}
/** One child leaving, or an adult turned away. */
export interface PickupEntry {
  kind: 'pickup' | 'refused';
  childId: string;
  child: string;
  eventName: string;
  room: string | null;
  droppedAt: string | null;
  droppedBy: string | null;
  /** Null: still inside. For a refusal, when it happened. */
  at: string | null;
  /** The adult who took them, or was turned away; "Staff: …" when staff checked them out. */
  by: string | null;
  station: string | null;
  releaseReason: string | null;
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
  /** Registered and attended for each satellite people came from. Empty when they all came from one. */
  satellites: { name: string; registered: number; attended: number }[];
  kids: KidsReport | null;
}
export interface Archive {
  id: string;
  createdAt: string;
  filename: string;
  rowCount: number;
  automatic: boolean;
}
/** A D-group member who has been away lately, for their leader. */
export interface MissingMember {
  id: string;
  name: string;
  dgroupName: string;
  missedServices: boolean;
  missedDgroup: boolean;
  /** The last weekly service or D-group meeting they came to. */
  lastCame: string | null;
}
/** A notice for one person, shown under Events, Mine. */
export interface PortalNotice {
  id: string;
  title: string;
  body: string | null;
  /** A page of this app. */
  link: string | null;
  createdAt: string;
  read: boolean;
}
export interface MyProfile {
  churchId: string;
  firstName: string;
  lastName: string;
  /** Null on records made from an account, until the office fills it in. */
  birthDate: string | null;
  phone: string | null;
  email: string | null;
  homeName: string;
}
export interface InRoom {
  eventName: string;
  room: string;
  droppedAt: string;
  satelliteName: string;
}
export interface Pickup {
  attendeeId: string;
  name: string;
  churchId: string;
  relation: string;
}
export interface FamilyChild {
  id: string;
  churchId: string;
  name: string;
  birthDate: string;
  pickups: Pickup[];
  inRoom: InRoom | null;
  /** Allergies and medical notes staff keep. Custody notes are not shown here. */
  care: { allergies: string | null; medical: string | null } | null;
}
export interface NxtgenChild {
  id: string;
  churchId: string;
  name: string;
  birthDate: string;
  /** Parent or guardian, or what the parent wrote, such as Brother. */
  relation: string;
  inRoom: InRoom | null;
}
export interface NxtgenLookup {
  adult: { id: string; name: string; churchId: string };
  children: NxtgenChild[];
}
export interface NxtgenKid {
  childId: string;
  name: string;
  churchId: string;
  room: string;
  droppedAt: string;
  droppedBy: string;
  /** Null while still checked in. */
  pickedAt: string | null;
  pickedBy: string | null;
  /** Checked out by staff past the usual rules: why. */
  releaseReason: string | null;
}
export interface Room {
  id: string;
  name: string;
  satelliteName: string;
  seats: number | null;
}
export interface RoomBooking {
  id: string;
  roomId: string;
  roomName: string;
  satelliteName: string;
  title: string;
  startsAt: string;
  endsAt: string;
  status: 'requested' | 'approved' | 'declined' | 'cancelled';
  requestedBy: string;
  mine: boolean;
}
export interface Analytics {
  months: number;
  totals: {
    people: number;
    newPeople: number;
    dgroups: number;
    dgroupMembers: number;
    glcCompleted: number;
    kidsDropOffs: number;
    volunteers: number;
  };
  /** Active people at each step of growth, now: came, in a D-group, finished a GLC course, serving, leading a D-group. */
  growth: { came: number; inDgroup: number; glc: number; serving: number; leading: number };
  /**
   * First-timers of the period (at least 4 weeks ago), how many came again within 8 weeks (an event or a D-group),
   * and how many came back to their D-group after 7 weeks or more away. Weekly services are not tracked.
   */
  retention: { firstTimers: number; stayed: number; cameBack: number };
  /** Came at least 3 weeks in the 11 before, but not in the last 3. */
  drifting: number;
  /** Monday of each week, YYYY-MM-DD. First-timers and volunteers are people, counted once a week. */
  weekly: { week: string; attendance: number; kids: number; firstTimers: number; volunteers: number }[];
  /** People who checked in during the period, by their age then, youngest first. */
  ageGroups: AgeGroupCount[];
  /** The life stage the check-in figures were narrowed to, or null for every event. */
  lifeStageId: string | null;
  /** YYYY-MM. */
  monthly: { month: string; newPeople: number; dgroupJoined: number; glcCompleted: number }[];
  satellites: {
    name: string;
    people: number;
    newPeople: number;
    attendance: number;
    firstTimers: number;
    dgroupMembers: number;
    glcCompleted: number;
  }[];
}
export type AgeGroupCount = HeadCount & { label: string };
/** A satellite's analytics report: who it goes to, and whether it goes every Monday. */
export interface SatelliteReport {
  id: string;
  name: string;
  weekly: boolean;
  /** Pastors and administrators there with an account: names only. */
  recipients: string[];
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
  /** DUPLICATE_CHECKIN: when they were checked out, if they were. */
  checkedOutAt?: string;
  /** DUPLICATE_CHECKIN at an event with check-out: still in, so scanning an authorized adult checks them out. */
  inRoom?: boolean;
  /** DUPLICATE_CHECKIN: as in CheckInResult, for greeting them anyway. */
  volunteerRole?: string | null;
  streak?: number;
  /** DUPLICATE_ATTENDEE_CANDIDATES. When canCreate is false, staff must help. */
  candidates?: Candidate[];
  canCreate?: boolean;
}

export type Pattern = 'regular' | 'slipping' | 'away' | 'back' | 'new' | 'none';
/** From D-group meetings: weekly services are not tracked. */
export interface AttendancePattern {
  pattern: Pattern;
  /** The last D-group meeting they came to. */
  lastAt: string | null;
  weeksAway: number | null;
  /** D-group meetings they came to in the last year. */
  weeksCame: number;
  /** Their group's latest meetings they missed, one after another. */
  missedInARow: number;
}
export interface CareList {
  people: {
    attendeeId: string;
    name: string;
    churchId: string;
    phone: string | null;
    branchId: string;
    branchName: string;
    pattern: Pattern;
    lastAt: string | null;
    weeksAway: number | null;
    weeksCame: number;
    missedInARow: number;
    dgroupName: string | null;
    /** Their D-group leader was asked first; they are here as the leader was not told or did not reach them within a month. */
    leader: { name: string; notifiedAt: string; told: boolean } | null;
    assignedTo: { id: string; name: string } | null;
    assignedAt: string | null;
    reachedAt: string | null;
    lastNoteAt: string | null;
  }[];
  /** Who may be given people to care for. */
  carers: { id: string; name: string }[];
  places: { branchId: string; branchName: string; counts: Record<Pattern, number> }[];
}
export interface DgroupHealth {
  id: string;
  name: string;
  branchId: string;
  branchName: string;
  leaderId: string | null;
  leaderName: string | null;
  members: number;
  /** In the last 8 weeks. */
  meetings: number;
  lastMetAt: string | null;
  joined: number;
  left: number;
  /** No meeting in 3 weeks. */
  quiet: boolean;
}
export interface MyDgroupCare {
  groups: {
    id: string;
    name: string;
    members: {
      attendeeId: string;
      name: string;
      phone: string | null;
      pattern: Pattern;
      lastAt: string | null;
      weeksAway: number | null;
      lastDgroupAt: string | null;
      missedDgroup: boolean;
      /** When the leader was told they are slipping, and when the leader reached them. */
      toldAt: string | null;
      reachedAt: string | null;
      needsVisit: boolean;
    }[];
  }[];
}
export interface MessageChoices {
  texts: boolean;
  notices: boolean;
  /** Null when the person gets no report emails anyway. */
  reports: boolean | null;
}
/** Someone whose notices could not reach them, with what those notices said. */
export interface ToCall {
  attendeeId: string;
  name: string;
  phone: string | null;
  guardianPhone: string | null;
  branchName: string;
  /** No account: notices cannot reach them at all. Otherwise they turned notices off. */
  reason: 'no_account' | 'notices_off';
  notices: { title: string; at: string }[];
}
