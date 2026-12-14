import csv
import json
import sqlite3
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from backup_engine import write_backup


class BackupTest(unittest.TestCase):
    def test_unchanged_snapshot_reuses_json_and_preserves_csv(self):
        rows = [{"id": 42, "airline": "測試", "route_geojson": None}]
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            original = write_backup(rows, directory)
            csv_path = directory / "flight_log_latest.csv"
            before = csv_path.read_bytes()

            same_data = [{"route_geojson": None, "airline": "測試", "id": 42}]
            self.assertEqual(write_backup(same_data, directory), original)
            self.assertEqual(list(directory.glob("*.json")), [original])
            self.assertEqual(csv_path.read_bytes(), before)

            csv_path.unlink()
            self.assertEqual(write_backup(rows, directory), original)
            self.assertEqual(csv_path.read_bytes(), before)

    def test_changed_snapshot_retains_prior_restore_point(self):
        with TemporaryDirectory() as folder:
            directory = Path(folder)
            field_values = {
                "id": 1, "flight_date": "2026-10-01", "arrival_date": None,
                "route_geojson": {"type": "LineString", "coordinates": [[121, 25, 0], [140, 35, 9000]]},
            }
            first = write_backup([field_values], directory)
            latest_rows = [{**field_values, "arrival_date": "2026-10-02"}, {"id": 2, "flight_date": None, "arrival_date": None, "route_geojson": None}]
            second = write_backup(latest_rows, directory)
            self.assertNotEqual(first, second)
            self.assertEqual(json.loads(first.read_bytes()), [field_values])

            # Restore the JSON snapshot into a disposable store and read it back.
            with sqlite3.connect(":memory:") as restored:
                restored.execute("CREATE TABLE flights (id INTEGER PRIMARY KEY, record TEXT NOT NULL)")
                records = json.loads(second.read_bytes())
                restored.executemany("INSERT INTO flights VALUES (?, ?)", [(row["id"], json.dumps(row)) for row in records])
                actual = [json.loads(value) for (value,) in restored.execute("SELECT record FROM flights ORDER BY id")]
                self.assertEqual(actual, latest_rows)

            with (directory / "flight_log_latest.csv").open(encoding="utf-8-sig", newline="") as handle:
                self.assertEqual([row["id"] for row in csv.DictReader(handle)], ["1", "2"])
