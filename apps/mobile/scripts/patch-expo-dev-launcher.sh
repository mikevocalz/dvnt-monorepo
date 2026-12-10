#!/usr/bin/env bash
# patch-expo-dev-launcher.sh
# React Native 0.84+ ships React-Core prebuilt without RCTReconnectingWebSocket,
# which expo-dev-launcher's network inspector (DevLauncherNetworkInterceptor.swift)
# links against. Leave the inspector's Swift flag off for those versions.
#
# expo-dev-launcher 58 no longer imports RCTPackagerConnection and has no
# "Unsafe" subspec, so the two patches that used to guard them are gone.

set -euo pipefail

MOD_DIR=$(node -e "
  try {
    const p = require.resolve('expo-dev-launcher/package.json');
    console.log(require('path').dirname(p));
  } catch {
    console.log('');
  }
" 2>/dev/null)

if [ -z "$MOD_DIR" ] || [ ! -d "$MOD_DIR" ]; then
  echo "[patch-expo-dev-launcher] WARNING: expo-dev-launcher not found, skipping"
  exit 0
fi

PODSPEC="$MOD_DIR/expo-dev-launcher.podspec"

if [ ! -f "$PODSPEC" ]; then
  echo "[patch-expo-dev-launcher] WARNING: $PODSPEC not found, skipping"
  exit 0
fi

if grep -q "reactNativeTargetVersion >= 84" "$PODSPEC" 2>/dev/null; then
  echo "[patch-expo-dev-launcher] Podspec network inspector already patched"
  exit 0
fi

python3 - "$PODSPEC" <<'PYPODSPEC_NETINSP'
import sys
path = sys.argv[1]
with open(path, 'r') as f:
    content = f.read()
old = """  other_swift_flags = \"$(inherited)\"
  unless ENV['EX_DEV_CLIENT_NETWORK_INSPECTOR'] == 'false'
    other_swift_flags += ' -DEX_DEV_CLIENT_NETWORK_INSPECTOR'
  end"""
new = """  other_swift_flags = \"$(inherited)\"
  # RN 84+ prebuilt: RCTReconnectingWebSocket not built, disable network inspector
  unless ENV['EX_DEV_CLIENT_NETWORK_INSPECTOR'] == 'false' || reactNativeTargetVersion >= 84
    other_swift_flags += ' -DEX_DEV_CLIENT_NETWORK_INSPECTOR'
  end"""
if old in content:
    content = content.replace(old, new)
    with open(path, 'w') as f:
        f.write(content)
    print("[patch-expo-dev-launcher] Podspec: disabled network inspector for RN 84+")
    sys.exit(0)
print("[patch-expo-dev-launcher] ERROR: network inspector block not found in podspec")
sys.exit(1)
PYPODSPEC_NETINSP
