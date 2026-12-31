import { Link, Route, Routes } from 'react-router';
import { AuditPage } from './admin/AuditPage';
import { LocationsPage } from './admin/LocationsPage';
import { RolesPage } from './admin/RolesPage';
import { SettingsPage } from './admin/SettingsPage';
import { UsersPage } from './admin/UsersPage';
import { DgroupPage } from './dgroups/DgroupPage';
import { DgroupsPage } from './dgroups/DgroupsPage';
import { CheckInPage } from './events/CheckInPage';
import { EventFormPage } from './events/EventFormPage';
import { EventPage } from './events/EventPage';
import { EventsPage } from './events/EventsPage';
import { MinistriesPage } from './ministries/MinistriesPage';
import { MinistryPage } from './ministries/MinistryPage';
import { AttendeePage } from './pages/AttendeePage';
import { AttendeesPage } from './pages/AttendeesPage';
import { Layout } from './pages/Layout';
import { AccountPage, LoginPage, SetPasswordPage } from './pages/LoginPages';
import { RequireLogin } from './session';

const NotFound = () => (
  <>
    <h1>Page not found</h1>
    <Link className="button" to="/events">
      Go to the start page
    </Link>
  </>
);

export default function StaffApp() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route
        path="/checkin/:id"
        element={
          <RequireLogin>
            <CheckInPage />
          </RequireLogin>
        }
      />
      <Route
        element={
          <RequireLogin>
            <Layout />
          </RequireLogin>
        }
      >
        <Route path="/account" element={<AccountPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/events/new" element={<EventFormPage />} />
        <Route path="/events/:id/edit" element={<EventFormPage />} />
        <Route path="/events/:id/:tab?" element={<EventPage />} />
        <Route path="/attendees" element={<AttendeesPage />} />
        <Route path="/attendees/:id" element={<AttendeePage />} />
        <Route path="/dgroups" element={<DgroupsPage />} />
        <Route path="/dgroups/:id" element={<DgroupPage />} />
        <Route path="/ministries" element={<MinistriesPage />} />
        <Route path="/ministries/:id" element={<MinistryPage />} />
        <Route path="/locations" element={<LocationsPage />} />
        <Route path="/admin/users" element={<UsersPage />} />
        <Route path="/admin/roles" element={<RolesPage />} />
        <Route path="/admin/settings" element={<SettingsPage />} />
        <Route path="/admin/audit-log" element={<AuditPage />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
