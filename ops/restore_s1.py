"""DATA-01. Back up the PERF-01 fixture and verify every submission on a new volume."""

import argparse
import base64
import concurrent.futures
import hashlib
import json
import re
import secrets
import sqlite3
import sys
import tarfile
import tempfile
import time
import uuid
from datetime import datetime
from pathlib import Path


def run(project, fixture_dir, image, output):
    sys.path.insert(0, str(project / "ops"))
    sys.path.insert(0, str(fixture_dir))
    from drill import REGISTRY, build_release, controller, port
    from perf_s1 import populate, request
    from release import Host, LABEL, docker, now, read, write

    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9./:@_-]+", image):
        raise ValueError("invalid local image reference")
    base = json.loads(docker("image", "inspect", image))[0]["Id"]
    name = "scangrader-s1-" + uuid.uuid4().hex[:10]
    hosts = []
    with tempfile.TemporaryDirectory(prefix=name) as temp:
        root = Path(temp)
        build = root / "build"
        build.mkdir()
        registry = name + "-registry"
        docker("run", "--rm", "-d", "--name", registry, "--tmpfs", "/var/lib/registry",
               "-p", "127.0.0.1::5000", REGISTRY)
        tag = None
        try:
            repository = docker("port", registry, "5000/tcp") + "/scangrader"
            if not re.fullmatch(r"127\.0\.0\.1:[0-9]+/scangrader", repository):
                raise ValueError("fixture registry must be on loopback")
            tag = repository + ":fixture"
            pinned, revision, _ = build_release(repository, "fixture", image, build)
            backup = root / "offline-backup"
            backup.mkdir()
            (root / "app.env").write_text("SG_OCR_KEY=\nSG_MODEL_KEY=\nSG_SMTP_HOST=\n", encoding="ascii")
            def instance(suffix):
                config = root / (suffix + ".json")
                write(config, {"name": name + "-" + suffix, "port": port(), "repository": repository,
                               "state_dir": str(root / (suffix + "-state")), "backup_dir": str(backup),
                               "require_backup_mount": False, "ready_file": str(root / (suffix + "-ready")),
                               "env_file": str(root / "app.env")})
                host = Host(config)
                hosts.append(host)
                return host, config
            source, source_config = instance("source")
            fresh, fresh_config = instance("restore")
            original = controller(source_config, "promote", pinned, revision, "1")["active"]
            controller(source_config, "stop")
            dataset = root / "fixture"
            dataset.mkdir()
            rows, tokens = populate(dataset, project)
            teacher_tokens = {uid: secrets.token_urlsafe(32) for uid in (1, 2)}
            reference = (project / "tests/s2/cases/S2-01.tex").read_bytes()
            with sqlite3.connect(dataset / "scangrader.db") as db:
                db.executemany("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)",
                               [(hashlib.sha256(token.encode()).digest(), uid, int(time.time()) + 86400)
                                for uid, token in teacher_tokens.items()])
                db.execute("INSERT INTO assignment_drafts(subject_id,teacher_id,title,statement,tasks,reference_name,"
                           "reference_data,problem,version) VALUES(1,1,?,?,?,?,?,?,?)",
                           ("Учебный черновик", "Вычисление", "[]", "reference.tex", reference,
                            "Укажите балл", "s1-test-version"))
            db.close()
            seed = root / "fixture.tar"
            def owner(member):
                member.uid = member.gid = 10001
                member.uname = member.gname = ""
                member.mode = 0o700 if member.isdir() else 0o600
                return member
            with tarfile.open(seed, "w", format=tarfile.GNU_FORMAT) as archive:
                archive.add(dataset, arcname=".", filter=owner)
            source.tar(pinned, original["volume"], "extract", seed)
            controller(source_config, "start")
            saved = controller(source_config, "backup")
            controller(source_config, "stop")
            manifest = read(backup / saved["snapshot"] / "manifest.json")
            if any(saved["checks"][key] != val for key, val in {"subjects": 2, "references": 10,
                    "files": 1001, "submissions": 1000, "approved": 500}.items()):
                raise AssertionError("S1 fixture counts")
            restore_age = (now() - datetime.fromisoformat(manifest["created"])).total_seconds()
            start = time.monotonic()
            restored = controller(fresh_config, "restore", saved["snapshot"], "--accept-rewind")
            if restored["active"]["volume"] == original["volume"]:
                raise AssertionError("restore reused source volume")
            pdf = (project / "tests/s2/cases/S2-01.pdf").read_bytes()
            expected = [{"number": 1, "score": 1, "comment": "Верно"}]
            def check(row):
                number, user, state = row
                path = f"/api/submissions/{number}"
                status, body = request(fresh.port, path, tokens[user])
                meta = json.loads(body)["submission"]
                if status != 200 or meta["state"] != state or (state == "approved" and meta["final"] != expected):
                    raise AssertionError("restored submission or final grade mismatch")
                status, content = request(fresh.port, path + "/pdf", tokens[user])
                if status != 200 or content != pdf:
                    raise AssertionError("restored PDF mismatch")
            with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(check, rows))
            for assignment in range(1, 11):
                teacher = 1 if assignment <= 5 else 2
                status, content = request(fresh.port, f"/api/assignments/{assignment}/reference", teacher_tokens[teacher])
                if status != 200 or content != reference:
                    raise AssertionError("restored reference mismatch")
            status, body = request(fresh.port, "/api/subjects/1/assignment-draft", teacher_tokens[1])
            draft = json.loads(body)["draft"]
            if status != 200 or draft["version"] != "s1-test-version" or base64.b64decode(draft["reference_data"]) != reference:
                raise AssertionError("restored assignment draft mismatch")
            result = {"at": now().isoformat(), "profile": "local Docker Linux/amd64, 2 vCPU / 4 GiB per app",
                      "base_image_id": base, "image_manifest": pinned.split("@")[1],
                      "docker": docker("version", "--format", "{{.Server.Version}}"), "checks": saved["checks"],
                      "archive_bytes": (backup / saved["snapshot"] / "data.tar").stat().st_size,
                      "backup_seconds": saved["seconds"], "backup_point_age_at_restore_seconds": round(restore_age, 3),
                      "restore_to_smoke_seconds": restored["seconds"],
                      "restore_through_all_http_reads_seconds": round(time.monotonic() - start, 3),
                      "http_submission_reads": len(rows), "http_pdf_reads": len(rows), "approved_results_matched": 500,
                      "reference_hashes_matched": 10, "pdf_sha256": hashlib.sha256(pdf).hexdigest(),
                      "assignment_drafts_matched": 1, "external_ai_calls": 0,
                      "source_stopped_during_restore": True, "off_host_storage_tested": False}
            output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        finally:
            for host in hosts:
                host.stop()
                for volume in docker("volume", "ls", "-q", "--filter", "label=" + LABEL + "=" + host.name).splitlines():
                    if volume.startswith(host.name + "-data-"):
                        host.volume(volume)
                        docker("volume", "rm", volume)
            docker("stop", registry)
            if tag and docker("image", "ls", "-q", tag):
                docker("image", "rm", tag)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--fixture-dir", type=Path, default=Path(__file__).resolve().parents[1] / "tests")
    parser.add_argument("--image", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    run(args.project.resolve(), args.fixture_dir.resolve(), args.image, args.output)
