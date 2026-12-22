import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router';
import AppShell from './components/layout/AppShell';
import { Loading } from './components/ui';
import { useAuth } from './lib/auth';
import ChangePassword from './pages/ChangePassword';
import Login from './pages/Login';

const Dashboard = lazy(() => import('./pages/dashboard/Dashboard'));
const MyAttendance = lazy(() => import('./pages/attendance/MyAttendance'));
const TeamBoard = lazy(() => import('./pages/attendance/TeamBoard'));
const AttendanceRecords = lazy(() => import('./pages/attendance/Records'));
const ReviewQueue = lazy(() => import('./pages/attendance/ReviewQueue'));
const Leads = lazy(() => import('./pages/sales/Leads'));
const FollowUps = lazy(() => import('./pages/sales/FollowUps'));
const ImportLeads = lazy(() => import('./pages/sales/ImportLeads'));
const Clients = lazy(() => import('./pages/sales/Clients'));
const ClientDetail = lazy(() => import('./pages/sales/ClientDetail'));
const Tasks = lazy(() => import('./pages/work/Tasks'));
const TaskDetail = lazy(() => import('./pages/work/TaskDetail'));
const Projects = lazy(() => import('./pages/work/Projects'));
const ProjectDetail = lazy(() => import('./pages/work/ProjectDetail'));
const MyLeave = lazy(() => import('./pages/leave/MyLeave'));
const Approvals = lazy(() => import('./pages/leave/Approvals'));
const LeaveCalendar = lazy(() => import('./pages/leave/LeaveCalendar'));
const Holidays = lazy(() => import('./pages/leave/Holidays'));
const Employees = lazy(() => import('./pages/people/Employees'));
const EmployeeProfile = lazy(() => import('./pages/people/EmployeeProfile'));
const Departments = lazy(() => import('./pages/people/Departments'));
const Reports = lazy(() => import('./pages/reports/Reports'));
const Settings = lazy(() => import('./pages/settings/Settings'));
const Notifications = lazy(() => import('./pages/Notifications'));

function Guard({ when, children }) {
  return when ? children : <Navigate to="/" replace />;
}

export default function App() {
  const { status, me, can, isSuperAdmin } = useAuth();

  if (status === 'loading') return <div className="grid min-h-screen place-items-center"><Loading /></div>;
  if (status === 'signed-out') return <Login />;
  // An account handed over by an admin must set its own password before anything else.
  if (me.must_change_password) return <ChangePassword forced />;

  const reports = can('reports.attendance', 'reports.leave', 'reports.sales', 'reports.projects');
  return (
    <Suspense fallback={<div className="grid min-h-screen place-items-center"><Loading /></div>}>
      <Routes>
        <Route element={<AppShell />}>
          <Route index element={<Dashboard />} />
          <Route path="attendance" element={<MyAttendance />} />
          <Route path="attendance/team" element={<Guard when={can('attendance.view_all')}><TeamBoard /></Guard>} />
          <Route path="attendance/records" element={<Guard when={can('attendance.view_all')}><AttendanceRecords /></Guard>} />
          <Route path="attendance/review" element={<Guard when={can('attendance.view_all', 'attendance.correct')}><ReviewQueue /></Guard>} />
          <Route path="leads" element={<Leads />} />
          <Route path="leads/follow-ups" element={<FollowUps />} />
          <Route path="leads/import" element={<Guard when={can('leads.import')}><ImportLeads /></Guard>} />
          <Route path="clients" element={<Clients />} />
          <Route path="clients/:id" element={<ClientDetail />} />
          <Route path="tasks" element={<Tasks />} />
          <Route path="tasks/:id" element={<TaskDetail />} />
          <Route path="projects" element={<Projects />} />
          <Route path="projects/:id" element={<ProjectDetail />} />
          <Route path="leave" element={<MyLeave />} />
          <Route path="leave/approvals" element={<Approvals />} />
          <Route path="leave/calendar" element={<LeaveCalendar />} />
          <Route path="leave/holidays" element={<Holidays />} />
          <Route path="people" element={<Guard when={can('employees.view', 'employees.manage')}><Employees /></Guard>} />
          <Route path="people/departments" element={<Guard when={can('employees.view', 'employees.manage')}><Departments /></Guard>} />
          <Route path="people/:id" element={<EmployeeProfile />} />
          <Route path="reports/*" element={<Guard when={reports}><Reports /></Guard>} />
          <Route path="settings/*" element={<Guard when={isSuperAdmin || can('settings.manage', 'audit.view', 'leave.configure')}><Settings /></Guard>} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="account/password" element={<ChangePassword />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Suspense>
  );
}
