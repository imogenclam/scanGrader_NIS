"""Deploy a digest or restore a stopped-volume backup on one dedicated Docker host."""

import argparse
import contextlib
import datetime as dt
import json
import os
import re
import shlex
import subprocess
import sys
import tarfile
import tempfile
import time
import uuid
from pathlib import Path, PurePosixPath

from smoke import smoke
from snapshot import sha256, verify_archive

LABEL = "org.scangrader.instance"
REVISION = "org.opencontainers.image.revision"
SNAPSHOT = r"[0-9]{8}T[0-9]{6}Z-[0-9a-f]{12}"


def now():
    return dt.datetime.now(dt.timezone.utc)


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, value):
    tmp = path.with_name(path.name + ".new")
    with tmp.open("w", encoding="utf-8") as output:
        json.dump(value, output, sort_keys=True)
        output.flush()
        os.fsync(output.fileno())
    tmp.replace(path)


def docker(*args, stdin=None, stdout=None):
    result = subprocess.run(["docker", *args], stdin=stdin, stdout=subprocess.PIPE if stdout is None else stdout,
                            stderr=subprocess.PIPE, check=False)
    if result.returncode:
        # Docker errors can contain environment values and private filesystem paths.
        raise RuntimeError(f"docker {args[0]} failed (exit {result.returncode})")
    return result.stdout.decode().strip() if stdout is None else None


def archive_entries(stream):
    entries = {}
    with tarfile.open(fileobj=stream, mode="r|") as archive:
        for item in archive:
            path = PurePosixPath(item.name)
            if path.is_absolute() or ".." in path.parts or path in entries:
                raise ValueError("invalid or duplicate restored path")
            properties = (item.mode, item.uid, item.gid)
            if item.isdir():
                entries[path] = ("dir", *properties)
            elif item.isfile():
                with archive.extractfile(item) as payload:
                    entries[path] = ("file", *properties, item.size, item.mtime, sha256(payload))
            else:
                raise ValueError("unsupported restored entry")
    return entries


class ReleaseFailure(RuntimeError):
    def __init__(self, message, stage, cause):
        super().__init__(message)
        self.stage = stage
        self.cause_type = type(cause).__name__


@contextlib.contextmanager
def lock(path):
    with path.open("a+b") as handle:
        if os.name == "nt":
            import msvcrt
            handle.seek(0)
            msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield   # Closing the handle releases the interprocess lock even after a crash.


class Host:
    def __init__(self, config):
        c = read(config)
        self.name = c["name"]
        self.repo = c["repository"]
        self.port = int(c["port"])
        if not re.fullmatch(r"scangrader-[a-z0-9-]{1,45}", self.name) or not 1 <= self.port <= 65535:
            raise ValueError("invalid instance name or port")
        if not re.fullmatch(r"[a-z0-9][a-z0-9./:_-]*[a-z0-9]", self.repo) or "@" in self.repo:
            raise ValueError("invalid image repository")
        self.state = Path(c["state_dir"])
        self.backups = Path(c["backup_dir"])
        self.require_mount = c.get("require_backup_mount", True)
        self.ready = Path(c["ready_file"])
        self.env = Path(c["env_file"])
        self.canary = Path(c["canary_file"]) if c.get("canary_file") else None
        for p in [self.state, self.backups, self.ready, self.env] + ([self.canary] if self.canary else []):
            if not p.is_absolute():
                raise ValueError("configuration paths must be absolute")
        if not self.env.is_file() or not self.ready.parent.is_dir():
            raise ValueError("provision env_file and ready_file parent first")
        self.state.mkdir(mode=0o700, parents=True, exist_ok=True)
        self.live = self.state / "release.json"
        self.pending = self.state / "pending.json"
        self.container = self.name + "-app"
        self.base = f"http://127.0.0.1:{self.port}"

    def data(self):
        return read(self.live) if self.live.exists() else {"active": None, "rollback": None, "sequence": 0}

    def image(self, image, revision):
        if not re.fullmatch(re.escape(self.repo) + r"@sha256:[a-f0-9]{64}", image):
            raise ValueError("image must be a digest of the configured repository")
        if not re.fullmatch(r"[0-9a-f]{40}", revision):
            raise ValueError("invalid source revision")
        try:
            meta = json.loads(docker("image", "inspect", image))[0]
        except RuntimeError:
            docker("pull", image)
            meta = json.loads(docker("image", "inspect", image))[0]
        if (meta["Config"].get("Labels") or {}).get(REVISION) != revision:
            raise ValueError("image revision label differs from requested SHA")

    def stop(self):
        found = docker("ps", "-aq", "--filter", "name=^/" + self.container + "$")
        if found:
            meta = json.loads(docker("container", "inspect", self.container))[0]
            if (meta["Config"].get("Labels") or {}).get(LABEL) != self.name:
                raise RuntimeError("container name is already in use by another instance")
            docker("stop", "--time", "20", self.container)
            docker("rm", self.container)

    def volume(self, name):
        meta = json.loads(docker("volume", "inspect", name))[0]
        if (meta.get("Labels") or {}).get(LABEL) != self.name:
            raise RuntimeError("volume is not owned by this instance")

    def start(self, active):
        self.volume(active["volume"])
        docker("run", "-d", "--pull", "never", "--name", self.container, "--label", LABEL + "=" + self.name,
               "--restart", "unless-stopped", "--cpus", "2", "--memory", "4g", "--cap-drop", "ALL",
               "--security-opt", "no-new-privileges", "--env-file", str(self.env),
               "-e", "SG_DATA_DIR=/data", "-e", "SG_ADDR=:8080", "-p", f"127.0.0.1:{self.port}:8080",
               "--mount", f"type=volume,src={active['volume']},dst=/data", active["image"])
        smoke(self.base, self.canary)

    def tar(self, image, volume, mode, path):
        self.volume(volume)
        exporting = mode == "create"
        mount = f"type=volume,src={volume},dst=/data" + ("" if mode == "extract" else ",readonly")
        command = ["run", "--rm", "-i", "--pull", "never", "--network", "none", "--user", "0",
                   "--mount", mount, "--entrypoint", "tar", image, "--numeric-owner", "-C", "/data"]
        if mode == "compare":
            # BusyBox can create and extract tar files. Read the actual destination back independently.
            with tempfile.TemporaryFile(dir=path.parent) as actual, path.open("rb") as expected:
                docker(*command, "-cf", "-", ".", stdout=actual)
                actual.seek(0)
                if archive_entries(expected) != archive_entries(actual):
                    raise ValueError("restored volume differs from backup")
            return
        if mode not in ("create", "extract"):
            raise ValueError("unsupported tar operation")
        with path.open("wb" if exporting else "rb") as stream:
            if exporting:
                docker(*command, "-cf", "-", ".", stdout=stream)
                stream.flush()
                os.fsync(stream.fileno())
            else:
                docker(*command, "-xpf", "-", stdin=stream)

    def backup(self, active):
        at = now()
        snapshot = at.strftime("%Y%m%dT%H%M%SZ") + "-" + uuid.uuid4().hex[:12]
        temp = self.backups / (snapshot + ".partial")
        temp.mkdir(mode=0o700)
        archive = temp / "data.tar"
        self.tar(active["image"], active["volume"], "create", archive)
        checks = verify_archive(archive)
        with archive.open("rb") as stream:
            digest = sha256(stream)
        write(temp / "manifest.json", {"created": at.isoformat(), "image": active["image"],
              "revision": active["revision"], "archive_sha256": digest, "checks": checks})
        temp.rename(self.backups / snapshot)
        return snapshot

    def snapshot(self, snapshot):
        if not isinstance(snapshot, str) or not re.fullmatch(SNAPSHOT, snapshot):
            raise ValueError("invalid snapshot ID")
        folder = self.backups / snapshot
        manifest = read(folder / "manifest.json")
        archive = folder / "data.tar"
        with archive.open("rb") as stream:
            if sha256(stream) != manifest["archive_sha256"]:
                raise ValueError("backup archive checksum mismatch")
        if verify_archive(archive) != manifest["checks"]:
            raise ValueError("backup database or file verification mismatch")
        self.image(manifest["image"], manifest["revision"])
        return archive, manifest

    def reopen(self):
        self.stop()
        active = self.data()["active"]
        if active:
            self.start(active)
            self.ready.touch()
        self.pending.unlink(missing_ok=True)

    def execute(self, action, args):
        with lock(self.state / "lock"):
            state = self.data()
            old = state["active"]
            if action == "status":
                return {**state, "interrupted": self.pending.exists(), "traffic_ready": self.ready.exists()}
            if action == "recover":
                if self.pending.exists():
                    self.ready.unlink(missing_ok=True)
                    self.reopen()
                return self.data()
            if self.pending.exists():
                raise RuntimeError("interrupted transaction: run recover before changing this host")
            if action in ("start", "stop"):
                self.ready.unlink(missing_ok=True)
                self.stop()
                if action == "start":
                    if not old:
                        raise ValueError("no recorded active release")
                    self.start(old)
                    self.ready.touch()
                return state
            if not self.backups.is_dir() or (self.require_mount and not self.backups.is_mount()):
                raise RuntimeError("private backup destination is not mounted")
            source = None
            sequence = state["sequence"]
            if action == "promote":
                image, revision, number = args
                number = int(number)
                self.image(image, revision)
                if number == sequence and old and old["image"] == image:
                    smoke(self.base, self.canary)
                    return state
                if number <= sequence:
                    raise ValueError("stale delivery sequence")
                sequence = number
            elif action in ("restore", "rollback"):
                # rollback requires the exact advertised pre-update restore point.
                if action == "rollback" and (not state["rollback"] or state["rollback"] != args[0]):
                    raise ValueError("rollback point differs from current release")
                source = self.snapshot(args[0])
                image, revision = source[1]["image"], source[1]["revision"]
            elif action == "backup" and not old:
                raise ValueError("no active release to back up")

            write(self.pending, {"operation": action, "at": now().isoformat()})
            self.ready.unlink(missing_ok=True)
            stage = "stop-active"
            try:
                self.stop()
                stage = "backup-active"
                before = self.backup(old) if old else None
                if action == "backup":
                    stage = "reopen-active"
                    self.reopen()
                    return {"snapshot": before, "checks": read(self.backups / before / "manifest.json")["checks"]}
                if action == "promote" and before:
                    stage = "verify-snapshot"
                    source = self.snapshot(before)
                stage = "create-volume"
                volume = self.name + "-data-" + uuid.uuid4().hex
                docker("volume", "create", "--label", LABEL + "=" + self.name, volume)
                if source:
                    archive, manifest = source
                    stage = "extract-volume"
                    self.tar(manifest["image"], volume, "extract", archive)
                    stage = "compare-volume"
                    self.tar(manifest["image"], volume, "compare", archive)
                active = {"image": image, "revision": revision, "volume": volume}
                stage = "start-and-smoke"
                self.start(active)
                stage = "record-release"
                updated = {"active": active, "sequence": sequence, "rollback": before,
                           "previous_image": old["image"] if old else None}
                write(self.live, updated)
                self.ready.touch()
                self.pending.unlink()
                return updated
            except Exception as error:
                try:
                    self.reopen()
                except Exception:
                    raise ReleaseFailure("operation and recovery failed; traffic closed; inspect host and run recover",
                                         stage, error) from error
                raise ReleaseFailure("operation failed; verified active release reopened" if old else
                                     "first release failed; traffic closed", stage, error) from error


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("/etc/scangrader/host.json"))
    sub = parser.add_subparsers(dest="action", required=True)
    add = sub.add_parser("promote")
    add.add_argument("image")
    add.add_argument("revision")
    add.add_argument("sequence", type=int)
    for name in ("restore", "rollback"):
        add = sub.add_parser(name)
        add.add_argument("snapshot")
        add.add_argument("--accept-rewind", required=True, action="store_true")
    for name in ("status", "start", "stop", "recover", "backup", "receive"):
        sub.add_parser(name)
    opts = parser.parse_args()
    action, args = opts.action, []
    if action == "receive":
        # authorized_keys forces this entry point. No shell interprets the original command.
        parts = shlex.split(os.environ.get("SSH_ORIGINAL_COMMAND", ""))
        if len(parts) != 4 or parts[0] != "promote" or not re.fullmatch(r"[1-9][0-9]{0,15}", parts[3]):
            raise ValueError("only a numbered digest promotion is allowed by SSH")
        action, args = parts[0], parts[1:]
    elif action == "promote":
        args = [opts.image, opts.revision, opts.sequence]
    elif action in ("restore", "rollback"):
        args = [opts.snapshot]
    host = Host(opts.config)
    started = time.monotonic()
    try:
        result = host.execute(action, args)
    except Exception as error:
        report = {"status": "failed", "operation": action, "at": now().isoformat(), "error": str(error),
                  "active": (host.data().get("active") or {}).get("image"), "traffic_ready": host.ready.exists(),
                  "seconds": round(time.monotonic() - started, 3)}
        if isinstance(error, ReleaseFailure):
            report.update(failed_stage=error.stage, cause_type=error.cause_type)
        print(json.dumps(report), flush=True)
        return 1
    print(json.dumps({"status": "passed", "operation": action, "at": now().isoformat(),
                      "seconds": round(time.monotonic() - started, 3), "traffic_ready": host.ready.exists(),
                      **result}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
