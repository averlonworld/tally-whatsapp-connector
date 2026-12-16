#!/usr/bin/env bash
# New customer = their own connector, in one command (run on the server, in the repository folder).
#
#   scripts/new-client.sh <client> <licence-owner-email>
#   e.g. scripts/new-client.sh sharma owner@sharmatraders.in
#
# Makes clients/<client>.env (address, licence owner), starts the container twc-<client> with its own data volume,
# and waits until it answers. With the wildcard nginx block (deploy/nginx-clients.conf) and a wildcard DNS record
# and certificate for *.tallywhatsapp.averlonworld.org, the address works at once:
#   https://<client>.tallywhatsapp.averlonworld.org
# The customer signs in there with the email and password of the Licentic account the licence was assigned to:
# they become the admin, the plan (WhatsApp numbers, users) is read from Licentic, and they add their team in Team.
#
# Run it again for the same client to update its container after a git pull (its data and settings are kept).
set -euo pipefail

DOMAIN="${CLIENT_DOMAIN:-tallywhatsapp.averlonworld.org}"
client="${1:-}"; owner="${2:-}"
if [[ ! "$client" =~ ^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$ ]]; then
  echo "Usage: $0 <client> <licence-owner-email>"
  echo "  <client>: lower-case letters, digits and dashes (it becomes <client>.$DOMAIN)"; exit 1
fi
cd "$(dirname "$0")/.."
env_file="clients/$client.env"
mkdir -p clients

if [[ ! -f "$env_file" ]]; then
  if [[ ! "$owner" =~ ^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$ ]]; then echo "Give the licence owner's email (the Licentic account the licence is assigned to)."; exit 1; fi
  cat > "$env_file" <<EOF
# Connector of client "$client" (made by scripts/new-client.sh on $(date +%F))
APP_URL=https://$client.$DOMAIN
# the Licentic account the licence is assigned to: signs in as admin with its Licentic password
LICENCE_OWNER=$owner
BACKUP_DAYS=14
EOF
  echo "Made $env_file"
elif [[ -n "$owner" ]]; then
  # change the owner of an existing client
  if grep -q '^LICENCE_OWNER=' "$env_file"; then sed -i "s|^LICENCE_OWNER=.*|LICENCE_OWNER=$owner|" "$env_file"; else echo "LICENCE_OWNER=$owner" >> "$env_file"; fi
  echo "Licence owner of $client set to $owner"
fi

CONTAINER_NAME="twc-$client" ENV_FILE="$env_file" docker compose -p "twc-$client" up -d --build

echo -n "Waiting for twc-$client to answer"
for _ in $(seq 1 45); do
  if docker exec "twc-$client" node -e "fetch('http://127.0.0.1:3500/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
    echo " - ready."
    echo
    echo "  Address:       https://$client.$DOMAIN"
    echo "  Licence owner: $(grep '^LICENCE_OWNER=' "$env_file" | cut -d= -f2)"
    echo "  Next: in Licentic, assign the licence to that email (user-limit = WhatsApp numbers, add-on dashboard-users = extra users),"
    echo "        then the customer signs in at the address above with that Licentic email and password."
    exit 0
  fi
  echo -n "."; sleep 2
done
echo; echo "twc-$client did not answer in time. Look at: docker logs twc-$client --tail 100"; exit 1
