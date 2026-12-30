const express = require('express');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const nodemailer = require('nodemailer');

// Settings can also come from a .env file next to this one (never committed).
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env: use the environment */ }

const PORT = process.env.PORT || 3000;

// Verification codes are emailed over SMTP. Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=587,
// SMTP_USERNAME=the Gmail address, SMTP_PASSWORD=a Google App Password.
const SMTP_PORT = Number(process.env.SMTP_PORT || 587);
const mailer = process.env.SMTP_HOST
  ? nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: process.env.SMTP_USERNAME
      ? { user: process.env.SMTP_USERNAME, pass: String(process.env.SMTP_PASSWORD || '').replace(/\s+/g, '') }
      : undefined,
  })
  : null;
const MAIL_FROM = process.env.MAIL_FROM || process.env.SMTP_USERNAME;
// Without SMTP there is no way to deliver a code, so it is printed to the console and shown in
// the browser instead (local dev). With SMTP set, codes only ever go by email.
const DEV_SHOW_CODES = !mailer && process.env.DEV_SHOW_CODES !== 'false';

const CODE_TTL_MS = 10 * 60 * 1000;
const CODE_RESEND_MS = 60 * 1000;
const CODE_MAX_ATTEMPTS = 5;
const DEVICE_COOKIE = 'dualvel_device';
const DEVICE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

const STAGES = [
  { key: 'new_lead', label: 'New Leads' },
  { key: 'follow_up', label: 'Follow Up' },
  { key: 'rnr', label: 'RNR' },
  { key: 'prospect', label: 'Prospect' },
  { key: 'appointment', label: 'Appointment' },
  { key: 'quotation', label: 'Quotation' },
  { key: 'converted', label: 'Converted' },
  { key: 'junk', label: 'Junk' },
];
const STAGE_KEYS = STAGES.map((s) => s.key);
const stageLabel = (key) => (STAGES.find((s) => s.key === key) || {}).label || key;
// Where a lead at the Quotation stage stands.
const QUOTATION_STATUSES = { yet_to_be: 'Yet to be given', given: 'Given' };
// What a role is allowed to do. 'super_admin' has everything; 'admin' works with all leads and
// employee accounts but not finance, roles or other admins; 'employee' has only their own tasks,
// leads and profile. users.role keeps the access level of the user's role so permission checks
// stay one lookup. There is always at least one role for each level.
const ACCESS_LEVELS = ['super_admin', 'admin', 'employee'];
const ACCESS_NAMES = { super_admin: 'Super Admin', admin: 'Admin', employee: 'Employee' };

// Where data.db lives. Hosts that replace the app folder on every deploy (Hostinger) must point
// this outside it, e.g. DATA_DIR=~/dualvel-data, or each deploy starts with an empty database.
const DATA_DIR = (process.env.DATA_DIR || __dirname).replace(/^~(?=$|[\\/])/, os.homedir());
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_FILE = path.join(DATA_DIR, 'data.db');
const db = new DatabaseSync(DB_FILE);
db.exec(`
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'employee',
    role_id INTEGER REFERENCES roles(id),
    department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
    active INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0, -- unused: only admins set passwords
    last_login_at TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS roles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    access TEXT NOT NULL,           -- one of ACCESS_LEVELS
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS departments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS codes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    purpose TEXT NOT NULL,          -- 'register' | 'device'
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    consumed INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_codes_lookup ON codes(email, purpose, consumed);

  CREATE TABLE IF NOT EXISTS devices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL,
    UNIQUE(user_id, token_hash)
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    company TEXT,
    email TEXT,
    phone TEXT,
    source TEXT,
    value REAL NOT NULL DEFAULT 0,
    stage TEXT NOT NULL DEFAULT 'new_lead',
    owner_id INTEGER NOT NULL REFERENCES users(id),
    created_by INTEGER REFERENCES users(id),
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_leads_owner ON leads(owner_id, stage);

  CREATE TABLE IF NOT EXISTS lead_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    user_id INTEGER REFERENCES users(id),
    type TEXT NOT NULL,             -- 'created' | 'stage' | 'note' | 'assigned' | 'edited'
    detail TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_events_lead ON lead_events(lead_id, id);

  CREATE TABLE IF NOT EXISTS followups (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL,            -- the remarks
    start_at TEXT NOT NULL,         -- local time 'YYYY-MM-DDTHH:MM'
    end_at TEXT NOT NULL,           -- unused: same as start_at
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_followups_user ON followups(user_id, start_at);

  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    amount REAL NOT NULL DEFAULT 0,
    closed_on TEXT NOT NULL,        -- local date 'YYYY-MM-DD'
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sales_closed ON sales(closed_on);

  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT,
    amount REAL NOT NULL,
    spent_on TEXT NOT NULL,         -- local date 'YYYY-MM-DD'
    created_by INTEGER REFERENCES users(id),
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_expenses_spent ON expenses(spent_on);

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    details TEXT,
    assignee_id INTEGER NOT NULL REFERENCES users(id),
    created_by INTEGER REFERENCES users(id),
    due_on TEXT NOT NULL,           -- local date 'YYYY-MM-DD'
    done_at TEXT,                   -- NULL: still to do
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, done_at);

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL REFERENCES users(id),
    recipient_id INTEGER REFERENCES users(id), -- NULL: everyone
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// ---------- small helpers ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const pad = (n) => String(n).padStart(2, '0');

// Times are stored in the machine's local zone: this runs on the user's own
// computer, and "today" must mean their today, not UTC's.
function nowLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
         `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
const todayLocal = () => nowLocal().slice(0, 10);

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function generatePassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const pick = (set, n) => Array.from({ length: n },
    () => set[crypto.randomInt(0, set.length)]).join('');
  const raw = pick(upper, 2) + pick(lower, 5) + pick(digits, 3) + pick(symbols, 1);
  return raw.split('').sort(() => crypto.randomInt(0, 2) - 0.5).join('');
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const normalizeEmail = (v) => String(v || '').trim().toLowerCase();
const normalizePhone = (v) => {
  const raw = String(v || '').trim().replace(/[\s()-]/g, '');
  return /^\+?\d{7,15}$/.test(raw) ? raw : null;
};
const str = (v, max = 200) => String(v == null ? '' : v).trim().slice(0, max);

function passwordProblems(password, { name = '', email = '' } = {}) {
  const problems = [];
  if (password.length < 10) problems.push('at least 10 characters');
  if (!/[a-z]/.test(password)) problems.push('a lowercase letter');
  if (!/[A-Z]/.test(password)) problems.push('an uppercase letter');
  if (!/\d/.test(password)) problems.push('a number');
  if (!/[^A-Za-z0-9]/.test(password)) problems.push('a symbol');
  if (problems.length) return `Password needs ${problems.join(', ')}.`;
  const lower = password.toLowerCase();
  const localPart = email.split('@')[0] || '';
  if ((localPart.length > 3 && lower.includes(localPart.toLowerCase())) ||
      (name.length > 3 && lower.includes(name.toLowerCase()))) {
    return 'Password must not contain the name or email.';
  }
  if (/^(.)\1+$/.test(password) || /password|12345678|qwerty/i.test(password)) {
    return 'Password is too easy to guess.';
  }
  return null;
}

function findUserByIdentifier(identifier) {
  const email = normalizeEmail(identifier);
  const phone = normalizePhone(identifier);
  const exact = db.prepare('SELECT * FROM users WHERE email = ? OR phone = ?')
    .get(email, phone || '\u0000');
  if (exact) return exact;

  const digits = (phone || '').replace(/\D/g, '');
  if (digits.length < 9) return null;
  const matches = db.prepare("SELECT * FROM users WHERE replace(phone, '+', '') LIKE ?")
    .all(`%${digits}`);
  return matches.length === 1 ? matches[0] : null;
}

function maskEmail(email) {
  const [local, domain] = email.split('@');
  return `${local.slice(0, 2)}${'*'.repeat(Math.max(local.length - 2, 2))}@${domain}`;
}

const userCount = () => db.prepare('SELECT COUNT(*) AS c FROM users').get().c;

// ---------- roles and departments ----------
// Databases from before roles and departments existed lack these columns.
const userColumns = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
if (!userColumns.includes('role_id')) {
  db.exec('ALTER TABLE users ADD COLUMN role_id INTEGER REFERENCES roles(id)');
}
if (!userColumns.includes('department_id')) {
  db.exec('ALTER TABLE users ADD COLUMN department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL');
}
if (!userColumns.includes('last_login_at')) {
  db.exec('ALTER TABLE users ADD COLUMN last_login_at TEXT');
  db.exec('UPDATE users SET last_login_at = (SELECT MAX(d.last_seen_at) FROM devices d WHERE d.user_id = users.id)');
}

const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
if (!hasColumn('leads', 'quotation_status')) {
  db.exec("ALTER TABLE leads ADD COLUMN quotation_status TEXT NOT NULL DEFAULT 'yet_to_be'");
}
// A converted lead is a project; it is active until this date is set.
if (!hasColumn('sales', 'completed_on')) db.exec('ALTER TABLE sales ADD COLUMN completed_on TEXT');

// Version 1: two access levels (admin, sales) became three, Hot Prospect was folded into
// Prospect, and nobody has to change a password on first sign-in any more.
if (db.prepare('PRAGMA user_version').get().user_version < 1) {
  if (userCount()) {
    const backup = path.join(DATA_DIR, 'data-before-v1.db');
    if (!fs.existsSync(backup)) db.prepare('VACUUM INTO ?').run(backup);
  }
  db.exec('BEGIN');
  try {
    // A role already called Super Admin, with people in it, is the only one that becomes one.
    // Otherwise everyone with full access keeps it, so nobody is locked out of anything.
    const superRole = db.prepare(`
      SELECT id FROM roles r WHERE name = 'Super Admin' AND access = 'admin'
        AND EXISTS (SELECT 1 FROM users u WHERE u.role_id = r.id AND u.active = 1)`).get();
    if (superRole) {
      db.prepare("UPDATE roles SET access = 'super_admin' WHERE id = ?").run(superRole.id);
      db.prepare("UPDATE users SET role = 'super_admin' WHERE role_id = ?").run(superRole.id);
    } else {
      db.exec(`
        UPDATE roles SET access = 'super_admin' WHERE access = 'admin';
        UPDATE users SET role = 'super_admin' WHERE role = 'admin';
        UPDATE roles SET name = 'Super Admin' WHERE name = 'Admin' AND access = 'super_admin'
          AND NOT EXISTS (SELECT 1 FROM roles WHERE name = 'Super Admin');
      `);
    }
    db.exec(`
      UPDATE roles SET access = 'employee' WHERE access = 'sales';
      UPDATE users SET role = 'employee' WHERE role = 'sales';
      UPDATE users SET must_change_password = 0;
      UPDATE leads SET stage = 'prospect' WHERE stage = 'hot_prospect';
    `);
    for (const access of ACCESS_LEVELS) {
      const name = ACCESS_NAMES[access];
      if (db.prepare('SELECT 1 FROM roles WHERE access = ? AND (name = ? OR ? != ?)').get(access, name, access, 'employee')) continue;
      const taken = db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name);
      db.prepare('INSERT INTO roles (name, access, created_at) VALUES (?, ?, ?)')
        .run(taken ? `${name} (standard)` : name, access, nowLocal());
    }
    db.exec(`
      UPDATE users SET role_id = (SELECT r.id FROM roles r WHERE r.access = users.role ORDER BY r.id LIMIT 1)
      WHERE role_id IS NULL;
      PRAGMA user_version = 1;
    `);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const getRole = (id) => db.prepare('SELECT * FROM roles WHERE id = ?').get(Number(id));
const getDepartment = (id) => db.prepare('SELECT * FROM departments WHERE id = ?').get(Number(id));
// the standard role for this access level, or its oldest one if that was renamed
const defaultRole = (access) =>
  db.prepare('SELECT * FROM roles WHERE access = ? ORDER BY name = ? DESC, id LIMIT 1').get(access, ACCESS_NAMES[access]);
const cleanName = (v) => str(v, 40).replace(/\s+/g, ' ');
const nameTaken = (table, name, exceptId = 0) =>
  !!db.prepare(`SELECT id FROM ${table} WHERE name = ? AND id != ?`).get(name, exceptId);

// ---------- employee profiles ----------
// One row per user with the HR details; name, email, phone, role and department stay on users.
db.exec(`
  CREATE TABLE IF NOT EXISTS employee_profiles (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    employee_code TEXT UNIQUE COLLATE NOCASE,
    gender TEXT,
    date_of_birth TEXT,             -- 'YYYY-MM-DD'
    blood_group TEXT,
    marital_status TEXT,
    designation TEXT,
    date_of_joining TEXT,
    employment_type TEXT,
    work_location TEXT,
    reporting_manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    alternate_phone TEXT,
    personal_email TEXT,
    current_address TEXT,
    permanent_address TEXT,
    emergency_name TEXT,
    emergency_relation TEXT,
    emergency_phone TEXT,
    bank_account_name TEXT,
    bank_name TEXT,
    bank_account_number TEXT,
    bank_ifsc TEXT,
    bank_branch TEXT,
    updated_at TEXT
  );
`);

const PROFILE_OPTIONS = {
  gender: ['Male', 'Female', 'Other'],
  bloodGroup: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
  maritalStatus: ['Single', 'Married', 'Divorced', 'Widowed'],
  employmentType: ['Full-time', 'Part-time', 'Contract', 'Intern'],
};

// Form field → column. `required` applies when an employee is created.
const PROFILE_FIELDS = {
  employeeCode: { col: 'employee_code', label: 'Employee ID', max: 20 },
  gender: { col: 'gender', label: 'Gender', options: PROFILE_OPTIONS.gender, required: true },
  dateOfBirth: { col: 'date_of_birth', label: 'Date of birth', type: 'birth', required: true },
  bloodGroup: { col: 'blood_group', label: 'Blood group', options: PROFILE_OPTIONS.bloodGroup },
  maritalStatus: { col: 'marital_status', label: 'Marital status', options: PROFILE_OPTIONS.maritalStatus },
  designation: { col: 'designation', label: 'Designation', max: 60, required: true },
  dateOfJoining: { col: 'date_of_joining', label: 'Date of joining', type: 'date', required: true },
  employmentType: { col: 'employment_type', label: 'Employment type', options: PROFILE_OPTIONS.employmentType, required: true },
  workLocation: { col: 'work_location', label: 'Work location', max: 80 },
  reportingManagerId: { col: 'reporting_manager_id', label: 'Reporting manager', type: 'user' },
  alternatePhone: { col: 'alternate_phone', label: 'Alternate phone', type: 'phone' },
  personalEmail: { col: 'personal_email', label: 'Personal email', type: 'email' },
  currentAddress: { col: 'current_address', label: 'Current address', max: 300, required: true },
  permanentAddress: { col: 'permanent_address', label: 'Permanent address', max: 300 },
  emergencyName: { col: 'emergency_name', label: 'Emergency contact name', max: 80, required: true },
  emergencyRelation: { col: 'emergency_relation', label: 'Emergency contact relation', max: 40 },
  emergencyPhone: { col: 'emergency_phone', label: 'Emergency contact phone', type: 'phone', required: true },
  bankAccountName: { col: 'bank_account_name', label: 'Account holder name', max: 80 },
  bankName: { col: 'bank_name', label: 'Bank name', max: 80 },
  bankAccountNumber: { col: 'bank_account_number', label: 'Account number', type: 'account' },
  bankIfsc: { col: 'bank_ifsc', label: 'IFSC', type: 'ifsc' },
  bankBranch: { col: 'bank_branch', label: 'Branch', max: 80 },
};

const validDate = (v) => DATE_RE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))
  && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

// Reads the profile fields present in a form. Creating checks the required ones too.
// Returns { values: { column: value } } or { error }.
function profileFromBody(body, { creating = false, userId = 0 } = {}) {
  const values = {};
  for (const [key, f] of Object.entries(PROFILE_FIELDS)) {
    if (body[key] === undefined && !creating) continue;
    const raw = String(body[key] == null ? '' : body[key]).trim();
    if (!raw) {
      if (creating && f.required) return { error: `Enter the ${f.label.toLowerCase()}.` };
      values[f.col] = null;
      continue;
    }
    let value = raw.slice(0, f.max || 200);
    if (f.options) {
      if (!f.options.includes(raw)) return { error: `Pick a ${f.label.toLowerCase()} from the list.` };
    } else if (f.type === 'date' || f.type === 'birth') {
      if (!validDate(raw)) return { error: `${f.label} is not a valid date.` };
      if (f.type === 'birth' && raw >= todayLocal()) return { error: 'Date of birth must be in the past.' };
    } else if (f.type === 'phone') {
      value = normalizePhone(raw);
      if (!value) return { error: `${f.label} is not a valid phone number (7-15 digits).` };
    } else if (f.type === 'email') {
      value = normalizeEmail(raw);
      if (!EMAIL_RE.test(value)) return { error: `${f.label} is not a valid email address.` };
    } else if (f.type === 'account') {
      value = raw.replace(/[\s-]/g, '');
      if (!/^\d{9,18}$/.test(value)) return { error: 'Account number should be 9-18 digits.' };
    } else if (f.type === 'ifsc') {
      value = raw.toUpperCase();
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(value)) return { error: 'IFSC should look like HDFC0001234 (11 characters).' };
    } else if (f.type === 'user') {
      value = Number(raw);
      if (value === userId) return { error: 'An employee cannot report to themselves.' };
      if (!db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(value)) {
        return { error: 'Pick an active employee as the reporting manager.' };
      }
    }
    values[f.col] = value;
  }
  if (values.employee_code) {
    const clash = db.prepare('SELECT user_id FROM employee_profiles WHERE employee_code = ? AND user_id != ?')
      .get(values.employee_code, userId);
    if (clash) return { error: 'Another employee already has that employee ID.' };
  }
  return { values };
}

function saveProfile(userId, values) {
  const cols = Object.keys(values);
  db.prepare(
    `INSERT INTO employee_profiles (user_id, ${[...cols, 'updated_at'].join(', ')})
     VALUES (?, ${[...cols, 'updated_at'].map(() => '?').join(', ')})
     ON CONFLICT(user_id) DO UPDATE SET ${[...cols, 'updated_at'].map((c) => `${c} = excluded.${c}`).join(', ')}`
  ).run(userId, ...cols.map((c) => values[c]), nowLocal());
}

// The suggested ID for a new employee: DV0001, DV0002, ...
function nextEmployeeCode() {
  for (let n = userCount() + 1; ; n += 1) {
    const code = `DV${String(n).padStart(4, '0')}`;
    if (!db.prepare('SELECT 1 FROM employee_profiles WHERE employee_code = ?').get(code)) return code;
  }
}

function profileOf(userId, { fullBank }) {
  const row = db.prepare(`
    SELECT u.id, u.name, u.email, u.phone, u.role, u.role_id, u.department_id, u.active,
           u.last_login_at, u.created_at, r.name AS role_name, d.name AS department_name,
           p.employee_code, p.gender, p.date_of_birth, p.blood_group, p.marital_status,
           p.designation, p.date_of_joining, p.employment_type, p.work_location,
           p.reporting_manager_id, m.name AS reporting_manager_name,
           p.alternate_phone, p.personal_email, p.current_address, p.permanent_address,
           p.emergency_name, p.emergency_relation, p.emergency_phone,
           p.bank_account_name, p.bank_name, p.bank_account_number, p.bank_ifsc, p.bank_branch,
           p.updated_at
    FROM users u
    LEFT JOIN roles r ON r.id = u.role_id
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN employee_profiles p ON p.user_id = u.id
    LEFT JOIN users m ON m.id = p.reporting_manager_id
    WHERE u.id = ?
  `).get(userId);
  if (row && !fullBank && row.bank_account_number) {
    row.bank_account_number = `•••• ${row.bank_account_number.slice(-4)}`;
  }
  return row;
}

// ---------- verification codes ----------
function issueCode(email, purpose) {
  const last = db.prepare(
    'SELECT created_at FROM codes WHERE email = ? AND purpose = ? ORDER BY id DESC LIMIT 1'
  ).get(email, purpose);
  if (last && Date.now() - last.created_at < CODE_RESEND_MS) {
    const wait = Math.ceil((CODE_RESEND_MS - (Date.now() - last.created_at)) / 1000);
    return { error: `Please wait ${wait}s before requesting another code.` };
  }

  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  db.prepare('UPDATE codes SET consumed = 1 WHERE email = ? AND purpose = ? AND consumed = 0')
    .run(email, purpose);
  db.prepare(
    'INSERT INTO codes (email, purpose, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(email, purpose, sha256(code), Date.now() + CODE_TTL_MS, Date.now());

  if (!mailer) console.log(`\n  [${purpose} code] ${email} -> ${code}  (valid 10 minutes)\n`);
  return { code };
}

// Emails a code from issueCode. Returns an error message for the user, or null when sent.
async function sendCode(email, code, purpose) {
  if (!mailer) return null;
  const action = purpose === 'register' ? 'confirm your email and finish setting up DualVel' : 'sign in to DualVel';
  const warning = "If this wasn't you, don't share the code with anyone. Someone may know your password, so ask your admin to change it.";
  try {
    await mailer.sendMail({
      from: { name: 'DualVel', address: MAIL_FROM },
      to: email,
      subject: `${code} is your DualVel code`,
      text: `Your DualVel code is ${code}\n\nEnter it to ${action}. It expires in 10 minutes.\n\n${warning}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#1c1a14">
<h2 style="margin:0 0 12px">Your DualVel code</h2>
<p style="margin:0 0 16px">Enter this code to ${action}:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:0 0 16px;color:#8a6d1d">${code}</p>
<p style="margin:0 0 16px;color:#6b665a">It expires in 10 minutes.</p>
<p style="margin:0;color:#6b665a;font-size:13px">${warning}</p></div>`,
    });
    return null;
  } catch (err) {
    console.error(`Sending the ${purpose} code to ${email} failed: ${err.message}`);
    // The code never arrived, so drop it; the person can ask again straight away.
    db.prepare('DELETE FROM codes WHERE email = ? AND purpose = ? AND consumed = 0').run(email, purpose);
    return "We couldn't send the email with your code. Try again in a minute.";
  }
}

// Express 4 does not catch errors from async handlers; this passes them on.
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function checkCode(email, purpose, input) {
  const row = db.prepare(
    'SELECT * FROM codes WHERE email = ? AND purpose = ? AND consumed = 0 ORDER BY id DESC LIMIT 1'
  ).get(email, purpose);
  if (!row) return 'Request a verification code first.';
  if (row.expires_at < Date.now()) return 'That code has expired. Request a new one.';
  if (row.attempts >= CODE_MAX_ATTEMPTS) return 'Too many wrong attempts. Request a new code.';
  if (row.code_hash !== sha256(String(input || '').trim())) {
    db.prepare('UPDATE codes SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return 'Verification code is incorrect.';
  }
  db.prepare('UPDATE codes SET consumed = 1 WHERE id = ?').run(row.id);
  return null;
}

// ---------- captcha ----------
const CAPTCHA_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
const rand = (min, max) => min + Math.random() * (max - min);

function captchaSvg(text) {
  const w = 190, h = 60;
  const gold = ['#d4af37', '#f2d479', '#b8902b', '#ffe9a8'];
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="captcha">`;
  svg += `<rect width="${w}" height="${h}" rx="8" fill="#101014"/>`;
  for (let i = 0; i < 5; i++) {
    svg += `<path d="M0 ${rand(5, h - 5).toFixed(1)} Q ${rand(40, 90).toFixed(1)} ${rand(0, h).toFixed(1)} ${(w / 2).toFixed(1)} ${rand(5, h - 5).toFixed(1)} T ${w} ${rand(5, h - 5).toFixed(1)}" stroke="${gold[i % gold.length]}" stroke-opacity="0.35" fill="none" stroke-width="${rand(0.8, 1.8).toFixed(1)}"/>`;
  }
  for (let i = 0; i < 28; i++) {
    svg += `<circle cx="${rand(0, w).toFixed(1)}" cy="${rand(0, h).toFixed(1)}" r="${rand(0.6, 1.6).toFixed(1)}" fill="${gold[i % gold.length]}" fill-opacity="0.4"/>`;
  }
  [...text].forEach((ch, i) => {
    const x = 22 + i * 32 + rand(-3, 3);
    const y = 42 + rand(-5, 5);
    svg += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" transform="rotate(${rand(-20, 20).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" font-family="Georgia, serif" font-size="${rand(27, 33).toFixed(1)}" font-weight="700" fill="${gold[i % gold.length]}">${ch}</text>`;
  });
  return svg + '</svg>';
}

// ---------- sessions ----------
// Kept in data.db, not memory, so a restart or redeploy does not sign everyone out.
db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

const SESSION_MAX_AGE = 1000 * 60 * 60 * 8;

class SqliteSessionStore extends session.Store {
  static expiry(sess) {
    const at = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : NaN;
    return Number.isFinite(at) ? at : Date.now() + SESSION_MAX_AGE;
  }

  get(sid, cb) {
    try {
      const row = db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?').get(sid);
      cb(null, row && row.expires > Date.now() ? JSON.parse(row.sess) : null);
    } catch (err) { cb(err); }
  }

  set(sid, sess, cb = () => {}) {
    try {
      db.prepare(
        `INSERT INTO sessions (sid, sess, expires) VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires`
      ).run(sid, JSON.stringify(sess), SqliteSessionStore.expiry(sess));
      cb(null);
    } catch (err) { cb(err); }
  }

  touch(sid, sess, cb = () => {}) {
    try {
      db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?').run(SqliteSessionStore.expiry(sess), sid);
      cb(null);
    } catch (err) { cb(err); }
  }

  destroy(sid, cb = () => {}) {
    try {
      db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
      cb(null);
    } catch (err) { cb(err); }
  }
}

setInterval(() => db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now()), 60 * 60 * 1000).unref();

// The key that signs session cookies must stay the same across restarts, or every cookie stops
// working. Without SESSION_SECRET, one is made once and kept in data.db.
function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const row = db.prepare("SELECT value FROM app_settings WHERE key = 'session_secret'").get();
  if (row) return row.value;
  const secret = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT INTO app_settings (key, value) VALUES ('session_secret', ?)").run(secret);
  return secret;
}

// ---------- app ----------
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(session({
  name: 'dualvel_sid',
  store: new SqliteSessionStore(),
  secret: sessionSecret(),
  resave: false,
  saveUninitialized: true, // the captcha answer is kept in the session before login
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: SESSION_MAX_AGE },
}));

// Loads the signed-in user on every request.
app.use((req, res, next) => {
  req.user = req.session.userId
    ? db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(req.session.userId)
    : null;
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  next();
}

const isSuper = (user) => user.role === 'super_admin';
const isAdmin = (user) => user.role === 'super_admin' || user.role === 'admin';
// Admins manage employee accounts; only a Super Admin manages admins and other Super Admins.
const canManage = (user, target) => isSuper(user) || (isAdmin(user) && target.role === 'employee');
const CANNOT_MANAGE = 'Only a Super Admin can manage admin accounts.';

function requireAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  if (!isAdmin(req.user)) return res.status(403).json({ error: 'Admins only.' });
  next();
}

function requireSuperAdmin(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  if (!isSuper(req.user)) return res.status(403).json({ error: 'Super Admins only.' });
  next();
}

function trustThisDevice(req, res, userId) {
  let token = req.cookies[DEVICE_COOKIE];
  if (!token || !/^[a-f0-9]{64}$/.test(token)) {
    token = crypto.randomBytes(32).toString('hex');
    res.cookie(DEVICE_COOKIE, token, { httpOnly: true, sameSite: 'lax', maxAge: DEVICE_TTL_MS });
  }
  db.prepare(
    `INSERT INTO devices (user_id, token_hash, created_at, last_seen_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, token_hash) DO UPDATE SET last_seen_at = excluded.last_seen_at`
  ).run(userId, sha256(token), nowLocal(), nowLocal());
  // every successful sign-in passes through here
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowLocal(), userId);
}


const publicUser = (u) => ({
  id: u.id, name: u.name, email: u.email, phone: u.phone, role: u.role,
  roleName: (getRole(u.role_id) || {}).name || null,
});

// ================= meta =================
app.get('/api/meta', (req, res) => {
  res.json({ stages: STAGES, needsSetup: userCount() === 0 });
});

app.get('/api/captcha', (req, res) => {
  const text = Array.from({ length: 5 },
    () => CAPTCHA_ALPHABET[crypto.randomInt(0, CAPTCHA_ALPHABET.length)]).join('');
  req.session.captcha = { text, expires: Date.now() + 5 * 60 * 1000 };
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(captchaSvg(text));
});

// ================= first-run setup (creates the admin) =================
app.post('/api/register/code', wrap(async (req, res) => {
  if (userCount() > 0) {
    return res.status(403).json({ error: 'Signup is closed. Ask your admin for an account.' });
  }
  const email = normalizeEmail(req.body.email);
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const { code, error } = issueCode(email, 'register');
  if (error) return res.status(429).json({ error });
  const mailError = await sendCode(email, code, 'register');
  if (mailError) return res.status(502).json({ error: mailError });
  res.json({ sent: true, email: maskEmail(email), ...(DEV_SHOW_CODES ? { devCode: code } : {}) });
}));

app.post('/api/register', (req, res) => {
  if (userCount() > 0) {
    return res.status(403).json({ error: 'Signup is closed. Ask your admin for an account.' });
  }
  const name = str(req.body.name, 80).replace(/\s+/g, ' ');
  const email = normalizeEmail(req.body.email);
  const phone = normalizePhone(req.body.phone);
  const password = String(req.body.password || '');

  if (name.length < 2) return res.status(400).json({ error: 'Enter your full name.' });
  if (!phone) return res.status(400).json({ error: 'Enter a valid phone number (7-15 digits).' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });

  const captcha = req.session.captcha;
  if (!captcha || captcha.expires < Date.now()) {
    return res.status(400).json({ error: 'Captcha expired. Refresh it and try again.', captcha: true });
  }
  if (str(req.body.captcha, 10).toUpperCase() !== captcha.text) {
    delete req.session.captcha;
    return res.status(400).json({ error: 'Captcha does not match.', captcha: true });
  }

  const pwError = passwordProblems(password, { name, email });
  if (pwError) return res.status(400).json({ error: pwError });
  if (password !== String(req.body.confirmPassword || '')) {
    return res.status(400).json({ error: 'Passwords do not match.' });
  }

  const codeError = checkCode(email, 'register', req.body.emailCode);
  if (codeError) return res.status(400).json({ error: codeError });

  const result = db.prepare(
    `INSERT INTO users (name, phone, email, password_hash, role, role_id, created_at)
     VALUES (?, ?, ?, ?, 'super_admin', ?, ?)`
  ).run(name, phone, email, hashPassword(password), (defaultRole('super_admin') || {}).id || null, nowLocal());
  const userId = Number(result.lastInsertRowid);

  delete req.session.captcha;
  trustThisDevice(req, res, userId);
  req.session.regenerate(() => {
    req.session.userId = userId;
    res.json({ name, email, role: 'super_admin' });
  });
});

// ================= login =================
app.post('/api/login', wrap(async (req, res) => {
  const password = String(req.body.password || '');
  const user = findUserByIdentifier(req.body.identifier);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Wrong email/phone or password.' });
  }
  if (!user.active) {
    return res.status(403).json({ error: 'This account has been deactivated. Contact your admin.' });
  }

  // Every sign-in: the password is right, now the code emailed to the account.
  const { code, error } = issueCode(user.email, 'device');
  const mailError = code ? await sendCode(user.email, code, 'device') : null;
  req.session.pendingUserId = user.id;
  res.json({
    needsDeviceVerification: true,
    email: maskEmail(user.email),
    ...(error || mailError ? { notice: error || mailError } : {}),
    ...(DEV_SHOW_CODES && code ? { devCode: code } : {}),
  });
}));

app.post('/api/login/verify', (req, res) => {
  const user = req.session.pendingUserId
    && db.prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(req.session.pendingUserId);
  if (!user) return res.status(440).json({ error: 'Login expired. Start again.' });

  const codeError = checkCode(user.email, 'device', req.body.code);
  if (codeError) return res.status(400).json({ error: codeError });

  trustThisDevice(req, res, user.id);
  req.session.regenerate(() => {
    req.session.userId = user.id;
    res.json({ loggedIn: true, name: user.name });
  });
});

app.post('/api/login/resend', wrap(async (req, res) => {
  const user = req.session.pendingUserId
    && db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.pendingUserId);
  if (!user) return res.status(440).json({ error: 'Login expired. Start again.' });
  const { code, error } = issueCode(user.email, 'device');
  if (error) return res.status(429).json({ error });
  const mailError = await sendCode(user.email, code, 'device');
  if (mailError) return res.status(502).json({ error: mailError });
  res.json({ sent: true, ...(DEV_SHOW_CODES ? { devCode: code } : {}) });
}));

app.post('/api/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('dualvel_sid'); // the device cookie stays, so this device stays trusted
    res.json({ ok: true });
  });
});

// ================= me =================
app.get('/api/me', (req, res) => {
  if (!req.user) return res.status(401).json({ error: 'Not logged in' });
  res.json(publicUser(req.user));
});

// Everyone can see their own profile; only the last digits of the bank account are shown.
app.get('/api/me/profile', requireAuth, (req, res) => {
  res.json(profileOf(req.user.id, { fullBank: false }));
});

// ================= employees (admin) =================
app.get('/api/employees', requireAuth, requireAdmin, (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.name, u.email, u.phone, u.role, u.role_id, u.department_id, u.active,
           u.last_login_at, u.created_at,
           r.name AS role_name, d.name AS department_name, p.employee_code, p.designation,
           (SELECT COUNT(*) FROM leads l WHERE l.owner_id = u.id) AS lead_count,
           (SELECT COUNT(*) FROM sales s WHERE s.user_id = u.id) AS sale_count,
           (SELECT IFNULL(SUM(s.amount), 0) FROM sales s WHERE s.user_id = u.id) AS sale_total,
           (SELECT COUNT(*) FROM devices v WHERE v.user_id = u.id) AS device_count
    FROM users u
    LEFT JOIN roles r ON r.id = u.role_id
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN employee_profiles p ON p.user_id = u.id
    ORDER BY u.active DESC, u.name
  `).all();
  // sales totals are finance, which is for Super Admins
  if (!isSuper(req.user)) rows.forEach((row) => { delete row.sale_total; });
  res.json(rows);
});

// A department picked in a form: blank means none.
function departmentFromBody(value) {
  if (value === '' || value == null) return { id: null };
  const dept = getDepartment(value);
  return dept ? { id: dept.id } : { error: 'Unknown department.' };
}

app.post('/api/employees', requireAuth, requireAdmin, (req, res) => {
  const name = str(req.body.name, 80).replace(/\s+/g, ' ');
  const email = normalizeEmail(req.body.email);
  const phone = normalizePhone(req.body.phone);
  const role = req.body.roleId ? getRole(req.body.roleId) : defaultRole('employee');
  const dept = departmentFromBody(req.body.departmentId);
  const password = String(req.body.password || '') || generatePassword();

  if (!role) return res.status(400).json({ error: 'Pick a role.' });
  if (!canManage(req.user, { role: role.access })) return res.status(403).json({ error: CANNOT_MANAGE });
  if (dept.error) return res.status(400).json({ error: dept.error });
  if (name.length < 2) return res.status(400).json({ error: 'Enter the employee name.' });
  if (!phone) return res.status(400).json({ error: 'Enter a valid phone number (7-15 digits).' });
  if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    return res.status(409).json({ error: 'That email already has an account.' });
  }
  if (db.prepare('SELECT id FROM users WHERE phone = ?').get(phone)) {
    return res.status(409).json({ error: 'That phone number already has an account.' });
  }
  const profile = profileFromBody(req.body, { creating: true });
  if (profile.error) return res.status(400).json({ error: profile.error });
  const pwError = passwordProblems(password, { name, email });
  if (pwError) return res.status(400).json({ error: pwError });

  const employeeCode = profile.values.employee_code || nextEmployeeCode();
  let result;
  db.exec('BEGIN');
  try {
    result = db.prepare(
      `INSERT INTO users (name, phone, email, password_hash, role, role_id, department_id,
                          created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(name, phone, email, hashPassword(password), role.access, role.id, dept.id, req.user.id, nowLocal());
    saveProfile(Number(result.lastInsertRowid), { ...profile.values, employee_code: employeeCode });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  // Returned once so the admin can hand the credentials over.
  res.status(201).json({ id: Number(result.lastInsertRowid), name, email, phone, role: role.name, password });
});

app.patch('/api/employees/:id', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'Employee not found.' });
  if (!canManage(req.user, target)) return res.status(403).json({ error: CANNOT_MANAGE });

  const sets = [];
  const params = [];
  if (req.body.name !== undefined) {
    const name = str(req.body.name, 80).replace(/\s+/g, ' ');
    if (name.length < 2) return res.status(400).json({ error: 'Enter the employee name.' });
    sets.push('name = ?'); params.push(name);
  }
  if (req.body.phone !== undefined) {
    const phone = normalizePhone(req.body.phone);
    if (!phone) return res.status(400).json({ error: 'Enter a valid phone number.' });
    const clash = db.prepare('SELECT id FROM users WHERE phone = ? AND id != ?').get(phone, id);
    if (clash) return res.status(409).json({ error: 'Another account uses that phone number.' });
    sets.push('phone = ?'); params.push(phone);
  }
  if (req.body.roleId !== undefined) {
    const role = getRole(req.body.roleId);
    if (!role) return res.status(400).json({ error: 'Unknown role.' });
    if (!canManage(req.user, { role: role.access })) return res.status(403).json({ error: CANNOT_MANAGE });
    if (target.active && isSuper(target) && role.access !== 'super_admin' && superAdminCount() <= 1) {
      return res.status(400).json({ error: 'This is the only Super Admin. Make someone else a Super Admin first.' });
    }
    sets.push('role_id = ?', 'role = ?'); params.push(role.id, role.access);
  }
  if (req.body.departmentId !== undefined) {
    const dept = departmentFromBody(req.body.departmentId);
    if (dept.error) return res.status(400).json({ error: dept.error });
    sets.push('department_id = ?'); params.push(dept.id);
  }
  if (req.body.active !== undefined) {
    const active = req.body.active ? 1 : 0;
    if (!active && target.id === req.user.id) {
      return res.status(400).json({ error: 'You cannot deactivate your own account.' });
    }
    if (!active && isSuper(target) && superAdminCount() <= 1) {
      return res.status(400).json({ error: 'This is the only Super Admin. Make someone else a Super Admin first.' });
    }
    sets.push('active = ?'); params.push(active);
  }
  const profile = profileFromBody(req.body, { userId: id });
  if (profile.error) return res.status(400).json({ error: profile.error });
  const profileCols = Object.keys(profile.values);
  if (!sets.length && !profileCols.length) return res.status(400).json({ error: 'Nothing to update.' });

  db.exec('BEGIN');
  try {
    if (sets.length) db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params, id);
    if (profileCols.length) saveProfile(id, profile.values);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json({ ok: true });
});

// Whoever manages an account sees its whole profile, bank account number included.
app.get('/api/employees/:id/profile', requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(Number(req.params.id));
  const profile = target && profileOf(target.id, { fullBank: canManage(req.user, target) });
  if (!profile) return res.status(404).json({ error: 'Employee not found.' });
  res.json(profile);
});

// The choices and the suggested employee ID for the add-employee form.
app.get('/api/profile-options', requireAuth, requireAdmin, (req, res) => {
  res.json({ ...PROFILE_OPTIONS, nextEmployeeCode: nextEmployeeCode() });
});

// Passwords are set only here, by an admin: a typed one, or a generated one when left blank.
app.post('/api/employees/:id/password', requireAuth, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return res.status(404).json({ error: 'Employee not found.' });
  if (!canManage(req.user, target)) return res.status(403).json({ error: CANNOT_MANAGE });

  const password = String(req.body.password || '') || generatePassword();
  const pwError = passwordProblems(password, { name: target.name, email: target.email });
  if (pwError) return res.status(400).json({ error: pwError });

  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(password), id);
  // Anyone still signed in with the old password is signed out.
  db.prepare("DELETE FROM sessions WHERE json_extract(sess, '$.userId') = ? AND sid != ?").run(id, req.sessionID);
  res.json({ password });
});

// Forgetting trusted devices makes the next sign-in on any device ask for an emailed code.
app.delete('/api/employees/:id/devices', requireAuth, requireAdmin, (req, res) => {
  const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(Number(req.params.id));
  if (!target) return res.status(404).json({ error: 'Employee not found.' });
  if (!canManage(req.user, target)) return res.status(403).json({ error: CANNOT_MANAGE });
  const { changes } = db.prepare('DELETE FROM devices WHERE user_id = ?').run(target.id);
  res.json({ removed: Number(changes) });
});

function superAdminCount() {
  return db.prepare("SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND active = 1").get().c;
}
const onlyRoleOfItsLevel = (role) =>
  db.prepare('SELECT COUNT(*) AS c FROM roles WHERE access = ?').get(role.access).c <= 1;

// ================= roles (admins read, Super Admins change) =================
app.get('/api/roles', requireAuth, requireAdmin, (req, res) => {
  res.json(db.prepare(`
    SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS members
    FROM roles r ORDER BY r.access = 'super_admin' DESC, r.access = 'admin' DESC, r.name
  `).all());
});

app.post('/api/roles', requireAuth, requireSuperAdmin, (req, res) => {
  const name = cleanName(req.body.name);
  if (!name) return res.status(400).json({ error: 'Give the role a name.' });
  if (!ACCESS_LEVELS.includes(req.body.access)) return res.status(400).json({ error: 'Pick what this role can see.' });
  if (nameTaken('roles', name)) return res.status(409).json({ error: 'A role with that name already exists.' });
  const result = db.prepare('INSERT INTO roles (name, access, created_at) VALUES (?, ?, ?)')
    .run(name, req.body.access, nowLocal());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.patch('/api/roles/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const role = getRole(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found.' });

  const name = req.body.name === undefined ? role.name : cleanName(req.body.name);
  const access = req.body.access === undefined ? role.access : req.body.access;
  if (!name) return res.status(400).json({ error: 'Give the role a name.' });
  if (!ACCESS_LEVELS.includes(access)) return res.status(400).json({ error: 'Pick what this role can see.' });
  if (nameTaken('roles', name, role.id)) return res.status(409).json({ error: 'A role with that name already exists.' });
  if (access !== role.access) {
    if (onlyRoleOfItsLevel(role)) {
      return res.status(400).json({ error: `This is the only ${ACCESS_NAMES[role.access]} role, so its access cannot change.` });
    }
    if (role.access === 'super_admin' && !db.prepare(
      "SELECT COUNT(*) AS c FROM users WHERE role = 'super_admin' AND active = 1 AND IFNULL(role_id, 0) != ?"
    ).get(role.id).c) {
      return res.status(400).json({ error: 'Nobody would be left as Super Admin. Give someone another Super Admin role first.' });
    }
  }

  db.prepare('UPDATE roles SET name = ?, access = ? WHERE id = ?').run(name, access, role.id);
  db.prepare('UPDATE users SET role = ? WHERE role_id = ?').run(access, role.id);
  res.json({ ok: true });
});

app.delete('/api/roles/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const role = getRole(req.params.id);
  if (!role) return res.status(404).json({ error: 'Role not found.' });
  const members = db.prepare('SELECT COUNT(*) AS c FROM users WHERE role_id = ?').get(role.id).c;
  if (members) {
    return res.status(400).json({ error: `Move its ${members} employee${members === 1 ? '' : 's'} to another role first.` });
  }
  if (onlyRoleOfItsLevel(role)) {
    return res.status(400).json({ error: `This is the only ${ACCESS_NAMES[role.access]} role, so it has to stay.` });
  }
  db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
  res.json({ ok: true });
});

// ================= departments (admins read, Super Admins change) =================
app.get('/api/departments', requireAuth, requireAdmin, (req, res) => {
  res.json(db.prepare(`
    SELECT d.*, (SELECT COUNT(*) FROM users u WHERE u.department_id = d.id) AS members
    FROM departments d ORDER BY d.name
  `).all());
});

app.post('/api/departments', requireAuth, requireSuperAdmin, (req, res) => {
  const name = cleanName(req.body.name);
  if (!name) return res.status(400).json({ error: 'Give the department a name.' });
  if (nameTaken('departments', name)) return res.status(409).json({ error: 'That department already exists.' });
  const result = db.prepare('INSERT INTO departments (name, created_at) VALUES (?, ?)').run(name, nowLocal());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.patch('/api/departments/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const dept = getDepartment(req.params.id);
  if (!dept) return res.status(404).json({ error: 'Department not found.' });
  const name = cleanName(req.body.name);
  if (!name) return res.status(400).json({ error: 'Give the department a name.' });
  if (nameTaken('departments', name, dept.id)) return res.status(409).json({ error: 'That department already exists.' });
  db.prepare('UPDATE departments SET name = ? WHERE id = ?').run(name, dept.id);
  res.json({ ok: true });
});

// Its employees stay, just without a department.
app.delete('/api/departments/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const dept = getDepartment(req.params.id);
  if (!dept) return res.status(404).json({ error: 'Department not found.' });
  db.prepare('UPDATE users SET department_id = NULL WHERE department_id = ?').run(dept.id);
  db.prepare('DELETE FROM departments WHERE id = ?').run(dept.id);
  res.json({ ok: true });
});

// ================= leads =================
function canSeeLead(req, lead) {
  return lead && (isAdmin(req.user) || lead.owner_id === req.user.id);
}

function logEvent(leadId, userId, type, detail) {
  db.prepare('INSERT INTO lead_events (lead_id, user_id, type, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(leadId, userId, type, detail, nowLocal());
}

app.get('/api/leads', requireAuth, (req, res) => {
  const where = [];
  const params = [];
  if (!isAdmin(req.user)) { where.push('l.owner_id = ?'); params.push(req.user.id); }
  else if (req.query.owner) { where.push('l.owner_id = ?'); params.push(Number(req.query.owner)); }

  if (req.query.stage && req.query.stage !== 'all') {
    if (!STAGE_KEYS.includes(req.query.stage)) return res.status(400).json({ error: 'Unknown stage.' });
    where.push('l.stage = ?'); params.push(req.query.stage);
  }
  if (req.query.quotation) {
    if (!Object.hasOwn(QUOTATION_STATUSES, req.query.quotation)) return res.status(400).json({ error: 'Unknown quotation status.' });
    where.push("l.stage = 'quotation' AND l.quotation_status = ?"); params.push(req.query.quotation);
  }
  if (req.query.from) {
    if (!DATE_RE.test(req.query.from)) return res.status(400).json({ error: 'Invalid "from" date' });
    where.push('substr(l.created_at, 1, 10) >= ?'); params.push(req.query.from);
  }
  if (req.query.to) {
    if (!DATE_RE.test(req.query.to)) return res.status(400).json({ error: 'Invalid "to" date' });
    where.push('substr(l.created_at, 1, 10) <= ?'); params.push(req.query.to);
  }
  const q = str(req.query.q, 60);
  if (q) {
    where.push("(l.name LIKE ? OR IFNULL(l.company, '') LIKE ? OR IFNULL(l.email, '') LIKE ? OR IFNULL(l.phone, '') LIKE ?)");
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }

  const rows = db.prepare(`
    SELECT l.*, u.name AS owner_name
    FROM leads l JOIN users u ON u.id = l.owner_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY l.updated_at DESC, l.id DESC
  `).all(...params);

  // Stage counts for the filter tabs, under the same scope minus the stage filter.
  const countWhere = [];
  const countParams = [];
  if (!isAdmin(req.user)) { countWhere.push('owner_id = ?'); countParams.push(req.user.id); }
  else if (req.query.owner) { countWhere.push('owner_id = ?'); countParams.push(Number(req.query.owner)); }
  const counts = db.prepare(`
    SELECT stage, COUNT(*) AS c, SUM(quotation_status = 'given') AS given FROM leads
    ${countWhere.length ? 'WHERE ' + countWhere.join(' AND ') : ''}
    GROUP BY stage
  `).all(...countParams);

  const byStage = Object.fromEntries(STAGE_KEYS.map((k) => [k, 0]));
  let all = 0;
  counts.forEach((row) => { byStage[row.stage] = row.c; all += row.c; });
  const given = (counts.find((row) => row.stage === 'quotation') || {}).given || 0;
  res.json({
    leads: rows,
    counts: { all, ...byStage },
    quotation: { yet_to_be: byStage.quotation - given, given },
  });
});

app.post('/api/leads', requireAuth, (req, res) => {
  const name = str(req.body.name, 100);
  if (!name) return res.status(400).json({ error: 'Lead name is required.' });

  const stage = STAGE_KEYS.includes(req.body.stage) ? req.body.stage : 'new_lead';
  const value = Number(req.body.value) || 0;
  if (value < 0) return res.status(400).json({ error: 'Value cannot be negative.' });

  let ownerId = req.user.id;
  if (isAdmin(req.user) && req.body.ownerId) {
    const owner = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(Number(req.body.ownerId));
    if (!owner) return res.status(400).json({ error: 'Pick an active employee as the owner.' });
    ownerId = owner.id;
  }

  const email = str(req.body.email, 120).toLowerCase();
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid lead email.' });

  const now = nowLocal();
  const result = db.prepare(`
    INSERT INTO leads (name, company, email, phone, source, value, stage, owner_id, created_by, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(name, str(req.body.company, 100), email, str(req.body.phone, 30),
         str(req.body.source, 60), value, stage, ownerId, req.user.id,
         str(req.body.notes, 2000), now, now);

  const leadId = Number(result.lastInsertRowid);
  logEvent(leadId, req.user.id, 'created', `Lead created at ${stageLabel(stage)}`);
  if (stage === 'converted') recordSale(leadId, ownerId, value);
  res.status(201).json({ id: leadId });
});

app.get('/api/leads/:id', requireAuth, (req, res) => {
  const lead = db.prepare(`
    SELECT l.*, u.name AS owner_name FROM leads l JOIN users u ON u.id = l.owner_id WHERE l.id = ?
  `).get(Number(req.params.id));
  if (!canSeeLead(req, lead)) return res.status(404).json({ error: 'Lead not found.' });

  const events = db.prepare(`
    SELECT e.*, u.name AS user_name FROM lead_events e
    LEFT JOIN users u ON u.id = e.user_id WHERE e.lead_id = ? ORDER BY e.id DESC
  `).all(lead.id);
  const followups = db.prepare(`
    SELECT f.*, u.name AS user_name FROM followups f
    LEFT JOIN users u ON u.id = f.user_id WHERE f.lead_id = ? ORDER BY f.start_at
  `).all(lead.id);
  const sale = db.prepare('SELECT * FROM sales WHERE lead_id = ?').get(lead.id);
  res.json({ lead, events, followups, sale: sale || null });
});

function recordSale(leadId, userId, amount) {
  db.prepare(`
    INSERT INTO sales (lead_id, user_id, amount, closed_on, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(lead_id) DO UPDATE SET user_id = excluded.user_id, amount = excluded.amount
  `).run(leadId, userId, amount, todayLocal(), nowLocal());
}

app.patch('/api/leads/:id', requireAuth, (req, res) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(req.params.id));
  if (!canSeeLead(req, lead)) return res.status(404).json({ error: 'Lead not found.' });

  const sets = [];
  const params = [];
  const simple = { name: 100, company: 100, phone: 30, source: 60, notes: 2000 };
  for (const [field, max] of Object.entries(simple)) {
    if (req.body[field] !== undefined) {
      const value = str(req.body[field], max);
      if (field === 'name' && !value) return res.status(400).json({ error: 'Lead name is required.' });
      sets.push(`${field} = ?`); params.push(value);
    }
  }
  if (req.body.email !== undefined) {
    const email = str(req.body.email, 120).toLowerCase();
    if (email && !EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid lead email.' });
    sets.push('email = ?'); params.push(email);
  }

  let value = lead.value;
  if (req.body.value !== undefined) {
    value = Number(req.body.value) || 0;
    if (value < 0) return res.status(400).json({ error: 'Value cannot be negative.' });
    sets.push('value = ?'); params.push(value);
  }

  let ownerId = lead.owner_id;
  if (req.body.ownerId !== undefined) {
    if (!isAdmin(req.user)) return res.status(403).json({ error: 'Only an admin can reassign a lead.' });
    const owner = db.prepare('SELECT id, name FROM users WHERE id = ? AND active = 1').get(Number(req.body.ownerId));
    if (!owner) return res.status(400).json({ error: 'Pick an active employee as the owner.' });
    if (owner.id !== lead.owner_id) {
      ownerId = owner.id;
      sets.push('owner_id = ?'); params.push(ownerId);
      logEvent(lead.id, req.user.id, 'assigned', `Assigned to ${owner.name}`);
    }
  }

  let stage = lead.stage;
  if (req.body.stage !== undefined && req.body.stage !== lead.stage) {
    if (!STAGE_KEYS.includes(req.body.stage)) return res.status(400).json({ error: 'Unknown stage.' });
    stage = req.body.stage;
    sets.push('stage = ?'); params.push(stage);
    logEvent(lead.id, req.user.id, 'stage', `${stageLabel(lead.stage)} → ${stageLabel(stage)}`);
  }

  if (req.body.quotationStatus !== undefined && req.body.quotationStatus !== lead.quotation_status) {
    const status = req.body.quotationStatus;
    if (!Object.hasOwn(QUOTATION_STATUSES, status)) return res.status(400).json({ error: 'Unknown quotation status.' });
    if (stage !== 'quotation') return res.status(400).json({ error: 'Move the lead to Quotation first.' });
    sets.push('quotation_status = ?'); params.push(status);
    logEvent(lead.id, req.user.id, 'stage', `Quotation: ${QUOTATION_STATUSES[status]}`);
  }

  if (!sets.length) return res.json({ ok: true });
  sets.push('updated_at = ?'); params.push(nowLocal());
  params.push(lead.id);
  db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...params);

  // A converted lead is a sale; moving it back out withdraws that sale.
  if (stage === 'converted') recordSale(lead.id, ownerId, value);
  else db.prepare('DELETE FROM sales WHERE lead_id = ?').run(lead.id);

  res.json({ ok: true });
});

app.post('/api/leads/:id/notes', requireAuth, (req, res) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(req.params.id));
  if (!canSeeLead(req, lead)) return res.status(404).json({ error: 'Lead not found.' });
  const note = str(req.body.note, 2000);
  if (!note) return res.status(400).json({ error: 'Write a note first.' });
  logEvent(lead.id, req.user.id, 'note', note);
  db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(nowLocal(), lead.id);
  res.status(201).json({ ok: true });
});

// A converted lead's project is active until it is marked completed.
app.patch('/api/leads/:id/project', requireAuth, requireAdmin, (req, res) => {
  const sale = db.prepare('SELECT * FROM sales WHERE lead_id = ?').get(Number(req.params.id));
  if (!sale) return res.status(404).json({ error: 'Only a converted lead has a project.' });
  const completed = !!req.body.completed;
  db.prepare('UPDATE sales SET completed_on = ? WHERE id = ?').run(completed ? todayLocal() : null, sale.id);
  logEvent(sale.lead_id, req.user.id, 'stage', completed ? 'Project completed' : 'Project reopened');
  res.json({ ok: true });
});

app.delete('/api/leads/:id', requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare('DELETE FROM leads WHERE id = ?').run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'Lead not found.' });
  res.json({ ok: true });
});

// ================= follow-ups =================
app.get('/api/followups', requireAuth, (req, res) => {
  const where = [];
  const params = [];
  if (!isAdmin(req.user)) {
    // their own, and any an admin added to one of their leads
    where.push('(f.user_id = ? OR l.owner_id = ?)'); params.push(req.user.id, req.user.id);
  }
  if (req.query.from) {
    if (!DATE_RE.test(req.query.from)) return res.status(400).json({ error: 'Invalid "from" date' });
    where.push('substr(f.start_at, 1, 10) >= ?'); params.push(req.query.from);
  }
  if (req.query.to) {
    if (!DATE_RE.test(req.query.to)) return res.status(400).json({ error: 'Invalid "to" date' });
    where.push('substr(f.start_at, 1, 10) <= ?'); params.push(req.query.to);
  }
  if (req.query.open === '1') where.push('f.done = 0');

  res.json(db.prepare(`
    SELECT f.*, l.name AS lead_name, l.stage AS lead_stage, u.name AS user_name
    FROM followups f JOIN leads l ON l.id = f.lead_id LEFT JOIN users u ON u.id = f.user_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY f.start_at
  `).all(...params));
});

app.post('/api/followups', requireAuth, (req, res) => {
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(Number(req.body.leadId));
  if (!canSeeLead(req, lead)) return res.status(404).json({ error: 'Lead not found.' });

  const remarks = str(req.body.remarks, 500);
  const startAt = `${req.body.date || ''}T${req.body.time || ''}`;
  if (!remarks) return res.status(400).json({ error: 'Write the remarks first.' });
  if (!DATETIME_RE.test(startAt) || Number.isNaN(Date.parse(startAt)) || !validDate(req.body.date)) {
    return res.status(400).json({ error: 'Pick both the date and the time.' });
  }

  const result = db.prepare(
    'INSERT INTO followups (lead_id, user_id, title, start_at, end_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(lead.id, req.user.id, remarks, startAt, startAt, nowLocal());
  logEvent(lead.id, req.user.id, 'followup', `Follow-up: ${remarks} (${startAt.replace('T', ' ')})`);
  db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(nowLocal(), lead.id);
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.patch('/api/followups/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT f.*, l.owner_id FROM followups f JOIN leads l ON l.id = f.lead_id WHERE f.id = ?')
    .get(Number(req.params.id));
  if (!row || (!isAdmin(req.user) && row.user_id !== req.user.id && row.owner_id !== req.user.id)) {
    return res.status(404).json({ error: 'Follow-up not found.' });
  }
  db.prepare('UPDATE followups SET done = ? WHERE id = ?').run(req.body.done ? 1 : 0, row.id);
  res.json({ ok: true });
});

app.delete('/api/followups/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT f.*, l.owner_id FROM followups f JOIN leads l ON l.id = f.lead_id WHERE f.id = ?')
    .get(Number(req.params.id));
  if (!row || (!isAdmin(req.user) && row.user_id !== req.user.id && row.owner_id !== req.user.id)) {
    return res.status(404).json({ error: 'Follow-up not found.' });
  }
  db.prepare('DELETE FROM followups WHERE id = ?').run(row.id);
  res.json({ ok: true });
});

// ================= finance (Super Admin) =================
app.get('/api/finance', requireAuth, requireSuperAdmin, (req, res) => {
  const month = String(req.query.month || '');
  if (month && !/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ error: 'Invalid month.' });
  const income = db.prepare(`
    SELECT s.id, s.lead_id, s.amount, s.closed_on, s.completed_on, l.name AS lead_name, l.company, u.name AS user_name
    FROM sales s JOIN leads l ON l.id = s.lead_id JOIN users u ON u.id = s.user_id
    WHERE ? = '' OR substr(s.closed_on, 1, 7) = ? ORDER BY s.closed_on DESC, s.id DESC
  `).all(month, month);
  const expenses = db.prepare(`
    SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.created_by
    WHERE ? = '' OR substr(e.spent_on, 1, 7) = ? ORDER BY e.spent_on DESC, e.id DESC
  `).all(month, month);
  res.json({ income, expenses });
});

app.post('/api/expenses', requireAuth, requireSuperAdmin, (req, res) => {
  const title = str(req.body.title, 120);
  const amount = Number(req.body.amount);
  const spentOn = String(req.body.spentOn || '');
  if (!title) return res.status(400).json({ error: 'Say what the expense was for.' });
  if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ error: 'Enter an amount above zero.' });
  if (!validDate(spentOn)) return res.status(400).json({ error: 'Pick the date of the expense.' });
  const result = db.prepare(
    'INSERT INTO expenses (title, category, amount, spent_on, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(title, str(req.body.category, 60), amount, spentOn, req.user.id, nowLocal());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.delete('/api/expenses/:id', requireAuth, requireSuperAdmin, (req, res) => {
  const result = db.prepare('DELETE FROM expenses WHERE id = ?').run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'Expense not found.' });
  res.json({ ok: true });
});

// ================= tasks: admins assign them, employees tick them off =================
app.get('/api/tasks', requireAuth, (req, res) => {
  // employees see what is open, and what they finished today in case it was ticked by mistake
  const mine = !isAdmin(req.user);
  res.json(db.prepare(`
    SELECT t.*, a.name AS assignee_name, c.name AS creator_name
    FROM tasks t JOIN users a ON a.id = t.assignee_id LEFT JOIN users c ON c.id = t.created_by
    ${mine ? 'WHERE t.assignee_id = ? AND (t.done_at IS NULL OR substr(t.done_at, 1, 10) = ?)' : ''}
    ORDER BY t.done_at IS NOT NULL, t.done_at DESC, t.due_on, t.id LIMIT 300
  `).all(...(mine ? [req.user.id, todayLocal()] : [])));
});

app.post('/api/tasks', requireAuth, requireAdmin, (req, res) => {
  const title = str(req.body.title, 120);
  const dueOn = String(req.body.dueOn || '');
  if (!title) return res.status(400).json({ error: 'Write the task first.' });
  const assignee = db.prepare("SELECT id FROM users WHERE id = ? AND active = 1 AND role = 'employee'")
    .get(Number(req.body.assigneeId));
  if (!assignee) return res.status(400).json({ error: 'Pick an active employee.' });
  if (!validDate(dueOn)) return res.status(400).json({ error: 'Pick the due date.' });
  const result = db.prepare(
    'INSERT INTO tasks (title, details, assignee_id, created_by, due_on, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(title, str(req.body.details, 2000), assignee.id, req.user.id, dueOn, nowLocal());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

app.patch('/api/tasks/:id', requireAuth, (req, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(req.params.id));
  if (!task || (!isAdmin(req.user) && task.assignee_id !== req.user.id)) {
    return res.status(404).json({ error: 'Task not found.' });
  }
  db.prepare('UPDATE tasks SET done_at = ? WHERE id = ?').run(req.body.done ? nowLocal() : null, task.id);
  res.json({ ok: true });
});

app.delete('/api/tasks/:id', requireAuth, requireAdmin, (req, res) => {
  const result = db.prepare('DELETE FROM tasks WHERE id = ?').run(Number(req.params.id));
  if (!result.changes) return res.status(404).json({ error: 'Task not found.' });
  res.json({ ok: true });
});

// ================= messages: admins write, everyone reads their own =================
app.get('/api/messages', requireAuth, (req, res) => {
  res.json(db.prepare(`
    SELECT m.*, s.name AS sender_name, r.name AS recipient_name
    FROM messages m JOIN users s ON s.id = m.sender_id LEFT JOIN users r ON r.id = m.recipient_id
    WHERE m.recipient_id IS NULL OR m.recipient_id = ? OR m.sender_id = ?
    ORDER BY m.id DESC LIMIT 100
  `).all(req.user.id, req.user.id));
});

app.post('/api/messages', requireAuth, requireAdmin, (req, res) => {
  const body = str(req.body.body, 2000);
  if (!body) return res.status(400).json({ error: 'Write a message first.' });
  let recipientId = null;
  if (req.body.recipientId) {
    const to = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(Number(req.body.recipientId));
    if (!to) return res.status(400).json({ error: 'Pick an active employee.' });
    recipientId = to.id;
  }
  const result = db.prepare('INSERT INTO messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)')
    .run(req.user.id, recipientId, body, nowLocal());
  res.status(201).json({ id: Number(result.lastInsertRowid) });
});

// ================= dashboard (admins; the money only for Super Admins) =================
function lastMonths(count) {
  const [y, m] = todayLocal().split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(y, m - count + i, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  });
}

app.get('/api/dashboard', requireAuth, requireAdmin, (req, res) => {
  const byStage = Object.fromEntries(STAGE_KEYS.map((k) => [k, 0]));
  let totalLeads = 0;
  db.prepare('SELECT stage, COUNT(*) AS c FROM leads GROUP BY stage').all()
    .forEach((row) => { byStage[row.stage] = row.c; totalLeads += row.c; });

  const today = todayLocal();
  const count = (sql, ...params) => db.prepare(sql).get(...params).c;
  const data = {
    totalLeads,
    byStage,
    newThisMonth: count('SELECT COUNT(*) AS c FROM leads WHERE substr(created_at, 1, 7) = ?', today.slice(0, 7)),
    // Leads at Appointment with their next open follow-up, which holds the date and time.
    appointments: db.prepare(`
      SELECT l.id, l.name, (SELECT MIN(f.start_at) FROM followups f
        WHERE f.lead_id = l.id AND f.done = 0 AND substr(f.start_at, 1, 10) >= ?) AS at
      FROM leads l WHERE l.stage = 'appointment' ORDER BY at IS NULL, at
    `).all(today),
    quotationsPending: db.prepare(`
      SELECT id, name FROM leads WHERE stage = 'quotation' AND quotation_status = 'yet_to_be' ORDER BY updated_at
    `).all(),
    activeProjects: count('SELECT COUNT(*) AS c FROM sales WHERE completed_on IS NULL'),
    completedProjects: count('SELECT COUNT(*) AS c FROM sales WHERE completed_on IS NOT NULL'),
    activeEmployees: count('SELECT COUNT(*) AS c FROM users WHERE active = 1'),
    followupsToday: count('SELECT COUNT(*) AS c FROM followups WHERE done = 0 AND substr(start_at, 1, 10) = ?', today),
    followupsOverdue: count('SELECT COUNT(*) AS c FROM followups WHERE done = 0 AND substr(start_at, 1, 10) < ?', today),
    sources: db.prepare(`
      SELECT IFNULL(NULLIF(trim(source), ''), 'Not set') AS label, COUNT(*) AS value
      FROM leads GROUP BY label COLLATE NOCASE ORDER BY value DESC LIMIT 6
    `).all(),
    owners: db.prepare(`
      SELECT u.name AS label, COUNT(*) AS value, SUM(l.stage = 'converted') AS converted
      FROM leads l JOIN users u ON u.id = l.owner_id GROUP BY u.id ORDER BY value DESC LIMIT 6
    `).all(),
  };

  if (isSuper(req.user)) {
    const sums = (table, dateCol) => new Map(db.prepare(
      `SELECT substr(${dateCol}, 1, 7) AS month, SUM(amount) AS total, COUNT(*) AS n FROM ${table} GROUP BY month`
    ).all().map((row) => [row.month, row]));
    const sales = sums('sales', 'closed_on');
    const spent = sums('expenses', 'spent_on');
    const all = (map, key) => [...map.values()].reduce((sum, row) => sum + row[key], 0);
    const of = (map, month) => (map.get(month) || { total: 0 }).total;
    const month = today.slice(0, 7);
    data.finance = {
      revenue: all(sales, 'total'),
      deals: all(sales, 'n'),
      revenueMonth: of(sales, month),
      expenses: all(spent, 'total'),
      expensesMonth: of(spent, month),
      openValue: count("SELECT IFNULL(SUM(value), 0) AS c FROM leads WHERE stage NOT IN ('converted', 'junk')"),
      months: lastMonths(6).map((m) => ({ month: m, revenue: of(sales, m), expenses: of(spent, m) })),
    };
  }
  res.json(data);
});

// A simple directory for owner pickers (admins assign, sales see themselves).
app.get('/api/team', requireAuth, (req, res) => {
  if (!isAdmin(req.user)) return res.json([publicUser(req.user)]);
  res.json(db.prepare('SELECT id, name, email, role FROM users WHERE active = 1 ORDER BY name').all());
});

// The sign-in page lives at /admin. It is kept outside public/ because Hostinger serves that
// folder directly, which would also keep /login.html open. Old /login.html links are sent here.
const LOGIN_PAGE = path.join(__dirname, 'views', 'login.html');
app.get('/admin', (req, res) => res.sendFile(LOGIN_PAGE));
app.get('/login.html', (req, res) => res.redirect(301, '/admin'));

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, () => {
  console.log(`DualVel CRM running at http://localhost:${PORT}`);
  console.log(`Database: ${DB_FILE}`);
  if (!process.env.DATA_DIR && process.env.NODE_ENV === 'production') {
    console.warn('DATA_DIR is not set: data.db is inside the app folder and may be lost on the next deploy.');
  }
  if (userCount() === 0) console.log('No users yet — the first account you register becomes the Super Admin.');
  if (mailer) {
    mailer.verify()
      .then(() => console.log(`Verification codes are emailed from ${MAIL_FROM}.`))
      .catch((err) => console.error(`SMTP is set but not working: ${err.message}`));
  } else if (DEV_SHOW_CODES) {
    console.log('No SMTP settings: verification codes are printed here and shown in the browser.');
  }
});
