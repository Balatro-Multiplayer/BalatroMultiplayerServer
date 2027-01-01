#!/bin/bash
# Two interactive macOS clients, using the local e2e stack rather than Steam auth.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd -P)
mods="$HOME/Library/Application Support/Balatro/Mods"
game="${BALATRO_DIR:-$HOME/Library/Application Support/Steam/steamapps/common/Balatro}"
link="$mods/MultiplayerDev"
fail() { echo "$*" >&2; exit 1; }

curl -fsS --max-time 3 http://127.0.0.1:17350/healthcheck >/dev/null ||
  fail "Start the Nakama e2e stack on port 17350 first."
[[ -x "$game/Balatro.app/Contents/MacOS/love" && -f "$game/liblovely.dylib" ]] ||
  fail "Can't find Balatro and Lovely in $game."
[[ -f "$mods/MultiplayerPvP/core.lua" && -f "$mods/MultiplayerAPI/core.lua" ]] ||
  fail "Link the two playtest mods first."
[[ ! -e "$link" && ! -L "$link" ]] || fail "MultiplayerDev already installed. Not replacing it."
if grep -Eq 'use_custom_server[^=]*=[[:space:]]*true' "$mods/../config/MultiplayerAPI.jkr" 2>/dev/null; then
  fail "Disable the custom server override before using local play."
fi

# Keep ordinary launches on their normal server even while the pair is open.
dev=$(mktemp -d "${TMPDIR:-/tmp}/bmp-pair.XXXXXXXX")
cleanup() {
  if [[ "$(readlink "$link" || true)" == "$dev" ]]; then unlink "$link"; fi
  rm -f "$dev/main.lua" "$dev/MultiplayerDev.json"
  rmdir "$dev"
}
trap cleanup EXIT
cp "$here/client/MultiplayerDev.json" "$dev/"
{
  echo 'if os.getenv("BMP_LOCAL_PAIR") ~= "1" then return end'
  sed 's/port = 7350,/port = 17350,/' "$here/client/main.lua"
} > "$dev/main.lua"
grep -q 'port = 17350,' "$dev/main.lua" || fail "Dev mod did not select the local test port."
ln -s "$dev" "$link"

unset BMP_SERVER_HOST BMP_SERVER_PORT BMP_DEV_STEAM_LOGIN BMP_IMPERSONATE_ID BMP_SCENARIO
host_name=WorkshopHost
guest_name=WorkshopGuest
node "$here/prepare-pair.mjs" "$host_name" "$guest_name"
cd "$game"
launch() {
  echo "Starting $1 on 127.0.0.1:17350"
  BMP_LOCAL_PAIR=1 BMP_IMPERSONATE_NAME="$1" DYLD_INSERT_LIBRARIES="$game/liblovely.dylib" \
    ./Balatro.app/Contents/MacOS/love &
  pid=$!
}
launch "$host_name"
host=$pid
sleep 3 # Lovely names logs by the second and refreshes the shared patch dump.
kill -0 "$host" 2>/dev/null || fail "First window exited before the second launch."
launch "$guest_name"
guest=$pid
echo "Keep this terminal open. Create a lobby in one window and join from the other."
status=0
wait "$host" || status=$?
wait "$guest" || status=$?
exit "$status"
