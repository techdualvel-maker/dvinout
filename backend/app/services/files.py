import secrets
from pathlib import Path

from fastapi import UploadFile

from app.core.config import get_settings
from app.core.errors import bad_request

IMAGE_TYPES = {"image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp"}
# Office documents, PDFs, images, text and archives; nothing that a browser would execute.
ATTACHMENT_EXTENSIONS = {
    ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".txt", ".csv", ".md",
    ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".odt", ".ods", ".zip",
}


def upload_root() -> Path:
    root = Path(get_settings().upload_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)
    return root


async def read_limited(file: UploadFile, max_bytes: int) -> bytes:
    data = await file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise bad_request(f"The file is larger than {max_bytes // (1024 * 1024)} MB.")
    if not data:
        raise bad_request("The file is empty.")
    return data


def _looks_like_image(data: bytes, content_type: str) -> bool:
    if content_type == "image/png":
        return data.startswith(b"\x89PNG")
    if content_type == "image/jpeg":
        return data.startswith(b"\xff\xd8")
    if content_type == "image/webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


async def save_photo(file: UploadFile) -> str:
    content_type = (file.content_type or "").lower()
    if content_type not in IMAGE_TYPES:
        raise bad_request("Upload a PNG, JPEG or WebP image.")
    data = await read_limited(file, 2 * 1024 * 1024)
    if not _looks_like_image(data, content_type):
        raise bad_request("That file is not a valid image.")
    folder = upload_root() / "photos"
    folder.mkdir(exist_ok=True)
    name = secrets.token_hex(16) + IMAGE_TYPES[content_type]
    (folder / name).write_bytes(data)
    return f"/api/files/photos/{name}"


async def save_attachment(file: UploadFile) -> tuple[str, str, int]:
    filename = Path(file.filename or "file").name[:150]
    extension = Path(filename).suffix.lower()
    if extension not in ATTACHMENT_EXTENSIONS:
        raise bad_request("That file type is not allowed. Upload a document, spreadsheet, PDF, image or zip.")
    data = await read_limited(file, get_settings().max_upload_mb * 1024 * 1024)
    folder = upload_root() / "attachments"
    folder.mkdir(exist_ok=True)
    stored = secrets.token_hex(16) + extension
    (folder / stored).write_bytes(data)
    return filename, stored, len(data)


def attachment_path(stored_name: str) -> Path:
    path = (upload_root() / "attachments" / Path(stored_name).name).resolve()
    if not path.is_file():
        raise bad_request("That file is no longer available.")
    return path
