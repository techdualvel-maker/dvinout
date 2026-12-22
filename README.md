# DualVel

Internal business app: flexible attendance and breaks, employees and HR (leave, holidays), sales leads and
clients, projects and tasks, notifications, role-based dashboards and reports.

| Part | Stack |
|---|---|
| `frontend/` | React 19, Vite, Tailwind CSS 4, React Router, TanStack Query, React Hook Form + Zod, Recharts, Lucide |
| `backend/` | FastAPI, Pydantic v2, Beanie ODM on MongoDB, JWT auth (Argon2 password hashing), optional Redis |
| `deploy/` | Gunicorn + Uvicorn workers, systemd, Nginx with TLS, release script |
| `.github/workflows/` | CI (tests, lint, build) and CD to the VPS |

The look is carried over from the original DualVel CRM (white and gold, floating header, rounded panels,
pastel pipeline tiles).

## Run it locally

Needs **Python 3.12+**, **Node 20+** and **MongoDB** on `localhost:27017`. Redis is optional locally.

```bash
# API: http://127.0.0.1:8000 (interactive docs at /api/docs)
cd backend
python -m venv .venv
.venv\Scripts\activate            # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
copy .env.example .env            # macOS/Linux: cp .env.example .env
uvicorn app.main:app --reload --port 8000

# web app: http://localhost:5173 (proxies /api to the API)
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. On an empty database the sign-in page shows **First-time setup**, which creates
the company and the first Super Admin. Everyone else is added from **People → Add employee**; they sign in
with their email or phone and choose their own password the first time.

Every sign-in, and first-time setup, asks for a 6-digit code emailed to the account's address. Set
`SMTP_HOST`, `SMTP_USERNAME` and `SMTP_PASSWORD` in `backend/.env` to send real email (for Gmail, use a Google
App Password; see `.env.example`). Production refuses to start without them. Locally, without `SMTP_HOST`,
the code is printed in the API console instead.

### Tests and checks

```bash
cd backend && pytest -q && ruff check app scripts tests     # uses the dualvel_test database
cd frontend && npm run lint && npm run build
```

### Useful commands

```bash
python -m app.cli create-superadmin --name "Asha Rao" --email asha@company.com
python -m app.cli run-checks                 # missed clock-outs, deadline and follow-up reminders, once
python -m app.cli import-legacy ../data.db   # bring users and leads over from the original Node app
```

## Roles

Super Admin, Admin, HR Manager, Sales Manager, Sales Executive, Project Manager and Employee. Every rule is
enforced by the API; the web app only hides what a role cannot use. Default permissions are in
`backend/app/core/permissions.py` and a Super Admin can change them in **Settings → Roles**.

## Where things are

```
backend/app/
  core/       config, auth dependency, permissions, security, errors, helpers
  models/     Beanie documents (users, employees, attendance, leave, sales, work, system)
  services/   attendance state machine, audit log, notifications, reminders, seed data
  routers/    REST endpoints under /api/...
  jobs.py     periodic checks (one worker at a time via a MongoDB lease)
frontend/src/
  lib/        API client (token refresh), auth context, formatting in the company timezone
  components/ shared UI, clock widget, lead pop-up, forms, charts
  pages/      one folder per section
docs/
  ATTENDANCE.md   attendance rules and the recovery workflows
  DEPLOYMENT.md   VPS setup and the CI/CD pipeline
```

## The original app

`server.js`, `public/`, `package.json` and `data.db` in the project root are the original Node/SQLite CRM. They
are not used by the new app. `python -m app.cli import-legacy ../data.db` copies its users (keeping their
passwords), departments, leads, notes and follow-ups into MongoDB; old admins become Super Admins and sales users
become Sales Executives. Once you have checked the import, the old files can be moved out of the repository.
