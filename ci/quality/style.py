"""Проверка завершающих пробелов в поддерживаемых исходниках на любой платформе."""
from pathlib import Path

roots = [Path("cmd"), Path("internal"), Path("web/src"), Path("web/public/assets"), Path("tests"), Path("web/tests")]
files = {f for root in roots for f in root.rglob("*") if f.suffix in {".go", ".ts", ".tsx", ".js", ".mjs", ".sql", ".css", ".html"}}
files.update(Path("web").glob("*.go"))
files.add(Path("web/index.html"))
errors = []
for file in sorted(files):
    for number, line in enumerate(file.read_text(encoding="utf-8").splitlines(), 1):
        if line.endswith((" ", "\t")):
            errors.append(f"{file.as_posix()}:{number}")
print(f"Файлов: {len(files)}. Строк с завершающими пробелами: {len(errors)}")
if errors:
    print("\n".join(errors))
    raise SystemExit(1)
