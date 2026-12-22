#!/bin/sh
# Watches /vault (read-only) and rebuilds the site into /out/current when anything changes,
# and once after midnight so "overdue" stays right.
set -u
VAULT=/vault OUT=/out WORK=/tmp/work INTERVAL="${INTERVAL:-10}"
export LAB_DATA="$WORK/lab.json"
mkdir -p "$WORK/content" "$OUT"
# The owner's date. POSIX TZ syntax (the image has no time zone files): NPT-5:45 = UTC+05:45, Nepal.
today() { TZ="${LAB_TZ:-NPT-5:45}" date +%F; }
fingerprint() {
  today
  find "$VAULT" \( -name .git -o -name .stversions -o -name .obsidian -o -name .trash \) -prune -o -type f -printf '%T@ %s %p\n' 2>/dev/null | sort | md5sum
}
build() {
  start=$(date +%s)
  rsync -a --delete --exclude='.*' --exclude='Templates/' --exclude='*.sync-conflict-*' "$VAULT/" "$WORK/content/"
  dest="b-$(date +%s)"
  # gen-pages writes the home, analyses, tasks, diagrams and lab pages, and the data LabFrame.tsx draws
  if LAB_TODAY="$(today)" node /usr/local/bin/gen-pages.mjs "$WORK/content" "$LAB_DATA" >/tmp/build.log 2>&1 &&
    (cd /app && npx quartz build -d "$WORK/content" -o "$OUT/$dest" >>/tmp/build.log 2>&1); then
    ln -sfn "$dest" "$OUT/.current.tmp" && mv -T "$OUT/.current.tmp" "$OUT/current"
    for d in "$OUT"/b-*; do [ "$(basename "$d")" = "$dest" ] || rm -rf "${d:?}"; done
    echo "$(date -Iseconds) built in $(( $(date +%s) - start ))s"
  else
    rm -rf "${OUT:?}/${dest:?}"; echo "$(date -Iseconds) BUILD FAILED:"; tail -20 /tmp/build.log
  fi
}
last=""
while :; do
  fp=$(fingerprint)
  if [ "$fp" != "$last" ]; then last="$fp"; build; fi
  sleep "$INTERVAL"
done
