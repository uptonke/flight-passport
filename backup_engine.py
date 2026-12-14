"""Read-only backup from Travel DB. Output is intentionally public."""
import json
import csv
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from io import StringIO
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
import requests

URL = "https://fzhwircbxlawfhjxeupa.supabase.co"
PUBLIC_KEY = "sb_publishable_IaJxwCHvTqPTHvzBhApEgg_F4lMlK70"
TABLE = "flights"


def snapshot_digest(rows):
    canonical = json.dumps(rows, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return sha256(canonical.encode("utf-8")).digest()


def write_atomic(path, contents):
    temporary = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as handle:
            temporary = Path(handle.name)
            handle.write(contents)
        temporary.replace(path)
    finally:
        if temporary:
            temporary.unlink(missing_ok=True)


def write_backup(data, directory):
    directory.mkdir(exist_ok=True)
    latest = max(directory.glob("flight_log_*.json"), default=None)
    digest = snapshot_digest(data)
    previous = None
    if latest:
        try:
            previous = json.loads(latest.read_bytes())
        except (OSError, ValueError):
            print("Latest snapshot could not be read. Writing a fresh snapshot.")

    unchanged = previous is not None and digest == snapshot_digest(previous)
    csv_rows = previous if unchanged else data
    text = StringIO(newline="")
    writer = csv.DictWriter(text, fieldnames=list(csv_rows[0]))
    writer.writeheader()
    writer.writerows(csv_rows)
    csv_contents = text.getvalue().encode("utf-8-sig")
    csv_path = directory / "flight_log_latest.csv"
    if not csv_path.exists() or csv_path.read_bytes() != csv_contents:
        write_atomic(csv_path, csv_contents)

    if unchanged:
        print(f"Verified {len(data)} unchanged records. Reusing {latest.name}.")
        return latest

    now = datetime.now(timezone.utc)
    path = directory / f"flight_log_{now:%Y%m%d_%H%M%S}.json"
    while path.exists():
        now += timedelta(seconds=1)
        path = directory / f"flight_log_{now:%Y%m%d_%H%M%S}.json"
    contents = json.dumps(data, ensure_ascii=False, indent=4).encode("utf-8")
    write_atomic(path, contents)
    print(f"Verified {len(data)} records")
    return path


def backup():
    email = os.environ["TRAVEL_BACKUP_EMAIL"]
    password = os.environ["TRAVEL_BACKUP_PASSWORD"]
    if not email or not password:
        raise RuntimeError("Backup credentials missing")
    response = requests.post(
        URL + "/auth/v1/token?grant_type=password",
        headers={"apikey": PUBLIC_KEY},
        json={"email": email, "password": password},
        timeout=30,
    )
    response.raise_for_status()
    token = response.json()["access_token"]
    headers = {"apikey": PUBLIC_KEY, "Authorization": "Bearer " + token,
               "Prefer": "count=exact"}
    data = []
    expected = None
    while True:
        response = requests.get(
            URL + "/rest/v1/" + TABLE,
            headers=headers,
            params={"select": "*", "order": "id.asc", "limit": 500, "offset": len(data)},
            timeout=60,
        )
        response.raise_for_status()
        page = response.json()
        total = int(response.headers["Content-Range"].split("/")[-1])
        if expected is None:
            expected = total
        if total != expected or not isinstance(page, list):
            raise RuntimeError("Dataset changed or invalid response")
        if not page:
            break
        data.extend(page)
        if len(data) >= expected:
            break
    if not data or len(data) != expected or len({row["id"] for row in data}) != expected:
        raise RuntimeError("Refusing empty or incomplete backup")
    write_backup(data, Path("backups"))

if __name__ == "__main__":
    backup()
