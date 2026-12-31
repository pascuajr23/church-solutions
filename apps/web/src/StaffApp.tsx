import { Link, Navigate, Route, Routes } from 'react-router';
import { SatellitePage } from './admin/SatellitePage';
import { SystemPage } from './admin/SystemPage';
import { DgroupActivityPage } from './dgroups/DgroupActivityPage';
import { DgroupPage } from './dgroups/DgroupPage';
import { DgroupsPage } from './dgroups/DgroupsPage';
import { CheckInPage } from './events/CheckInPage';
import { EventFormPage } from './events/EventFormPage';
import { EventPage } from './events/EventPage';
import { EventsPage } from './events/EventsPage';
import { GlcClassPage } from './glc/GlcClassPage';
import { GlcPage } from './glc/GlcPage';
import { MinistriesPage } from './ministries/MinistriesPage';
import { MinistryPage } from './ministries/MinistryPage';
import { AccountPage } from './pages/AccountPage';
import { AttendeesPage } from './pages/AttendeesPage';
import { Layout } from './pages/Layout';
import { LoginPage, SetPasswordPage } from './pages/LoginPages';
import { RequireLogin } from './session';

const NotFound = () => (
  <>
    <h1>Page not found</h1>
    <Link className="button" to="/events">
      Go to the start page
    </Link>
  </>
);
/** Where these pages were before each satellite had its own settings. */
const MOVED = {
  '/locations': '/satellite/locations',
  '/admin/users': '/satellite/accounts',
  '/admin/audit-log': '/satellite/audit',
  '/admin/roles': '/system/roles',
  '/admin/settings': '/system/church',
};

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
        <Route path="/attendees/:id?" element={<AttendeesPage />} />
        <Route path="/dgroups" element={<DgroupsPage />} />
        <Route path="/dgroups/activity" element={<DgroupActivityPage />} />
        <Route path="/dgroups/:id" element={<DgroupPage />} />
        <Route path="/glc" element={<GlcPage />} />
        <Route path="/glc/:id" element={<GlcClassPage />} />
        <Route path="/ministries" element={<MinistriesPage />} />
        <Route path="/ministries/:id" element={<MinistryPage />} />
        <Route path="/satellite/:tab?" element={<SatellitePage />} />
        <Route path="/system/:tab?" element={<SystemPage />} />
        {Object.entries(MOVED).map(([from, to]) => (
          <Route key={from} path={from} element={<Navigate to={to} replace />} />
        ))}
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
