"""Прогон поставляемых миграций SQLite и измерение действительно исполненных операторов."""
from pathlib import Path
import argparse
import json
import sqlite3


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    db = sqlite3.connect(":memory:")
    rows = {}
    for file in sorted(Path("internal/storage/migrations").glob("*.sql")):
        lines = []
        query = ""
        start = None
        for number, line in enumerate(file.read_text(encoding="utf-8").splitlines(), 1):
            if not line.strip() or line.lstrip().startswith("--"):
                continue
            if start is None:
                start = number
            query += line + "\n"
            if sqlite3.complete_statement(query):
                db.execute(query)
                lines.append(start)
                query = ""
                start = None
        if query.strip() or not lines:
            raise ValueError(f"Неполный SQL или пустая миграция в {file}")
        if file.name == "001_classroom.sql":
            db.execute("INSERT INTO users(login,login_key,password_hash,role,full_name) VALUES(?,?,?,?,?)",
                       ("synthetic", "synthetic", "unused", "student", "Учебный пример"))
        rows[file.as_posix()] = dict(Lines=lines, Covered=lines)
    assert db.execute("SELECT email,role FROM users WHERE login_key='synthetic'").fetchone() == ("", "student")
    assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    assert db.execute("PRAGMA foreign_key_check").fetchall() == []
    db.close()
    args.output.write_text(json.dumps(rows, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
