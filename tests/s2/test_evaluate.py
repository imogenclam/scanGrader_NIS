"""Локальная проверка совместимости журнала S2 с калькулятором."""

import json
import subprocess
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

HERE = Path(__file__).resolve().parent


class JournalTest(unittest.TestCase):
    def test_report_uses_original_inputs(self):
        with TemporaryDirectory() as directory:
            expert = Path(directory) / "labels.json"
            journal = Path(directory) / "run.json"
            labels = json.loads((HERE / "expert-template.json").read_text(encoding="utf-8"))
            labels.update(label_status="expert-reviewed", version="test")
            for i, row in enumerate(labels["cases"]):
                row.update(calculation=0, proof=1, alternative_correct_proof=i < 5)
            expert.write_text(json.dumps(labels), encoding="utf-8")
            subprocess.run(["node", HERE / "collect.mjs", "--python", sys.executable,
                            "--expert", expert, "--prepare-paid-run", journal], check=True, capture_output=True)
            data = json.loads(journal.read_text(encoding="utf-8"))
            data["finished_at"] = data["started_at"]

            def calculate(**changes):
                journal.write_text(json.dumps({**data, **changes}), encoding="utf-8")
                return subprocess.run([sys.executable, HERE / "evaluate.py", "--expert", expert,
                                       "--results", journal], capture_output=True)

            result = calculate()
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(json.loads(result.stdout)["outcomes"]["missing"], 20)
            for key in ("expert_version", "expert_file_sha256", "manifest_sha256", "set_checksums_sha256"):
                with self.subTest(key=key):
                    self.assertEqual(calculate(**{key: "changed"}).returncode, 2)

            labels["cases"][0]["calculation"] = 1
            expert.write_text(json.dumps(labels), encoding="utf-8")
            self.assertEqual(calculate().returncode, 2)


if __name__ == "__main__":
    unittest.main()
