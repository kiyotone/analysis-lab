#!/usr/bin/env bash
# First-time setup: checks prerequisites and writes .env with random secrets.
# Run from the analysis-lab folder:  bash scripts/setup.sh
set -euo pipefail
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "Docker is not installed. See README step 1."; exit 1; }
docker compose version >/dev/null || { echo "Docker Compose plugin missing. See README step 1."; exit 1; }

if [ -f .env ]; then
  echo ".env already exists, leaving it alone (secrets must not change after first boot)."
else
  # NetBird: its interface is wt0; the FQDN comes from `netbird status`.
  ts_ip="$(ip -4 -o addr show wt0 2>/dev/null | awk '{print $4}' | cut -d/ -f1 | head -n1 || true)"
  ts_ip="${ts_ip:-100.90.187.54}"
  ts_name="$(netbird status 2>/dev/null | sed -n 's/^FQDN: *//p' | head -n1 || true)"
  read -rp "Your email (used as the Grist owner) [you@example.com]: " email
  email="${email:-you@example.com}"
  gen() { openssl rand -hex 32; }
  cat > .env <<EOF
BIND_IP=${ts_ip}
LAB_HOSTNAME=${ts_name:-localhost}
OWNER_EMAIL=${email}
GRIST_SECRET=$(gen)
EOF
  chmod 600 .env
  echo "Wrote .env (BIND_IP=${ts_ip})."
fi

chmod +x scripts/*.sh bin/lab
# Data lives on the HDD; ./vault and ./backups are links to it.
mkdir -p /data/analysis-lab/{vault,backups,grist,syncthing}
for d in vault backups; do [ -e "$d" ] || ln -s "/data/analysis-lab/$d" "$d"; done

# Docker must start after NetBird, or binding to the 100.x IP fails at boot.
if [ ! -f /etc/systemd/system/docker.service.d/after-vpn.conf ]; then
  echo
  echo "Recommended (one-time, needs sudo): make Docker wait for NetBird at boot:"
  echo "  sudo mkdir -p /etc/systemd/system/docker.service.d"
  echo "  printf '[Unit]\nAfter=netbird.service\nWants=netbird.service\n' | sudo tee /etc/systemd/system/docker.service.d/after-vpn.conf"
  echo "  sudo systemctl daemon-reload"
fi

echo
echo "Next:  docker compose up -d          (core tools)"
echo "       docker compose --profile heavy up -d   (adds Metabase, needs ~1.5 GB more RAM)"
echo "Portal: http://$(grep '^BIND_IP=' .env | cut -d= -f2)"
