import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';
import { Headline } from './components/ui';
import { AnalyticsPage } from './admin/AnalyticsPage';
import { CarePage } from './admin/CarePage';
import { BookingsPage } from './admin/BookingsPage';
import { SatellitePage } from './admin/SatellitePage';
import { SystemPage } from './admin/SystemPage';
import { DgroupPage } from './dgroups/DgroupPage';
import { DgroupsPage } from './dgroups/DgroupsPage';
import { CheckInPage } from './events/CheckInPage';
import { SelfCheckInPage } from './events/SelfCheckIn';
import { SummaryReportPage } from './events/SummaryReport';
import { EventReportPage } from './events/EventReport';
import { EventGuidePage } from './events/EventGuide';
import { EventFormPage } from './events/EventFormPage';
import { EventPage } from './events/EventPage';
import { EventsPage } from './events/EventsPage';
import { GlcClassPage } from './glc/GlcClassPage';
import { MinistryPage } from './ministries/MinistryPage';
import { AccountPage } from './pages/AccountPage';
import { AttendeesPage } from './pages/AttendeesPage';
import { StationsPage } from './pages/StationsPage';
import { StatusPage } from './pages/StatusPage';
import { DataQualityPage } from './pages/DataQualityPage';
import { Layout } from './pages/Layout';
import { LoginPage, SetPasswordPage, UnsubscribePage } from './pages/LoginPages';
import { HerePage } from './events/PhoneCheckIn';
import { LifeStagePage } from './events/LifeStagePage';
import { RequireLogin } from './session';

function NotFound() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  return (
    <section className="not-found">
      <Headline>This page is not here</Headline>
      <p>The link may be old, or the page may have moved. Nothing was changed.</p>
      <p className="not-found-path">{pathname}</p>
      <div className="actions">
        <Link className="button primary" to="/events">
          Go to events
        </Link>
        {history.length > 1 && <button onClick={() => void navigate(-1)}>Go back</button>}
      </div>
    </section>
  );
}
/** Where these pages were before. */
const MOVED = {
  '/dgroups/activity': '/attendees',
  '/glc': '/events',
  '/ministries': '/satellite/ministries',
  '/locations': '/satellite/locations',
  '/admin/users': '/satellite/accounts',
  '/admin/audit-log': '/satellite/audit',
  '/admin/roles': '/system/roles',
  '/admin/settings': '/system/church',
  '/portal': '/events?view=mine',
};

/** The old check-out desk link: check-in and check-out are one scanner now. */
function ToScanner() {
  return <Navigate to={`/checkin/${useParams().id}`} replace />;
}

export default function StaffApp() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/set-password" element={<SetPasswordPage />} />
      <Route path="/unsubscribe" element={<UnsubscribePage />} />
      <Route
        path="/self-checkin/:id"
        element={
          <RequireLogin>
            <SelfCheckInPage />
          </RequireLogin>
        }
      />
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
        <Route path="/checkout/:id" element={<ToScanner />} />
        <Route path="/here/:id" element={<HerePage />} />
        <Route path="/life-stages/:id" element={<LifeStagePage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/bookings" element={<BookingsPage />} />
        <Route path="/care" element={<CarePage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/events" element={<EventsPage />} />
        <Route path="/events/new" element={<EventFormPage />} />
        <Route path="/events/glc/:id" element={<GlcClassPage />} />
        <Route path="/events/:id/edit" element={<EventFormPage />} />
        <Route path="/events/:id/print" element={<EventReportPage />} />
        <Route path="/events/:id/summary" element={<SummaryReportPage />} />
        <Route path="/events/:id/guide" element={<EventGuidePage />} />
        <Route path="/events/:id/:tab?" element={<EventPage />} />
        <Route path="/attendees/:id?" element={<AttendeesPage />} />
        <Route path="/data-quality" element={<DataQualityPage />} />
        <Route path="/stations" element={<StationsPage />} />
        <Route path="/status" element={<StatusPage />} />
        <Route path="/dgroups" element={<DgroupsPage />} />
        <Route path="/dgroups/:id" element={<DgroupPage />} />
        <Route path="/satellite/ministries/:id" element={<MinistryPage />} />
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
