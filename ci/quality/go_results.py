"""Публикует только имена, статусы и длительности тестов, исключая содержимое журналов."""
import json
import sys
from collections import Counter
from pathlib import Path

events = []
log = Path(sys.argv[2]).read_bytes() if len(sys.argv) > 2 else sys.stdin.buffer.read()
for line in log.decode("utf-8-sig").split("\n"):
    if not line.strip():
        continue
    event = json.loads(line)
    if event["Action"] in {"pass", "fail", "skip"}:
        events.append({key: event[key] for key in ("Package", "Test", "Action", "Elapsed") if key in event})
summary = {scope: dict(Counter(r["Action"] for r in events if ("Test" in r) == tests))
           for scope, tests in [("tests_including_subtests", True), ("packages", False)]}
Path(sys.argv[1]).write_text(json.dumps({"summary": summary, "results": events}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(json.dumps(summary, ensure_ascii=False))
if not summary["tests_including_subtests"].get("pass") or any(e["Action"] != "pass" for e in events):
    sys.exit(1)
