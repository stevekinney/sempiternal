# AWS Ohio reference cell foundation

[SEM-30](https://linear.app/lost-gradient/issue/SEM-30) provisions an isolated VPC for each of development, staging, and production in `us-east-2`. An Auto Scaling group maintains one private Amazon Linux 2023 EC2 host across two availability zones. RDS PostgreSQL Multi-AZ uses separate private data subnets. PostgreSQL requires TLS and RDS keeps its administrator credential in Secrets Manager. The EC2 instance role is limited to Systems Manager. It has no database administrator secret access.

The VPC has neither an internet nor a NAT gateway. Interface endpoints provide private Systems Manager and Secrets Manager access. The service deployment in [SEM-48](https://linear.app/lost-gradient/issue/SEM-48) owns the Temporal Server installation, distribution path, runtime credentials, schemas, and frontend. The baseline host and database classes carry no capacity commitment. [SEM-59](https://linear.app/lost-gradient/issue/SEM-59) qualifies capacity separately.

## Account bootstrap

### Disposable development policy for review

`rehearsal-policy.yaml` defines the execution role for the Ohio rehearsal with the `sempiternal` profile. Its inline policy is sized for a role rather than a customer-managed policy. It limits writes by the reserved dev names or the `ReferenceCell=sempiternal-reference-dev` tag and lists the needed regional read actions explicitly. It can provision and remove one disposable dev stack. Staging, production, and any comparison stack use separately scoped identities.

Review the execution role before deployment. Use `t3.micro` and the same pinned AMI in both templates. The role can create the AWS-managed Auto Scaling service-linked role if absent. That account-wide service role may outlive the dev stack. The AWS-managed RDS service-linked role already exists in the rehearsal account. The execution role can initiate RDS-managed secret creation, while operators use separate authorization to read a database credential for the TLS check. The rehearsal policy grants no access to secret values.

CloudFormation creates the dev Auto Scaling group at zero and then scales it to one. The role scopes both calls to the named dev group, requires a numbered launch template version at creation, and caps group size at one. CloudFormation reads scaling activity in Ohio to confirm that the host has launched or drained.

After approval, create the rehearsal role from `rehearsal-policy.yaml` as a separate IAM stack, then use `deployment-role.yaml` with `Environment=dev`, `UseDevRehearsalRole=true`, and the approved operator role ARN. Leave `ExecutionPolicyArn` at its default for this route. Use the output role ARN and a rendered dev template for the reviewed change set below. The renderer resolves the database deletion and protection settings to their dev values without invoking `AWS::LanguageExtensions`. It sets the named dev host role and instance profile at the root IAM path so the approved policy covers CloudFormation's lookup before the identities exist. Keep the role until CloudFormation has deleted the disposable stack.

### Managed execution policies

Use account credentials for the selected environment. The environment operator and the CloudFormation service role have distinct identities. An account administrator supplies a reviewed, same-account managed policy for the CloudFormation role. Scope it to this environment and the resource types in `environment.yaml`. It needs to create and maintain the VPC and its private network resources, the EC2 launch template and Auto Scaling group, the host role and instance profile, and RDS with its managed secret. Include the corresponding read and rollback permissions. Restrict IAM creation to host roles with the `AmazonSSMManagedInstanceCore` boundary, restrict instance profile delegation to those host roles, and constrain any service-linked role creation to the actual services. Grant permission to manage the RDS credential through RDS without granting operator or host access to the secret value. Review the policy with the account's IAM controls before deploying it.

`deployment-role.yaml` creates the environment service role with that policy as its permissions boundary and its only permission grant. It also creates an assumable operator role scoped to the canonical environment stack and the environment service role. The routine staging and production operator roles lack stack delete and protection-management permissions.

Run from the repository root with AWS CLI v2. Set these values for the target account and AWS profile. Use a trusted operator IAM role ARN, rather than an STS session ARN.

```bash
region=us-east-2
environment=dev
expected_account=YOUR_ACCOUNT_ID
operator_role_arn=YOUR_OPERATOR_IAM_ROLE_ARN
execution_policy_arn=YOUR_ENVIRONMENT_EXECUTION_POLICY_ARN

test "$(aws sts get-caller-identity --region "$region" --query Account --output text)" = "$expected_account" &&
  aws cloudformation deploy --region "$region" \
  --stack-name "sempiternal-reference-$environment-identities" \
  --template-file tooling/reference-cell/deployment-role.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides "Environment=$environment" "OperatorRoleArn=$operator_role_arn" \
  "ExecutionPolicyArn=$execution_policy_arn"
```

Use the bootstrap stack outputs to configure the deployment profile and the service role ARN. Check for CIDR conflicts before connecting the VPC to another network.

## Provision and verify

With the environment deployment profile selected, pin the AMI ID and the PostgreSQL 17 minor offered for the chosen Multi-AZ database class in Ohio. The AMI must be an x86-64 Amazon Linux 2023 image with SSM Agent and an `/dev/xvda` root device. Set `host_type`, `ami_id`, `db_type`, `pg_version`, and `execution_role_arn` before running these commands.

```bash
stack="sempiternal-reference-$environment"
template=tooling/reference-cell/environment.yaml
if [[ "$environment" == dev ]]; then
  template="$(mktemp -t reference-cell-dev.XXXXXX)"
  python3 tooling/reference-cell/render-dev-template.py > "$template" || exit
fi
test "$(aws sts get-caller-identity --region "$region" --query Account --output text)" = "$expected_account" &&
  aws cloudformation deploy --region "$region" --stack-name "$stack" \
  --template-file "$template" \
  --role-arn "$execution_role_arn" \
  --capabilities CAPABILITY_NAMED_IAM CAPABILITY_AUTO_EXPAND \
  --parameter-overrides "Environment=$environment" "ComputeInstanceType=$host_type" \
  "HostImageId=$ami_id" "DatabaseInstanceClass=$db_type" "PostgreSQLVersion=$pg_version" \
  --tags "Environment=$environment" Project=sempiternal-reference-cell \
  --no-execute-changeset
```

Review the changes against the intended account and stack. Execute the reviewed change set and wait for stack completion. For staging and production, an administrator enables stack termination protection and installs `tooling/reference-cell/protect-state.json` before handing over the environment. RDS deletion protection is also enabled there. Replacement or removal uses CloudFormation's snapshot policy, subject to the stack policy. Recovery-copy retention and independent restore access are part of [SEM-49](https://linear.app/lost-gradient/issue/SEM-49).

For the development rehearsal, use an AWS read profile authorized to inspect the selected stacks and their EC2, RDS, Auto Scaling and SSM state. Run `verify` on a live comparison environment before provisioning dev and after removing it. The output captures the stack and CloudFormation resource IDs, the running EC2 instance ID, and the immutable RDS resource ID. Run the same checks when dev is up to verify private routing, EC2 and SSM, database state, and the AWS configuration that enforces PostgreSQL TLS. The command reads the RDS secret status without retrieving the credential. Compare the two verification records and record the comparison environment's drift result at both boundaries.

```bash
# Before creating the disposable dev stack
AWS_PROFILE="$staging_profile" python3 tooling/reference-cell/verify-environment.py \
  verify staging "$staging_account" > staging-before.json
# After dev reaches CREATE_COMPLETE
AWS_PROFILE=sempiternal python3 tooling/reference-cell/verify-environment.py \
  verify dev "$dev_account" > dev-live.json
# After removing dev
AWS_PROFILE="$staging_profile" python3 tooling/reference-cell/verify-environment.py \
  verify staging "$staging_account" > staging-after.json
diff -u staging-before.json staging-after.json
```

Use an authorized SSM operator to forward a local port through the private host. The local PostgreSQL client uses the AWS RDS CA bundle and the actual RDS DNS name for certificate verification. Use a separately authorized database credential and omit its value from the rehearsal record.

```bash
aws ssm start-session --region "$region" --target "$instance_id" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "host=$database_dns,portNumber=5432,localPortNumber=15432"
```

In a separate terminal, verify the first connection succeeds and PostgreSQL rejects the second.

```bash
export PGHOST="$database_dns" PGHOSTADDR=127.0.0.1 PGPORT=15432
PGSSLMODE=verify-full PGSSLROOTCERT="$rds_ca_bundle" psql -X -c 'SELECT 1'
PGSSLMODE=disable psql -X -c 'SELECT 1'
```

Run drift detection as the environment deployment role. It returns nonzero on drift, detection failure, timeout, or an account mismatch. Review resource statuses for any coverage gaps. CloudFormation drift detection covers only supported resources and explicitly configured properties.

```bash
bash tooling/reference-cell/check-drift.sh "$environment" "$expected_account"
```

For the clean development destroy test, target the exact verified dev stack ID using the dev role, wait for stack deletion, and confirm all its resources are absent and the comparison stack IDs and resources are unchanged. Never reuse a development database that contains data needed for later work. A protected environment requires a separately reviewed state migration or decommissioning change.

## Local checks

```bash
uvx --from cfn-lint==1.51.0 cfn-lint -r us-east-2 \
  -t tooling/reference-cell/environment.yaml tooling/reference-cell/deployment-role.yaml
uv run --with pyyaml==6.0.2 python tooling/reference-cell/test_infrastructure.py
pnpm lint
pnpm typecheck
pnpm inventory:check
```
