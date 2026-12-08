#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test "$(uname -s):$(uname -m)" = 'Linux:x86_64'
mkdir -p .probe-tools
curl --fail --silent --show-error --location --proto '=https' --max-time 90 --retry 2 \
  'https://github.com/moq-dev/moq/releases/download/moq-relay-v0.17.2/moq-relay-v0.17.2-x86_64-unknown-linux-gnu' \
  -o .probe-tools/moq-relay
printf '%s  %s\n' 9f321026702985474cddefb7447464882c98af708273e3a955dae30194065180 .probe-tools/moq-relay | sha256sum --check
chmod 700 .probe-tools/moq-relay
