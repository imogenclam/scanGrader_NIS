"""SBOM для двух JS-библиотек, которые доставляются в виде статических файлов вне npm."""
import json
import re
import sys
from pathlib import Path

vendor = Path("web/public/static/vendor")
math = vendor / "mathjax/es5/tex-mml-chtml.js"
match = re.search(r'\.VERSION="(\d+\.\d+\.\d+)"', math.read_text(encoding="utf-8"))
if not match:
    raise ValueError("Не удалось определить версию MathJax")
pdf = list((vendor / "pdfjs").glob("pdf-*.min.js"))
if len(pdf) != 1:
    raise ValueError("Ожидается одна версия PDF.js")
pdf_version = re.fullmatch(r"pdf-(\d+\.\d+\.\d+)\.min\.js", pdf[0].name).group(1)
worker = pdf[0].with_name("pdf.worker-" + pdf_version + ".min.js")
if not worker.is_file() or pdf_version not in pdf[0].read_text(encoding="utf-8"):
    raise ValueError("Версии PDF.js, worker и имени файла расходятся")
components = []
for name, version in [("mathjax", match.group(1)), ("pdfjs-dist", pdf_version)]:
    purl = "pkg:npm/" + name + "@" + version
    components.append({"type": "library", "name": name, "version": version, "purl": purl, "bom-ref": purl})
bom = {"bomFormat": "CycloneDX", "specVersion": "1.5", "version": 1, "components": components}
Path(sys.argv[1]).write_text(json.dumps(bom, indent=2) + "\n", encoding="utf-8")
