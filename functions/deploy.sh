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

if [ -z "${AUTO:-}" ]; then
echo "==> Turning on the Google Cloud services the function needs (first time takes a minute)"
gcloud services enable cloudfunctions.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  run.googleapis.com fcm.googleapis.com firestore.googleapis.com cloudscheduler.googleapis.com --quiet
fi

if [ -n "${AUTO:-}" ]; then
  # Keep the account the function already runs as, and who may call it.
  SA="$(gcloud functions describe notify --gen2 --region="$REGION" --format='value(serviceConfig.serviceAccountEmail)')"
  OPEN=(); CLOSED=()
else
  SA="$(gcloud iam service-accounts list --filter='email~^firebase-adminsdk' --format='value(email)' | head -n1)"
  OPEN=(--allow-unauthenticated); CLOSED=(--no-allow-unauthenticated)
fi
if [ -z "$SA" ]; then echo "Couldn't find the Firebase Admin service account in $PROJECT."; exit 1; fi
echo "==> Running the function as $SA"

echo "==> Deploying (about 2-4 minutes)"
gcloud functions deploy notify --gen2 --runtime=nodejs22 --region="$REGION" --source=. \
  --entry-point=notify --trigger-http "${OPEN[@]}" --service-account="$SA" \
  --memory=256Mi --max-instances=3 --quiet

# The call relay's name and key, when they're saved in GitHub. Left as they are on the server otherwise.
VARS="PROJECT=$PROJECT"
if [ -n "${METERED_APP:-}" ] && [ -n "${METERED_SECRET:-}" ]; then VARS="^|^PROJECT=$PROJECT|METERED_APP=$METERED_APP|METERED_SECRET=$METERED_SECRET"; fi
echo "==> Deploying the scheduled-message sender (about 2-4 minutes)"
gcloud functions deploy later --gen2 --runtime=nodejs22 --region="$REGION" --source=. \
  --entry-point=later --trigger-http "${CLOSED[@]}" --service-account="$SA" \
  --update-env-vars="$VARS" --memory=256Mi --max-instances=1 --timeout=55s --format="value(state)" --quiet
[ -n "${AUTO:-}" ] || gcloud functions add-invoker-policy-binding later --region="$REGION" --member="serviceAccount:$SA" --quiet >/dev/null

echo "==> Setting the timer: once a minute"
LATER="$(gcloud functions describe later --gen2 --region="$REGION" --format='value(serviceConfig.uri)')"
if gcloud scheduler jobs describe veil-later --location="$REGION" >/dev/null 2>&1; then VERB=update; else VERB=create; fi
gcloud scheduler jobs "$VERB" http veil-later --location="$REGION" --schedule="* * * * *" --http-method=POST \
  --uri="$LATER" --oidc-service-account-email="$SA" --oidc-token-audience="$LATER" --attempt-deadline=60s --quiet >/dev/null

if [ -z "${AUTO:-}" ]; then
echo "==> Keeping old build images from piling up (stays inside the free storage quota)"
gcloud artifacts repositories set-cleanup-policies gcf-artifacts --location="$REGION" \
  --policy=<(echo '[{"name":"keep-latest","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":2}},{"name":"delete-old","action":{"type":"Delete"},"condition":{"olderThan":"1d"}}]') \
  --quiet >/dev/null 2>&1 || true
fi

URL="https://${REGION}-${PROJECT}.cloudfunctions.net/notify"
echo
echo "Done. Alerts are live at: $URL"
echo "Scheduled messages are checked once a minute."
