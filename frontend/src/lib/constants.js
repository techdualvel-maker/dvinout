// Labels and colours for fixed statuses. Lead statuses come from the configurable pipeline instead.

export const ROLES = [
  ['super_admin', 'Super Admin'],
  ['admin', 'Admin'],
  ['hr_manager', 'HR Manager'],
  ['sales_manager', 'Sales Manager'],
  ['sales_executive', 'Sales Executive'],
  ['project_manager', 'Project Manager'],
  ['employee', 'Employee'],
];
export const ROLE_LABEL = Object.fromEntries(ROLES);

export const ATTENDANCE_STATES = {
  off_duty: { label: 'Off Duty', color: '#64748b' },
  working: { label: 'Working', color: '#16a34a' },
  on_break: { label: 'On Break', color: '#d97706' },
};

export const REVIEW_REASONS = {
  long_open_session: 'Open unusually long',
  long_open_break: 'Break open unusually long',
  missed_clock_out: 'Missed clock-out reported',
  open_break: 'Break was still open',
};

export const SESSION_STATUS = {
  open: { label: 'In progress', color: '#16a34a' },
  closed: { label: 'Completed', color: '#64748b' },
  unresolved: { label: 'Missing clock-out', color: '#dc2626' },
};

export const PRIORITIES = {
  low: { label: 'Low', color: '#64748b' },
  medium: { label: 'Medium', color: '#2563eb' },
  high: { label: 'High', color: '#ea580c' },
  urgent: { label: 'Urgent', color: '#dc2626' },
};

export const TASK_STATUS = {
  todo: { label: 'To Do', color: '#64748b' },
  in_progress: { label: 'In Progress', color: '#2563eb' },
  in_review: { label: 'In Review', color: '#7c3aed' },
  blocked: { label: 'Blocked', color: '#dc2626' },
  completed: { label: 'Completed', color: '#16a34a' },
  cancelled: { label: 'Cancelled', color: '#a8a29e' },
};

export const PROJECT_STATUS = {
  planning: { label: 'Planning', color: '#0891b2' },
  in_progress: { label: 'In Progress', color: '#2563eb' },
  on_hold: { label: 'On Hold', color: '#d97706' },
  completed: { label: 'Completed', color: '#16a34a' },
  cancelled: { label: 'Cancelled', color: '#a8a29e' },
};

export const CLIENT_STATUS = {
  active: { label: 'Active', color: '#16a34a' },
  on_hold: { label: 'On Hold', color: '#d97706' },
  completed: { label: 'Completed', color: '#2563eb' },
  inactive: { label: 'Inactive', color: '#a8a29e' },
};

export const LEAVE_STATUS = {
  pending: { label: 'Pending', color: '#d97706' },
  approved: { label: 'Approved', color: '#16a34a' },
  rejected: { label: 'Rejected', color: '#dc2626' },
  cancelled: { label: 'Cancelled', color: '#a8a29e' },
};

export const EMPLOYMENT_TYPES = {
  full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Intern', consultant: 'Consultant',
};
export const EMPLOYMENT_STATUS = {
  active: { label: 'Active', color: '#16a34a' },
  probation: { label: 'Probation', color: '#2563eb' },
  notice_period: { label: 'Notice period', color: '#d97706' },
  inactive: { label: 'Inactive', color: '#a8a29e' },
};

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

// A soft tint and a readable dark ink from one stage colour.
export function tint(hex, alpha = 0.12) {
  const [r, g, b] = rgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function ink(hex) {
  const [r, g, b] = rgb(hex);
  const k = 0.68;
  return `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;
}

function rgb(hex) {
  const h = (hex || '#64748b').replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
