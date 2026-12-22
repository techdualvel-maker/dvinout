from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError

from app.core.db import next_code
from app.core.errors import bad_request, conflict
from app.core.permissions import ROLE_LABELS, Role
from app.core.security import generate_password, hash_password, password_problem
from app.core.utils import clean, normalize_email, normalize_phone, valid_email
from app.models import Department, EmergencyContact, Employee, User
from app.services.company import company_settings, permissions_for


async def create_employee_account(
    *,
    full_name: str,
    email: str,
    phone: str | None,
    role: Role,
    password: str | None = None,
    must_change_password: bool = True,
    department_id: PydanticObjectId | None = None,
    designation: str | None = None,
    reporting_manager_id: PydanticObjectId | None = None,
    joining_date: str | None = None,
    employment_type: str = "full_time",
    employment_status: str = "active",
    emergency_contact: EmergencyContact | None = None,
) -> tuple[Employee, User, str | None]:
    """Creates an employee profile and its login together; both share one id.

    Returns the generated password when none was given, so it can be shown once.
    """
    full_name = clean(full_name, 80) or ""
    email = normalize_email(email)
    if len(full_name) < 2:
        raise bad_request("Enter the employee's full name.")
    if not valid_email(email):
        raise bad_request("Enter a valid work email.")
    normalized_phone = None
    if phone:
        normalized_phone = normalize_phone(phone)
        if not normalized_phone:
            raise bad_request("Enter a valid phone number (7-15 digits).")
    if await User.find_one({"email": email}) or await Employee.find_one({"work_email": email}):
        raise conflict("That email already has an account.")
    if normalized_phone and await User.find_one({"phone": normalized_phone}):
        raise conflict("That phone number already has an account.")
    if department_id and not await Department.get(department_id):
        raise bad_request("Unknown department.")
    if reporting_manager_id and not await Employee.get(reporting_manager_id):
        raise bad_request("Unknown reporting manager.")

    generated = None
    if not password:
        password = generated = generate_password()
    problem = password_problem(password, name=full_name, email=email)
    if problem:
        raise bad_request(problem)

    new_id = PydanticObjectId()
    user = User(
        id=new_id,
        email=email,
        phone=normalized_phone,
        password_hash=hash_password(password),
        role=role,
        must_change_password=must_change_password,
    )
    employee = Employee(
        id=new_id,
        employee_code=await next_code("EMP"),
        full_name=full_name,
        work_email=email,
        phone=normalized_phone,
        department_id=department_id,
        designation=clean(designation, 80),
        reporting_manager_id=reporting_manager_id,
        joining_date=joining_date,
        employment_type=employment_type,
        employment_status=employment_status,
        emergency_contact=emergency_contact,
    )
    try:
        await user.insert()
    except DuplicateKeyError:
        raise conflict("That email or phone number already has an account.")
    try:
        await employee.insert()
    except DuplicateKeyError:
        await user.delete()
        raise conflict("That email already has an employee profile.")
    return employee, user, generated


async def me_payload(user: User) -> dict:
    employee = await Employee.get(user.id)
    department = await Department.get(employee.department_id) if employee and employee.department_id else None
    company = await company_settings()
    return {
        "id": str(user.id),
        "email": user.email,
        "phone": user.phone,
        "role": str(user.role),
        "role_label": ROLE_LABELS[user.role],
        "must_change_password": user.must_change_password,
        "permissions": sorted(await permissions_for(user.role)),
        "employee": {
            "id": str(employee.id),
            "code": employee.employee_code,
            "name": employee.full_name,
            "photo_url": employee.photo_url,
            "designation": employee.designation,
            "department": department.name if department else None,
        } if employee else None,
        "company": {
            "name": company.company_name,
            "timezone": company.timezone,
            "currency": company.currency,
            "weekend_days": company.weekend_days,
        },
    }
