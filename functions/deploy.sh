#!/usr/bin/env bash
# Deploys Veil's notification sender to your Firebase project.
# Run it in Google Cloud Shell (https://shell.cloud.google.com), which is already signed in:
#   git clone https://github.com/Parvez819/veil && bash veil/functions/deploy.sh
set -euo pipefail
PROJECT="${PROJECT:-veil-2246e}"
REGION="${REGION:-asia-south1}"
cd "$(dirname "$0")"

echo "==> Using project $PROJECT in $REGION"
gcloud config set project "$PROJECT" >/dev/null

echo "==> Turning on the Google Cloud services the function needs (first time takes a minute)"
gcloud services enable cloudfunctions.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  run.googleapis.com fcm.googleapis.com firestore.googleapis.com --quiet

SA="$(gcloud iam service-accounts list --filter='email~^firebase-adminsdk' --format='value(email)' | head -n1)"
if [ -z "$SA" ]; then echo "Couldn't find the Firebase Admin service account in $PROJECT."; exit 1; fi
echo "==> Running the function as $SA"

echo "==> Deploying (about 2-4 minutes)"
gcloud functions deploy notify --gen2 --runtime=nodejs22 --region="$REGION" --source=. \
  --entry-point=notify --trigger-http --allow-unauthenticated --service-account="$SA" \
  --memory=256Mi --max-instances=3 --quiet

echo "==> Keeping old build images from piling up (stays inside the free storage quota)"
gcloud artifacts repositories set-cleanup-policies gcf-artifacts --location="$REGION" \
  --policy=<(echo '[{"name":"keep-latest","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":2}},{"name":"delete-old","action":{"type":"Delete"},"condition":{"olderThan":"1d"}}]') \
  --quiet >/dev/null 2>&1 || true

URL="https://${REGION}-${PROJECT}.cloudfunctions.net/notify"
echo
echo "Done. Veil notifications are live at: $URL"
