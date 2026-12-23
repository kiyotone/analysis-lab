#!/usr/bin/env bash
# Full QA for the Analysis Lab: infrastructure, network exposure, the single login, every app,
# the vault, bin/lab, backups and secret hygiene. Prints PASS/FAIL/WARN per check; exit 1 on any FAIL.
#   bash scripts/qa.sh            everything (takes ~1 min: one backup + one site rebuild)
#   bash scripts/qa.sh --quick    skip the backup and rebuild tests
set -uo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
QUICK=0; [[ "${1:-}" == --quick ]] && QUICK=1
IP=100.90.187.54; B="http://$IP"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
JAR="$TMP/jar"
pass=0; fail=0; warn=0
ok()   { echo "  PASS  $*"; pass=$((pass+1)); }
bad()  { echo "  FAIL  $*"; fail=$((fail+1)); }
note() { echo "  WARN  $*"; warn=$((warn+1)); }
check() { local d="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$d"; else bad "$d"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@"; }
section() { echo; echo "== $*"; }

LAB_PASSWORD="$(sed -n "s/^LAB_PASSWORD='\(.*\)'$/\1/p" gate.env)"
[[ -n "$LAB_PASSWORD" ]] || { echo "LAB_PASSWORD missing in gate.env"; exit 2; }

# ---------------------------------------------------------------------------
section "Containers"
expected="lab-auth lab-caddy lab-connector lab-dozzle lab-grist lab-site lab-site-builder lab-syncthing"
running="$(docker compose ps --format '{{.Name}} {{.State}}' | awk '$2=="running"{print $1}' | sort | xargs)"
[[ "$running" == "$expected" ]] && ok "all 8 containers running" || bad "running: '$running' expected: '$expected'"
for c in $expected; do
  h="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c" 2>/dev/null)"
  r="$(docker inspect -f '{{.RestartCount}}' "$c" 2>/dev/null)"
  [[ "$h" == unhealthy ]] && bad "$c unhealthy"
  [[ "${r:-0}" -gt 0 ]] && note "$c restarted $r time(s)"
done
mem="$(docker stats --no-stream --format '{{.MemUsage}}' | awk '{v=$1; if (v~/GiB/) {sub(/GiB/,"",v); v*=1024} else if (v~/MiB/) sub(/MiB/,"",v); else if (v~/KiB/) {sub(/KiB/,"",v); v/=1024}; t+=v} END{printf "%d", t}')"
(( mem < 700 )) && ok "lab memory ${mem} MiB (< 700)" || note "lab memory ${mem} MiB"
free_gb="$(df -BG --output=avail / | tail -1 | tr -dc 0-9)"
(( free_gb >= 2 )) && ok "disk free ${free_gb} GB" || note "disk free only ${free_gb} GB"

# ---------------------------------------------------------------------------
section "Network exposure"
ports="$(docker ps --format '{{.Ports}}' | tr ',' '\n' | grep -o '[0-9.]*:[0-9]*->' | sort -u | xargs)"
want="$IP:22000-> $IP:80-> $IP:8384-> $IP:8484-> $IP:9999->"
[[ "$(tr ' ' '\n' <<<"$ports" | sort | xargs)" == "$(tr ' ' '\n' <<<"$want" | sort | xargs)" ]] \
  && ok "published only: 80 8384 8484 9999 22000 on $IP" || bad "published ports: $ports"
docker ps --format '{{.Ports}}' | grep -q '0\.0\.0\.0:\|:::' && bad "something is published on all interfaces" || ok "nothing published on 0.0.0.0/::"
for p in 3000 3001 3002 3456 8080 8081 2019 9000 9100; do
  timeout 2 bash -c "</dev/tcp/$IP/$p" 2>/dev/null && bad "port $p is open" || true
done; ok "old/internal ports closed (3000 3001 3002 3456 8080 8081 2019 9000 9100)"
timeout 2 bash -c "</dev/tcp/$IP/22000" 2>/dev/null && ok "Syncthing sync port 22000 reachable" || bad "port 22000 not reachable"
timeout 2 bash -c "</dev/tcp/127.0.0.1/80" 2>/dev/null && bad "web reachable on localhost" || ok "not reachable on localhost"

# ---------------------------------------------------------------------------
section "Single login (lab-gate)"
for p in 80 8484 8384 9999; do
  r="$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -H 'Accept: text/html' "$B:$p/")"
  [[ "$r" == "302 $B/auth/login?rd="* ]] && ok ":$p signed out -> login page" || bad ":$p signed out gave '$r'"
  [[ "$(code "$B:$p/api/x")" == 401 ]] && ok ":$p signed-out API call -> 401" || bad ":$p signed-out API call not 401"
done
[[ "$(code "$B/auth/login")" == 200 ]] && ok "login page loads" || bad "login page"
# Wrong-credential tests run from a throwaway container on the internal network, so the
# login throttle locks that container's IP, never this server's.
probe_login() { # user password -> HTTP codes, one per attempt (repeat count = $3)
  docker run --rm --network analysis-lab_default -e U="$1" -e P="$2" -e N="${3:-1}" python:3.13-alpine python -I -c '
import os, urllib.request, urllib.parse, urllib.error
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k): return None
op = urllib.request.build_opener(NoRedirect)
out = []
for i in range(int(os.environ["N"])):
    d = urllib.parse.urlencode({"user": os.environ["U"], "password": os.environ["P"]}).encode()
    try: out.append(op.open(urllib.request.Request("http://caddy:80/auth/login", data=d)).status)
    except urllib.error.HTTPError as e: out.append(e.code)
print(" ".join(map(str, out)))' 2>/dev/null
}
r="$(probe_login kirtan wrong)"; [[ "$r" == 401 || "$r" == 429 ]] && ok "wrong password rejected ($r)" || bad "wrong password gave $r"
r="$(probe_login nobody "$LAB_PASSWORD")"; [[ "$r" == 401 || "$r" == 429 ]] && ok "wrong user rejected ($r)" || bad "wrong user gave $r"
r="$(curl -s -o /dev/null -c "$JAR" -w '%{http_code} %{redirect_url}' --data-urlencode user=kirtan --data-urlencode "password=$LAB_PASSWORD" --data-urlencode "rd=$B:8484/" "$B/auth/login")"
[[ "$r" == "303 $B:8484/" ]] && ok "correct password -> session + redirect back" || bad "login gave '$r'"
grep -q 'HttpOnly' "$JAR" 2>/dev/null || grep -q '#HttpOnly_' "$JAR" && ok "session cookie is HttpOnly" || bad "cookie not HttpOnly"
for p in 80 8484 8384 9999; do
  [[ "$(code -b "$JAR" -H 'Accept: text/html' "$B:$p/")" == 200 ]] && ok ":$p opens with the one login" || bad ":$p not opening after login"
done
[[ "$(code -b 'lab_session=YWJj.ZGVm' "$B:8384/rest/system/version")" == 401 ]] && ok "forged cookie rejected" || bad "forged cookie accepted"
expired="$(docker exec lab-auth python -I -c 'import sys; sys.path.insert(0,"/app"); import auth; auth.TTL=-60; print(auth.make_token(auth.USER))' 2>/dev/null)"
[[ -n "$expired" && "$(code -b "lab_session=$expired" "$B:8384/rest/system/version")" == 401 ]] && ok "expired session rejected" || bad "expired session not rejected"
r="$(curl -s -o /dev/null -b "$JAR" -w '%{redirect_url}' "$B/auth/login?rd=http://evil.example/x")"
[[ "$r" == "$B/" ]] && ok "open redirect blocked" || bad "redirect went to '$r'"
[[ "$(code -H 'X-Lab-User-Email: owner@x' -H 'Remote-User: kirtan' "$B:8484/api/profile/user")" == 401 ]] && ok "spoofed identity headers without login rejected" || bad "header spoofing worked"
[[ "$(code -H 'Authorization: Bearer junk' -H 'X-Lab-User-Email: owner@x' "$B:8484/api/orgs")" == 401 ]] && ok "junk Grist API key rejected (identity header stripped)" || bad "junk API key not rejected"
bf="$(probe_login kirtan wrong 7)"   # one container = one IP for all 7 attempts
[[ "$bf" == *429* && "$bf" != *303* ]] && ok "brute force throttled ($bf)" || bad "no throttling: $bf"
curl -s -o /dev/null -b "$JAR" -c "$TMP/out" "$B/auth/logout"
[[ "$(code -b "$TMP/out" -H 'Accept: text/html' "$B:8484/")" == 302 ]] && ok "logout ends the session" || bad "logout did not end the session"

# ---------------------------------------------------------------------------
section "Apps behind the login"
curl -s -o /dev/null -c "$JAR" --data-urlencode user=kirtan --data-urlencode "password=$LAB_PASSWORD" "$B/auth/login"
email="$(curl -s -b "$JAR" "$B:8484/api/profile/user" | jq -r .email)"
owner="$(docker exec lab-grist printenv GRIST_DEFAULT_EMAIL)"
[[ -n "$email" && "$email" == "$owner" ]] && ok "Grist signs you in as the owner" || bad "Grist user '$email'"
check "Grist API key works (bin/lab grist docs)" ./bin/lab grist docs
wt="$(./bin/lab grist sql "Lab smoke test" "select Weighted_Total from Matrix where Option='Docmost'" 2>/dev/null | tail -1)"
[[ "$wt" == 4.3 ]] && ok "Grist formula computes (Docmost = 4.3)" || note "smoke-test matrix value '$wt' (doc deleted?)"
v="$(curl -s -b "$JAR" "$B:8384/rest/system/version" | jq -r .version)"
[[ "$v" == v* ]] && ok "Syncthing UI via login + API key ($v)" || bad "Syncthing UI"
opts="$(curl -s -b "$JAR" "$B:8384/rest/config/options" | jq -c '[.globalAnnounceEnabled,.localAnnounceEnabled,.relaysEnabled,.natEnabled,.urAccepted,.crashReportingEnabled]')"
[[ "$opts" == '[false,false,false,false,-1,false]' ]] && ok "Syncthing: no discovery/relays/NAT/telemetry" || bad "Syncthing options $opts"
[[ "$(curl -s -b "$JAR" "$B:8384/rest/config/folders" | jq -r '.[].id' | xargs)" == vault ]] && ok "Syncthing shares exactly one folder: vault" || bad "unexpected Syncthing folders"
[[ "$(code -b "$JAR" "$B:9999/")" == 200 ]] && ok "Dozzle via login" || bad "Dozzle"
home="$(curl -s -b "$JAR" "$B/")"
grep -q 'id="recent"' <<<"$home" && ok "website Home shows the most recent work" || bad "website Home"
for p in projects/ tasks projects/about-this-lab projects/about-this-lab/plan projects/about-this-lab/diagrams; do
  [[ "$(code -b "$JAR" "$B/$p")" == 200 ]] && ok "website page /$p" || bad "website page /$p"
done
curl -s -o /dev/null -D - -b "$JAR" "$B/tasks" | grep -qi '^cache-control: no-cache' && ok "browsers check for newer pages" || bad "pages can be stale after an update (no Cache-Control)"
[[ "$(code -b "$JAR" "$B/static/fonts/geist-latin-400-normal.woff2")" == 200 ]] && ok "reading font served locally" || bad "reading font missing"
[[ "$(code -b "$JAR" "$B/static/sky.js")" == 200 ]] && ok "sky script served" || bad "sky script missing (/static/sky.js)"
stars="$(curl -s -b "$JAR" "$B/sky.json" | jq '.notes | length' 2>/dev/null)"
(( ${stars:-0} > 0 )) && ok "sky has a star for each of $stars notes" || bad "sky has no notes (/sky.json)"
page="$(curl -s -b "$JAR" "$B/analyses/lab-smoke-test")"
grep -q 'class="mermaid"' <<<"$page" && ok "website renders Mermaid blocks" || note "no Mermaid on smoke-test page (deleted?)"
grep -q 'lab-tasks' <<<"$(curl -s -b "$JAR" "$B/tasks")" && ok "website tasks page lists tasks" || note "tasks page is empty (no tasks?)"
pele="$(grep -o 'static/plugins/obsidian-flavored-markdown/pele/[^"]*\.js' <<<"$page" | head -1)"
[[ -z "$pele" || "$(code -b "$JAR" "$B/$pele")" == 200 ]] && ok "diagram renderer served locally" || bad "Pele asset missing"
if (( ! QUICK )); then
  probe="qa-probe-$RANDOM$RANDOM"
  printf '# QA probe\n%s\n' "$probe" > "vault/QA probe.md"
  for i in $(seq 1 30); do sleep 1; curl -s -b "$JAR" "$B/qa-probe" | grep -q "$probe" && break; done
  curl -s -b "$JAR" "$B/qa-probe" | grep -q "$probe" && ok "website rebuilt after a note change (${i}s)" || bad "website did not rebuild within 30s"
  rm -f "vault/QA probe.md"
fi
[[ "$(docker inspect -f '{{.Config.User}}' lab-auth)" == 65534:65534 ]] && ok "login service runs as nobody" || bad "login service user"

# ---------------------------------------------------------------------------
section "Lab connector (keys for other computers)"
mcp() { # <key> <json> -> body, then the HTTP code on its own line
  printf 'header = "Authorization: Bearer %s"\n' "$1" |
    curl -s --max-time 15 -K - -w '\n%{http_code}' -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$2" "$B/mcp"
}
call() { printf '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"%s","arguments":%s}}' "$1" "$2"; }
list='{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
[[ "$(code -d "$list" "$B/mcp")" == 401 && "$(mcp lab_junkjunkjunkjunkjunkjunk "$list" | tail -1)" == 401 ]] && ok "no key or a wrong key -> 401" || bad "connector answers without a valid key"
[[ "$(code -b "$JAR" -d "$list" "$B/mcp")" == 401 ]] && ok "the browser login is not a key" || bad "browser login opens the connector"
./bin/lab key revoke qa-temp >/dev/null 2>&1
qk="$(./bin/lab key new qa-temp --raw)"
[[ "$(mcp "$qk" "$list" | head -1 | jq -r '.result.tools | length')" == 5 ]] && ok "a new key works (5 tools)" || bad "new key does not work"
mcp "$qk" "$(call lab_guide '{}')" | head -1 | grep -q 'Which job is it' && ok "connector serves the analysis guide" || bad "analysis guide missing"
mcp "$qk" "$(call lab_overview '{}')" | head -1 | jq -e '.result.isError == false' >/dev/null && ok "connector reads the vault" || bad "connector can't read the vault"
[[ "$(mcp "$qk" "$(call lab_read_note '{"path":"Lab/../../../keys/keys.txt"}')" | head -1 | jq -r .result.isError)" == true ]] && ok "connector stays inside the notes" || bad "connector path escape"
[[ "$(docker exec lab-connector sh -c 'test -w /vault/Analyses && test -w /vault/.git && grep -q " /keys [^ ]* ro[, ]" /proc/mounts && echo yes' 2>/dev/null)" == yes ]] && ok "connector can save notes, not keys" || bad "connector file permissions"
./bin/lab key revoke qa-temp >/dev/null
[[ "$(mcp "$qk" "$list" | tail -1)" == 401 ]] && ok "a revoked key stops at once" || bad "revoked key still works"

# ---------------------------------------------------------------------------
section "Vault"
check "vault is a git repo" git -C vault rev-parse --git-dir
[[ -z "$(git -C vault status --porcelain)" ]] && ok "vault has no uncommitted changes" || note "vault has uncommitted changes (lab commit)"
grep -qx '.git' vault/.stignore && ok ".git is not synced to devices" || bad ".git missing from .stignore"
c="$(find vault/ -name '*.sync-conflict-*' -not -path 'vault/.git/*' | wc -l)"
(( c == 0 )) && ok "no sync conflicts" || note "$c sync-conflict file(s) to merge"
check "lab notes / tasks / url" bash -c './bin/lab notes >/dev/null && ./bin/lab tasks >/dev/null && [[ "$(./bin/lab url "Analyses/Lab smoke test.md")" == "'"$B"'/analyses/lab-smoke-test" ]]'
check "lab status / sync" bash -c './bin/lab status >/dev/null && ./bin/lab sync >/dev/null'

# ---------------------------------------------------------------------------
section "Backups"
if (( ! QUICK )); then
  if bash scripts/backup.sh >"$TMP/backup.log" 2>&1; then
    f="$(ls -1t backups/lab-*.tar.gz | head -1)"
    gzip -t "$f" && ok "backup created and readable ($(du -h "$f" | cut -f1))" || bad "backup archive corrupt"
    names="$(tar tzf "$f" | sed 's#^[^/]*/##' | xargs)"
    missing=""
    for n in vault.tar.gz grist_data.tar.gz syncthing_data.tar.gz gate.env docker-compose.yml gate/Caddyfile gate/auth.py connector/server.py keys/keys.txt; do
      grep -qF " $n " <<<" $names " || missing="$missing $n"
    done
    [[ -z "$missing" ]] && ok "backup holds vault, Grist, Syncthing, login config, compose" || bad "backup lacks:$missing"
    [[ "$(stat -c %a "$f")" == 600 ]] && ok "backup is mode 600" || bad "backup permissions"
  else bad "backup.sh failed: $(tail -2 "$TMP/backup.log")"; fi
fi
n="$(ls -1 backups/lab-*.tar.gz 2>/dev/null | wc -l)"; (( n <= 7 )) && ok "backup rotation keeps <= 7 ($n)" || note "$n backups kept"
crontab -l 2>/dev/null | grep -q scripts/backup.sh && ok "nightly backup scheduled" || note "no nightly backup in crontab"

# ---------------------------------------------------------------------------
section "Secrets"
for f in .env .agent.env gate.env; do [[ "$(stat -c %a "$f")" == 600 ]] && ok "$f is mode 600" || bad "$f is not 600"; done
gi=1; for f in .env .agent.env gate.env; do grep -qx "$f" .gitignore || { bad "$f not in .gitignore"; gi=0; }; done; (( gi )) && ok "secret files gitignored"
leak=0
for v in GATE_SECRET SYNCTHING_API_KEY GATE_PASSWORD_HASH; do
  val="$(sed -n "s/^$v='\(.*\)'$/\1/p" gate.env)"
  [[ -n "$val" ]] && grep -rqF -- "$val" CLAUDE.md README.md bin scripts site gate vault 2>/dev/null && { bad "$v value found in tracked files"; leak=1; }
  [[ -n "$val" ]] && docker logs lab-caddy 2>&1 | grep -qF -- "$val" && { bad "$v in Caddy logs"; leak=1; }
done
cookie="$(awk '$6=="lab_session"{print $7}' "$JAR")"
[[ -n "$cookie" ]] && { docker logs lab-auth 2>&1; docker logs lab-caddy 2>&1; } | grep -qF -- "$cookie" && { bad "session cookie appears in logs"; leak=1; }
(( leak == 0 )) && ok "no secrets or session cookies in files or logs"

echo
echo "QA: $pass passed, $fail failed, $warn warnings"
(( fail == 0 ))
