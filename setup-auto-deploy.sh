#!/usr/bin/env bash
# One time only: lets GitHub update the server after every publish, so Cloud Shell isn't needed again.
# No password or key is created. Google checks each time that the request comes from this repository's
# deploy-server.yml running on the main branch, and gives it a pass that lasts at most an hour.
# Safe to run again. To switch it off:  bash setup-auto-deploy.sh off
set -euo pipefail
PROJECT="${PROJECT:-veil-2246e}"
REPO="Parvez819/veil"
REPO_ID="1501619807"   # the number stays with this exact repository, even if someone reuses its name
POOL="github"
PROVIDER="veil-main"
ROBOT="veil-deploy@$PROJECT.iam.gserviceaccount.com"
WAIT="${WAIT:-30}"
cd "$(dirname "$0")"
gcloud config set project "$PROJECT" >/dev/null 2>&1

if [ "${1:-}" = "off" ]; then
  gcloud iam service-accounts disable "$ROBOT" --quiet
  echo "OFF. GitHub can no longer update the server. Run this again without \"off\" to switch it back on."
  exit 0
fi

echo "==> 1 of 4: getting ready"
gcloud services enable iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com \
  firebaserules.googleapis.com cloudfunctions.googleapis.com cloudbuild.googleapis.com run.googleapis.com cloudscheduler.googleapis.com --quiet
NUMBER="$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')"
if gcloud iam service-accounts describe "$ROBOT" >/dev/null 2>&1; then
  gcloud iam service-accounts enable "$ROBOT" --quiet >/dev/null 2>&1 || true
else
  gcloud iam service-accounts create veil-deploy --display-name="Updates the Sudoku server from GitHub" --quiet
fi

# A brand new account can take a minute to be known everywhere, so each step is tried a few times.
again() { local n; for n in 1 2 3 4 5 6; do if "$@" >/tmp/veil-setup.log 2>&1; then return 0; fi; sleep "$WAIT"; done; cat /tmp/veil-setup.log; return 1; }

echo "==> 2 of 4: allowing it to update this server, and nothing more"
PERMS="storage.buckets.get,storage.buckets.update,cloudscheduler.jobs.get,cloudscheduler.jobs.create,cloudscheduler.jobs.update"
if gcloud iam roles describe veilDeploy --project="$PROJECT" >/dev/null 2>&1; then
  gcloud iam roles update veilDeploy --project="$PROJECT" --permissions="$PERMS" --quiet >/dev/null
else
  gcloud iam roles create veilDeploy --project="$PROJECT" --title="Veil deploy" --permissions="$PERMS" --quiet >/dev/null
fi
for ROLE in roles/cloudfunctions.developer roles/firebaserules.admin roles/serviceusage.serviceUsageConsumer "projects/$PROJECT/roles/veilDeploy"; do
  again gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:$ROBOT" --role="$ROLE" --condition=None --quiet
done
RUNS_AS="$(gcloud functions describe notify --gen2 --region="${REGION:-asia-south1}" --format='value(serviceConfig.serviceAccountEmail)')"
for ACCOUNT in "$RUNS_AS" "$NUMBER-compute@developer.gserviceaccount.com"; do
  again gcloud iam service-accounts add-iam-policy-binding "$ACCOUNT" --member="serviceAccount:$ROBOT" --role=roles/iam.serviceAccountUser --quiet
done

echo "==> 3 of 4: trusting only the published version on GitHub"
ONLY="assertion.repository_id == '$REPO_ID' && assertion.ref == 'refs/heads/main' && assertion.workflow_ref == '$REPO/.github/workflows/deploy-server.yml@refs/heads/main'"
if ! gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub" --quiet
fi
if gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1; then VERB=update-oidc; else VERB=create-oidc; fi
again gcloud iam workload-identity-pools providers "$VERB" "$PROVIDER" --location=global --workload-identity-pool="$POOL" \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository_id=assertion.repository_id" \
  --attribute-condition="$ONLY" --quiet
again gcloud iam service-accounts add-iam-policy-binding "$ROBOT" --role=roles/iam.workloadIdentityUser --quiet \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/$REPO_ID"

echo "==> 4 of 4: trying it out: updating the server with exactly those rights (about 5-10 minutes)"
ME="$(gcloud config get-value account 2>/dev/null)"
done_testing() { gcloud iam service-accounts remove-iam-policy-binding "$ROBOT" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator --quiet >/dev/null 2>&1 || true; }
trap done_testing EXIT
again gcloud iam service-accounts add-iam-policy-binding "$ROBOT" --member="user:$ME" --role=roles/iam.serviceAccountTokenCreator --quiet
again gcloud auth print-access-token --impersonate-service-account="$ROBOT"
OK=""
for TRY in 1 2 3; do # new rights can need a few minutes to work
  if AUTO=1 PROJECT="$PROJECT" CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT="$ROBOT" bash deploy.sh; then OK=1; break; fi
  [ "$TRY" = 3 ] || { echo "    Not yet. Google may still be applying the new rights; trying again shortly."; sleep "$((WAIT * 3))"; }
done
echo
if [ -z "$OK" ]; then echo "NOT READY. Please send a screenshot of the red or last lines above. Your server still works as before."; exit 1; fi
echo "AUTOMATIC UPDATES ARE READY. You won't need Cloud Shell for normal updates any more."
