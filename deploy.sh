#!/usr/bin/env bash
# Publishes everything the app needs on the server: database rules, file rules, alerts and scheduled messages.
# Run it in Google Cloud Shell (https://shell.cloud.google.com). Safe to run again at any time.
set -euo pipefail
PROJECT="${PROJECT:-veil-2246e}"
cd "$(dirname "$0")"
command -v firebase >/dev/null || npm i -g firebase-tools

echo "==> 1 of 3: database and file rules"
firebase deploy --only firestore:rules,storage --project "$PROJECT"
echo "==> 2 of 3: letting the app download files, and deleting videos and documents after 30 days"
gcloud storage buckets update "gs://$PROJECT.firebasestorage.app" --cors-file=cors.json --lifecycle-file=lifecycle.json --project "$PROJECT"
echo "==> 3 of 3: alerts and scheduled messages"
PROJECT="$PROJECT" bash functions/deploy.sh
echo
echo "ALL DONE. The server is ready for the new app."
