"""Сохраняет местоположение замечаний gosec без кода исходников и путей компьютера."""
from collections import Counter
import json
from pathlib import Path
import sys

source = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
if source.get("Golang errors") or not source["Stats"]["files"]:
    raise ValueError("Неполный анализ пакетов Go")
findings = []
for item in source["Issues"] or []:
    path = Path(item["file"]).resolve().relative_to(Path.cwd().resolve()).as_posix()
    findings.append({"rule": item["rule_id"], "severity": item["severity"], "confidence": item["confidence"],
                     "source": path, "line": item["line"], "description": item["details"]})
findings.sort(key=lambda item: (item["source"], int(item["line"].split("-")[0]), item["rule"]))
summary = {"version": source.get("GosecVersion"), "statistics": source["Stats"],
           "severity": dict(sorted(Counter(item["severity"] for item in findings).items())), "findings": findings}
Path(sys.argv[2]).write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
print(summary["severity"])
if any(item["severity"] in {"HIGH", "CRITICAL"} for item in findings):
    sys.exit(1)
