#!/usr/bin/env bash
# Publishes everything the app needs on the server: database rules, file rules, alerts and scheduled messages.
# GitHub runs it after every publish that changes the server (.github/workflows/deploy-server.yml), once
# setup-auto-deploy.sh has been run. It also works by hand in Google Cloud Shell. Safe to run again at any time.
# AUTO=1 updates what already exists and leaves out the first-time steps, which need more rights.
set -euo pipefail
PROJECT="${PROJECT:-veil-2246e}"
cd "$(dirname "$0")"
export AUTO="${AUTO:-}"
[ -n "$AUTO" ] || gcloud services enable firebaserules.googleapis.com --project "$PROJECT" --quiet

echo "==> 1 of 3: database and file rules"
TOKEN="$(gcloud auth print-access-token)" python3 rules.py "$PROJECT"
echo "==> 2 of 3: letting the app download files, and deleting videos and documents after 30 days"
gcloud storage buckets update "gs://$PROJECT.firebasestorage.app" --cors-file=cors.json --lifecycle-file=lifecycle.json --project "$PROJECT"
echo "==> 3 of 3: alerts and scheduled messages"
PROJECT="$PROJECT" bash functions/deploy.sh
echo
echo "ALL DONE. The server is ready for the new app."
