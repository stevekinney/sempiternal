#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 || ! $1 =~ ^(dev|staging|production)$ || ! $2 =~ ^[0-9]{12}$ ]]; then
  echo "Usage: bash $0 {dev|staging|production} EXPECTED_AWS_ACCOUNT_ID" >&2
  exit 2
fi

environment=$1
expected_account=$2
stack="sempiternal-reference-$environment"

aws_ohio() {
  aws --region us-east-2 --no-cli-pager "$@"
}

actual_account=$(aws_ohio sts get-caller-identity --query Account --output text)
if [[ "$actual_account" != "$expected_account" ]]; then
  echo "AWS credential account differs from the expected account." >&2
  exit 2
fi

drift_id=$(aws_ohio cloudformation detect-stack-drift --stack-name "$stack" \
  --query StackDriftDetectionId --output text)
for ((attempt = 0; attempt < 60; attempt++)); do
  status=$(aws_ohio cloudformation describe-stack-drift-detection-status \
    --stack-drift-detection-id "$drift_id" \
    --query '[DetectionStatus,StackDriftStatus]' --output text)
  read -r detection_state stack_state <<< "$status"

  case "$detection_state" in
    DETECTION_COMPLETE)
      aws_ohio cloudformation describe-stack-resource-drifts --stack-name "$stack" \
        --query 'StackResourceDrifts[].[LogicalResourceId,ResourceType,StackResourceDriftStatus]' \
        --output table
      echo "CloudFormation drift status for $stack: $stack_state"
      if [[ "$stack_state" == IN_SYNC ]]; then exit 0; fi
      exit 1
      ;;
    DETECTION_IN_PROGRESS) sleep 5 ;;
    *)
      echo "Drift detection did not complete: $detection_state (job $drift_id)." >&2
      exit 1
      ;;
  esac
done
echo "Drift detection timed out (job $drift_id)." >&2
exit 1
