import type { useCan } from '../session';

type Can = ReturnType<typeof useCan>;
export const maySatellite = (can: Can) =>
  can('branch.settings', 'location.manage', 'ministry.manage', 'user.manage', 'audit.read');
export const maySystem = (can: Can) =>
  can('branch.manage', 'role.manage', 'settings.manage', 'glc.catalog', 'backup.download');
