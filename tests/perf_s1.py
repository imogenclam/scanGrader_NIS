"""PERF-01. Exercise authenticated reads against a new, synthetic Scan Grader database."""
import argparse
import csv
from concurrent.futures import ThreadPoolExecutor
import hashlib
import http.client
import json
import math
import os
from pathlib import Path
import platform
import secrets
import socket
import sqlite3
import subprocess
import tempfile
import time
from datetime import datetime, timezone


def populate(data, root):
    files = data / "files"
    files.mkdir()
    ref = (root / "tests/s2/cases/S2-01.tex").read_bytes()
    (files / "sample.tex").write_bytes(ref)
    pdf = (root / "tests/s2/cases/S2-01.pdf").read_bytes()
    reference = hashlib.sha256(ref).hexdigest()
    tokens, rows = {}, []
    db = sqlite3.connect(data / "scangrader.db")
    try:
        migrations = sorted((root / "internal/storage/migrations").glob("*.sql"))
        assert migrations and int(migrations[-1].name[:3]) == len(migrations)
        for migration in migrations:
            db.executescript(migration.read_text(encoding="utf-8"))
        db.execute(f"PRAGMA user_version={len(migrations)}")
        db.execute("PRAGMA foreign_keys=ON")
        for uid in range(1, 103):
            teacher = uid < 3
            name = f"s1-{uid}"
            db.execute("INSERT INTO users(id,login,login_key,password_hash,role,full_name,group_number) VALUES (?,?,?,?,?,?,?)",
                       (uid, name, name, "offline-fixture", "teacher" if teacher else "student", name, "S1"))
            if not teacher:
                tokens[uid] = secrets.token_urlsafe(32)
                db.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
                           (hashlib.sha256(tokens[uid].encode()).digest(), uid, int(time.time()) + 86400))
        for sid in (1, 2):
            db.execute("INSERT INTO subjects(id,title,invite_code,created_by) VALUES(?,?,?,?)",
                       (sid, f"S1-{sid}", f"S1AB4{sid}", sid))
            db.execute("INSERT INTO subject_teachers VALUES(?,?)", (sid, sid))
            db.executemany("INSERT INTO subject_students VALUES(?,?)", [(sid, uid) for uid in tokens])
        final = '[{"number":1,"score":1,"comment":"Верно"}]'
        for assignment in range(1, 11):
            owner = 1 if assignment <= 5 else 2
            db.execute("INSERT INTO assignments(id,subject_id,title,statement,tasks,reference_file,reference_version) VALUES(?,?,?,?,?,?,?)",
                       (assignment, owner, f"Задание {assignment}", "Учебная задача", '[{"number":1,"max":1}]', "sample.tex", reference))
            for uid in tokens:
                ident = len(rows) + 1
                approved = (assignment + uid) % 2 == 0
                name = f"work-{ident}.pdf"
                (files / name).write_bytes(pdf)
                db.execute("INSERT INTO submissions(id,assignment_id,student_id,pdf_file,reference_version,state,final,approved_by,approved_at) VALUES(?,?,?,?,?,?,?,?,?)",
                           (ident, assignment, uid, name, reference, "approved" if approved else "manual",
                            final if approved else None, owner if approved else None, "2026-01-01T00:00:00Z" if approved else None))
                rows.append((ident, uid, "approved" if approved else "waiting"))
        db.commit()
        assert db.execute("PRAGMA integrity_check").fetchone()[0] == "ok" and not db.execute("PRAGMA foreign_key_check").fetchall()
    finally:
        db.close()
    return rows, tokens


def request(port, path, token=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=4)
    try:
        headers = {"Cookie": "sg_session=" + token} if token else {}
        conn.request("GET", path, headers=headers)
        res = conn.getresponse()
        return res.status, res.read()
    finally:
        conn.close()


def sample(i, origin, rows, tokens, port):
    ident, uid, wanted = rows[i % len(rows)]
    begin = time.perf_counter()
    try:
        status, body = request(port, f"/api/submissions/{ident}", tokens[uid])
        item = json.loads(body).get("submission", {})
        ok = status == 200 and item.get("id") == ident and item.get("state") == wanted and "draft" not in item
    except (OSError, ValueError, http.client.HTTPException):
        status, ok = 0, False
    return (round(begin - origin, 4), wanted, status, round(1000 * (time.perf_counter() - begin), 3), ok)


def phase(seconds, rows, tokens, port):
    origin = time.perf_counter()
    with ThreadPoolExecutor(max_workers=16) as pool:
        pending = []
        for i in range(seconds * 10):
            time.sleep(max(0, origin + i / 10 - time.perf_counter()))
            pending.append(pool.submit(sample, i, origin, rows, tokens, port))
        return [p.result() for p in pending]


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, encoding="utf-8", timeout=55).strip()


def main():
    parser = argparse.ArgumentParser()
    process = parser.add_mutually_exclusive_group(required=True)
    process.add_argument("--binary", type=Path)
    process.add_argument("--image", help="Локальный образ приложения, уже загруженный в Docker")
    parser.add_argument("--project", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    if any((args.out / n).exists() for n in ("requests.csv", "summary.json")):
        parser.error("Выберите свободный каталог результатов")
    with tempfile.TemporaryDirectory(prefix="scangrader-s1-") as tmp:
        data = Path(tmp) / "data"
        data.mkdir()
        rows, tokens = populate(data, args.project)
        # Only the disposable SQLite file and its journal directory require writes by the container UID.
        if args.image and os.name == "posix":
            data.chmod(0o777)
            (data / "scangrader.db").chmod(0o666)
        # Alternation is fixed even across assignment boundaries.
        groups = {s: [r for r in rows if r[2] == s] for s in ("waiting", "approved")}
        assert len(groups["waiting"]) == len(groups["approved"]) == 500
        rows = [entry for pair in zip(groups["waiting"], groups["approved"]) for entry in pair]
        name = "sg-s1-" + secrets.token_hex(5)
        child = None
        container = None
        if args.image:
            image_id = docker("image", "inspect", "--format", "{{.Id}}", args.image)
            container = docker("run", "--pull=never", "-d", "--name", name, "--cpus=2", "--memory=4g", "-p", "127.0.0.1::8080",
                               "--mount", f"type=bind,source={data},target=/data", args.image)
        else:
            binary = args.binary.resolve(strict=True)
            image_id = hashlib.sha256(binary.read_bytes()).hexdigest()
        try:
            if container:
                port = int(docker("port", name, "8080/tcp").rsplit(":", 1)[-1])
            else:
                with socket.socket() as probe:
                    probe.bind(("127.0.0.1", 0))
                    port = probe.getsockname()[1]
                env = {k: v for k, v in os.environ.items() if not k.startswith("SG_")}
                child = subprocess.Popen([str(binary), "-data", str(data), "-addr", f"127.0.0.1:{port}"], env=env,
                                         cwd=data, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            for i in range(100):
                try:
                    if request(port, "/healthz")[0] == 200:
                        break
                except OSError:
                    pass
                time.sleep(0.2)
            else:
                raise RuntimeError("Сервис не прошёл проверку готовности")
            warmup = phase(120, rows, tokens, port)
            results = phase(300, rows, tokens, port)
        finally:
            if container:
                docker("rm", "-f", name)
            if child:
                child.terminate()
                child.wait(timeout=20)
    with (args.out / "requests.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(("elapsed_s", "state", "http", "ms", "valid_response"))
        writer.writerows(results)
    summary = {"date_utc": datetime.now(timezone.utc).isoformat(), "source": image_id,
               "environment": "Docker, 2 vCPU / 4 GiB" if args.image else platform.platform() + ", native process without resource quotas",
               "timer": {"name": "perf_counter", "resolution_s": time.get_clock_info("perf_counter").resolution},
               "profile": {"teachers": 2, "students": 100, "assignments": 10, "submissions": 1000,
                           "warmup_s": 120, "sample_s": 300, "rps": 10, "warmup_errors": sum(not r[4] for r in warmup)}}
    for state in ("waiting", "approved"):
        group = [r for r in results if r[1] == state]
        # Failures are slower than the configured budget, even when they fail immediately.
        latencies = sorted(r[3] if r[4] else max(501, r[3]) for r in group)
        summary[state] = {"n": len(group), "p95_ms": latencies[math.ceil(len(group) * .95) - 1], "errors": sum(not r[4] for r in group)}
    summary["within_threshold"] = all(summary[s]["n"] == 1500 and summary[s]["p95_ms"] <= 500 for s in ("waiting", "approved"))
    text = json.dumps(summary, indent=2, ensure_ascii=False) + "\n"
    (args.out / "summary.json").write_text(text, encoding="utf-8")
    print(text)
    return 0 if summary["within_threshold"] and not summary["profile"]["warmup_errors"] and all(r[4] for r in results) else 1


if __name__ == "__main__":
    raise SystemExit(main())
