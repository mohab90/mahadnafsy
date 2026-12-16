#!/usr/bin/env bash
# The deploy key and the server's host key on a GitHub runner, for .github/workflows/deploy.yml.
# The key goes to $RUNNER_TEMP (outside the checkout: release-all.sh refuses a worktree that is
# not clean) and is never printed. The host key must be given: a runner trusting whatever answers
# on first contact would send the release, and the backups' commands, to whoever answered.
set -euo pipefail

: "${MAHAD_SSH_KEY:?the repository secret MAHAD_SSH_KEY (the deploy private key) is not set}"
: "${MAHAD_SSH_KNOWN_HOSTS:?the repository secret MAHAD_SSH_KNOWN_HOSTS (ssh-keyscan -t ed25519,rsa <server>) is not set}"

key="$RUNNER_TEMP/mahad_deploy_key"
umask 077
# A key pasted from Windows can carry \r line ends, which ssh refuses as an invalid format.
printf '%s\n' "$MAHAD_SSH_KEY" | tr -d '\r' > "$key"
chmod 600 "$key"
ssh-keygen -y -f "$key" > /dev/null || { echo "MAHAD_SSH_KEY is not a readable private key (or it has a passphrase)" >&2; exit 1; }

mkdir -p "$HOME/.ssh"
chmod 700 "$HOME/.ssh"
printf '%s\n' "$MAHAD_SSH_KNOWN_HOSTS" | tr -d '\r' >> "$HOME/.ssh/known_hosts"
chmod 600 "$HOME/.ssh/known_hosts"
echo "deploy key and $(grep -c . <<< "$MAHAD_SSH_KNOWN_HOSTS") known host line(s) in place"
