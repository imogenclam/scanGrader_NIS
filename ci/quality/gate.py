"""Сводка покрытия строк для регламента НИС. Код 1 означает недостижение порога."""
import argparse
import csv
import hashlib
import json
from pathlib import Path


def is_business(name):
    if name.startswith(("internal/account/", "internal/ai/", "internal/classroom/", "internal/grading/",
                        "internal/pdf/", "internal/server/", "internal/storage/", "internal/platform/codes/",
                        "internal/platform/ratelimit/", "web/src/classroom/", "web/src/features/",
                        "web/src/profile/", "web/src/review/")):
        return True
    return name in {"web/src/api.ts", "web/src/lib/api.ts", "web/src/lib/auth.ts", "web/src/lib/math-text.ts",
                    "web/src/lib/public-paths.ts", "web/src/lib/returnTo.ts"}


def expected_sources():
    go = {file for directory in ("cmd", "internal") for file in Path(directory).rglob("*.go")}
    go.update(Path("web").glob("*.go"))
    result = {p.as_posix() for p in go if not p.name.endswith("_test.go")}
    for folder in ("web/src", "web/public/assets"):
        for p in Path(folder).rglob("*"):
            if p.suffix in {".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"} and not any(
                part in p.name for part in (".test.", ".spec.", ".d.ts", ".d.mts", ".d.cts")
            ):
                result.add(p.as_posix())
    result.update(f.as_posix() for f in Path("internal/storage/migrations").glob("*.sql"))
    return result


def main():
    p = argparse.ArgumentParser()
    p.add_argument("output", type=Path)
    p.add_argument("profiles", type=Path, nargs="+")
    args = p.parse_args()
    profiles = {}
    for path in args.profiles:
        for file, data in json.loads(path.read_text(encoding="utf-8-sig")).items():
            if file in profiles:
                raise ValueError(f"Повторный профиль {file}")
            profiles[file] = data
    expected = expected_sources()
    if set(profiles) != expected:
        raise ValueError("Профили расходятся с исходниками: " + str(sorted(set(profiles) ^ expected)))
    totals = {name: [0, 0] for name in ("Go", "React/JS", "SQL", "application", "business")}
    args.output.mkdir(exist_ok=True, parents=True)
    fingerprint = hashlib.sha256()
    with (args.output / "line-coverage.csv").open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f)
        writer.writerow(["source", "business", "executable_lines", "covered_lines", "sha256_lf"])
        for file, data in sorted(profiles.items()):
            lines, covered = set(data["Lines"]), set(data["Covered"])
            if not covered <= lines or any(n < 1 for n in lines):
                raise ValueError(f"Некорректные строки {file}")
            code = Path(file).read_bytes().replace(b"\r\n", b"\n")
            if lines and max(lines) > len(code.splitlines()):
                raise ValueError(f"Строка за пределами файла {file}")
            digest = hashlib.sha256(code).hexdigest()
            fingerprint.update((file + "\0" + digest + "\n").encode("utf-8"))
            business = is_business(file)
            lang = "Go" if file.endswith(".go") else "SQL" if file.endswith(".sql") else "React/JS"
            for item in [lang, "application"] + (["business"] if business else []):
                totals[item][0] += len(covered)
                totals[item][1] += len(lines)
            writer.writerow([file, int(business), len(lines), len(covered), digest])
    summary = {"source_sha256_lf": fingerprint.hexdigest(), "files": len(profiles), "coverage": {}}
    for group, (hits, count) in totals.items():
        if count == 0:
            raise ValueError(f"Пустая область {group}")
        threshold = {"application": 70, "business": 80}.get(group)
        result = {"covered": hits, "executable": count, "percent": round(100 * hits / count, 2)}
        if threshold:
            result.update(threshold=threshold, passed=100 * hits >= threshold * count)
        summary["coverage"][group] = result
    (args.output / "coverage-summary.json").write_text(json.dumps(summary, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary["coverage"], ensure_ascii=False, indent=2))
    return 0 if all(summary["coverage"][name]["passed"] for name in ("application", "business")) else 1


if __name__ == "__main__":
    raise SystemExit(main())
