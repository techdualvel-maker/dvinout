"""Outgoing email over SMTP (Gmail, Zoho, Brevo, SES ...), using only the standard library."""

import asyncio
import logging
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr

from app.core.config import Settings, get_settings

log = logging.getLogger("dualvel.mail")

# In tests nothing is sent: messages collect here so a test can read the code it was sent.
outbox: list[EmailMessage] = []


class EmailError(Exception):
    pass


def _deliver(message: EmailMessage, s: Settings) -> None:
    context = ssl.create_default_context()
    if s.smtp_port == 465:
        smtp = smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, context=context, timeout=20)
    else:
        smtp = smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=20)
    with smtp:
        if s.smtp_port != 465:
            smtp.starttls(context=context)
        if s.smtp_username:
            smtp.login(s.smtp_username, s.smtp_password or "")
        smtp.send_message(message)


async def send_email(to: str, subject: str, text: str, html: str | None = None) -> None:
    s = get_settings()
    message = EmailMessage()
    message["From"] = formataddr((s.app_name, s.mail_from or s.smtp_username or "no-reply@localhost"))
    message["To"] = to
    message["Subject"] = subject
    message.set_content(text)
    if html:
        message.add_alternative(html, subtype="html")

    if s.environment == "test":
        outbox.append(message)
        return
    if not s.email_enabled:
        # Development without SMTP settings: show the email in the API console instead.
        log.warning("SMTP_HOST is not set, so this email was not sent.\nTo: %s\nSubject: %s\n\n%s", to, subject, text)
        return
    try:
        await asyncio.to_thread(_deliver, message, s)
    except (smtplib.SMTPException, OSError) as exc:
        log.error("Sending email to %s failed: %s", to, exc)
        raise EmailError(str(exc)) from exc
