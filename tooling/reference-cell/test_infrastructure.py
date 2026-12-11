import ipaddress
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest

import yaml


ROOT = Path(__file__).resolve().parent


class CloudFormationLoader(yaml.SafeLoader):
    pass


def intrinsic(loader, name, node):
    if isinstance(node, yaml.SequenceNode):
        value = loader.construct_sequence(node)
    else:
        value = loader.construct_scalar(node)
    return {name: value}


CloudFormationLoader.add_multi_constructor("!", intrinsic)


def template(name):
    return yaml.load((ROOT / name).read_text(), Loader=CloudFormationLoader)


class EnvironmentTests(unittest.TestCase):
    def setUp(self):
        self.template = template("environment.yaml")
        self.resources = self.template["Resources"]

    def test_each_environment_owns_disjoint_networks_and_both_private_tiers(self):
        networks = []
        for environment in self.template["Mappings"]["Environments"].values():
            network = ipaddress.ip_network(environment["Network"])
            subnets = [
                ipaddress.ip_network(environment[subnet])
                for subnet in ("ComputeA", "ComputeB", "DataA", "DataB")
            ]
            self.assertTrue(all(subnet.subnet_of(network) for subnet in subnets))
            self.assertEqual(len(set(subnets)), 4)
            self.assertFalse(any(network.overlaps(other) for other in networks))
            networks.append(network)

        for tier in ("Compute", "Data"):
            for zone_index, zone in enumerate("AB"):
                name = tier + zone
                subnet = self.resources[name]["Properties"]
                self.assertEqual(subnet["VpcId"], {"Ref": "Network"})
                self.assertEqual(subnet["AvailabilityZone"]["Select"][0], zone_index)
                self.assertFalse(subnet["MapPublicIpOnLaunch"])
                self.assertEqual(
                    self.resources[name + "Routes"]["Properties"],
                    {"SubnetId": {"Ref": name}, "RouteTableId": {"Ref": "PrivateRoutes"}},
                )
        self.assertFalse(
            {resource["Type"] for resource in self.resources.values()}
            & {"AWS::EC2::Route", "AWS::EC2::InternetGateway", "AWS::EC2::NatGateway"}
        )

    def test_database_has_private_tls_and_rds_managed_secret(self):
        config = self.resources["Database"]["Properties"]
        self.assertTrue(config["MultiAZ"])
        self.assertTrue(config["StorageEncrypted"])
        self.assertFalse(config["PubliclyAccessible"])
        self.assertTrue(config["ManageMasterUserPassword"])
        self.assertNotIn("MasterUserPassword", config)
        self.assertEqual(config["DBParameterGroupName"], {"Ref": "DatabaseParameters"})
        self.assertEqual(
            self.resources["DatabaseParameters"]["Properties"]["Parameters"]["rds.force_ssl"],
            "1",
        )
        ingress, = self.resources["DatabaseSecurity"]["Properties"]["SecurityGroupIngress"]
        self.assertEqual(ingress["SourceSecurityGroupId"], {"Ref": "HostSecurity"})
        self.assertEqual((ingress["FromPort"], ingress["ToPort"]), (5432, 5432))
        self.assertNotIn("Policies", self.resources["HostRole"]["Properties"])
        self.assertNotIn("SecurityGroupIngress", self.resources["HostSecurity"]["Properties"])

    def test_host_has_private_ssm_and_replacement_with_imdsv2_and_encrypted_disk(self):
        group = self.resources["Hosts"]["Properties"]
        self.assertEqual(group["VPCZoneIdentifier"], [{"Ref": "ComputeA"}, {"Ref": "ComputeB"}])
        self.assertEqual((group["MinSize"], group["MaxSize"]), ("1", "1"))
        host = self.resources["HostTemplate"]["Properties"]["LaunchTemplateData"]
        self.assertFalse(host["NetworkInterfaces"][0]["AssociatePublicIpAddress"])
        self.assertTrue(host["BlockDeviceMappings"][0]["Ebs"]["Encrypted"])
        self.assertEqual(host["MetadataOptions"]["HttpTokens"], "required")
        for name in ("SystemsManagerEndpoint", "SessionMessagesEndpoint", "SecretsManagerEndpoint"):
            endpoint = self.resources[name]["Properties"]
            self.assertTrue(endpoint["PrivateDnsEnabled"])
            self.assertEqual(endpoint["SecurityGroupIds"], [{"Ref": "EndpointSecurity"}])

    def test_state_protection_distinguishes_disposable_dev_from_durable_environments(self):
        database = self.resources["Database"]
        for attribute in ("DeletionPolicy", "UpdateReplacePolicy"):
            self.assertEqual(database[attribute], {"If": ["IsDevelopment", "Delete", "Snapshot"]})
        self.assertEqual(database["Properties"]["DeletionProtection"],
                         {"If": ["ProtectDatabase", True, False]})
        policy = json.loads((ROOT / "protect-state.json").read_text())
        denial, = [statement for statement in policy["Statement"] if statement["Effect"] == "Deny"]
        self.assertIn("LogicalResourceId/Database", denial["Resource"])
        self.assertEqual(set(denial["Action"]), {"Update:Delete", "Update:Replace"})

    def test_disposable_template_resolves_dev_database_protection_and_host_identity_paths(self):
        render = runpy.run_path(str(ROOT / "render-dev-template.py"))["render"]
        result = render((ROOT / "environment.yaml").read_text())
        rendered = yaml.load(result, Loader=CloudFormationLoader)
        del self.template["Transform"]
        del self.template["Conditions"]
        self.template["Parameters"]["Environment"]["AllowedValues"] = ["dev"]
        self.resources["Database"]["DeletionPolicy"] = "Delete"
        self.resources["Database"]["UpdateReplacePolicy"] = "Delete"
        self.resources["Database"]["Properties"]["DeleteAutomatedBackups"] = True
        self.resources["Database"]["Properties"]["DeletionProtection"] = False
        for host_identity in ("HostRole", "HostProfile"):
            self.resources[host_identity]["Properties"]["Path"] = "/"
        self.assertEqual(rendered, self.template)

    def test_deployment_role_scopes_stack_and_pass_role_to_one_environment(self):
        roles = template("deployment-role.yaml")["Resources"]
        execution = roles["ExecutionRole"]["Properties"]
        self.assertEqual(execution["PermissionsBoundary"],
                         {"If": ["HasManagedPolicy", {"Ref": "ExecutionPolicyArn"}, {"Ref": "AWS::NoValue"}]})
        self.assertEqual(execution["ManagedPolicyArns"],
                         {"If": ["HasManagedPolicy", [{"Ref": "ExecutionPolicyArn"}], {"Ref": "AWS::NoValue"}]})
        operator = roles["DeploymentRole"]["Properties"]
        trust, = operator["AssumeRolePolicyDocument"]["Statement"]
        self.assertEqual(trust["Principal"]["AWS"], {"Ref": "OperatorRoleArn"})
        policy, = operator["Policies"]
        statements = policy["PolicyDocument"]["Statement"]
        stack = {"Sub": "arn:${AWS::Partition}:cloudformation:us-east-2:"
                        "${AWS::AccountId}:stack/sempiternal-reference-${Environment}/*"}
        self.assertEqual(statements[0]["Resource"], stack)
        self.assertEqual(statements[1]["Resource"], stack)
        self.assertIn("cloudformation:DetectStackResourceDrift", statements[1]["Action"])
        self.assertEqual(statements[2]["Action"], [
            "cloudformation:DescribeStackDriftDetectionStatus",
            "cloudformation:BatchDescribeTypeConfigurations",
        ])
        self.assertEqual(statements[2]["Resource"], "*")
        self.assertEqual(statements[2]["Condition"], {"StringEquals": {"aws:RequestedRegion": "us-east-2"}})
        execution_arn = {
            "If": [
                "CreateExecutionRole",
                {"GetAtt": "ExecutionRole.Arn"},
                {"Sub": "arn:${AWS::Partition}:iam::${AWS::AccountId}:role/sempiternal/reference-cell-dev-execution"},
            ],
        }
        self.assertEqual(statements[0]["Condition"]["ArnEquals"]["cloudformation:RoleArn"], execution_arn)
        self.assertEqual(statements[3]["Resource"], execution_arn)
        deletion = statements[4]["If"]
        self.assertEqual(deletion[0], "IsDevelopment")
        self.assertEqual(deletion[1]["Action"], "cloudformation:DeleteStack")
        self.assertEqual(deletion[1]["Resource"], stack)

    def test_rehearsal_role_owns_only_the_dev_resources_defined_by_the_stack(self):
        role = template("rehearsal-policy.yaml")["Resources"]["ExecutionRole"]["Properties"]
        self.assertEqual(role["RoleName"], "reference-cell-dev-execution")
        self.assertEqual(role["Path"], "/sempiternal/")
        inline, = role["Policies"]
        statements = inline["PolicyDocument"]["Statement"]
        actions = {action for statement in statements
                   for action in ([statement["Action"]] if isinstance(statement["Action"], str)
                                  else statement["Action"])}
        self.assertFalse(any("*" in action for action in actions))
        self.assertTrue({"iam:PassRole", "rds:CreateDBInstance", "rds:DeleteDBInstance"} <= actions)
        self.assertFalse({"secretsmanager:GetSecretValue", "iam:PutRolePolicy", "iam:PutRolePermissionsBoundary",
                          "ec2:CreateInternetGateway", "ec2:CreateRoute"} & actions)
        db = self.resources["Database"]["Properties"]
        self.assertEqual(db["DBInstanceIdentifier"], {"Ref": "AWS::StackName"})
        for name in ("Network", "ComputeA", "ComputeB", "DataA", "DataB", "PrivateRoutes",
                     "HostSecurity", "EndpointSecurity", "DatabaseSecurity", "SystemsManagerEndpoint",
                     "SessionMessagesEndpoint", "SecretsManagerEndpoint"):
            self.assertIn({"Key": "ReferenceCell", "Value": {"Ref": "AWS::StackName"}},
                          self.resources[name]["Properties"]["Tags"])

    def test_rehearsal_role_allows_cloudformation_to_create_empty_and_scale_to_one(self):
        role = template("rehearsal-policy.yaml")["Resources"]["ExecutionRole"]["Properties"]
        policy, = role["Policies"]
        statements = policy["PolicyDocument"]["Statement"]
        create, = [statement for statement in statements
                   if statement["Action"] == "autoscaling:CreateAutoScalingGroup"]
        tag, = [statement for statement in statements
                if statement["Action"] == "autoscaling:CreateOrUpdateTags"]
        update, = [statement for statement in statements
                   if isinstance(statement["Action"], list)
                   and "autoscaling:UpdateAutoScalingGroup" in statement["Action"]]
        group = {"Sub": "arn:aws:autoscaling:us-east-2:${AWS::AccountId}:"
                        "autoScalingGroup:*:autoScalingGroupName/sempiternal-reference-dev-hosts"}
        self.assertEqual([create["Resource"], tag["Resource"], update["Resource"]], [group] * 3)
        self.assertEqual(create["Condition"], {
            "Bool": {"autoscaling:LaunchTemplateVersionSpecified": True},
            "NumericEquals": {"autoscaling:MinSize": 0, "autoscaling:MaxSize": 0},
        })
        self.assertEqual(tag["Condition"], {"StringEquals": {"aws:RequestTag/Environment": "dev"}})
        self.assertEqual(update["Condition"], {
            "NumericLessThanEqualsIfExists": {"autoscaling:MinSize": 1, "autoscaling:MaxSize": 1},
        })
        activities, = [statement for statement in statements
                       if isinstance(statement["Action"], list)
                       and "autoscaling:DescribeScalingActivities" in statement["Action"]]
        self.assertEqual(activities["Resource"], "*")
        self.assertEqual(activities["Condition"], {"StringEquals": {"aws:RequestedRegion": "us-east-2"}})


class DriftTests(unittest.TestCase):
    def run_drift(self, account="123456789012", state="IN_SYNC", detection="DETECTION_COMPLETE"):
        with tempfile.TemporaryDirectory() as directory:
            stub = Path(directory) / "aws"
            trace = Path(directory) / "calls"
            stub.write_text("""#!/usr/bin/env bash
set -eu
[[ $1 == --region && $2 == us-east-2 && $3 == --no-cli-pager ]]
shift 3
printf '%s\n' "$*" >> "$TRACE"
case "$2" in
  get-caller-identity) echo "$ACCOUNT" ;;
  detect-stack-drift) echo detection-id ;;
  describe-stack-drift-detection-status) printf '%s\t%s\n' "$DETECTION" "$STATE" ;;
  describe-stack-resource-drifts) echo resource-drift-table ;;
  *) exit 2 ;;
esac
""")
            stub.chmod(0o700)
            result = subprocess.run(
                ["bash", ROOT / "check-drift.sh", "staging", "123456789012"],
                env={**os.environ, "PATH": f"{directory}:{os.environ['PATH']}",
                     "TRACE": str(trace), "ACCOUNT": account,
                     "DETECTION": detection, "STATE": state},
                text=True, capture_output=True, check=False,
            )
            return result, trace.read_text()

    def test_wrong_account_stops_before_any_cloudformation_call(self):
        result, trace = self.run_drift(account="000000000000")
        self.assertEqual(result.returncode, 2)
        self.assertNotIn("cloudformation", trace)

    def test_drift_checks_only_selected_stack_and_fails_on_mismatch(self):
        result, trace = self.run_drift(state="DRIFTED")
        self.assertEqual(result.returncode, 1)
        self.assertIn("sempiternal-reference-staging", trace)
        self.assertNotIn("sempiternal-reference-production", trace)
        self.assertIn("DRIFTED", result.stdout)

    def test_clean_scan_succeeds_and_failed_detection_stays_failed(self):
        clean, _ = self.run_drift()
        failed, _ = self.run_drift(detection="DETECTION_FAILED")
        self.assertEqual(clean.returncode, 0)
        self.assertEqual(failed.returncode, 1)
        self.assertIn("DETECTION_FAILED", failed.stderr)


class LiveInventoryTests(unittest.TestCase):
    def setUp(self):
        self.account = "123456789012"
        self.stack_id = "arn:aws:cloudformation:us-east-2:123456789012:stack/sempiternal-reference-staging/stack"
        self.resources = {
            name: name.lower() for name in (
                "Network", "ComputeA", "ComputeB", "DataA", "DataB", "Hosts", "HostSecurity",
                "Database", "DatabaseSecurity", "DatabaseParameters", "PrivateRoutes",
            )
        }
        self.routes = {
            "VpcId": "network", "Routes": [{"GatewayId": "local"}],
            "Associations": [{"SubnetId": name} for name in ("computea", "computeb", "dataa", "datab")],
        }
        self.instance = {
            "InstanceId": "i-01", "State": {"Name": "running"}, "SubnetId": "computea", "VpcId": "network",
            "NetworkInterfaces": [{}], "SecurityGroups": [{"GroupId": "hostsecurity"}],
            "MetadataOptions": {"HttpTokens": "required"}, "RootDeviceName": "/dev/xvda",
            "BlockDeviceMappings": [{"DeviceName": "/dev/xvda", "Ebs": {"VolumeId": "vol-01"}}],
        }
        self.database = {
            "DBInstanceStatus": "available", "Engine": "postgres", "MultiAZ": True, "StorageEncrypted": True,
            "PubliclyAccessible": False, "DeletionProtection": True,
            "DbiResourceId": "db-01",
            "DBSubnetGroup": {"Subnets": [
                {"SubnetIdentifier": "dataa", "SubnetAvailabilityZone": {"Name": "a"}},
                {"SubnetIdentifier": "datab", "SubnetAvailabilityZone": {"Name": "b"}},
            ]},
            "VpcSecurityGroups": [{"VpcSecurityGroupId": "databasesecurity"}],
            "MasterUserSecret": {"SecretStatus": "active"},
            "DBParameterGroups": [{"DBParameterGroupName": "databaseparameters", "ParameterApplyStatus": "in-sync"}],
            "Endpoint": {"Address": "private-database.example"},
        }
        self.responses = {
            ("sts", "get-caller-identity"): {"Account": self.account},
            ("cloudformation", "describe-stacks", "--stack-name", "sempiternal-reference-staging"): {"Stacks": [{
                "StackName": "sempiternal-reference-staging", "StackId": self.stack_id,
                "StackStatus": "CREATE_COMPLETE", "EnableTerminationProtection": True,
                "Parameters": [{"ParameterKey": "Environment", "ParameterValue": "staging"}],
            }]},
            ("cloudformation", "list-stack-resources", "--stack-name", self.stack_id): {
                "StackResourceSummaries": [{"LogicalResourceId": name, "PhysicalResourceId": physical}
                                           for name, physical in self.resources.items()],
            },
            ("ec2", "describe-route-tables", "--route-table-ids", "privateroutes"): {"RouteTables": [self.routes]},
            ("autoscaling", "describe-auto-scaling-groups", "--auto-scaling-group-names", "hosts"): {
                "AutoScalingGroups": [{"Instances": [{"InstanceId": "i-01", "LifecycleState": "InService"}]}],
            },
            ("ec2", "describe-instances", "--instance-ids", "i-01"): {
                "Reservations": [{"Instances": [self.instance]}],
            },
            ("ec2", "describe-volumes", "--volume-ids", "vol-01"): {"Volumes": [{"Encrypted": True}]},
            ("ssm", "describe-instance-information", "--filters", "Key=InstanceIds,Values=i-01"): {
                "InstanceInformationList": [{"PingStatus": "Online"}],
            },
            ("rds", "describe-db-instances", "--db-instance-identifier", "database"): {
                "DBInstances": [self.database],
            },
            ("rds", "describe-db-parameters", "--db-parameter-group-name", "databaseparameters"): {
                "Parameters": [{"ParameterName": "rds.force_ssl", "ParameterValue": "1"}],
            },
        }
        verifier = runpy.run_path(str(ROOT / "verify-environment.py"))
        self.capture = verifier["cell_snapshot"]
        self.verify = verifier["verify_cell"]

    def call(self, *arguments):
        return self.responses[arguments]

    def test_uses_exact_aws_stack_and_physical_resources(self):
        snapshot = self.capture(self.call, "staging", self.account)
        result = self.verify(self.call, snapshot)
        self.assertEqual(result["stackId"], self.stack_id)
        self.assertEqual(result["resources"], self.resources)
        self.assertEqual(result["instanceId"], "i-01")
        self.assertEqual(result["databaseAddress"], "private-database.example")
        self.assertEqual(result["databaseResourceId"], "db-01")

    def test_refuses_an_unexpected_account(self):
        with self.assertRaisesRegex(ValueError, "credential account differs"):
            self.capture(self.call, "staging", "000000000000")

    def test_refuses_a_route_to_another_network(self):
        self.routes["Routes"].append({"GatewayId": "igw-01"})
        with self.assertRaisesRegex(ValueError, "route outside"):
            self.verify(self.call, self.capture(self.call, "staging", self.account))

    def test_detects_an_external_address_on_a_host_interface(self):
        self.instance["NetworkInterfaces"] = [{"Association": {"PublicIp": "192.0.2.1"}}]
        with self.assertRaisesRegex(ValueError, "public IPv4 address"):
            self.verify(self.call, self.capture(self.call, "staging", self.account))

    def test_refuses_pending_application_of_the_tls_parameter_group(self):
        self.database["DBParameterGroups"][0]["ParameterApplyStatus"] = "pending-reboot"
        with self.assertRaisesRegex(ValueError, "has not been applied"):
            self.verify(self.call, self.capture(self.call, "staging", self.account))


if __name__ == "__main__":
    unittest.main()
