import { Sections } from '../components/Sections';
import { useCan } from '../session';
import { Backups } from './Backups';
import { ChurchSettings } from './ChurchSettings';
import { GlcCourses } from './GlcCourses';
import { Roles } from './RolesPage';
import { Satellites } from './Satellites';

export function SystemPage() {
  const can = useCan();
  const sections = [
    can('branch.manage') && { key: 'satellites', label: 'Satellites and hubs', content: <Satellites /> },
    can('role.manage') && { key: 'roles', label: 'Roles', content: <Roles /> },
    can('settings.manage') && { key: 'church', label: 'Church and legal', content: <ChurchSettings /> },
    can('glc.catalog') && { key: 'glc', label: 'GLC courses', content: <GlcCourses /> },
    can('backup.download') && { key: 'backups', label: 'Backups', content: <Backups /> },
  ].filter((s) => !!s);
  return (
    <Sections
      title={can('role.manage') ? 'System settings' : 'Your satellites'}
      base="/system"
      sections={sections}
    />
  );
}
