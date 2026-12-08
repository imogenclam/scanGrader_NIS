"""Readiness and optional authenticated synthetic canary. Prints no response data."""

import argparse
import hashlib
import json
import time
import urllib.error
import urllib.request
from pathlib import Path


def request(base, path, expected, data=None, cookie=None):
    headers = {"Accept": "*/*"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    if cookie:
        headers["Cookie"] = cookie
    req = urllib.request.Request(base + path, json.dumps(data).encode() if data is not None else None, headers)
    try:
        response = urllib.request.urlopen(req, timeout=5)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        if response.status != expected:
            raise RuntimeError(f"smoke {path}: HTTP {response.status}, expected {expected}")
        return response.headers, response.read()


def smoke(base, canary=None):
    deadline = time.monotonic() + 30
    while True:
        try:
            _, body = request(base, "/healthz", 200)
            if body.strip() != b"ok":
                raise RuntimeError("readiness body")
            break
        except (OSError, RuntimeError):
            if time.monotonic() >= deadline:
                raise RuntimeError("readiness failed within 30 seconds") from None
            time.sleep(0.5)
    headers, body = request(base, "/", 200)
    if "text/html" not in headers.get("Content-Type", "") or b"<html" not in body.lower():
        raise RuntimeError("web entry point")
    request(base, "/api/me", 401)
    request(base, "/api/subjects", 401)
    if canary is None:
        return
    c = json.loads(Path(canary).read_text(encoding="utf-8"))
    headers, _ = request(base, "/api/login", 200, {"login": c["login"], "password": c["password"]})
    cookie = next((s.partition(";")[0] for s in headers.get_all("Set-Cookie", []) if s.startswith("sg_session=")), "")
    if not cookie:
        raise RuntimeError("canary session")
    # The requests go directly to the VM loopback, also when Secure cookies are enabled for browsers.
    def get(path):
        return request(base, path, 200, cookie=cookie)[1]

    if json.loads(get("/api/me")).get("role") != "teacher":
        raise RuntimeError("canary role")
    subject = json.loads(get(f"/api/subjects/{int(c['subject'])}"))["subject"]
    sub = f"/api/submissions/{int(c['submission'])}"
    work = json.loads(get(sub))["submission"]
    if subject["id"] != c["subject"] or work["state"] != "approved" or work["final"] != c["grades"]:
        raise RuntimeError("canary subject or approved grade")
    for path, expected in [(sub + "/pdf", c["pdf_sha256"]),
                           (f"/api/assignments/{int(c['assignment'])}/reference", c["reference_sha256"])]:
        if hashlib.sha256(get(path)).hexdigest() != expected:
            raise RuntimeError("canary file checksum")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", help="http://127.0.0.1:PORT")
    parser.add_argument("--canary", type=Path)
    args = parser.parse_args()
    smoke(args.base, args.canary)
    print("smoke=passed")
