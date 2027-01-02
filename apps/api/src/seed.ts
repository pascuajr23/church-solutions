import { type Permission, PERMISSIONS } from '@church/api-contract';
import type pg from 'pg';
import { uuidv7 } from './lib/db.js';

export const SYSTEM_ADMIN = 'System Administrator';
const ROLES: Record<string, Permission[]> = {
  'Satellite Administrator': [
    'attendee.read',
    'attendee.create',
    'attendee.write',
    'attendee.reprint',
    'attendee.search_limited',
    'event.read',
    'event.manage',
    'volunteer.manage',
    'event.all',
    'event.checkin_window',
    'registration.manage',
    'registration.override',
    'checkin.perform',
    'attendance.override',
    'checkin.by_name',
    'attendance.correct',
    'location.manage',
    'dgroup.manage',
    'ministry.manage',
    'report.view',
    'report.export',
    'audit.read',
    'user.manage',
    'branch.settings',
    'glc.manage',
    'attendee.erase',
    'attendee.minors',
    'nxtgen.checkin',
    'analytics.view',
    'volunteer.cross',
    'care.manage',
  ],
  'Ministry Head': [
    'attendee.search_limited',
    'attendee.create',
    'ministry.manage',
    'event.read',
    'event.manage',
    'volunteer.manage',
    'registration.manage',
    'registration.override',
    'checkin.perform',
    'attendance.override',
    'checkin.by_name',
    'report.view',
    'report.export',
  ],
  // Oversees every event and ministry of a life stage, without pastoral or account rights.
  'Life Stage Head': [
    'attendee.search_limited',
    'attendee.create',
    'event.read',
    'event.manage',
    'event.all',
    'event.checkin_window',
    'volunteer.manage',
    'registration.manage',
    'registration.override',
    'checkin.perform',
    'attendance.override',
    'checkin.by_name',
    'ministry.manage',
    'report.view',
    'report.export',
  ],
  // Assigned to a ministry within a life stage: manages that ministry and serves on all events of its life stage.
  'Core Team': [
    'attendee.search_limited',
    'ministry.manage',
    'event.read',
    'event.all',
    'volunteer.manage',
    'registration.manage',
    'checkin.perform',
    'checkin.by_name',
    'report.view',
  ],
  'Registration Personnel': [
    'attendee.read',
    'attendee.create',
    'attendee.write',
    'attendee.search_limited',
    'event.read',
    'event.all',
    'registration.manage',
  ],
  // Any signed-in person can serve, so this role needs no permissions of its own.
  Volunteer: [],
  'Volunteer Coordinator': [
    'attendee.search_limited',
    'event.read',
    'event.all',
    'volunteer.manage',
    'ministry.manage',
  ],
  'D-group Coordinator': ['attendee.read', 'attendee.search_limited', 'dgroup.manage'],
  'Reports Viewer': ['event.read', 'event.all', 'report.view', 'report.export'],
  'GLC Head': ['attendee.search_limited', 'glc.manage'],
  'Facilities Manager': ['location.manage'],
  // event.all: they work at every NxtGen event of their satellite, like check-in personnel.
  'NxtGen Personnel': [
    'attendee.search_limited',
    'event.read',
    'event.all',
    'nxtgen.checkin',
    'checkin.perform',
  ],
  // NxtGen personnel given the step up: check children in/out by name and link guardians/pickups.
  'NxtGen Lead': [
    'attendee.search_limited',
    'attendee.minors',
    'event.read',
    'event.all',
    'nxtgen.checkin',
    'checkin.perform',
    'checkin.by_name',
  ],
  'Check-in Personnel': ['attendee.search_limited', 'event.read', 'event.all', 'checkin.perform'],
  // Check-in personnel given the step up: they may also check people in and out by name.
  'Check-in Lead': [
    'attendee.search_limited',
    'event.read',
    'event.all',
    'checkin.perform',
    'checkin.by_name',
  ],
  // Looks after people and ministry, and may bring in volunteers from other satellites. No accounts or settings.
  Pastor: [
    'attendee.read',
    'attendee.create',
    'attendee.write',
    'attendee.search_limited',
    'event.read',
    'event.manage',
    'event.all',
    'volunteer.manage',
    'volunteer.cross',
    'registration.manage',
    'checkin.perform',
    'attendance.override',
    'checkin.by_name',
    'dgroup.manage',
    'ministry.manage',
    'glc.manage',
    'report.view',
    'analytics.view',
    'care.manage',
    'care.private',
  ],
  'Care Team': ['attendee.search_limited', 'care.manage'],
};

ROLES['Hub Administrator'] = [...ROLES['Satellite Administrator']!, 'branch.manage'];

const PRIVACY_NOTICE = `We collect your name, birth date and contact details so we can register you for church events, check you in, and keep an accurate record of attendance.

Your birth date tells us your age, so that we can ask a parent or guardian to agree when someone is under 18.

Only authorized church staff can see your details. We do not sell or share them. Your QR code does not contain any personal information.

You can ask us at any time to see, correct or remove your information.`;

/** Safe to run on every deploy: it only fills in what is missing. */
export async function seed(client: pg.Client) {
  if (!(await client.query('SELECT 1 FROM branches')).rowCount) {
    const [church, satellite] = [uuidv7(), uuidv7()];
    await client.query(
      `INSERT INTO branches (id, code, name, kind, parent_id) VALUES
         ($1, 'CCF', 'Christ''s Commission Fellowship', 'church', NULL), ($2, 'CH', 'Main church', 'satellite', $1)`,
      [church, satellite],
    );
    await client.query('SELECT add_default_ministries($1)', [satellite]);
  }
  await client.query(
    `INSERT INTO settings (church_name, privacy_notice, privacy_contact) VALUES ('Our Church', $1, 'the church office') ON CONFLICT DO NOTHING`,
    [PRIVACY_NOTICE],
  );

  const { rowCount } = await client.query('SELECT 1 FROM roles');
  const addRole = async (name: string, permissions: string[], isSystem: boolean) => {
    const id = uuidv7();
    await client.query('INSERT INTO roles (id, name, is_system) VALUES ($1, $2, $3)', [id, name, isSystem]);
    await client.query('INSERT INTO role_permissions SELECT $1, unnest($2::text[])', [id, permissions]);
  };
  if (!rowCount) {
    await addRole(SYSTEM_ADMIN, [], true);
    for (const [name, permissions] of Object.entries(ROLES)) await addRole(name, permissions, false);
  }
  // The system administrator always holds every permission, including ones added by later versions.
  await client.query(
    'INSERT INTO role_permissions SELECT r.id, p FROM roles r, unnest($1::text[]) p WHERE r.is_system ON CONFLICT DO NOTHING',
    [Object.keys(PERMISSIONS)],
  );
}
