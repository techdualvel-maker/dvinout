# Attendance: rules and recovery

## What the system does and does not do

Working hours are flexible. The app records what actually happened and never imposes a schedule:

- No fixed login or logout time, no minimum or maximum working time, no limit on the number or length of breaks.
- Nobody is marked late, absent or non-compliant because of when they clocked in or out.
- No salary deductions, payroll or disciplinary actions are derived from attendance.

What the system does enforce keeps the record valid:

| Rule | How it is enforced |
|---|---|
| One open session per employee | A unique partial index in MongoDB (`one_open_session_per_employee`). A second clock-in fails even if two requests arrive together. |
| One open break per session | A unique partial index (`one_open_break_per_session`). |
| Valid transitions only (Off Duty → Working → On Break → Working → Off Duty) | Each open session holds the live `state` and a `version`. Every transition is a single conditional update on both, so a double click, two tabs or two devices cannot produce overlapping breaks or a clock-out in the middle of a break. |
| Server time only | Every timestamp is taken by the server, stored in UTC and shown in the company timezone (Settings → Company). |

### Calculations

- Total session = clock-out − clock-in
- Total break = sum of completed breaks (plus the running break while it is open)
- Net working = total session − total break

Open sessions are computed live. The web app counts forward from the server's timestamps, corrected by the server clock, so every tab and device shows the same numbers.

## Recovery workflows

### The browser was closed, crashed, or the computer restarted

Nothing happens to the attendance record: **closing a tab never clocks anyone out**. The state lives on the server. Open the app again and the clock shows the running session or break with the correct elapsed time.

### The sign-in expired

Access tokens last 15 minutes and are renewed silently with the refresh cookie (14 days). If that also expired, sign in again; the session and any running break are exactly as they were. No clock event is lost or duplicated.

### Two tabs or devices pressed buttons at the same time

The second action is refused with a message ("Your attendance changed in another tab or device") and the page shows the real state. Press the button again if the action is still needed.

### The employee forgot to clock out

1. Sessions left open longer than the review threshold (default 16 hours, Settings → Company) are **flagged**, not closed. The employee and everyone with *attendance.correct* get a notification. Flagging never ends the session, so someone genuinely working long hours is not affected.
2. The employee sees a warning on their clock and can press **I forgot to clock out**, optionally saying when they actually left.
   - The original clock-in is kept unchanged.
   - No clock-out time is invented: the session becomes *Missing clock-out* and waits for a manager.
   - The employee can clock in again straight away.
3. A manager opens **Attendance → Needs review**, enters the real clock-out time (the employee's suggestion is pre-filled) and a reason.
4. The session is recalculated and marked *Corrected*. The before and after values, the reason, the editor and the time go to the audit log, and the employee is notified.

### The employee forgot to end a break

The break is flagged after the break threshold (default 4 hours). The employee can still end it normally; if they report a missed clock-out while on a break, the break becomes *unresolved* (no end time is invented) and the manager supplies the end time when resolving the session.

### Clocking out while on a break

The app asks the employee to end the break first. The clock offers **End break and clock out**, which records both at the current time. A manager can correct either time afterwards if needed.

### A manager needs to correct a record

Anyone with *attendance.correct* (HR Manager, Admin, Super Admin by default) can open any session and change the clock-in, clock-out and break times, or add a missing break. A reason is required. Records are never deleted, only corrected, and every correction is in the session's history and the audit log.
