#!/usr/bin/env bash
set -euo pipefail

version=0.77.0
sha256=c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6
archive="trivy_${version}_Linux-64bit.tar.gz"
bin_dir=$(mktemp -d "$RUNNER_TEMP/trivy.XXXXXX")
cd "$bin_dir"

curl --fail --silent --show-error --location --retry 3 --output "$archive" \
  "https://github.com/aquasecurity/trivy/releases/download/v${version}/${archive}"
printf '%s  %s\n' "$sha256" "$archive" | sha256sum --check -
tar -xzf "$archive" trivy
rm -- "$archive"
./trivy --version
printf '%s\n' "$bin_dir" >> "$GITHUB_PATH"
