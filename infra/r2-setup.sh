#!/bin/bash
# Asks for the R2 details, proves they work with a small test file, then saves them to r2.env (owner-only).
set -euo pipefail
umask 077
cd "$(dirname "$0")"
t=$(mktemp -d); trap 'rm -rf "$t"' EXIT
clean() { tr -d '[:space:]"'; }

read -rp "S3 API endpoint: " endpoint; endpoint=$(clean <<<"$endpoint")
read -rp "Bucket name [church-checkin-backups]: " bucket; bucket=$(clean <<<"${bucket:-church-checkin-backups}")
endpoint=${endpoint%/}; endpoint=${endpoint%/"$bucket"}
[[ $endpoint =~ ^https://[0-9a-f]{32}(\.(eu|us|fedramp))?\.r2\.cloudflarestorage\.com$ ]] ||
  { echo "That is not an R2 endpoint. It looks like https://<account id>.r2.cloudflarestorage.com"; exit 1; }
[[ $bucket =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || { echo "That is not a valid bucket name."; exit 1; }
read -rp "Access Key ID: " id; id=$(clean <<<"$id")
read -rsp "Secret Access Key (stays hidden): " secret; echo; secret=$(clean <<<"$secret")
[[ $id =~ ^[0-9a-f]{32}$ ]] || { echo "The Access Key ID should be 32 letters and numbers. Nothing saved."; exit 1; }
[[ $secret =~ ^[0-9a-f]{64}$ ]] || { echo "The Secret Access Key should be 64 letters and numbers. Nothing saved."; exit 1; }

# The keys go through stdin so they never show in the process list.
r2() { printf 'user = "%s:%s"\n' "$id" "$secret" | curl -sS -m 30 -K - --aws-sigv4 "aws:amz:auto:s3" "$@"; }
key=setup-test/$(date -u +%Y%m%dT%H%M%SZ).txt
echo "church check-in R2 test" > "$t/test"
code=$(r2 -o "$t/reply" -w '%{http_code}' -T "$t/test" "$endpoint/$bucket/$key") || code="no connection"
if [ "$code" != 200 ]; then
  echo "Upload failed ($code). Nothing saved."; sed -n 's/.*<Code>\(.*\)<\/Code>.*/Cloudflare says: \1/p' "$t/reply" 2>/dev/null || true; exit 1
fi
r2 -f -o "$t/back" "$endpoint/$bucket/$key" && cmp -s "$t/test" "$t/back" || { echo "Could not read the test file back. Nothing saved."; exit 1; }

printf 'R2_ENDPOINT=%s\nR2_BUCKET=%s\nR2_ACCESS_KEY_ID=%s\nR2_SECRET_ACCESS_KEY=%s\n' "$endpoint" "$bucket" "$id" "$secret" > "$t/r2.env"
mv "$t/r2.env" r2.env
echo "It works. Uploaded and read back a test file, and saved the details to r2.env"
