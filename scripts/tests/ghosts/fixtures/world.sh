#!/usr/bin/env bash
set -euo pipefail

KINDS='ok tampered unapproved failing occupied with-matrix no-ladder no-result install-fails trailing-newline numeric-id install-unspawnable session-unspawnable two-implement journal-exists sketch sketch-no-line sketch-no-branch sketch-moved sketch-stale sketch-rebased sketch-rebased-changed sketch-rebased-reworded sketch-rebased-stale sketch-approved-unknown design-edited approval-old-rule args-elsewhere args-rewritten row-without-hashes expect expect-none expect-malformed expect-misplaced expect-steps expect-uncached steps-no-expect slow sketch-regenerated sketch-regenerated-check-fails no-start-line tree-gone tree-elsewhere ahead base-moved'
ARGS_BROKEN_KINDS='args-elsewhere args-rewritten row-without-hashes'
REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd -P)
ARGS_PATH=.construct/implement-args.json
NUMERIC_ID=272
SEALED_PATH_TAIL=/usr/bin:/bin
CLEAN_SKETCH_LINE='Sketch: none — world fixture'
EXPECT_FORECAST_LINE='expect: tokens ≈ 166k, minutes ≈ 12 — effort medium, n=61, median'
EXPECT_NONE_LINE='expect: none — n=3 for effort low'
EXPECT_MALFORMED_LINE='expect: tokens ≈ lots — effort medium, n=61, median'
EXPECT_MISPLACED_LINE='expect: none — written below the blank line'
EXPECT_STEPS_DESCRIPTION='by step (effort medium, median): preflight tokens ≈ 30k, minutes ≈ 0.5, p25–p75 20k–40k — n=5; design none — n=3 for medium/design; implement tokens ≈ 100k, minutes ≈ 5, p25–p75 100k–100k — n=5; verify tokens ≈ 20k, minutes ≈ 1, p25–p75 20k–20k — n=5'
EXPECT_UNCACHED_DESCRIPTION='by step (effort medium, median): preflight tokens ≈ 30k, minutes ≈ 0.5, p25–p75 30k–30k — n=5; design none — n=0 for medium/design; implement tokens ≈ 100k, minutes ≈ 5, p25–p75 100k–100k — n=5; verify tokens ≈ 20k, minutes ≈ 1, p25–p75 20k–20k — n=5'
CLEAN_SKETCH_REASON='world fixture'
UNKNOWN_SKETCH=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
FAILING_EXIT=3
SLOW_SECONDS=3
GENERATED_PATH=templates/attach/earlier-carriers.json
REGENERATED_CHECK_ERROR='stub check: templates/attach/earlier-carriers.json is not what the generator writes'

GHOST_ROWS_SCRIPT='
const fs = require("node:fs")
const [file, id] = process.argv.slice(1)
if (fs.existsSync(file)) {
  const db = new (require("node:sqlite").DatabaseSync)(file, { readOnly: true })
  for (const event of db.prepare("SELECT payload FROM events WHERE type = ? ORDER BY id").all("ghost.row")) {
    const payload = JSON.parse(event.payload)
    if (payload.id === id) console.log(payload.row)
  }
}
'

fail() {
  echo "world.sh $CHECK: $*" >&2
  exit 1
}

ghost_rows() {
  node -e "$GHOST_ROWS_SCRIPT" "$1/bus.db" "$2" 2>/dev/null
}

git_quiet() {
  git -c user.name=world -c user.email=world@example.invalid -c commit.gpgsign=false -c init.defaultBranch=main "$@" >/dev/null 2>&1
}

remove_world() {
  rm -rf "$1"
}

implement_sha() {
  printf '%s' "$(sed -n '/^\/implement /,$p' "$1")" | shasum -a 256 | cut -c1-64
}

approval_sha() {
  printf '%s' "$(sed -n '/^\/implement /,$p' "$1" | awk 'NR == 2 && /^Sketch: / { next } { print }')" | shasum -a 256 | cut -c1-64
}

approved_sketch_of_brief() {
  case $(sed -n '/^\/implement /,$p' "$1" | sed -n 2p) in
    'Sketch: sketch/'*) sed -n '/^\/implement /,$p' "$1" | sed -n 2p | sed 's/.* @ //' ;;
    *) echo none ;;
  esac
}

rebased_kind() {
  case $1 in sketch-rebased | sketch-rebased-changed | sketch-rebased-reworded | sketch-rebased-stale | sketch-regenerated | sketch-regenerated-check-fails) return 0 ;; *) return 1 ;; esac
}

regenerated_kind() {
  case $1 in sketch-regenerated | sketch-regenerated-check-fails) return 0 ;; *) return 1 ;; esac
}

sketch_world_kind() {
  case $1 in sketch | sketch-no-branch | sketch-moved | sketch-stale | sketch-rebased | sketch-rebased-changed | sketch-rebased-reworded | sketch-rebased-stale | sketch-regenerated | sketch-regenerated-check-fails | sketch-approved-unknown | design-edited) return 0 ;; *) return 1 ;; esac
}

approved_sha() {
  sed -n 's/.*sha256: *\([0-9a-f]\{64\}\).*/\1/p' "$1" | head -n 1
}

origin_sha() {
  git -C "$1/origin.git" rev-parse main
}

ids_for_kind() {
  if [ "$1" = numeric-id ]; then echo "g1 $NUMERIC_ID"; else echo 'g1 g2'; fi
}

ids_of() {
  cat "$1/.world/ids"
}

card_of() {
  case $1 in g*) echo "90${1#g}" ;; *) echo "$1" ;; esac
}

card_line_of() {
  printf '#%s world-%s [implement/ghosts/S/ladder/owner] · depends — · blocks —' "$(card_of "$1")" "$1"
}

task_branch_of() {
  echo "task/$1"
}

started_in_world() {
  [ "$2" != g2 ] || [ "$(cat "$1/.world/kind")" != no-start-line ]
}

write_start_lines() {
  local W=$1 kind=$2 id
  for id in $(ids_of "$W"); do
    started_in_world "$W" "$id" || continue
    git_quiet -C "$W/main" worktree add -b "$(task_branch_of "$id")" "$W/wt-$id" origin/main
    printf '{"event":"path","task":"%s","path":"ladder","started":"2026-10-06T08:00:00.000Z","worktree":"%s","branch":"%s","ts":"2026-10-06T08:00:00.000Z"}\n' "$(card_of "$id")" "$W/wt-$id" "$(task_branch_of "$id")" >>"$W/handoff/ghosts.jsonl"
  done
  case $kind in
    occupied) echo occupied >"$W/wt-g2/keep.txt" ;;
    tree-gone) git_quiet -C "$W/main" worktree remove --force "$W/wt-g2" ;;
    tree-elsewhere) git_quiet -C "$W/wt-g2" checkout -b elsewhere ;;
    ahead) echo ahead >"$W/wt-g2/ahead.txt" && git_quiet -C "$W/wt-g2" add ahead.txt && git_quiet -C "$W/wt-g2" commit -m ahead ;;
  esac
  cp "$W/handoff/ghosts.jsonl" "$W/.world/ghosts.jsonl"
}

approved_sketch_for() {
  local W=$1 id=$2 kind
  kind=$(cat "$W/.world/kind")
  if [ "$id" = g2 ] && rebased_kind "$kind"; then cat "$W/.world/sketch-approved"; return; fi
  if [ "$id" = g2 ] && [ "$kind" = sketch-approved-unknown ]; then printf '%s\n' "$UNKNOWN_SKETCH"; return; fi
  approved_sketch_of_brief "$W/handoff/brief-$id.md"
}

write_approval() {
  local W=$1 id=$2
  if [ "$id" = g2 ] && [ "$(cat "$W/.world/kind")" = approval-old-rule ]; then
    printf 'approved /implement text sha256: %s (2026-09-27, world; sketch none)\n' "$(implement_sha "$W/handoff/brief-$id.md")" >"$W/handoff/brief-$id.approved-sha256"
    return
  fi
  printf 'approved /implement text sha256: %s sketch: %s (2026-10-04, world)\n' "$(approval_sha "$W/handoff/brief-$id.md")" "$(approved_sketch_for "$W" "$id")" >"$W/handoff/brief-$id.approved-sha256"
}

sketch_line_for() {
  local W=$1 id=$2 kind
  kind=$(cat "$W/.world/kind")
  if [ "$id" != g2 ]; then echo "$CLEAN_SKETCH_LINE"; return; fi
  case $kind in
    sketch | sketch-no-branch | sketch-stale | sketch-rebased | sketch-rebased-changed | sketch-rebased-reworded | sketch-rebased-stale | sketch-regenerated | sketch-regenerated-check-fails | sketch-approved-unknown | design-edited) echo "Sketch: sketch/g2 @ $(cat "$W/.world/sketch-tip")" ;;
    sketch-moved) echo "Sketch: sketch/g2 @ $(cat "$W/.world/sketch-parent")" ;;
    sketch-no-line) echo '' ;;
    *) echo "$CLEAN_SKETCH_LINE" ;;
  esac
}

expect_lines_for() {
  [ "$2" = g2 ] || return 0
  case $(cat "$1/.world/kind") in
    expect | expect-steps | expect-uncached) printf '\n%s' "$EXPECT_FORECAST_LINE" ;;
    expect-none) printf '\n%s' "$EXPECT_NONE_LINE" ;;
    expect-malformed) printf '\n%s' "$EXPECT_MALFORMED_LINE" ;;
    expect-misplaced) printf '\n\n%s' "$EXPECT_MISPLACED_LINE" ;;
  esac
}

write_brief() {
  local W=$1 id=$2 text sketch_line
  sketch_line=$(sketch_line_for "$W" "$id")$(expect_lines_for "$W" "$id")
  cat >"$W/handoff/brief-$id.md" <<EOF
# Brief $id (world fixture)

The header is not part of the approved text; the text below is sent as /implement to the session.

---

/implement Ghost $id: print \`hello $id\` with "double" and 'single' quotes; it's fine.
$sketch_line

Design:
- A line with a backslash \\ and a dollar \$HOME that must stay literal.

Acceptance: the ghost prints hello — witness: \`echo "hello $id"\`
EOF
  text=$(cat "$W/handoff/brief-$id.md")
  printf '%s' "$text" >"$W/handoff/brief-$id.md"
  write_approval "$W" "$id"
}

write_step_sample() {
  local W=$1 n
  for n in 1 2 3 4 5; do
    printf '{"run":"wf_s%s","at":"2026-09-26T1%s:00:00.000Z","task":"a sampled run","effort":"medium","status":"done","rung":"medium","attempts":[{"rung":1,"effort":"medium","outcome":"done","reason":""}],"agents":4,"tokens":180000,"toolUses":9,"seconds":420}\n' "$n" "$n" >>"$W/main/.construct/runs.jsonl"
    if [ "$n" -le 3 ]; then design=',{"step":"design","role":"architect","attempt":1,"effort":null,"tokens":90000,"seconds":200}'; else design=''; fi
    printf '{"v":1,"run":"wf_s%s","steps":[{"step":"preflight","role":"harness","attempt":1,"effort":null,"tokens":%s0000,"seconds":30}%s,{"step":"implement","role":"implementer","attempt":1,"effort":"medium","tokens":100000,"seconds":300},{"step":"verify","role":"harness","attempt":1,"effort":null,"tokens":20000,"seconds":60}]}\n' "$n" "$n" "$design" >>"$W/main/.construct/steps.jsonl"
  done
  printf '%s\n' '{"v":1,"run":"run-old","steps":[]}' >>"$W/main/.construct/steps.jsonl"
  cp "$W/main/.construct/steps.jsonl" "$W/.world/steps.jsonl"
}

write_transcript_agent() {
  local dir=$1 index=$2 type=$3 phase=$4 label=$5 cache_write=$6 output=$7 start=$8 end=$9
  printf '{"type":"user","timestamp":"2026-09-26T%s.000Z","message":{"role":"user","content":"the prompt"}}\n{"type":"assistant","requestId":"req_%s","timestamp":"2026-09-26T%s.000Z","message":{"role":"assistant","model":"sonnet","usage":{"input_tokens":0,"cache_creation_input_tokens":%s,"cache_read_input_tokens":0,"output_tokens":%s}}}\n' "$start" "$index" "$end" "$cache_write" "$output" >"$dir/agent-$index.jsonl"
  printf '{"description":"%s","agentType":"%s","workflowPhase":"%s"}\n' "$label" "$type" "$phase" >"$dir/agent-$index.meta.json"
}

write_transcript_sample() {
  local W=$1 n dir
  for n in 1 2 3 4 5; do
    printf '{"run":"wf_u%s","at":"2026-09-26T1%s:00:00.000Z","task":"an uncached run","effort":"medium","status":"done","rung":"medium","attempts":[{"rung":1,"effort":"medium","outcome":"done","reason":""}],"agents":3,"tokens":150000,"toolUses":9,"seconds":430}\n' "$n" "$n" >>"$W/main/.construct/runs.jsonl"
    dir="$W/home/.claude/projects/-world-main/session-1/subagents/workflows/wf_u$n"
    mkdir -p "$dir"
    write_transcript_agent "$dir" 1 harness Preflight preflight 29000 1000 10:00:00 10:00:30
    write_transcript_agent "$dir" 2 implementer Implement 'implement 1/1 @ medium' 99000 1000 10:01:00 10:06:00
    write_transcript_agent "$dir" 3 harness Verify 'verify 1/1' 19000 1000 10:06:10 10:07:10
  done
}

insert_header_implement_line() {
  local W=$1 id=$2
  awk 'NR == 4 { print "/implement regex wrapped out of the header prose above, not the text to run" } { print }' "$W/handoff/brief-$id.md" >"$W/.world/brief-$id.two"
  printf '%s' "$(cat "$W/.world/brief-$id.two")" >"$W/handoff/brief-$id.md"
  write_approval "$W" "$id"
}

write_status() {
  local W=$1 kind=$2 base
  base=$(git -C "$W/main" rev-parse --short HEAD)
  {
    cat <<'EOF'
# Ghosts — window status

Machine-readable. One row per window; **each window edits only its own row**, with a one-line replacement, never by
rewriting the file.

| window | tree | state | sha | task start | waits for | updated |
|---|---|---|---|---|---|---|
| A | — | free | bc27f2c | — | window B's ladder | 2026-09-27 21:26 |
|  C  |   —   | free |  9513121 | —  |   (by A)  window closed;  uneven   spaces | 2026-09-27 19:08 |
EOF
    if [ "$kind" = occupied ]; then
      printf '| ghost-g1 | %s | writing | %s | 2026-09-27 20:00 | /implement brief-g1.md, session 00000000-0000-4000-8000-000000000000 | 2026-09-27 20:00 |\n' "$W/wt-g1" "$base"
    fi
    cat <<'EOF'

| policy | value | set by | updated |
|---|---|---|---|
| release-gate | the next release follows the merge of the whole chain | Eli | 2026-09-27 20:41 |
| owner-merges | `owner-merges.md` next to this file | Eli | 2026-09-27 18:50 |
EOF
  } >"$W/handoff/status.md"
}

write_results() {
  local W=$1
  printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":9.99,"num_turns":99,"duration_ms":99999,"usage":{"input_tokens":999,"output_tokens":999}}' >"$W/.world/result-g1-early.json"
  printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.5,"num_turns":7,"duration_ms":1000,"usage":{"input_tokens":11,"output_tokens":22,"cache_read_input_tokens":33}}' >"$W/.world/result-g1.json"
  printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.25,"num_turns":3,"duration_ms":500,"usage":{"input_tokens":44,"output_tokens":55}}' >"$W/.world/result-g2.json"
  if [ "$(cat "$W/.world/kind")" = numeric-id ]; then
    printf '%s\n' '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.75,"num_turns":5,"duration_ms":700,"usage":{"input_tokens":66,"output_tokens":77}}' >"$W/.world/result-$NUMERIC_ID.json"
  fi
}

write_stub() {
  local W=$1
  printf '#!/usr/bin/env bash\nset -euo pipefail\nW=%q\nFAILING_EXIT=%q\nSLOW_SECONDS=%q\nCHECK_ACCEPTANCE=%q\nARGS_PATH=%q\nGHOST_ROWS_SCRIPT=%q\n' "$W" "$FAILING_EXIT" "$SLOW_SECONDS" "$REPO_ROOT/scripts/construct/check-acceptance.mjs" "$ARGS_PATH" "$GHOST_ROWS_SCRIPT" >"$W/bin/claude"
  cat >>"$W/bin/claude" <<'EOF'
ghost=$(basename "$PWD")
id=${ghost#wt-}
kind=$(cat "$W/.world/kind")
dir="$W/stub/$ghost"
mkdir -p "$dir"
[ "$kind" = slow ] && sleep "$SLOW_SECONDS"
printf '%s\0' "$@" >"$dir/argv"
pwd -P >"$dir/cwd"
printf '%s\n' "${CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS-unset}" >"$dir/ceiling"
node -e "$GHOST_ROWS_SCRIPT" "$W/bus.db" "$id" >"$dir/rows-at-start" 2>/dev/null || true
if [ -f "$PWD/.ghost-installed" ]; then echo yes; else echo no; fi >"$dir/installed-at-start"
if [ -f "$PWD/.construct/implement-agreed.txt" ]; then cp "$PWD/.construct/implement-agreed.txt" "$dir/agreed-at-start"; fi
: >"$dir/stdout"
emit() { printf '%s\n' "$1" >>"$dir/stdout"; printf '%s\n' "$1"; }
emit "{\"type\":\"system\",\"subtype\":\"init\",\"ghost\":\"$ghost\"}"
[ "$id" = g1 ] && emit "$(cat "$W/.world/result-g1-early.json")"
emit "{\"type\":\"user\",\"ghost\":\"$ghost\",\"timestamp\":\"2026-09-27T20:00:00.000Z\"}"
emit "{\"type\":\"assistant\",\"ghost\":\"$ghost\",\"timestamp\":\"2026-09-27T20:07:10.500Z\"}"
agreed=.construct/implement-agreed.txt
if [ "$kind" = args-elsewhere ] && [ "$id" = g2 ]; then
  sed 's/^\/implement Ghost g2:/\/implement Ghost g2, changed after approval:/' "$agreed" >"$dir/agreed-elsewhere.txt"
  agreed="$dir/agreed-elsewhere.txt"
fi
node "$CHECK_ACCEPTANCE" build --brief "$agreed" --out "$ARGS_PATH" >"$dir/handle"
handle_field() { node -e 'process.stdout.write(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8"))[process.argv[2]])' "$dir/handle" "$1"; }
hashes=",\"agreedSha256\":\"$(handle_field agreedSha256)\",\"argsSha256\":\"$(handle_field argsSha256)\""
[ "$kind" = row-without-hashes ] && [ "$id" = g2 ] && hashes=''
status=done
[ "$kind" = failing ] && [ "$id" = g2 ] && status=failed
[ "$kind" = base-moved ] && [ "$id" = g2 ] && status='base moved'
[ "$kind" = no-ladder ] && [ "$id" = g2 ] && status=none
if [ "$status" != none ]; then
  attempts='[{"rung":1,"effort":"low","outcome":"done","reason":""}]'
  [ "$id" = g1 ] && attempts='[{"rung":1,"effort":"low","outcome":"harness failed","reason":""},{"rung":2,"effort":"medium","outcome":"done","reason":""}]'
  printf '{"run":"run-%s","at":"2026-09-27T20:00:00.000Z","task":"Ghost %s","effort":"low","status":"%s","rung":"low","attempts":%s,"agents":3,"tokens":100,"toolUses":4,"seconds":10%s}\n' "$id" "$id" "$status" "$attempts" "$hashes" >>"$PWD/.construct/runs.jsonl"
fi
if [ "$kind" = args-rewritten ] && [ "$id" = g2 ]; then
  node -e 'const fs = require("node:fs"); fs.writeFileSync(process.argv[1], JSON.stringify(JSON.parse(fs.readFileSync(process.argv[1], "utf8")), null, 2))' "$ARGS_PATH"
fi
if ! { [ "$kind" = no-result ] && [ "$id" = g2 ]; }; then
  emit "$(cat "$W/.world/result-$id.json")"
fi
[ "$kind" = failing ] && [ "$id" = g2 ] && exit "$FAILING_EXIT"
exit 0
EOF
  chmod +x "$W/bin/claude"

  printf '#!/usr/bin/env bash\nset -euo pipefail\nW=%q\nREAL_PNPM=%q\n' "$W" "$(command -v pnpm)" >"$W/bin/pnpm"
  cat >>"$W/bin/pnpm" <<'EOF'
if [ "$#" -eq 2 ] && [ "$1" = install ] && [ "$2" = --frozen-lockfile ]; then
  ghost=$(basename "$PWD")
  dir="$W/stub/$ghost"
  mkdir -p "$dir"
  printf '%s\0' "$@" >"$dir/pnpm-argv"
  pwd -P >"$dir/pnpm-cwd"
  echo "stub install in $ghost"
  if [ "$(cat "$W/.world/kind")" = session-unspawnable ] && [ "$ghost" = wt-g2 ]; then
    waited=0
    while [ ! -f "$W/stub/wt-g1/argv" ]; do
      if [ "$waited" -ge 300 ]; then
        echo 'stub install gave up: the session of g1 did not start while g2 was installing' >&2
        exit 1
      fi
      sleep 0.1
      waited=$((waited + 1))
    done
    rm -f "$W/bin/claude"
  fi
  if [ "$(cat "$W/.world/kind")" = install-fails ] && [ "$ghost" = wt-g2 ]; then
    echo 'stub install failed: lockfile out of date' >&2
    exit 1
  fi
  touch "$PWD/.ghost-installed"
  exit 0
fi
if [ "$*" = 'exec node --import tsx scripts/attach/earlier-carriers.ts --check' ]; then
  ghost=$(basename "$PWD")
  dir="$W/stub/$ghost"
  mkdir -p "$dir"
  printf '%s\0' "$@" >"$dir/check-argv"
  pwd -P >"$dir/check-cwd"
  git rev-parse HEAD >"$dir/check-head"
  if [ -f "$PWD/.ghost-installed" ]; then echo yes; else echo no; fi >"$dir/installed-at-check"
  if [ "$(cat "$W/.world/kind")" = sketch-regenerated-check-fails ]; then
    echo 'stub check: templates/attach/earlier-carriers.json is not what the generator writes' >&2
    exit 1
  fi
  exit 0
fi
exec "$REAL_PNPM" "$@"
EOF
  chmod +x "$W/bin/pnpm"
}

seal_path() {
  local W=$1 kind=$2
  ln -s "$(command -v node)" "$W/bin/node"
  ln -s "$(command -v git)" "$W/bin/git"
  case $kind in
    install-unspawnable) rm "$W/bin/pnpm" ;;
    session-unspawnable) mv "$W/bin/claude" "$W/.world/claude" && ln -s "$W/.world/claude" "$W/bin/claude" ;;
  esac
  echo "$W/bin:$SEALED_PATH_TAIL" >"$W/.world/sealed-path"
}

write_matrix() {
  local W=$1
  cat >"$W/matrix.json" <<'EOF'
{
  "vocabulary": [],
  "rows": [
    { "task": "g0", "class": "R1", "contour": { "after": [], "parallelWith": [], "worktree": "../mc-g0", "locks": [], "executor": "ladder", "merge": "auto", "capabilities": [], "notes": [] } },
    { "task": "g1", "class": "R2", "contour": { "after": ["PR #1"], "parallelWith": [], "worktree": "../mc-g1", "locks": [], "executor": "ladder", "merge": "auto", "capabilities": ["need code change"], "notes": [] } }
  ],
  "notChecked": []
}
EOF
}

write_numeric_matrix() {
  local W=$1
  cat >"$W/matrix.json" <<EOF
{
  "vocabulary": [],
  "rows": [
    { "task": "$NUMERIC_ID", "class": "R7 bare-number decoy", "contour": { "after": [], "parallelWith": [], "worktree": "../mc-decoy-bare", "locks": [], "executor": "ladder", "merge": "auto", "capabilities": [], "notes": ["decoy"] } },
    { "task": "#g1", "class": "R8 hash-prefix decoy", "contour": { "after": [], "parallelWith": [], "worktree": "../mc-decoy-hash", "locks": [], "executor": "ladder", "merge": "auto", "capabilities": [], "notes": ["decoy"] } },
    { "task": "#$NUMERIC_ID", "class": "R3", "contour": { "after": ["PR #2"], "parallelWith": ["g1"], "worktree": "../mc-$NUMERIC_ID", "locks": [], "executor": "ladder", "merge": "owner", "capabilities": [], "notes": [] } },
    { "task": "g1", "class": "R2", "contour": { "after": ["PR #1"], "parallelWith": [], "worktree": "../mc-g1", "locks": [], "executor": "ladder", "merge": "auto", "capabilities": ["need code change"], "notes": [] } }
  ],
  "notChecked": []
}
EOF
}

write_tasks() {
  local W=$1 kind=$2 matrix='' id sep='' entries=''
  case $kind in with-matrix | numeric-id) matrix="\"matrix\": \"$W/matrix.json\", " ;; esac
  for id in $(ids_of "$W"); do
    entries="$entries$sep  { \"id\": \"$id\", \"brief\": \"$W/handoff/brief-$id.md\", \"card\": \"$(card_line_of "$id")\" }"
    sep=$',\n'
  done
  cat >"$W/tasks.json" <<EOF
{ "repo": "$W/main", "status": "$W/handoff/status.md", "out": "$W/handoff", $matrix"tasks": [
$entries
] }
EOF
}

commit_sketch_in_seed() {
  local W=$1 seed="$1/.world/seed" parent=$2 content=${3:-sketch g2} message=${4:-sketch g2} date=${5:-} generated=${6:-}
  git_quiet -C "$seed" checkout -q --detach "$parent"
  echo "$content" >"$seed/sketch.txt"
  git_quiet -C "$seed" add sketch.txt
  if [ -n "$generated" ]; then
    mkdir -p "$seed/$(dirname "$GENERATED_PATH")"
    echo "$generated" >"$seed/$GENERATED_PATH"
    git_quiet -C "$seed" add "$GENERATED_PATH"
  fi
  if [ -n "$date" ]; then
    GIT_COMMITTER_DATE=$date GIT_AUTHOR_DATE=$date git_quiet -C "$seed" commit -m "$message"
  else
    git_quiet -C "$seed" commit -m "$message"
  fi
  git -C "$seed" rev-parse HEAD >"$W/.world/sketch-tip"
  git -C "$seed" rev-parse "$parent" >"$W/.world/sketch-parent"
  git_quiet -C "$seed" checkout -q main
}

make_sketch() {
  local W=$1 kind=$2 seed="$1/.world/seed" parent=main
  sketch_world_kind "$kind" || return 0
  [ "$kind" = sketch-stale ] && parent='main~1'
  if regenerated_kind "$kind"; then
    commit_sketch_in_seed "$W" 'main~1' 'sketch g2' 'sketch g2' '' '["approved"]'
    cp "$W/.world/sketch-tip" "$W/.world/sketch-approved"
    git_quiet -C "$seed" push "$W/main" "$(cat "$W/.world/sketch-approved"):refs/world/approved"
    commit_sketch_in_seed "$W" main 'sketch g2' 'sketch g2' '' '["approved","regenerated on main"]'
  elif rebased_kind "$kind"; then
    commit_sketch_in_seed "$W" 'main~1'
    cp "$W/.world/sketch-tip" "$W/.world/sketch-approved"
    git_quiet -C "$seed" push "$W/main" "$(cat "$W/.world/sketch-approved"):refs/world/approved"
    case $kind in
      sketch-rebased-changed) commit_sketch_in_seed "$W" main 'sketch g2 edited' ;;
      sketch-rebased-reworded) commit_sketch_in_seed "$W" main 'sketch g2' 'sketch g2, reworded' ;;
      sketch-rebased-stale) commit_sketch_in_seed "$W" 'main~1' 'sketch g2' 'sketch g2' 2026-01-01T00:00:00Z ;;
      *) commit_sketch_in_seed "$W" main ;;
    esac
  else
    commit_sketch_in_seed "$W" "$parent"
    cp "$W/.world/sketch-tip" "$W/.world/sketch-approved"
  fi
  case $kind in
    sketch-no-branch) ;;
    *) git_quiet -C "$seed" push "$W/main" "$(cat "$W/.world/sketch-tip"):refs/heads/sketch/g2" ;;
  esac
}

new_world() {
  local kind=$1 W
  case " $KINDS " in *" $kind "*) ;; *) echo "world.sh new: unknown kind '$kind' (one of: $KINDS)" >&2; exit 2 ;; esac
  W=$(cd "$(mktemp -d "${TMPDIR:-/tmp}/ghost-world.XXXXXX")" && pwd -P)
  trap "remove_world $(printf %q "$W")" EXIT
  mkdir -p "$W/.world" "$W/handoff" "$W/bin" "$W/stub"

  git_quiet init --bare "$W/origin.git"
  git_quiet clone "$W/origin.git" "$W/.world/seed"
  echo one >"$W/.world/seed/file.txt"
  printf '%s\n' '{"harness":{"command":"pnpm run quality"}}' >"$W/.world/seed/construct.json"
  mkdir -p "$W/.world/seed/.construct"
  printf '%s\n' '{"run":"run-old","at":"2026-09-26T10:00:00.000Z","task":"an earlier run","effort":"low","status":"done","rung":"low","attempts":[{"rung":1,"effort":"low","outcome":"done","reason":""}],"agents":3,"tokens":100,"toolUses":4,"seconds":10}' >"$W/.world/seed/.construct/runs.jsonl"
  git_quiet -C "$W/.world/seed" add file.txt construct.json .construct/runs.jsonl
  git_quiet -C "$W/.world/seed" commit -m one
  git_quiet -C "$W/.world/seed" push origin HEAD:main
  git_quiet clone "$W/origin.git" "$W/main"
  echo two >>"$W/.world/seed/file.txt"
  git_quiet -C "$W/.world/seed" commit -am two
  git_quiet -C "$W/.world/seed" push origin HEAD:main

  echo "$kind" >"$W/.world/kind"
  make_sketch "$W" "$kind"
  ids_for_kind "$kind" >"$W/.world/ids"
  for id in $(ids_of "$W"); do write_brief "$W" "$id"; done
  case $kind in
    design-edited) sed -i.bak 's/^- A line with a backslash/- A line, edited after approval, with a backslash/' "$W/handoff/brief-g2.md" && rm "$W/handoff/brief-g2.md.bak" ;;
    tampered) sed -i.bak 's/^\/implement Ghost g2:/\/implement Ghost g3:/' "$W/handoff/brief-g2.md" && rm "$W/handoff/brief-g2.md.bak" ;;
    unapproved) rm "$W/handoff/brief-g2.approved-sha256" ;;
    trailing-newline) printf '\n\n\n' >>"$W/handoff/brief-g2.md" ;;
    two-implement) insert_header_implement_line "$W" g2 ;;
    expect-steps) printf '\n\nEffort: medium — the world samples five medium runs' >>"$W/handoff/brief-g2.md" && write_approval "$W" g2 && write_step_sample "$W" ;;
    steps-no-expect) printf '\n\nEffort: medium — the world samples five medium runs' >>"$W/handoff/brief-g2.md" && write_approval "$W" g2 && write_step_sample "$W" ;;
    expect-uncached) printf '\n\nEffort: medium — the world samples five medium runs' >>"$W/handoff/brief-g2.md" && write_approval "$W" g2 && write_transcript_sample "$W" ;;
    journal-exists) printf '%s\n' '{"event":"review","task":"g0","verdict":"changes","ts":"2026-09-27T20:00:00.000Z"}' >"$W/handoff/ghosts.jsonl" ;;
  esac
  echo "$kind" >"$W/.world/kind"
  write_status "$W" "$kind"
  write_results "$W"
  write_stub "$W"
  case $kind in install-unspawnable | session-unspawnable) seal_path "$W" "$kind" ;; esac
  if [ "$kind" = numeric-id ]; then write_numeric_matrix "$W"; else write_matrix "$W"; fi
  write_tasks "$W" "$kind"
  write_start_lines "$W" "$kind"

  cp "$W/handoff/status.md" "$W/.world/status.md"
  (cd "$W" && ls -d wt-* 2>/dev/null || true) >"$W/.world/wt-before"
  git -C "$W/main" worktree list --porcelain >"$W/.world/worktrees-before"
  git -C "$W/main" for-each-ref --format='%(refname) %(objectname)' refs/heads >"$W/.world/branches-before"
  trap - EXIT
  echo "$W"
}

expected_exit() {
  if [ "$(cat "$1/.world/kind")" = failing ] && [ "$2" = g2 ]; then echo $FAILING_EXIT; else echo 0; fi
}

read_argv() {
  ARGV=()
  local item
  while IFS= read -r -d '' item; do ARGV+=("$item"); done <"$1"
}

session_of() {
  read_argv "$1/stub/wt-$2/argv"
  echo "${ARGV[10]:-}"
}

output_has() {
  grep -qF -- "$2" "$1/launch.out" || fail "launch.out does not contain '$2'"
}

sketch_task_in() {
  case $(cat "$1/.world/kind") in sketch | sketch-rebased | sketch-regenerated | sketch-regenerated-check-fails) [ "$2" = g2 ] ;; *) false ;; esac
}

expected_sketch_description() {
  if sketch_task_in "$1" "$2" && regenerated_kind "$(cat "$1/.world/kind")"; then
    echo "from sketch sketch/g2 @ $(cut -c1-7 "$1/.world/sketch-tip"), approved $(cut -c1-7 "$1/.world/sketch-approved") with range-diff all = outside $GENERATED_PATH, whose check runs in the worktree after install"
  elif sketch_task_in "$1" "$2" && [ "$(cat "$1/.world/kind")" = sketch-rebased ]; then
    echo "from sketch sketch/g2 @ $(cut -c1-7 "$1/.world/sketch-tip"), approved $(cut -c1-7 "$1/.world/sketch-approved") with range-diff all ="
  elif sketch_task_in "$1" "$2"; then
    echo "from sketch sketch/g2 @ $(cut -c1-7 "$1/.world/sketch-tip")"
  else
    echo "clean tree ($CLEAN_SKETCH_REASON)"
  fi
}

expected_expect_description() {
  case "$(cat "$1/.world/kind"):$2" in
    expect:g2) echo "expect ${EXPECT_FORECAST_LINE#expect: }" ;;
    expect-steps:g2) echo "expect ${EXPECT_FORECAST_LINE#expect: }; $EXPECT_STEPS_DESCRIPTION" ;;
    expect-uncached:g2) echo "expect ${EXPECT_FORECAST_LINE#expect: }; $EXPECT_UNCACHED_DESCRIPTION" ;;
    steps-no-expect:g2) echo "expect not recorded in the brief; $EXPECT_STEPS_DESCRIPTION" ;;
    expect-none:g2) echo "expect ${EXPECT_NONE_LINE#expect: }" ;;
    *) echo 'expect not recorded in the brief' ;;
  esac
}

block_field() {
  awk -v title="---- ghosts:launch $2 " -v field="$3" '
    index($0, title) == 1 { inside = 1; next }
    /^-{4} / { inside = 0 }
    inside && index($0, field " ") == 1 { sub(/^[A-Z]+ +\| /, ""); print; exit }
  ' "$1/launch.out"
}

task_block_expects() {
  local action expect
  action=$(block_field "$1" "$2" ACTION)
  [[ $action == "$2: /implement "* ]] || fail "the ACTION of $2 does not start '$2: /implement': '$action'"
  expect=$(block_field "$1" "$2" EXPECT)
  [ "$expect" = "$3" ] || fail "the EXPECT of $2 is not '$3': '$expect'"
  [ -n "$(block_field "$1" "$2" CONTRACT)" ] || fail "the block of $2 has no CONTRACT"
  [ -n "$(block_field "$1" "$2" RESULT)" ] || fail "the block of $2 has no RESULT"
}

check_decision() {
  local W=$1 sha id
  [ -f "$W/launch.out" ] || fail "no $W/launch.out"
  grep -qx 'DECISION: open 2 sessions' "$W/launch.out" || fail "no line 'DECISION: open 2 sessions'"
  sha=$(origin_sha "$W")
  for id in $(ids_of "$W"); do
    output_has "$W" "$W/handoff/brief-$id.md"
    output_has "$W" "$W/wt-$id"
    output_has "$W" "$(task_branch_of "$id")"
    output_has "$W" "${sha:0:7}"
    output_has "$W" "$(approved_sha "$W/handoff/brief-$id.approved-sha256" | cut -c1-7)"
    output_has "$W" "$W/handoff/ghost-$id.jsonl"
    output_has "$W" "@ ${sha:0:7} $(expected_sketch_description "$W" "$id"), report $W/handoff/ghost-$id.jsonl"
    task_block_expects "$W" "$id" "$(expected_expect_description "$W" "$id")"
  done
}

check_untouched() {
  local W=$1 now
  now=$(cd "$W" && ls -d wt-* 2>/dev/null || true)
  [ "$now" = "$(cat "$W/.world/wt-before")" ] || fail "worktree paths changed: before '$(tr '\n' ' ' <"$W/.world/wt-before")', now '$(echo "$now" | tr '\n' ' ')'"
  [ -z "$(git -C "$W/main" branch --list 'ghost/*')" ] || fail "ghost/* branches exist: $(git -C "$W/main" branch --list 'ghost/*' | tr '\n' ' ')"
  git -C "$W/main" worktree list --porcelain | cmp -s - "$W/.world/worktrees-before" || fail "the worktrees changed: $(git -C "$W/main" worktree list | tr '\n' ';')"
  git -C "$W/main" for-each-ref --format='%(refname) %(objectname)' refs/heads | cmp -s - "$W/.world/branches-before" || fail "a branch was cut or moved: $(git -C "$W/main" for-each-ref --format='%(refname) %(objectname)' refs/heads | tr '\n' ';')"
  cmp -s "$W/.world/status.md" "$W/handoff/status.md" || fail "status.md differs from the original"
  [ -z "$(ls -A "$W/stub")" ] || fail "the stub ran: $(ls -A "$W/stub" | tr '\n' ' ')"
  [ -z "$(cd "$W/handoff" && ls ghost-*.jsonl 2>/dev/null || true)" ] || fail "a ghost-*.jsonl exists in $W/handoff"
  [ "$(cat "$W/.world/kind")" != expect-uncached ] || [ ! -e "$W/main/.construct/steps.jsonl" ] || fail "the step cache was written before the yes confirmation"
  [ ! -f "$W/.world/steps.jsonl" ] || cmp -s "$W/.world/steps.jsonl" "$W/main/.construct/steps.jsonl" || fail "the step cache differs from the one the world wrote"
}

check_refused() {
  local W=$1 kind
  [ -f "$W/launch.out" ] || fail "no $W/launch.out"
  ! grep -q 'DECISION:' "$W/launch.out" || fail "launch.out has a DECISION: line"
  kind=$(cat "$W/.world/kind")
  [ "$kind" = ahead ] || ! grep -qF 'carries commits that neither' "$W/launch.out" || fail "launch.out refuses a tree as ahead in kind $kind, whose tree carries no commit of its own"
  case $kind in
    tampered)
      output_has "$W" "brief-g2.md"
      output_has "$W" "$(approved_sha "$W/handoff/brief-g2.approved-sha256")"
      output_has "$W" "$(approval_sha "$W/handoff/brief-g2.md")"
      ;;
    design-edited)
      output_has "$W" "task g2: $W/handoff/brief-g2.md: the /implement text does not match the approved hash (approved $(approved_sha "$W/handoff/brief-g2.approved-sha256"), actual $(approval_sha "$W/handoff/brief-g2.md"))"
      ;;
    approval-old-rule)
      output_has "$W" "task g2: $W/handoff/brief-g2.md: brief-g2.approved-sha256 names no 'sketch: <40-hex sha|none>': it was written when the Sketch: line was part of the hash; re-approve the brief with pnpm ghosts:hash"
      ;;
    sketch-rebased-changed | sketch-rebased-reworded)
      output_has "$W" "task g2: the sketch $(cut -c1-7 "$W/.world/sketch-tip") is not the approved $(cut -c1-7 "$W/.world/sketch-approved") rebased: git range-diff shows '"
      output_has "$W" "' for 1 launched commits, not every one '='; re-approve the brief"
      [ "$kind" != sketch-rebased-reworded ] || output_has "$W" "git range-diff shows '!' for 1 launched commits"
      ;;
    sketch-approved-unknown)
      output_has "$W" "task g2: git range-diff cannot compare the approved sketch ${UNKNOWN_SKETCH:0:7} with $(cut -c1-7 "$W/.world/sketch-tip") (${UNKNOWN_SKETCH:0:7} is not in the repository); re-approve the brief"
      ;;
    unapproved)
      output_has "$W" "brief-g2.md"
      grep -qiF 'no approval' "$W/launch.out" || fail "launch.out does not say 'no approval'"
      ;;
    occupied)
      output_has "$W" "task g2: the tree $W/wt-g2 that task:start cut for card #902 has 1 changed paths; commit or reset them before a Ghost runs there"
      output_has "$W" "ghost-g1"
      output_has "$W" "writing"
      ;;
    no-start-line)
      output_has "$W" "task g2: card #902 has no task:start line in $W/handoff/ghosts.jsonl; start it with pnpm task:start <branch> --card \"$(card_line_of g2)\" before a Ghost runs on it"
      ! grep -qF 'task g1:' "$W/launch.out" || fail "launch.out refuses g1, whose card has a task:start line"
      ;;
    tree-gone)
      output_has "$W" "task g2: the tree $W/wt-g2 that task:start cut for card #902 does not exist"
      ;;
    tree-elsewhere)
      output_has "$W" "task g2: the tree $W/wt-g2 that task:start cut for card #902 is on elsewhere, not on task/g2"
      ;;
    ahead)
      output_has "$W" "task g2: task/g2 in $W/wt-g2 carries commits that neither origin/main $(origin_sha "$W" | cut -c1-7) nor the sketch holds, and the Ghost would drop them"
      ;;
    two-implement)
      check_refused_two_implement "$W"
      ;;
    sketch-no-line)
      output_has "$W" "task g2: $W/handoff/brief-g2.md: line 2 of the /implement text does not start with 'Sketch: '"
      ;;
    sketch-no-branch)
      output_has "$W" "task g2: sketch branch sketch/g2 does not exist in $W/main"
      ;;
    sketch-moved)
      output_has "$W" "task g2: sketch branch sketch/g2 is at $(cat "$W/.world/sketch-tip"), not the $(cat "$W/.world/sketch-parent") the brief names"
      ;;
    expect-malformed)
      output_has "$W" "task g2: $W/handoff/brief-g2.md: the expect: line is neither"
      output_has "$W" "\"$EXPECT_MALFORMED_LINE\""
      ;;
    expect-misplaced)
      output_has "$W" "task g2: $W/handoff/brief-g2.md: an expect: line may stand only on line 3 of the /implement text, and line 4 is \"$EXPECT_MISPLACED_LINE\""
      ;;
    sketch-stale | sketch-rebased-stale)
      output_has "$W" "task g2: sketch $(cut -c1-7 "$W/.world/sketch-tip") does not contain origin/main $(origin_sha "$W" | cut -c1-7); rebase sketch/g2 onto origin/main and re-approve the brief"
      ;;
    *) fail "check-refused does not apply to a '$kind' world" ;;
  esac
}

names_every_number() {
  local line=$1 numbers=$2 n
  line=$(echo "$line" | sed -E 's/[0-9a-f-]{7,}//g')
  for n in $numbers; do
    echo "$line" | grep -Eq "(^|[^0-9])$n([^0-9]|\$)" || return 1
  done
}

check_refused_two_implement() {
  local W=$1 numbers line found=no
  numbers=$(grep -n '^/implement ' "$W/handoff/brief-g2.md" | cut -d: -f1 | tr '\n' ' ')
  [ "$(echo $numbers | wc -w | tr -d ' ')" = 2 ] || fail "the world's brief-g2.md does not have two /implement lines: $numbers"
  while IFS= read -r line; do
    if names_every_number "${line//$W/}" "$numbers"; then found=yes; fi
  done < <(grep -F 'brief-g2.md' "$W/launch.out" || true)
  [ "$found" = yes ] || fail "no line of launch.out names brief-g2.md with the line numbers of its /implement lines ($numbers)"
  ! grep -qF 'brief-g1.md' "$W/launch.out" || fail "launch.out names brief-g1.md, whose one /implement line is approved: $(grep -F 'brief-g1.md' "$W/launch.out" | head -n 1)"
}

check_sketch() {
  local W=$1 sha id wt unstaged
  case $(kind_of "$W") in sketch | sketch-rebased | sketch-regenerated) ;; *) fail "check-sketch applies to a launched sketch world only" ;; esac
  sha=$(origin_sha "$W")
  for id in $(ids_of "$W"); do
    wt="$W/wt-$id"
    [ "$(git -C "$wt" rev-parse HEAD)" = "$sha" ] || fail "$id: HEAD is $(git -C "$wt" rev-parse HEAD), not origin/main $sha"
    [ "$(git -C "$wt" rev-parse "$(task_branch_of "$id")")" = "$sha" ] || fail "$id: the branch $(task_branch_of "$id") is not at origin/main $sha"
    unstaged=$(git -C "$wt" diff --name-only | grep -v '^\.construct/' || true)
    [ -z "$unstaged" ] || fail "$id: unstaged changes outside .construct/: $unstaged"
    if sketch_task_in "$W" "$id"; then
      [ "$(git -C "$wt" diff --cached --name-only | tr '\n' ' ')" = "$(staged_sketch_paths "$W")" ] || fail "$id: the staged paths are '$(git -C "$wt" diff --cached --name-only | tr '\n' ' ')', not '$(staged_sketch_paths "$W")'"
      ! regenerated_kind "$(kind_of "$W")" || [ "$(cat "$W/stub/wt-$id/check-head" 2>/dev/null)" = "$(cat "$W/.world/sketch-tip")" ] || fail "$id: the regenerated check did not run with HEAD at the sketch $(cat "$W/.world/sketch-tip")"
      ! regenerated_kind "$(kind_of "$W")" || [ "$(cat "$W/stub/wt-$id/installed-at-check")" = yes ] || fail "$id: the regenerated check ran before the install"
      [ "$(cat "$wt/sketch.txt")" = 'sketch g2' ] || fail "$id: sketch.txt in the worktree does not read 'sketch g2'"
      [ "$(git -C "$wt" write-tree)" = "$(git -C "$W/main" rev-parse 'sketch/g2^{tree}')" ] || fail "$id: the index is not the tree of sketch/g2"
      [ "$(git -C "$W/main" rev-parse sketch/g2)" = "$(cat "$W/.world/sketch-tip")" ] || fail "sketch/g2 moved"
    else
      [ -z "$(git -C "$wt" diff --cached --name-only)" ] || fail "$id: a clean-tree task has staged paths: $(git -C "$wt" diff --cached --name-only | tr '\n' ' ')"
      [ ! -e "$wt/sketch.txt" ] || fail "$id: a clean-tree task has sketch.txt"
    fi
  done
}

staged_sketch_paths() {
  if regenerated_kind "$(kind_of "$1")"; then echo "sketch.txt $GENERATED_PATH "; else echo 'sketch.txt '; fi
}

check_launched() {
  local W=$1 sha id wt prompt session sessions=''
  sha=$(origin_sha "$W")
  for id in $(ids_of "$W"); do
    wt="$W/wt-$id"
    [ -d "$wt" ] || fail "$id: no worktree $wt"
    [ "$(git -C "$wt" rev-parse --abbrev-ref HEAD)" = "$(task_branch_of "$id")" ] || fail "$id: worktree is not on the branch task:start recorded, $(task_branch_of "$id")"
    [ "$(git -C "$wt" rev-parse HEAD)" = "$sha" ] || fail "$id: worktree is at $(git -C "$wt" rev-parse HEAD), not origin/main $sha"
    [ -f "$W/stub/wt-$id/cwd" ] || fail "$id: the stub did not run in $wt"
    [ "$(cat "$W/stub/wt-$id/cwd")" = "$wt" ] || fail "$id: stub cwd is $(cat "$W/stub/wt-$id/cwd"), not $wt"
    read_argv "$W/stub/wt-$id/argv"
    [ "${#ARGV[@]}" -eq 12 ] || fail "$id: argv has ${#ARGV[@]} elements, not 12"
    [ "${ARGV[*]:0:10}" = '-p --output-format stream-json --verbose --permission-mode auto --permission-prompts none --strict-mcp-config --session-id' ] || fail "$id: argv starts '${ARGV[*]:0:10}'"
    session=${ARGV[10]}
    echo "$session" | grep -Eqx '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' || fail "$id: session id '$session' is not a uuid"
    prompt=${ARGV[11]}
    case $prompt in '/implement '*) ;; *) fail "$id: the prompt does not start with '/implement '" ;; esac
    [ "$(printf '%s' "$prompt" | shasum -a 256 | cut -c1-64)" = "$(implement_sha "$W/handoff/brief-$id.md")" ] || fail "$id: the sha256 of the prompt is not the sha256 of the brief's /implement text"
    [ "$(approval_sha "$W/handoff/brief-$id.md")" = "$(approved_sha "$W/handoff/brief-$id.approved-sha256")" ] || fail "$id: the sketch-free hash of the brief is not the approved hash"
    [ -f "$W/stub/wt-$id/agreed-at-start" ] || fail "$id: no .construct/implement-agreed.txt in $wt when the session started"
    [ "$(cat "$W/stub/wt-$id/agreed-at-start"; printf x)" = "${prompt}x" ] || fail "$id: .construct/implement-agreed.txt at session start is not the prompt byte for byte"
    [ "$(cat "$W/stub/wt-$id/ceiling")" = 0 ] || fail "$id: CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS is '$(cat "$W/stub/wt-$id/ceiling")', not 0"
    sessions="$sessions $session"
  done
  [ "$(echo $sessions | tr ' ' '\n' | sort -u | wc -l | tr -d ' ')" = 2 ] || fail "the two sessions share an id:$sessions"
  [ -z "$(git -C "$W/main" branch --list 'ghost/*')" ] || fail "ghost/* branches exist: $(git -C "$W/main" branch --list 'ghost/*' | tr '\n' ' ')"
  [ "$(git -C "$W/main" worktree list --porcelain | grep -c '^worktree ')" = "$(git -C "$W/main" worktree list --porcelain | grep -c '^worktree ' <"$W/.world/worktrees-before")" ] || fail "a worktree was added: $(git -C "$W/main" worktree list | tr '\n' ';')"
}

check_rows() {
  local W=$1 sha id wt row count session exit_code
  sha=$(origin_sha "$W")
  for id in $(ids_of "$W"); do
    wt="$W/wt-$id"
    [ -f "$W/stub/wt-$id/rows-at-start" ] || fail "$id: the stub did not run"
    row=$(grep -F "| ghost-$id | $wt | writing | " "$W/stub/wt-$id/rows-at-start" || true)
    [ -n "$row" ] || fail "$id: no '| ghost-$id | $wt | writing |' row while the session ran"
    case "$sha" in "$(echo "$row" | awk -F' [|] ' '{ print $4 }')"*) ;; *) fail "$id: the writing row's sha is not origin/main $sha: $row" ;; esac
    [ "$(echo "$row" | awk -F' [|] ' '{ print length($4) }')" -ge 7 ] || fail "$id: the writing row's sha is shorter than 7: $row"

    count=$(ghost_rows "$W" "$id" | wc -l | tr -d ' ')
    [ "$count" = 2 ] || fail "$id: $count ghost.row events for ghost-$id in the bus, not 2 (writing, free)"
    case $(ghost_rows "$W" "$id" | head -n 1) in "| ghost-$id | $wt | writing | "*) ;; *) fail "$id: the first row is not writing" ;; esac
    row=$(ghost_rows "$W" "$id" | tail -n 1)
    case $row in "| ghost-$id | $wt | free | "*) ;; *) fail "$id: the row after exit is not free: $row" ;; esac
    exit_code=$(expected_exit "$W" "$id")
    session=$(session_of "$W" "$id")
    for part in "exit $exit_code" "report $W/handoff/ghost-$id.jsonl" "session $session"; do
      echo "$row" | grep -qF -- "$part" || fail "$id: the free row lacks '$part': $row"
    done
  done
  cmp -s "$W/.world/status.md" "$W/handoff/status.md" || fail "status.md changed although the rows go to the bus"
}

check_report() {
  local W=$1 id
  for id in $(ids_of "$W"); do
    [ -f "$W/handoff/ghost-$id.jsonl" ] || fail "$id: no $W/handoff/ghost-$id.jsonl"
    [ -f "$W/stub/wt-$id/stdout" ] || fail "$id: the stub did not run"
    cmp -s "$W/stub/wt-$id/stdout" "$W/handoff/ghost-$id.jsonl" || fail "$id: ghost-$id.jsonl is not the stub's stdout byte for byte"
    ghost_rows "$W" "$id" | tail -n 1 | grep -qF "report $W/handoff/ghost-$id.jsonl" || fail "$id: the free row does not name $W/handoff/ghost-$id.jsonl"
  done
}

kind_of() {
  cat "$1/.world/kind"
}

install_fails_for() {
  [ "$(kind_of "$1")" = install-fails ] && [ "$2" = g2 ]
}

install_unspawnable_for() {
  [ "$(kind_of "$1")" = install-unspawnable ]
}

session_unspawnable_for() {
  [ "$(kind_of "$1")" = session-unspawnable ] && [ "$2" = g2 ]
}

INSTALL_SPAWN_ERROR='spawn pnpm ENOENT'
SESSION_SPAWN_ERROR='spawn claude ENOENT'

regenerated_check_fails_for() {
  [ "$(kind_of "$1")" = sketch-regenerated-check-fails ] && [ "$2" = g2 ]
}

regenerated_check_outcome() {
  echo "regenerated check failed, no session: $GENERATED_PATH: pnpm exec node --import tsx scripts/attach/earlier-carriers.ts --check exited 1: $REGENERATED_CHECK_ERROR; regenerate on the sketch or re-approve the brief"
}

expected_outcome() {
  local W=$1 id=$2
  if install_fails_for "$W" "$id"; then echo 'install failed: exit 1'
  elif install_unspawnable_for "$W" "$id"; then echo "install failed: $INSTALL_SPAWN_ERROR"
  elif session_unspawnable_for "$W" "$id"; then echo "session failed: $SESSION_SPAWN_ERROR"
  elif regenerated_check_fails_for "$W" "$id"; then echo 'regenerated check failed'
  else expected_ladder "$W" "$id"
  fi
}

expected_ladder() {
  local W=$1 id=$2 kind
  kind=$(kind_of "$W")
  if install_fails_for "$W" "$id"; then echo 'no ladder run'
  elif [ "$kind" = no-ladder ] && [ "$id" = g2 ]; then echo 'no ladder run'
  elif [ "$kind" = failing ] && [ "$id" = g2 ]; then echo 'ladder failed'
  else echo 'ladder done'
  fi
}

check_ladder() {
  local W=$1 id row part
  for id in $(ids_of "$W"); do
    row=$(ghost_rows "$W" "$id" | tail -n 1)
    case $row in "| ghost-$id | $W/wt-$id | free | "*) ;; *) fail "$id: no free row: $row" ;; esac
    if install_unspawnable_for "$W" "$id"; then
      part="| install failed: $INSTALL_SPAWN_ERROR; log $W/handoff/ghost-$id.install.log | "
      echo "$row" | grep -qF -- "$part" || fail "$id: the free row lacks '$part': $row"
      continue
    fi
    if session_unspawnable_for "$W" "$id"; then
      part="| session failed: $SESSION_SPAWN_ERROR | "
      echo "$row" | grep -qF -- "$part" || fail "$id: the free row lacks '$part': $row"
      continue
    fi
    if regenerated_check_fails_for "$W" "$id"; then
      part="| $(regenerated_check_outcome) | "
      echo "$row" | grep -qF -- "$part" || fail "$id: the free row lacks '$part': $row"
      continue
    fi
    if install_fails_for "$W" "$id"; then
      for part in 'install failed: exit 1' "log $W/handoff/ghost-$id.install.log"; do
        echo "$row" | grep -qF -- "$part" || fail "$id: the free row lacks '$part': $row"
      done
      ! echo "$row" | grep -qF 'session ' || fail "$id: the free row names a session although none started: $row"
      continue
    fi
    part="exit $(expected_exit "$W" "$id"); $(expected_ladder "$W" "$id"); report $W/handoff/ghost-$id.jsonl; session $(session_of "$W" "$id")"
    echo "$row" | grep -qF -- "$part" || fail "$id: the free row lacks '$part': $row"
  done
}

check_install() {
  local W=$1 id wt dir
  for id in $(ids_of "$W"); do
    wt="$W/wt-$id"
    dir="$W/stub/wt-$id"
    if install_unspawnable_for "$W" "$id"; then
      [ ! -e "$W/bin/pnpm" ] || fail "the world is broken: $W/bin/pnpm exists in an install-unspawnable world"
      [ ! -e "$dir/argv" ] || fail "$id: a session started although its install could not be spawned"
      [ ! -e "$W/handoff/ghost-$id.jsonl" ] || fail "$id: a report exists although no session started"
      continue
    fi
    [ -f "$dir/pnpm-argv" ] || fail "$id: pnpm install did not run in $wt"
    read_argv "$dir/pnpm-argv"
    [ "${ARGV[*]}" = 'install --frozen-lockfile' ] || fail "$id: the install argv is '${ARGV[*]}', not 'install --frozen-lockfile'"
    [ "$(cat "$dir/pnpm-cwd")" = "$wt" ] || fail "$id: the install ran in $(cat "$dir/pnpm-cwd"), not $wt"
    if install_fails_for "$W" "$id"; then
      [ ! -e "$dir/argv" ] || fail "$id: a session started although its install failed"
      [ ! -e "$W/handoff/ghost-$id.jsonl" ] || fail "$id: a report exists although no session started"
      [ -f "$W/handoff/ghost-$id.install.log" ] || fail "$id: no install log $W/handoff/ghost-$id.install.log"
      grep -qF 'stub install failed: lockfile out of date' "$W/handoff/ghost-$id.install.log" || fail "$id: the install log lacks the install's stderr"
      grep -qF "stub install in wt-$id" "$W/handoff/ghost-$id.install.log" || fail "$id: the install log lacks the install's stdout"
    elif session_unspawnable_for "$W" "$id"; then
      [ ! -e "$W/bin/claude" ] || fail "the world is broken: $W/bin/claude still exists after the install of $id"
      [ ! -e "$dir/argv" ] || fail "$id: a session ran although claude could not be spawned"
    elif regenerated_check_fails_for "$W" "$id"; then
      [ ! -e "$dir/argv" ] || fail "$id: a session started although the regenerated check failed"
      [ ! -e "$W/handoff/ghost-$id.jsonl" ] || fail "$id: a report exists although no session started"
      read_argv "$dir/check-argv"
      [ "${ARGV[*]}" = 'exec node --import tsx scripts/attach/earlier-carriers.ts --check' ] || fail "$id: the check argv is '${ARGV[*]}'"
      [ "$(cat "$dir/check-cwd")" = "$wt" ] || fail "$id: the check ran in $(cat "$dir/check-cwd"), not $wt"
      [ "$(cat "$dir/check-head")" = "$(cat "$W/.world/sketch-tip")" ] || fail "$id: the check ran with HEAD $(cat "$dir/check-head"), not the sketch $(cat "$W/.world/sketch-tip")"
      [ "$(cat "$dir/installed-at-check")" = yes ] || fail "$id: the check ran before the install"
    else
      [ -f "$dir/installed-at-start" ] || fail "$id: the session did not start"
      [ "$(cat "$dir/installed-at-start")" = yes ] || fail "$id: the session started before the install finished"
    fi
  done
}

check_journal() {
  local W=$1 sha
  sha=$(origin_sha "$W")
  local pairs='' id
  for id in $(ids_of "$W"); do
    pairs="$pairs $id=$(session_of_or_null "$W" "$id")=$(approved_sha "$W/handoff/brief-$id.approved-sha256")=$(implement_sha "$W/handoff/brief-$id.md")=$(args_broken_for "$W" "$id" && echo broken || echo tied)"
  done
  node - "$W" "$sha" "$(kind_of "$W")" "$(cat "$W/.world/sketch-tip" 2>/dev/null || true)" "$ARGS_PATH" $pairs <<'EOF' || fail "$(cat "$W/.world/journal-failure" 2>/dev/null)"
const fs = require('node:fs')
const crypto = require('node:crypto')
const [W, sha, kind, sketchTip, argsPath, ...pairs] = process.argv.slice(2)
const tasks = pairs.map(pair => pair.split('='))
const failWith = (message) => { fs.writeFileSync(`${W}/.world/journal-failure`, message); process.exit(1) }
const journal = `${W}/bus.db`
if (!fs.existsSync(journal)) failWith(`no ${journal}`)
for (const inRepo of [`${W}/main/.construct/ghosts.jsonl`, `${W}/wt-g1/.construct/ghosts.jsonl`, `${W}/wt-g2/.construct/ghosts.jsonl`])
  if (fs.existsSync(inRepo)) failWith(`the journal is written inside a repository: ${inRepo}`)
const seedFile = `${W}/.world/ghosts.jsonl`
const seed = fs.existsSync(seedFile) ? fs.readFileSync(seedFile, 'utf8') : ''
const fileJournal = `${W}/handoff/ghosts.jsonl`
const fileText = fs.existsSync(fileJournal) ? fs.readFileSync(fileJournal, 'utf8') : ''
if (fileText !== seed) failWith(`${fileJournal} is not what it held before the launch, byte for byte`)
const db = new (require('node:sqlite').DatabaseSync)(journal, { readOnly: true })
const parsed = db.prepare("SELECT payload FROM events WHERE type = 'ghost.line' ORDER BY id").all().map(event => JSON.parse(event.payload))
db.close()
const entries = parsed.filter(row => row.event === 'entry')
const carries = parsed.filter(row => row.event === 'approval-carry')
const rows = parsed.filter(row => row.event !== 'entry' && row.event !== 'approval-carry')
const regenerated = ['sketch-regenerated', 'sketch-regenerated-check-fails'].includes(kind)
const sketchKind = ['sketch', 'sketch-rebased'].includes(kind) || regenerated
const approvedTipOfWorld = fs.existsSync(`${W}/.world/sketch-approved`) ? fs.readFileSync(`${W}/.world/sketch-approved`, 'utf8').trim() : null
const wantCarries = kind === 'sketch-regenerated' ? [{ event: 'approval-carry', task: 'g2', kind: 'regenerated', approvedSketch: approvedTipOfWorld, sketch: sketchTip, regenerated: ['templates/attach/earlier-carriers.json'] }] : []
const carriesSeen = carries.map(({ ts, ...rest }) => rest)
if (JSON.stringify(carriesSeen) !== JSON.stringify(wantCarries)) failWith(`the approval-carry lines are ${JSON.stringify(carriesSeen)}, not ${JSON.stringify(wantCarries)}`)
for (const carry of carries) {
  if (typeof carry.ts !== 'string') failWith('an approval-carry line has no ts')
  if (parsed.indexOf(carry) > parsed.findIndex(row => row.event === 'task' && row.task === carry.task)) failWith(`${carry.task}: the approval-carry line is after its task line`)
}
if (rows.length !== tasks.length) failWith(`${rows.length} lines appended to ${journal}, not ${tasks.length}`)
if (entries.length !== tasks.length) failWith(`${entries.length} entry lines appended to ${journal}, not ${tasks.length}`)
const ENTRY_KEYS = 'ACTION,CONTRACT,EXPECT,RESULT,card,event,task,ts'
for (const [id] of tasks) {
  const found = entries.filter(entry => entry.task === id)
  if (found.length !== 1) failWith(`${found.length} entry lines for task ${id}, not 1`)
  if (Object.keys(found[0]).sort().join(',') !== ENTRY_KEYS) failWith(`${id}: the entry keys are ${Object.keys(found[0]).sort().join(',')}, not ${ENTRY_KEYS}`)
  if (found[0].RESULT !== 'accepted · not started') failWith(`${id}: the entry RESULT is ${JSON.stringify(found[0].RESULT)}`)
  if (['CONTRACT', 'EXPECT', 'ACTION'].some(field => found[0][field] === '')) failWith(`${id}: an entry field is empty`)
  if (parsed.indexOf(found[0]) > parsed.findIndex(row => row.event === 'task' && row.task === id)) failWith(`${id}: the entry line is after its task line`)
}
const KEYS = ['event', 'ts', 'task', 'session', 'role', 'role_version', 'instruction_sha', 'baseSha', 'sketch', 'install', 'exit', 'ladder', 'run', 'iterations', 'class', 'contour', 'resultLine', 'total_cost_usd', 'num_turns', 'duration_ms', 'usage', 'review', 'agreedSha256', 'approvedSha256', 'approvedSketch', 'rangeDiff', 'argsSha256', 'expected', 'actual']
const ISO_Z = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/
const matrix = JSON.parse(fs.readFileSync(`${W}/matrix.json`, 'utf8'))
const approvedTip = fs.existsSync(`${W}/.world/sketch-approved`) ? fs.readFileSync(`${W}/.world/sketch-approved`, 'utf8').trim() : null
for (const [id, session, approved, agreed, link] of tasks) {
  const found = rows.filter(row => row.task === id)
  if (found.length !== 1) failWith(`${found.length} journal lines for task ${id}, not 1`)
  const row = found[0]
  const keys = Object.keys(row).sort().join(',')
  if (keys !== [...KEYS].sort().join(',')) failWith(`${id}: the keys are ${keys}, not ${[...KEYS].sort().join(',')}`)
  const installFailed = kind === 'install-fails' && id === 'g2'
  const installUnspawnable = kind === 'install-unspawnable'
  const sessionUnspawnable = kind === 'session-unspawnable' && id === 'g2'
  const checkFailed = kind === 'sketch-regenerated-check-fails' && id === 'g2'
  const noSession = installFailed || installUnspawnable || sessionUnspawnable || checkFailed
  const noLadder = noSession || (kind === 'no-ladder' && id === 'g2')
  const noResult = noSession || (kind === 'no-result' && id === 'g2')
  const matrixKey = /^[0-9]+$/.test(id) ? `#${id}` : id
  const matrixRow = kind === 'with-matrix' || kind === 'numeric-id' ? matrix.rows.find(r => r.task === matrixKey) : undefined
  const result = noResult ? null : JSON.parse(fs.readFileSync(`${W}/.world/result-${id}.json`, 'utf8'))
  if (typeof row.ts !== 'string' || !ISO_Z.test(row.ts)) failWith(`${id}: ts is ${JSON.stringify(row.ts)}, not an ISO time ending in Z`)
  if (!noSession && !Number.isInteger(row.role_version)) failWith(`${id}: role_version is ${JSON.stringify(row.role_version)}, not a whole number`)
  if (!noSession && !/^[0-9a-f]{64}$/.test(row.instruction_sha)) failWith(`${id}: instruction_sha is ${JSON.stringify(row.instruction_sha)}, not a sha256`)
  const want = {
    event: 'task',
    ts: row.ts,
    task: id,
    session: noSession ? null : session,
    role: noSession ? null : 'ghost',
    role_version: noSession ? null : row.role_version,
    instruction_sha: noSession ? null : row.instruction_sha,
    baseSha: sha,
    sketch: sketchKind && id === 'g2' ? sketchTip : null,
    install: installFailed ? 1 : (installUnspawnable ? null : 0),
    exit: noSession ? null : (kind === 'failing' && id === 'g2' ? 3 : 0),
    ladder: noLadder ? 'no ladder run' : (kind === 'failing' && id === 'g2' ? 'failed' : 'done'),
    run: noLadder ? null : `run-${id}`,
    iterations: noLadder ? null : (id === 'g1' ? 2 : 1),
    class: matrixRow ? matrixRow.class : null,
    contour: matrixRow ? matrixRow.contour : null,
    resultLine: noResult ? 'missing' : 'present',
    total_cost_usd: result ? result.total_cost_usd : null,
    num_turns: result ? result.num_turns : null,
    duration_ms: noSession ? null : 430500,
    usage: result ? result.usage : null,
    review: null,
    agreedSha256: agreed,
    approvedSha256: approved,
    approvedSketch: sketchKind && id === 'g2' ? approvedTip : null,
    rangeDiff: id !== 'g2' ? null : kind === 'sketch' ? 'identical' : kind === 'sketch-rebased' ? 'equal' : regenerated ? 'regenerated' : null,
    expected: id !== 'g2' ? null : kind === 'expect' ? { kind: 'forecast', tokens: 166000, minutes: 12, basis: { effort: 'medium', n: 61 } } : kind === 'expect-none' ? { kind: 'none', reason: 'n=3 for effort low' } : null,
    actual: noLadder ? null : { tokens: 100, minutes: 10 / 60 },
    argsSha256: noLadder || link === 'broken' ? null : crypto.createHash('sha256').update(fs.readFileSync(`${W}/wt-${id}/${argsPath}`)).digest('hex'),
  }
  for (const key of KEYS) {
    if (JSON.stringify(row[key]) !== JSON.stringify(want[key]))
      failWith(`${id}: ${key} is ${JSON.stringify(row[key])}, not ${JSON.stringify(want[key])}`)
  }
}
EOF
}

args_broken_for() {
  [ "$2" = g2 ] && case " $ARGS_BROKEN_KINDS " in *" $(kind_of "$1") "*) true ;; *) false ;; esac
}

check_args() {
  local W=$1 id link
  for id in $(ids_of "$W"); do
    if args_broken_for "$W" "$id"; then link=$(kind_of "$W"); else link=tied; fi
    node - "$W" "$id" "$(implement_sha "$W/handoff/brief-$id.md")" "$link" "$ARGS_PATH" <<'EOF' || fail "$(cat "$W/.world/args-failure" 2>/dev/null)"
const fs = require('node:fs')
const crypto = require('node:crypto')
const [W, id, approved, link, argsPath] = process.argv.slice(2)
const failWith = (message) => { fs.writeFileSync(`${W}/.world/args-failure`, `${id}: ${message}`); process.exit(1) }
const argsFile = `${W}/wt-${id}/${argsPath}`
const handleFile = `${W}/stub/wt-${id}/handle`
if (!fs.existsSync(argsFile)) failWith(`no ${argsFile}`)
if (!fs.existsSync(handleFile)) failWith(`the stub printed no handle at ${handleFile}`)
const bytes = fs.readFileSync(argsFile)
const fileSha = crypto.createHash('sha256').update(bytes).digest('hex')
const args = JSON.parse(bytes.toString('utf8'))
const handle = JSON.parse(fs.readFileSync(handleFile, 'utf8'))
const row = JSON.parse(fs.readFileSync(`${W}/wt-${id}/.construct/runs.jsonl`, 'utf8').split('\n').filter(line => line !== '').at(-1))
if (row.run !== `run-${id}`) failWith(`the last ledger row is ${row.run}, not run-${id}`)
if ((args.agreedSha256 === approved) === (link === 'args-elsewhere'))
  failWith(`the args file's agreedSha256 is ${args.agreedSha256} and the approved hash ${approved}; the link is ${link}`)
if ((handle.argsSha256 === fileSha) === (link === 'args-rewritten'))
  failWith(`the handle's argsSha256 is ${handle.argsSha256} and the file's bytes hash to ${fileSha}; the link is ${link}`)
if (link === 'row-without-hashes') {
  if ('agreedSha256' in row || 'argsSha256' in row)
    failWith(`the row carries a hash; the link is ${link}`)
}
else if (row.agreedSha256 !== handle.agreedSha256 || row.argsSha256 !== handle.argsSha256) {
  failWith(`the row's hashes ${row.agreedSha256} ${row.argsSha256} are not the handle's ${handle.agreedSha256} ${handle.argsSha256}`)
}
EOF
  done
}

check_summary() {
  local W=$1 id lines want
  for id in $(ids_of "$W"); do
    lines=$(grep -E "^$id: " "$W/launch.out" || true)
    [ -n "$lines" ] || fail "$id: launch.out has no line starting '$id: '"
    [ "$(echo "$lines" | wc -l | tr -d ' ')" = 1 ] || fail "$id: launch.out has more than one line starting '$id: ': $lines"
    want=$(expected_outcome "$W" "$id")
    echo "$lines" | grep -qF -- "$want" || fail "$id: the launcher's line lacks '$want': $lines"
  done
}

session_of_or_null() {
  if [ -f "$1/stub/wt-$2/argv" ]; then session_of "$1" "$2"; else echo null; fi
}

CHECK=${1:-}
case $CHECK in
  new) new_world "${2:?usage: world.sh new <$KINDS>}" ;;
  clean)
    W=${2:?usage: world.sh clean <world>}
    [ -f "$W/.world/kind" ] || fail "$W is not a world"
    remove_world "$W"
    ;;
  check-decision | check-untouched | check-refused | check-sketch | check-launched | check-rows | check-report | check-ladder | check-install | check-journal | check-summary | check-args)
    W=${2:?usage: world.sh $CHECK <world>}
    [ -f "$W/.world/kind" ] || fail "$W is not a world"
    fn=${CHECK#check-}
    "check_$fn" "$W"
    ;;
  *) echo "usage: world.sh new <${KINDS// /|}> | world.sh clean <world> | world.sh check-<decision|untouched|refused|sketch|launched|rows|report|ladder|install|journal|summary|args> <world>" >&2; exit 2 ;;
esac
