#!/usr/bin/env bash
set -uo pipefail

RAISED_WITHIN=150
STAYS_DOWN=90
MANAGER_WITHIN=60
UNITS="$HOME/.config/systemd/user"
REPOSITORY="$HOME/shop"
FAILURES=0

ok() { echo "ok: $1"; }
bad() { echo "FAILED: $1"; FAILURES=$((FAILURES + 1)); }
pids() { pgrep -f -- "--bus $BUS" | sort -n | tr '\n' ' '; }

evidence() {
  echo "--- units"
  systemctl --user --no-pager status "$LABEL.path" "$LABEL.service" 2>&1 | head -40
  echo "--- processes"
  ps -eo pid,ppid,lstart,args | grep -E -- "--bus|start-root|construct-factory|board-server" | grep -v grep
  echo "--- keep-alive log"
  tail -40 "$BUS_DIR/launchd.log" 2>&1
}

expect_up() {
  local what="$1" waited=0 now=""
  while [ "$waited" -lt "$RAISED_WITHIN" ]; do
    now="$(pids)"
    if [ -n "$now" ]; then
      ok "$what: up after ${waited} s as pids $now"
      return
    fi
    sleep 1
    waited=$((waited + 1))
  done
  bad "$what: not up after ${RAISED_WITHIN} s"
  evidence
}

expect_stays_down() {
  local what="$1" waited=0
  sleep 3
  while [ "$waited" -lt "$STAYS_DOWN" ]; do
    if [ -n "$(pids)" ]; then
      bad "$what: a process of the bus is there after ${waited} s: $(pids)"
      evidence
      return
    fi
    sleep 3
    waited=$((waited + 3))
  done
  ok "$what: no process of the bus for ${STAYS_DOWN} s"
}

expect_state() {
  local asked="$1" unit="$2" wanted="$3" got
  got="$(systemctl --user "$asked" "$unit" 2>&1)"
  if [ "$got" = "$wanted" ]; then ok "$unit $asked: $got"; else bad "$unit $asked: $got, not $wanted"; fi
}

expect_empty() {
  local what="$1" left="$2"
  if [ -z "$left" ]; then ok "$what: nothing left"; else bad "$what: left $left"; fi
}

for _ in $(seq "$MANAGER_WITHIN"); do
  systemctl --user show-environment > /dev/null 2>&1 && break
  sleep 1
done
systemctl --user show-environment > /dev/null || { echo "FAILED: the user manager does not answer"; exit 1; }

git init -q -b main "$REPOSITORY"
cd "$REPOSITORY" || exit 1
git -c user.name=probe -c user.email=probe@example.invalid commit -q --allow-empty -m start

echo "=== the bare command of docs/cli.md, reported and not judged"
construct-factory
echo "exit $?"

echo "=== the start"
construct-factory --miko
echo "exit $?"

UNIT="$(find "$UNITS" -maxdepth 1 -name 'dev.mikoshi.factory.shop-*.service')"
[ -f "$UNIT" ] || { echo "FAILED: no service unit was written"; exit 1; }
LABEL="$(basename "$UNIT" .service)"
BUS="$(sed -n 's/^Environment="CONSTRUCT_BUS_DB=\(.*\)"$/\1/p' "$UNIT")"
[ -n "$BUS" ] || { echo "FAILED: the service unit names no bus"; exit 1; }
BUS_DIR="$(dirname "$BUS")/bus"
echo "label $LABEL"
echo "bus $BUS"
cat "$UNIT" "$UNITS/$LABEL.path"

expect_up "the factory after its start"
sleep 25
expect_state is-active "$LABEL.path" active
expect_state is-active "$LABEL.service" active
expect_state is-enabled "$LABEL.path" enabled
evidence

echo "=== a second run leaves the units as they are"
SECOND="$(construct-factory --miko 2>&1)"
echo "$SECOND"
if echo "$SECOND" | grep -q "already installed and loaded"; then ok "the second run left the units"; else bad "the second run did not find the units loaded"; fi

echo "=== the bus and its supervisor are killed"
echo "killing $(pids)"
pkill -KILL -f -- "--bus $BUS"
sleep 1
expect_empty "the kill" "$(pids)"
expect_up "the killed bus, raised by nobody but systemd"
sleep 25
echo "restarts of the service: $(systemctl --user show -p NRestarts --value "$LABEL.service")"
evidence

echo "=== stopped by the documented commands while the units stay"
rm -f "$BUS_DIR/factory.started"
pkill -f -- "--bus $BUS"
pkill -f board-server-root
expect_stays_down "the stopped bus with its units in place"

echo "=== started again"
construct-factory --miko
expect_up "the factory after its second start"
sleep 25

echo "=== removed by the documented commands"
systemctl --user stop "$LABEL.path" "$LABEL.service" || bad "stop was refused"
systemctl --user disable "$LABEL.path" "$LABEL.service" || bad "disable was refused"
rm "$UNITS/$LABEL.path" "$UNITS/$LABEL.service" || bad "the unit files were not there"
systemctl --user daemon-reload || bad "daemon-reload was refused"
if [ -n "$(pids)" ]; then ok "the bus stays up without its keep-alive: $(pids)"; else bad "the bus went down with its keep-alive"; fi
if [ -f "$BUS_DIR/factory.started" ]; then ok "the start mark is still there"; else bad "the start mark is gone"; fi

echo "=== killed after the removal, the start mark in place"
pkill -KILL -f -- "--bus $BUS"
expect_stays_down "the bus killed after the removal"

echo "=== the documented stop, then nothing is left"
rm -f "$BUS_DIR/factory.started"
pkill -f -- "--bus $BUS"
pkill -f board-server-root
sleep 5
expect_empty "unit files and enable links" "$(find "$HOME/.config/systemd" "/run/user/$(id -u)/systemd" -name "*$LABEL*" 2> /dev/null)"
expect_empty "units systemd knows" "$(systemctl --user list-units --all --no-legend "$LABEL*"; systemctl --user list-unit-files --no-legend "$LABEL*")"
expect_empty "processes" "$(ps -eo pid,args | grep -E -- "--bus|mikoshi-construct/dist|construct-factory|board-server-root" | grep -v grep)"

echo "=== $FAILURES failed"
[ "$FAILURES" -eq 0 ]
