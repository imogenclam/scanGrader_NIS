"""Validate a stopped Scan Grader volume. The archive and all temporary data stay private."""

import hashlib
import json
import shutil
import sqlite3
import tarfile
import tempfile
from pathlib import Path, PurePosixPath


def sha256(stream):
    return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_archive(path):
    with tempfile.TemporaryDirectory(dir=path.parent) as tmp, tarfile.open(path, "r:") as archive:
        hashes = {}
        names = set()
        for item in archive:
            name = PurePosixPath(item.name)
            if name.is_absolute() or ".." in name.parts or name in names:
                raise ValueError("unsafe or duplicate archive path")
            names.add(name)
            if item.isdir():
                continue
            if not item.isfile():
                raise ValueError("unsupported archive entry")
            with archive.extractfile(item) as stream:
                # Keep a private disposable copy including a possible SQLite WAL/journal.
                if str(name) in ("scangrader.db", "scangrader.db-wal", "scangrader.db-shm", "scangrader.db-journal"):
                    with (Path(tmp) / str(name)).open("wb") as target:
                        shutil.copyfileobj(stream, target)
                elif name.parent == PurePosixPath("files"):
                    hashes[name.name] = sha256(stream)
        db_path = Path(tmp) / "scangrader.db"
        if not db_path.is_file():
            raise ValueError("SQLite database missing from backup")
        db = sqlite3.connect(db_path)
        try:
            if db.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed")
            if db.execute("PRAGMA foreign_key_check").fetchone() is not None:
                raise ValueError("SQLite foreign key check failed")
            refs = db.execute("SELECT reference_file, reference_version FROM assignments").fetchall()
            for filename, version in refs:
                if hashes.get(filename) != version:
                    raise ValueError("reference missing or SHA-256 mismatch")
            works = db.execute("SELECT id, pdf_file, state, final FROM submissions ORDER BY id").fetchall()
            approved = 0
            evidence = hashlib.sha256()
            for number, file, state, final in works:
                if file not in hashes:
                    raise ValueError("referenced PDF missing from backup")
                if state == "approved":
                    if not isinstance(json.loads(final), list):
                        raise ValueError("approved result is invalid")
                    approved += 1
                evidence.update(json.dumps([number, hashes[file], state, final], separators=(",", ":")).encode() + b"\n")
            return {"sqlite_integrity": "ok", "foreign_keys": "ok",
                    "schema_version": db.execute("PRAGMA user_version").fetchone()[0],
                    "subjects": db.execute("SELECT count(*) FROM subjects").fetchone()[0], "references": len(refs),
                    "submissions": len(works), "approved": approved, "files": len(hashes),
                    "submissions_sha256": evidence.hexdigest()}
        finally:
            db.close()
