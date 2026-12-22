#!/bin/sh
# Watches /vault (read-only) and rebuilds the site into /out/current when anything changes.
set -u
VAULT=/vault OUT=/out WORK=/tmp/work INTERVAL="${INTERVAL:-10}"
mkdir -p "$WORK/content" "$OUT"
fingerprint() {
  find "$VAULT" \( -name .git -o -name .stversions -o -name .obsidian -o -name .trash \) -prune -o -type f -printf '%T@ %s %p\n' 2>/dev/null | sort | md5sum
}
build() {
  start=$(date +%s)
  rsync -a --delete --exclude='.*' --exclude='Templates/' --exclude='*.sync-conflict-*' "$VAULT/" "$WORK/content/"
  # Home.md is the vault's start page; Quartz needs index.md for "/"
  [ -f "$VAULT/index.md" ] || { printf -- '---\ntitle: Analysis Lab\n---\n'; sed '1{/^# /d}' "$WORK/content/Home.md" 2>/dev/null; } > "$WORK/content/index.md"
  node /usr/local/bin/gen-tasks.mjs "$WORK/content" > "$WORK/content/Tasks.md"   # web version of Tasks.md
  dest="b-$(date +%s)"
  if (cd /app && npx quartz build -d "$WORK/content" -o "$OUT/$dest" >/tmp/build.log 2>&1); then
    ln -sfn "$dest" "$OUT/.current.tmp" && mv -T "$OUT/.current.tmp" "$OUT/current"
    for d in "$OUT"/b-*; do [ "$(basename "$d")" = "$dest" ] || rm -rf "$d"; done
    echo "$(date -Iseconds) built in $(( $(date +%s) - start ))s"
  else
    rm -rf "$OUT/$dest"; echo "$(date -Iseconds) BUILD FAILED:"; tail -20 /tmp/build.log
  fi
}
last=""
while :; do
  fp=$(fingerprint)
  if [ "$fp" != "$last" ]; then last="$fp"; build; fi
  sleep "$INTERVAL"
done
