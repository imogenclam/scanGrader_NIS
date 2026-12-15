"""Offline S2 metrics from reviewed labels and observed attempts."""

import argparse
import hashlib
import json
import math
import re
import sys
from collections import Counter
from datetime import datetime
from decimal import Decimal
from pathlib import Path

CASES = [f"S2-{i:02d}" for i in range(1, 21)]
TASKS = ("calculation", "proof")
HERE = Path(__file__).resolve().parent


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_json(path):
    def bad_number(value):
        raise ValueError(f"invalid JSON number: {value}")
    def distinct(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, f"duplicate JSON key: {key}")
            result[key] = value
        return result
    data = path.read_bytes()
    value = json.loads(data.decode("utf-8-sig"), parse_float=Decimal,
                       parse_constant=bad_number, object_pairs_hook=distinct)
    require(isinstance(value, dict), "input must be a JSON object")
    return value, hashlib.sha256(data).hexdigest()


def number(value):
    return type(value) in (Decimal, int) and 0 <= value


def timestamp(raw):
    require(isinstance(raw, str), "expected timestamp with timezone")
    value = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    require(value.tzinfo is not None, "expected timestamp with timezone")
    return value


def text(value):
    return isinstance(value, str) and bool(value.strip())


def expert_labels(doc):
    require(doc.get("label_status") == "expert-reviewed" and text(doc.get("version")),
            "a separate expert-reviewed label file and its version are required")
    rows = {}
    for row in doc["cases"]:
        key = row["id"]
        require(key in CASES and key not in rows, f"invalid or duplicate expert case: {key}")
        require(all(number(row.get(t)) and row[t] <= 1 for t in TASKS), f"{key}: expert scores must be 0..1")
        require(type(row.get("alternative_correct_proof")) is bool, f"{key}: expected alternative flag")
        rows[key] = row
    require(len(rows) == 20, "expert labels must cover all 20 S2 cases")
    return rows


def attempts(doc):
    rows = {}
    for row in doc["attempts"]:
        key, attempt = row["id"], row["attempt"]
        require(key in CASES and type(attempt) is int and attempt in (1, 2) and (key, attempt) not in rows,
                f"invalid or duplicate attempt for {key}")
        require(row.get("outcome") in ("draft", "manual", "error"), f"{key}: invalid outcome")
        require(type(row.get("timed_out")) is bool, f"{key}: timed_out must be true or false")
        if row.get("duration_ms") is not None:
            require(number(row["duration_ms"]), f"{key}: invalid duration_ms")
        usage = row.get("usage") or {}
        require(isinstance(usage, dict), f"{key}: invalid usage")
        for field in ("ocr_calls", "grading_calls"):
            value = usage.get(field)
            require(value is None or (type(value) is int and value >= 0), f"{key}: invalid {field}")
        cost = usage.get("cost_rub")
        require(cost is None or (number(cost) and text(doc.get("billing_basis"))), f"{key}: invalid or unsourced cost")
        rows[key, attempt] = row
    require(all((case, 1) in rows for case, _ in rows), "a repeat needs the first attempt for that case")
    return rows


def accuracy(labels, first, cases, task, required=None):
    hits, misses, unavailable = 0, [], []
    for key in cases:
        row = first.get(key, {})
        scores = row.get("scores")
        score = scores.get(task) if row.get("outcome") == "draft" and isinstance(scores, dict) else None
        if not number(score) or score > 1:
            unavailable.append(key)
        elif abs(Decimal(score) - Decimal(labels[key][task])) <= Decimal("0.2"):
            hits += 1
            continue
        misses.append(key)
    return {"hits": hits, "denominator": len(cases), "miss_ids": misses, "missing_or_invalid_ids": unavailable,
            "hit_fraction": hits / len(cases) if cases else None, "required_hits": required,
            "met": hits >= required if required is not None else None}


def usage_summary(rows, expected, series_limit=None):
    usages = [r.get("usage") or {} for r in rows]
    output = {"expected_attempts": expected, "observed_attempts": len(rows)}
    totals = {}
    for field, ceiling in (("ocr_calls", 5), ("grading_calls", 3), ("cost_rub", 10)):
        values = [u[field] for u in usages if u.get(field) is not None]
        total = sum(values) if values else None
        totals[field] = total
        complete = expected > 0 and len(values) == expected
        met = False if any(v > ceiling for v in values) else (True if complete else None)
        output[field] = {"observed_total": str(total) if total is not None and field == "cost_rub" else total,
                         "measured_attempts": len(values), "limit_per_attempt": ceiling, "per_attempt_limit_met": met}
    if all(totals[f] is not None and output[f]["measured_attempts"] == expected for f in ("ocr_calls", "grading_calls")):
        output["total_calls"] = totals["ocr_calls"] + totals["grading_calls"]
    else:
        output["total_calls"] = None
    if series_limit is not None:
        total = totals["cost_rub"]
        known = output["cost_rub"]["measured_attempts"]
        output["series_budget_rub"] = series_limit
        output["series_budget_met"] = False if total is not None and total > series_limit else (True if known == expected else None)
    return output


def provenance(row, config, start, end):
    meta = row.get("metadata")
    if not isinstance(meta, dict) or not isinstance(config, dict):
        return False
    for name in ("ocr_model", "grading_model", "prompt_sha256"):
        if not text(config.get(name)) or meta.get(name) != config[name]:
            return False
    if not re.fullmatch(r"[a-f0-9]{64}", config["prompt_sha256"]):
        return False
    for name in ("ocr_revision", "grading_revision"):
        if name not in config or (config[name] is not None and not text(config[name])):
            return False
        if (meta.get(name) or None) != config[name]:
            return False
    ref = hashlib.sha256((HERE / "cases" / (row["id"] + ".tex")).read_bytes()).hexdigest()
    try:
        when = timestamp(meta.get("started_at"))
    except ValueError:
        return False
    return start <= when <= end and meta.get("reference_sha256") == ref


def evaluate(labels, observed):
    rows = attempts(observed)
    require(text(observed.get("run_id")), "a run_id is required")
    start, end = timestamp(observed["started_at"]), timestamp(observed["finished_at"])
    require(start <= end, "run finished before it started")
    first = {key: row for (key, attempt), row in rows.items() if attempt == 1}
    repeats = [row for (key, attempt), row in rows.items() if attempt == 2]
    drafts = [r for r in first.values() if r["outcome"] == "draft"]
    counts = Counter(r["outcome"] for r in first.values())
    durations = sorted(r["duration_ms"] for r in drafts if r.get("duration_ms") is not None)
    p95 = durations[math.ceil(0.95 * len(durations)) - 1] if durations else None
    timed = sum(r["timed_out"] for r in first.values())
    alt = [key for key in CASES if labels[key]["alternative_correct_proof"]]
    config = observed.get("expected_provenance")
    unverified = [r["id"] for r in drafts if not provenance(r, config, start, end)]
    known_config = isinstance(config, dict)
    return {
        "run_id": observed["run_id"], "started_at": start.isoformat(), "finished_at": end.isoformat(),
        "expected_cases": len(CASES),
        "accuracy": {t: accuracy(labels, first, CASES, t, n) for t, n in zip(TASKS, (16, 14))},
        "alternative_proofs": {"at_least_five": len(alt) >= 5, "case_ids": alt, **accuracy(labels, first, alt, "proof")},
        "outcomes": {"observed_first_attempts": len(first), "all_20_recorded": len(first) == 20,
                     "draft": counts["draft"], "manual": counts["manual"], "error": counts["error"],
                     "missing": 20 - len(first), "draft_fraction": len(drafts) / 20,
                     "manual_fraction_of_20": counts["manual"] / 20, "known_timeouts": timed,
                     "timeout_fraction_of_20": timed / 20, "missing_ids": [key for key in CASES if key not in first]},
        "duration": {"drafts_measured": len(durations), "drafts": len(drafts),
                     "p95_ms": float(p95) if p95 is not None else None, "target_ms": 120000,
                     "met": p95 <= 120000 if p95 is not None and len(durations) == len(drafts) else None},
        "usage_first": usage_summary(list(first.values()), 20, 200),
        "usage_repeats": usage_summary(repeats, len(repeats)),
        "usage_all": usage_summary(list(rows.values()), 20 + len(repeats)),
        "billing_basis": observed.get("billing_basis"),
        "provenance": {"drafts": len(drafts), "verified": len(drafts) - len(unverified),
                       "unverified_ids": unverified, "met": not unverified if drafts and known_config else None,
                       "expected": {k: config.get(k) for k in ("ocr_model", "ocr_revision", "grading_model",
                                    "grading_revision", "prompt_sha256")} if known_config else None}
    }


def report_for(expert_path, results_path):
    expert, digest = read_json(expert_path)
    labels = expert_labels(expert)
    inputs = {"expert_version": expert["version"], "expert_file_sha256": digest}
    if results_path is None:
        require(sum(row["alternative_correct_proof"] for row in labels.values()) >= 5,
                "Для S2 требуются хотя бы пять верных альтернативных доказательств.")
        return inputs

    observed, results_digest = read_json(results_path)
    inputs["manifest_sha256"] = hashlib.sha256((HERE / "manifest.json").read_bytes()).hexdigest()
    inputs["set_checksums_sha256"] = hashlib.sha256((HERE / "checksums.sha256").read_bytes()).hexdigest()
    # В ручных журналах до появления collect.mjs отпечатков могло не быть.
    for key, value in inputs.items():
        if "worklist" in observed or key in observed:
            require(observed.get(key) == value, f"journal does not match the input file: {key}")
    return {**inputs, "results_file_sha256": results_digest, **evaluate(labels, observed)}


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--expert", required=True, type=Path)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--results", type=Path)
    mode.add_argument("--check-expert", action="store_true", help="validate reviewed labels before a run")
    p.add_argument("--output", type=Path, help="new report file; default is stdout")
    args = p.parse_args()
    try:
        result = report_for(args.expert, args.results)
        report = json.dumps(result, indent=2, ensure_ascii=False) + "\n"
        if args.output:
            with args.output.open("x", encoding="utf-8") as out:
                out.write(report)
        else:
            sys.stdout.write(report)
    except (KeyError, ValueError, TypeError, OSError) as error:
        p.exit(2, f"evaluate: {error}\n")


if __name__ == "__main__":
    main()
