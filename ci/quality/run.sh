#!/usr/bin/env bash
set -euo pipefail

# Запускается из корня комплекта на Linux. Файлы с картами исходников остаются во временной сборке.
out="$(pwd)/test-results/quality"
temp="$(mktemp -d)"
trap 'rm -rf -- "$temp"' EXIT
mkdir -p "$out" "$temp/svc/web" "$temp/browser" "$temp/node" "$temp/go-runtime"
if [[ -e .git ]]; then
  actual="$(git rev-parse HEAD)"
  [[ -z "${SOURCE_SHA:-}" || "$actual" = "${SOURCE_SHA:-}" ]]
  printf '%s\n' "$actual" > "$out/commit-sha.txt"
else
  printf '%s\n' 'Local source archive; see source_sha256_lf in coverage-summary.json.' > "$out/commit-sha.txt"
fi
go version > "$out/versions.txt"
node --version >> "$out/versions.txt"
python3 --version >> "$out/versions.txt"

npm --prefix web ci --no-audit --no-fund
npm --prefix ci/quality ci --no-audit --no-fund
python3 ci/quality/style.py | tee "$out/whitespace.txt"
node --check web/public/assets/theme-init.js
node web/node_modules/typescript/bin/tsc -p web/tsconfig.json --noEmit \
  --allowUnreachableCode false --allowUnusedLabels false --noUnusedLocals --noUnusedParameters --noImplicitReturns
npm --prefix web run build | tee "$out/build-web.txt"
NODE_V8_COVERAGE="$temp/node" node --test --test-reporter=tap \
  web/src/auth/loginRules.test.ts web/src/lib/api.test.ts web/tests/*.test.ts > "$out/web-unit.tap"
go test -count=1 -json -coverpkg=./... -coverprofile="$out/go-tests.out" ./... \
  | python3 ci/quality/go_results.py "$out/go-tests.json"
python3 ci/quality/sql_lines.py "$temp/sql-lines.json"

cp -R cmd internal "$temp/svc/"
cp go.mod go.sum "$temp/svc/"
cp web/assets.go "$temp/svc/web/"
(cd web && node node_modules/vite/bin/vite.js build --sourcemap hidden --minify false \
  --outDir "$temp/svc/web/dist" > "$out/build-web-coverage.txt")
(cd "$temp/svc" && go build -cover -coverpkg=./... -o "$temp/service" ./cmd/server)
export GOCOVERDIR="$temp/go-runtime"
export SG_BROWSER_COVERAGE="$temp/browser"
export CHROME_BIN="${CHROME_BIN:-$(command -v google-chrome)}"
node tests/contract/classroom.mjs "$temp/service" | tee "$out/http-contract.txt"
node web/tests/classroom.mjs "$temp/service" | tee "$out/classroom.txt"
node --test --test-reporter=tap web/tests/polling.mjs > "$out/polling.tap"

go tool covdata textfmt -i="$temp/go-runtime" -o="$out/go-service.out"
go run ci/quality/go_lines.go "$out/go-tests.out" "$out/go-service.out" > "$temp/go-lines.json"
node ci/quality/web_lines.mjs "$temp/svc/web/dist" "$temp/browser" "$temp/node" "$temp/web-lines.json"
python3 ci/quality/gate.py "$out" "$temp/go-lines.json" "$temp/web-lines.json" "$temp/sql-lines.json"
