import ipaddress
import json
import os
from pathlib import Path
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

    def test_deployment_role_scopes_stack_and_pass_role_to_one_environment(self):
        roles = template("deployment-role.yaml")["Resources"]
        execution = roles["ExecutionRole"]["Properties"]
        self.assertEqual(execution["PermissionsBoundary"], {"Ref": "ExecutionPolicyArn"})
        self.assertEqual(execution["ManagedPolicyArns"], [{"Ref": "ExecutionPolicyArn"}])
        operator = roles["DeploymentRole"]["Properties"]
        trust, = operator["AssumeRolePolicyDocument"]["Statement"]
        self.assertEqual(trust["Principal"]["AWS"], {"Ref": "OperatorRoleArn"})
        policy, = operator["Policies"]
        statements = policy["PolicyDocument"]["Statement"]
        stack = {"Sub": "arn:${AWS::Partition}:cloudformation:us-east-2:"
                        "${AWS::AccountId}:stack/sempiternal-reference-${Environment}/*"}
        self.assertEqual(statements[0]["Resource"], stack)
        self.assertEqual(statements[1]["Resource"], stack)
        self.assertEqual(statements[3]["Resource"], {"GetAtt": "ExecutionRole.Arn"})
        deletion = statements[4]["If"]
        self.assertEqual(deletion[0], "IsDevelopment")
        self.assertEqual(deletion[1]["Action"], "cloudformation:DeleteStack")
        self.assertEqual(deletion[1]["Resource"], stack)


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


if __name__ == "__main__":
    unittest.main()
