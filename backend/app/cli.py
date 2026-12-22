"""Command line tasks.

    python -m app.cli create-superadmin --name "Asha Rao" --email asha@company.com [--phone 98...]
    python -m app.cli run-checks
    python -m app.cli import-legacy path/to/data.db
"""

import argparse
import asyncio
import getpass
import sys

from app.core.db import close_db, connect_db
from app.core.permissions import Role
from app.core.security import password_problem
from app.services.seed import ensure_defaults


async def create_superadmin(args) -> None:
    from app.services.employees import create_employee_account

    password = args.password or getpass.getpass("Password: ")
    problem = password_problem(password, name=args.name, email=args.email)
    if problem:
        sys.exit(problem)
    employee, user, _ = await create_employee_account(
        full_name=args.name, email=args.email, phone=args.phone, role=Role.SUPER_ADMIN,
        password=password, must_change_password=False,
    )
    print(f"Created Super Admin {employee.full_name} <{user.email}> ({employee.employee_code})")


async def run_checks(_args) -> None:
    from app.jobs import run_checks_once

    print(await run_checks_once())


async def import_legacy(args) -> None:
    from scripts.import_legacy import run

    await run(args.path)


async def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("create-superadmin", help="Create a Super Admin account")
    p.add_argument("--name", required=True)
    p.add_argument("--email", required=True)
    p.add_argument("--phone")
    p.add_argument("--password", help="Prompted for when omitted")
    p.set_defaults(func=create_superadmin)
    p = sub.add_parser("run-checks", help="Run the periodic attendance/reminder checks once")
    p.set_defaults(func=run_checks)
    p = sub.add_parser("import-legacy", help="Import users and leads from the old DualVel SQLite database")
    p.add_argument("path")
    p.set_defaults(func=import_legacy)
    args = parser.parse_args()

    await connect_db()
    try:
        await ensure_defaults()
        await args.func(args)
    finally:
        await close_db()


if __name__ == "__main__":
    asyncio.run(main())
