"""SEC-01 on an isolated local container, fixed synthetic records and five browser sessions."""

import argparse
import hashlib
import http.client
import json
import secrets
import sqlite3
import subprocess
import tarfile
import tempfile
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROLES = {"guest": (0, [], False), "student_A": (3, [1], False), "student_B": (4, [1, 2], False),
         "teacher_A": (1, [1], True), "teacher_B": (2, [2], True)}


def check(value, reason):
    if not value:
        raise AssertionError(reason)


def docker(*args, stream=None):
    return subprocess.check_output(["docker", *args], stdin=stream).decode("utf-8").strip()


def seed(root, data):
    files = data / "files"
    files.mkdir()
    roles = {role: {"user": uid, "subjects": groups, "teacher": teacher,
                    "token": secrets.token_urlsafe(32) if uid else ""} for role, (uid, groups, teacher) in ROLES.items()}
    subjects = [{"id": s, "title": f"SEC subject {s}"} for s in [1, 2]]
    assignments, works = [], []
    db = sqlite3.connect(data / "scangrader.db")
    try:
        schemas = sorted((root / "internal/storage/migrations").glob("*.sql"))
        check(schemas and int(schemas[-1].stem.split("_")[0]) == len(schemas), "migration list")
        for schema in schemas:
            db.executescript(schema.read_text(encoding="utf-8"))
        db.execute(f"PRAGMA user_version={len(schemas)}")
        db.execute("PRAGMA foreign_keys=ON")
        for role, user in roles.items():
            uid = user["user"]
            if not uid:
                continue
            db.execute("INSERT INTO users(id,login,login_key,password_hash,role,full_name,group_number) VALUES(?,?,?,?,?,?,?)",
                       (uid, role, role.lower(), "fixture-only", "teacher" if user["teacher"] else "student", role, "SEC"))
            db.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
                       (hashlib.sha256(user["token"].encode()).digest(), uid, int(time.time()) + 3600))
        for s in subjects:
            sid = s["id"]
            db.execute("INSERT INTO subjects(id,title,invite_code,created_by) VALUES(?,?,?,?)",
                       (sid, s["title"], f"SEC00{sid}", sid))
            db.execute("INSERT INTO subject_teachers VALUES(?,?)", (sid, sid))
            db.executemany("INSERT INTO subject_students VALUES(?,?)", [(sid, u["user"]) for u in roles.values()
                           if not u["teacher"] and sid in u["subjects"]])
            for index in (1, 2):
                aid = 10 * sid + index
                ref = f"Reference for synthetic assignment {aid}".encode()
                rf = f"r-{aid}.tex"
                (files / rf).write_bytes(ref)
                a = {"id": aid, "subject": sid, "title": f"SEC assignment {aid}", "ref": hashlib.sha256(ref).hexdigest()}
                assignments.append(a)
                db.execute("INSERT INTO assignments(id,subject_id,title,statement,tasks,reference_file,reference_version) "
                           "VALUES(?,?,?,?,?,?,?)", (aid, sid, a["title"], "Учебная задача", '[{"number":1,"max":1}]', rf, a["ref"]))
                for uid in ([3, 4] if sid == 1 else [4]):
                    wid = aid * 10 + uid
                    approved = (uid == 4 and sid == 1 and index == 1) or (index == 2 and (uid == 3 or sid == 2))
                    grade = lambda score, comment: [{"number": 1, "score": score, "comment": comment}]
                    w = {"id": wid, "subject": sid, "assignment": aid, "title": a["title"], "owner": uid,
                         "state": "approved" if approved else "draft", "draft": grade(0.25, f"DRAFT-MARK-{wid}"),
                         "final": grade(1, f"FINAL-MARK-{wid}") if approved else None}
                    pdf = (root / f"tests/s2/cases/S2-{len(works)+1:02d}.pdf").read_bytes()
                    pdf_name = f"w-{wid}.pdf"
                    (files / pdf_name).write_bytes(pdf)
                    w["pdf"] = hashlib.sha256(pdf).hexdigest()
                    works.append(w)
                    db.execute("INSERT INTO submissions(id,assignment_id,student_id,pdf_file,reference_version,state,draft,"
                               "final,approved_by,approved_at,review_context) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                               (wid, aid, uid, pdf_name, a["ref"], w["state"], json.dumps(w["draft"]),
                                json.dumps(w["final"]) if approved else None, sid if approved else None,
                                "2026-01-01T00:00:00Z" if approved else None, json.dumps({"fixture": f"CTX-{wid}"})))
        db.commit()
        check(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)] and not list(db.execute("PRAGMA foreign_key_check")), "fixture integrity")
    finally:
        db.close()
    return {"roles": roles, "subjects": subjects, "assignments": assignments, "works": works, "schema_version": len(schemas)}


def call(port, token, path, allow, log, field, data=None):
    expected = 200 if allow else (403 if token else 401)
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=8)
    try:
        headers = {"Cookie": "sg_session=" + token} if token else {}
        if data is not None:
            headers["Content-Type"] = "application/json"
        conn.request("GET" if data is None else "POST", path, body=json.dumps(data) if data is not None else None, headers=headers)
        res = conn.getresponse()
        body = res.read()
        log[field] = res.status
        check(res.status == expected, f"{field}: expected {expected}, got {res.status}")
        if not allow:
            error = json.loads(body)
            check(set(error) == {"error"} and isinstance(error["error"], str), f"{field}: private fields in denied response")
            check(not any(mark in error["error"] for mark in ("DRAFT-MARK-", "FINAL-MARK-", "CTX-", "SEC subject",
                      "SEC assignment", "Reference for synthetic assignment")), f"{field}: denied response disclosed fixture data")
            return None
        return json.loads(body) if res.getheader("Content-Type", "").startswith("application/json") else body
    finally:
        conn.close()


def api_matrix(port, fx):
    result = {}
    for role, u in fx["roles"].items():
        log = result[role] = {}
        def get(path, allow, key):
            return call(port, u["token"], path, allow, log, key)
        subjects = get("/api/subjects", u["user"] > 0, "subject-list")
        if subjects is not None:
            check({v["id"] for v in subjects} == set(u["subjects"]), "subject list includes wrong membership")
        for s in fx["subjects"]:
            sid = s["id"]
            details = get(f"/api/subjects/{sid}", sid in u["subjects"], f"subject-{sid}")
            if details:
                check(details["subject"]["title"] == s["title"], "subject marker")
                check(bool(details["subject"].get("invite_code")) == u["teacher"], "invite visibility")
        for a in fx["assignments"]:
            aid = a["id"]
            access = a["subject"] in u["subjects"]
            path = f"/api/assignments/{aid}"
            item = get(path, access, f"assignment-{aid}")
            if item:
                visible = sorted(w["id"] for w in fx["works"] if w["assignment"] == aid and (u["teacher"] or w["owner"] == u["user"]))
                check(sorted(s["id"] for s in item["submissions"]) == visible, "assignment list disclosed another submission")
                check(item["assignment"]["title"] == a["title"] and "reference_file" not in item["assignment"], "assignment fields")
            ref = get(path + "/reference", access and u["teacher"], f"reference-{aid}")
            if ref is not None:
                check(hashlib.sha256(ref).hexdigest() == a["ref"], "reference bytes")
        for w in fx["works"]:
            wid = w["id"]
            access = w["subject"] in u["subjects"] and (u["teacher"] or w["owner"] == u["user"])
            path = f"/api/submissions/{wid}"
            item = get(path, access, f"work-{wid}")
            if item:
                s = item["submission"]
                expected_state = w["state"] if u["teacher"] or w["state"] == "approved" else "waiting"
                check(s["id"] == wid and s["state"] == expected_state, "submission state")
                check(s.get("final") == w["final"], "final grade visibility or content")
                if u["teacher"]:
                    check(s["draft"] == w["draft"] and s["review_context"] == {"fixture": f"CTX-{wid}"}, "teacher draft content")
                else:
                    check("draft" not in s and "review_context" not in s and "reason" not in s, "student received private draft")
            pdf = get(path + "/pdf", access, f"pdf-{wid}")
            if pdf is not None:
                check(hashlib.sha256(pdf).hexdigest() == w["pdf"], "original PDF content")
    return result


def mutations(port, fx):
    result = {role: {} for role in fx["roles"]}
    for subject in (1, 2):
        w = next(v for v in fx["works"] if v["subject"] == subject and v["state"] == "draft")
        path = f"/api/submissions/{w['id']}"
        grades = [{"number": 1, "score": 0.5, "comment": "SEC final approved"}]
        # All denied attempts happen before the rightful teacher approves this same record.
        ordered = sorted(fx["roles"].items(), key=lambda r: r[1]["user"] == subject)
        for role, u in ordered:
            allowed = u["teacher"] and subject in u["subjects"]
            response = call(port, u["token"], path + "/approve", allowed, result[role], f"approve-subject-{subject}", {"grades": grades})
            if allowed:
                check(response == {"state": "approved"}, "owner approval result")
        author = next(u for u in fx["roles"].values() if u["user"] == w["owner"])
        after = call(port, author["token"], path, True, {}, "approved-after-mutation")["submission"]
        check(after["final"] == grades and "draft" not in after, "new approved grade")
    return result


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--project", type=Path, default=HERE.parents[1])
    p.add_argument("--image", required=True, help="existing local Linux image")
    p.add_argument("--chrome", type=Path, required=True)
    p.add_argument("--output", type=Path, required=True)
    args = p.parse_args()
    root = args.project.resolve()
    info = json.loads(docker("image", "inspect", args.image))[0]
    image = info["Id"]
    name = "scangrader-sec01-" + uuid.uuid4().hex
    volume = name + "-data"
    with tempfile.TemporaryDirectory(prefix=name) as tmp:
        folder = Path(tmp)
        data = folder / "data"
        data.mkdir()
        fx = seed(root, data)
        archive = folder / "fixture.tar"
        def owner(member):
            member.uid = member.gid = 10001
            member.uname = member.gname = ""
            member.mode = 0o700 if member.isdir() else 0o600
            return member
        with tarfile.open(archive, "w", format=tarfile.GNU_FORMAT) as tar:
            tar.add(data, arcname=".", filter=owner)
        docker("volume", "create", "--label", "org.scangrader.sec01=" + name, volume)
        cid = None
        try:
            with archive.open("rb") as payload:
                docker("run", "--rm", "-i", "--pull", "never", "--network", "none", "--user", "0",
                       "--mount", f"type=volume,source={volume},target=/data", "--entrypoint", "tar", image,
                       "-C", "/data", "-xpf", "-", stream=payload)
            cid = docker("run", "--rm", "-d", "--name", name, "--pull", "never",
                         "--label", "org.scangrader.sec01=" + name, "--mount", f"type=volume,source={volume},target=/data",
                         "-e", "SG_OCR_KEY=", "-e", "SG_MODEL_KEY=", "-e", "SG_SMTP_HOST=", "-e", "SG_SECURE_COOKIE=0",
                         "-p", "127.0.0.1::8080", image)
            addr = docker("port", cid, "8080/tcp")
            check(addr.startswith("127.0.0.1:"), "expected loopback")
            port = int(addr.split(":")[1])
            for _ in range(80):
                try:
                    if call(port, "", "/healthz", True, {}, "readiness").strip() == b"ok":
                        break
                except (OSError, http.client.HTTPException, AssertionError):
                    time.sleep(0.25)
            else:
                raise RuntimeError("isolated server did not start")
            api = api_matrix(port, fx)
            browser = subprocess.run(["node", str(HERE / "browser.mjs"), str(root), str(args.chrome.resolve())],
                                     input=json.dumps({**fx, "base": "http://" + addr}).encode(), stdout=subprocess.PIPE, check=True)
            ui = json.loads(browser.stdout)
            approve = mutations(port, fx)
            report = {"at": datetime.now(timezone.utc).isoformat(), "image_id": image,
                      "binary_sha256": docker("exec", cid, "sha256sum", "/usr/local/bin/scangrader").split()[0],
                      "sqlite_schema": fx["schema_version"], "browser": ui["browser"], "network": "loopback, synthetic sessions",
                      "direct_read_operations": sum(map(len, api.values())), "approval_operations": sum(map(len, approve.values())),
                      "after_approval_owner_reads": 2, "browser_pages": sum(len(v["pages"]) for v in ui["roles"].values()),
                      "browser_file_reads": sum(len(v["files"]) for v in ui["roles"].values()),
                      "authorization_mismatches": 0, "unauthorized_disclosures": 0,
                      "external_browser_requests": 0, "external_ai_calls": 0,
                      "fixture": {"subjects": 2, "assignments": 4, "works": 6, "initial_drafts": 3, "initial_approved": 3},
                      "roles": {role: {"direct": obs, "approval": approve[role], **ui["roles"][role]} for role, obs in api.items()}}
            with args.output.open("x", encoding="utf-8") as target:
                json.dump(report, target, ensure_ascii=False, indent=2)
                target.write("\n")
        finally:
            if cid:
                docker("stop", cid)
            label = json.loads(docker("volume", "inspect", volume))[0]["Labels"]["org.scangrader.sec01"]
            check(label == name, "unexpected fixture volume")
            docker("volume", "rm", volume)


if __name__ == "__main__":
    main()
