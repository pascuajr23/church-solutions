import { Sections } from '../components/Sections';
import { useCan } from '../session';
import { Backups } from './Backups';
import { ChurchSettings } from './ChurchSettings';
import { GlcCourses } from './GlcCourses';
import { LifeStages } from './LifeStages';
import { RecentErrors } from './RecentErrors';
import { Roles } from './RolesPage';
import { Satellites } from './Satellites';

export function SystemPage() {
  const can = useCan();
  const sections = [
    can('branch.manage') && { key: 'satellites', label: 'Satellites and hubs', content: <Satellites /> },
    can('role.manage') && { key: 'roles', label: 'Roles', content: <Roles /> },
    can('settings.manage') && { key: 'church', label: 'Church and legal', content: <ChurchSettings /> },
    can('settings.manage') && { key: 'life-stages', label: 'Life stages', content: <LifeStages /> },
    can('glc.catalog') && { key: 'glc', label: 'GLC courses', content: <GlcCourses /> },
    can('backup.download') && { key: 'backups', label: 'Backups', content: <Backups /> },
    can('settings.manage') && { key: 'errors', label: 'Recent errors', content: <RecentErrors /> },
  ].filter((s) => !!s);
  return (
    <Sections
      title={can('role.manage') ? 'System settings' : 'Your satellites'}
      base="/system"
      sections={sections}
    />
  );
}
