"""Exercise the delivery controller using two local images and a disposable loopback registry."""

import argparse
import hashlib
import json
import os
import re
import secrets
import socket
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

from release import Host, LABEL, REVISION, docker, now, read, write
from smoke import request, smoke

HERE = Path(__file__).resolve().parent
REGISTRY = "registry:2.8.3@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373"


def port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def multipart(base, path, cookie, fields, file_field, filename, mime, content):
    boundary = uuid.uuid4().hex
    body = bytearray()
    for name, value in fields.items():
        body.extend(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
    body.extend((f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\n'
                 f'Content-Type: {mime}\r\n\r\n').encode() + content + f"\r\n--{boundary}--\r\n".encode())
    req = urllib.request.Request(base + path, bytes(body),
                                 {"Content-Type": "multipart/form-data; boundary=" + boundary, "Cookie": cookie})
    with urllib.request.urlopen(req, timeout=20) as response:
        if response.status != 201:
            raise RuntimeError("synthetic upload failed")
        return json.load(response)


def seed(host):
    # This function runs only on the new, uniquely named drill container created below.
    output = docker("exec", host.container, "scangrader", "-init-teacher")
    password = re.search(r"Пароль:\s*(\S+)", output).group(1)
    def login(user, pwd):
        headers, _ = request(host.base, "/api/login", 200, {"login": user, "password": pwd})
        return next(s.partition(";")[0] for s in headers.get_all("Set-Cookie") if s.startswith("sg_session="))
    teacher = login("teacher", password)
    username = "sg" + secrets.token_hex(5)
    student_password = secrets.token_hex(18)
    email = username + "@example.org"
    request(host.base, "/api/register", 200, {"login": username, "email": email, "password": student_password,
            "full_name": "Учебный Студент", "group_number": "ТЕСТ-01", "requested_role": "student"})
    letter = docker("exec", host.container, "sh", "-ec", "cat /data/mail/*.eml")
    code = re.search(r"Код:\s*(\d{6})", letter).group(1)
    request(host.base, "/api/verify-email", 200, {"email": email, "code": code})
    student = login(username, student_password)
    _, body = request(host.base, "/api/subjects", 201, {"title": "Учебный предмет", "description": ""}, teacher)
    subject = json.loads(body)
    request(host.base, "/api/subjects/join", 200, {"code": subject["invite_code"]}, student)
    ref = b"$2+2=4$"
    pdf = (HERE.parent / "internal/ai/testdata/addition.pdf").read_bytes()
    assignment = multipart(host.base, f"/api/subjects/{subject['id']}/assignments", teacher,
                           {"title": "Сложение", "statement": "Найдите сумму.", "tasks": '[{"number":1,"max":1}]'},
                           "reference", "solutions.tex", "text/plain", ref)["id"]
    submission = multipart(host.base, f"/api/assignments/{assignment}/submissions", student, {},
                           "file", "solution.pdf", "application/pdf", pdf)["id"]
    path = f"/api/submissions/{submission}"
    for _ in range(100):
        _, body = request(host.base, path, 200, cookie=teacher)
        if json.loads(body)["submission"]["state"] == "manual":
            break
        time.sleep(0.1)
    else:
        raise RuntimeError("synthetic submission did not reach manual review")
    grades = [{"number": 1, "score": 1, "comment": "Верно."}]
    request(host.base, path + "/approve", 200, {"grades": grades}, teacher)
    return {"login": "teacher", "password": password, "subject": subject["id"], "assignment": assignment,
            "submission": submission, "grades": grades, "pdf_sha256": hashlib.sha256(pdf).hexdigest(),
            "reference_sha256": hashlib.sha256(ref).hexdigest()}


def publish_local(label, repo, role, folder):
    if sys.platform.startswith("linux"):
        # A local Linux runner shares its loopback registry with its Docker daemon.
        docker("push", label)
        refs = json.loads(docker("image", "inspect", label))[0]["RepoDigests"]
        return next(ref.split("@", 1)[1] for ref in refs if ref.startswith(repo + "@"))
    # Docker Desktop's engine and the Windows host have different loopback interfaces.
    # Send the original Linux OCI manifest and blobs from the host to its private registry.
    filename = folder / "transport.tar"
    docker("image", "save", "--platform", "linux/amd64", "-o", str(filename), label)
    endpoint = "http://" + repo.rsplit("/", 1)[0]
    api = endpoint + "/v2/scangrader"
    with tarfile.open(filename, "r:") as tar:
        def blob(digest):
            return tar.extractfile("blobs/" + digest.replace(":", "/"))
        manifest = json.load(tar.extractfile("index.json"))["manifests"][0]
        raw = blob(manifest["digest"]).read()
        contents = json.loads(raw)
        for descriptor in [contents["config"], *contents["layers"]]:
            digest = descriptor["digest"]
            try:
                with urllib.request.urlopen(urllib.request.Request(api + "/blobs/" + digest, method="HEAD")):
                    continue
            except urllib.error.HTTPError as error:
                if error.code != 404:
                    raise
            with urllib.request.urlopen(urllib.request.Request(api + "/blobs/uploads/", data=b"")) as started:
                target = urllib.parse.urljoin(endpoint, started.headers["Location"])
            if not target.startswith(endpoint + "/"):
                raise ValueError("registry redirect outside the local rehearsal")
            target += ("&" if "?" in target else "?") + urllib.parse.urlencode({"digest": digest})
            with blob(digest) as data:
                req = urllib.request.Request(target, method="PUT", data=data,
                                             headers={"Content-Length": str(descriptor["size"]),
                                                      "Content-Type": "application/octet-stream"})
                with urllib.request.urlopen(req, timeout=60):
                    pass
        url = api + "/manifests/" + role
        with urllib.request.urlopen(urllib.request.Request(url, method="PUT", data=raw,
                                    headers={"Content-Type": manifest["mediaType"]})):
            pass
        with urllib.request.urlopen(urllib.request.Request(url, headers={"Accept": manifest["mediaType"]})) as res:
            digest = "sha256:" + hashlib.sha256(res.read()).hexdigest()
            if digest != manifest["digest"] or digest != res.headers["Docker-Content-Digest"]:
                raise RuntimeError("local registry returned a different manifest")
    filename.unlink()
    return digest


def build_release(repo, role, base, path):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9./:@_-]+", base):
        raise ValueError("invalid local source image")
    info = json.loads(docker("image", "inspect", base))[0]
    # Local drill markers are deliberately independent of a public Git commit.
    revision = hashlib.sha1(("drill|" + role + "|" + info["Id"]).encode()).hexdigest()
    label = repo + ":" + role
    contents = f"FROM {base}\n"
    if role == "broken":
        contents += 'ENTRYPOINT ["/bin/false"]\n'
    (path / "Dockerfile").write_text(contents, encoding="ascii")
    docker("build", "--network", "none", "--pull=false", "--provenance=false",
           "--label", REVISION + "=" + revision, "-t", label, str(path))
    digest = publish_local(label, repo, role, path.parent)
    return repo + "@" + digest, revision, info["Id"]


def controller(config, *args, expect=0, original=None):
    env = os.environ.copy()
    if original is not None:
        env["SSH_ORIGINAL_COMMAND"] = original
    result = subprocess.run([sys.executable, "-B", str(HERE / "release.py"), "--config", str(config), *args],
                            stdout=subprocess.PIPE, env=env, check=False)
    if result.returncode != expect:
        raise RuntimeError(f"unexpected exit {result.returncode} for {args[0]}: {result.stdout.decode()}")
    return json.loads(result.stdout)


def run(old_image, new_image, out):
    identity = "scangrader-drill-" + uuid.uuid4().hex[:10]
    with tempfile.TemporaryDirectory(prefix=identity) as tmp:
        root = Path(tmp)
        config, backup, gate, env, canary = (root / x for x in ("host.json", "backup", "ready", "app.env", "canary.json"))
        backup.mkdir()
        env.write_text("SG_SECURE_COOKIE=0\nSG_MODEL_KEY=\nSG_OCR_KEY=\nSG_SMTP_HOST=\n", encoding="ascii")
        docker("run", "--rm", "-d", "--label", LABEL + "=" + identity, "--name", identity + "-registry",
               "--tmpfs", "/var/lib/registry", "-p", "127.0.0.1::5000", REGISTRY)
        repo = docker("port", identity + "-registry", "5000/tcp") + "/scangrader"
        if not re.fullmatch(r"127\.0\.0\.1:[0-9]+/scangrader", repo):
            raise RuntimeError("registry must be bound to loopback")
        cfg = {"name": identity, "repository": repo, "port": port(), "state_dir": str(root / "state"),
               "backup_dir": str(backup), "require_backup_mount": False, "ready_file": str(gate), "env_file": str(env)}
        write(config, cfg)
        host = Host(config)
        builds = root / "build"
        builds.mkdir()
        hosts = [host]
        try:
            old, new, bad = [build_release(repo, role, base, builds) for role, base in
                             (("previous", old_image), ("candidate", new_image), ("broken", new_image))]
            initial = controller(config, "receive", original=f"promote {old[0]} {old[1]} 1")
            fixture = seed(host)
            write(canary, fixture)
            cfg["canary_file"] = str(canary)
            write(config, cfg)
            smoke(host.base, canary)
            if controller(config, "stop")["traffic_ready"] or not controller(config, "start")["traffic_ready"]:
                raise AssertionError("operator stop/start gate")
            controller(config, "stop")
            write(host.pending, {"operation": "exercise-interrupted-operation"})
            if not controller(config, "recover")["traffic_ready"] or host.pending.exists():
                raise AssertionError("interrupted-operation recovery")
            saved = controller(config, "backup")
            upgraded = controller(config, "promote", *new[:2], "2")
            if upgraded["active"]["image"] != new[0]:
                raise AssertionError("wrong promoted digest")
            stale = controller(config, "promote", *old[:2], "1", expect=1)
            if stale["error"] != "stale delivery sequence" or not stale["traffic_ready"]:
                raise AssertionError("stale delivery was not rejected before cutover")
            failed = controller(config, "promote", *bad[:2], "3", expect=1)
            if failed.get("failed_stage") != "start-and-smoke" or failed["active"] != new[0] or not failed["traffic_ready"]:
                raise AssertionError("failed release did not recover the last known good image")
            smoke(host.base, canary)
            headers, _ = request(host.base, "/api/login", 200, {"login": fixture["login"], "password": fixture["password"]})
            session = next(s.partition(";")[0] for s in headers.get_all("Set-Cookie") if s.startswith("sg_session="))
            _, body = request(host.base, "/api/subjects", 201, {"title": "После снимка", "description": ""}, session)
            later_subject = json.loads(body)["id"]
            rolled = controller(config, "rollback", upgraded["rollback"], "--accept-rewind")
            if rolled["active"]["image"] != old[0] or rolled["active"]["volume"] == initial["active"]["volume"]:
                raise AssertionError("rollback used the wrong image or reused the old volume")
            headers, _ = request(host.base, "/api/login", 200, {"login": fixture["login"], "password": fixture["password"]})
            session = next(s.partition(";")[0] for s in headers.get_all("Set-Cookie") if s.startswith("sg_session="))
            _, body = request(host.base, "/api/subjects", 200, cookie=session)
            visible = {item["id"] for item in json.loads(body)}
            if later_subject in visible or fixture["subject"] not in visible:
                raise AssertionError("rollback did not restore the selected point in time")
            after_upgrade = read(backup / rolled["rollback"] / "manifest.json")["checks"]
            # A second independent host configuration knows only the offline copy; it has no previous volume.
            second = root / "recovery.json"
            write(second, {**cfg, "name": identity + "-recovery", "port": port(), "state_dir": str(root / "recovery"),
                           "ready_file": str(root / "recovery-ready")})
            recovered_host = Host(second)
            hosts.append(recovered_host)
            restored = controller(second, "restore", saved["snapshot"], "--accept-rewind")
            smoke(recovered_host.base, canary)
            if restored["active"]["image"] != old[0] or restored["active"]["volume"] == rolled["active"]["volume"]:
                raise AssertionError("restore did not use an independent fresh volume")
            copy_dir = backup / saved["snapshot"]
            with (copy_dir / "data.tar").open("ab") as handle:
                handle.write(b"drill-corruption")
            rejected = controller(second, "restore", saved["snapshot"], "--accept-rewind", expect=1)
            if not rejected["traffic_ready"] or "checksum mismatch" not in rejected["error"]:
                raise AssertionError("corrupt snapshot was not rejected before cutover")
            smoke(recovered_host.base, canary)
            report = {"at": now().isoformat(), "profile": "isolated local Docker; synthetic data; loopback registry",
                      "docker": docker("version", "--format", "{{.Server.Version}}"), "registry": REGISTRY,
                      "application_cpus": 2, "operator_stop_start_recover": "passed",
                      "application_memory_bytes": 4294967296, "external_ai_calls": 0,
                      "previous_base_image_id": old[2], "candidate_base_image_id": new[2],
                      "previous_manifest": old[0].split("@")[1], "candidate_manifest": new[0].split("@")[1],
                      "failed_manifest": bad[0].split("@")[1], "checks": saved["checks"],
                      "candidate_schema_version": after_upgrade["schema_version"],
                      "post_snapshot_subjects_excluded": 1,
                      "pdf_sha256": fixture["pdf_sha256"], "reference_sha256": fixture["reference_sha256"],
                      "archive_bytes": (copy_dir / "data.tar").stat().st_size - len(b"drill-corruption"),
                      "cold_start_seconds": initial["seconds"], "backup_cycle_seconds": saved["seconds"],
                      "upgrade_seconds": upgraded["seconds"], "stale_delivery_result": stale["status"],
                      "failed_deploy_exit": 1, "failed_deploy_stage": failed["failed_stage"],
                      "automatic_recovery_seconds_including_timeout": failed["seconds"],
                      "previous_digest_restored": True, "manual_rollback_seconds": rolled["seconds"],
                      "new_volume_restore_seconds": restored["seconds"],
                      "teacher_subject_reference_pdf_approved_grade_smoke": "passed",
                      "corrupted_backup_rejected_before_cutover": True}
            out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        finally:
            for h in hosts:
                h.stop()
                for volume in docker("volume", "ls", "-q", "--filter", "label=" + LABEL + "=" + h.name).splitlines():
                    if volume.startswith(h.name + "-data-"):
                        h.volume(volume)
                        docker("volume", "rm", volume)
            docker("stop", identity + "-registry")
            for role in ("previous", "candidate", "broken"):
                tag = repo + ":" + role
                if docker("image", "ls", "-q", tag):
                    docker("image", "rm", tag)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--previous", required=True, help="existing local Linux/amd64 Scan Grader image")
    p.add_argument("--candidate", required=True, help="existing local Linux/amd64 Scan Grader image")
    p.add_argument("--output", type=Path, required=True, help="sanitized JSON result; parent directory must exist")
    opts = p.parse_args()
    run(opts.previous, opts.candidate, opts.output)
