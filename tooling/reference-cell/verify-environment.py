#!/usr/bin/env python3
"""Read the AWS state of one explicitly selected Ohio reference cell."""

import argparse
import json
import re
import subprocess
import sys


def require(condition, message):
    if not condition:
        raise ValueError(message)


def one(items, message):
    require(len(items) == 1, message)
    return items[0]


def aws(service, action, *arguments):
    command = ["aws", "--region", "us-east-2", "--no-cli-pager", "--output", "json",
               service, action, *arguments]
    return json.loads(subprocess.check_output(command, text=True))


def cell_snapshot(call, environment, expected_account):
    account = call("sts", "get-caller-identity")["Account"]
    require(account == expected_account, "AWS credential account differs from the expected account.")
    name = f"sempiternal-reference-{environment}"
    stack = one(call("cloudformation", "describe-stacks", "--stack-name", name)["Stacks"],
                "Expected exactly one CloudFormation stack.")
    require(stack["StackName"] == name, "CloudFormation returned the wrong stack.")
    require(stack["StackStatus"] in ("CREATE_COMPLETE", "UPDATE_COMPLETE"),
            "Reference cell stack has not completed successfully.")
    require(any(param["ParameterKey"] == "Environment" and
                param["ParameterValue"] == environment for param in stack["Parameters"]),
            "CloudFormation stack environment does not match the selected environment.")
    physical = call("cloudformation", "list-stack-resources", "--stack-name",
                    stack["StackId"])["StackResourceSummaries"]
    return {
        "account": account,
        "environment": environment,
        "stackId": stack["StackId"],
        "terminationProtection": stack["EnableTerminationProtection"],
        "resources": {
            resource["LogicalResourceId"]: resource["PhysicalResourceId"]
            for resource in physical
        },
    }


def verify_host(call, resources):
    group = one(call("autoscaling", "describe-auto-scaling-groups",
                     "--auto-scaling-group-names", resources["Hosts"])["AutoScalingGroups"],
                "Expected exactly one reference cell Auto Scaling group.")
    host = one(group["Instances"], "Expected exactly one reference host.")
    require(host["LifecycleState"] == "InService", "Reference host is not in service.")
    result = call("ec2", "describe-instances", "--instance-ids", host["InstanceId"])
    instance = one([instance for reservation in result["Reservations"]
                    for instance in reservation["Instances"]], "Expected exactly one EC2 instance.")
    require(instance["State"]["Name"] == "running" and
            instance["SubnetId"] in {resources["ComputeA"], resources["ComputeB"]} and
            instance["VpcId"] == resources["Network"],
            "Reference host is not running in its environment's compute subnets.")
    require(not instance.get("PublicIpAddress") and
            not any(interface.get("Association", {}).get("PublicIp")
                    for interface in instance["NetworkInterfaces"]),
            "Reference host has a public IPv4 address.")
    require({group["GroupId"] for group in instance["SecurityGroups"]} == {resources["HostSecurity"]},
            "Reference host has unexpected security groups.")
    require(instance["MetadataOptions"]["HttpTokens"] == "required",
            "Reference host does not require IMDSv2.")
    root = one([device["Ebs"] for device in instance["BlockDeviceMappings"]
                if device["DeviceName"] == instance["RootDeviceName"] and "Ebs" in device],
               "Reference host has no root EBS mapping.")
    volume = one(call("ec2", "describe-volumes", "--volume-ids", root["VolumeId"])["Volumes"],
                 "Expected exactly one root volume.")
    require(volume["Encrypted"], "Reference host root volume is not encrypted.")
    ssm = one(call("ssm", "describe-instance-information", "--filters",
                   f"Key=InstanceIds,Values={host['InstanceId']}")["InstanceInformationList"],
              "Reference host has not registered with Systems Manager.")
    require(ssm["PingStatus"] == "Online", "Reference host is not online in Systems Manager.")
    return host["InstanceId"]


def verify_database(call, resources, protect):
    database = one(call("rds", "describe-db-instances", "--db-instance-identifier",
                        resources["Database"])["DBInstances"], "Expected exactly one RDS instance.")
    require(database["DBInstanceStatus"] == "available" and database["Engine"] == "postgres",
            "Reference PostgreSQL database is not available.")
    require(database["MultiAZ"] and database["StorageEncrypted"] and
            not database["PubliclyAccessible"],
            "Reference database must be Multi-AZ, encrypted, and private.")
    require(database["DeletionProtection"] == protect,
            "Database deletion protection does not match the environment.")
    subnets = database["DBSubnetGroup"]["Subnets"]
    require({subnet["SubnetIdentifier"] for subnet in subnets} == {resources["DataA"], resources["DataB"]}
            and len({subnet["SubnetAvailabilityZone"]["Name"] for subnet in subnets}) == 2,
            "Database subnet group does not match this environment's two data subnets.")
    require({group["VpcSecurityGroupId"] for group in database["VpcSecurityGroups"]}
            == {resources["DatabaseSecurity"]}, "Database has unexpected security groups.")
    require(database.get("MasterUserSecret", {}).get("SecretStatus") == "active",
            "The RDS-managed database administrator secret is not active.")
    parameter_group = one(database["DBParameterGroups"], "Expected exactly one DB parameter group.")
    require(parameter_group["DBParameterGroupName"] == resources["DatabaseParameters"] and
            parameter_group["ParameterApplyStatus"] == "in-sync",
            "TLS parameter group has not been applied.")
    parameters = call("rds", "describe-db-parameters", "--db-parameter-group-name",
                      resources["DatabaseParameters"])["Parameters"]
    require(any(parameter["ParameterName"] == "rds.force_ssl" and parameter.get("ParameterValue") == "1"
                for parameter in parameters), "PostgreSQL parameter group does not require TLS.")
    return {
        "databaseAddress": database["Endpoint"]["Address"],
        "databaseResourceId": database["DbiResourceId"],
    }


def verify_cell(call, snapshot):
    resources = snapshot["resources"]
    protect = snapshot["environment"] != "dev"
    require(snapshot["terminationProtection"] == protect,
            "Stack termination protection does not match the environment.")
    routes = one(call("ec2", "describe-route-tables", "--route-table-ids",
                      resources["PrivateRoutes"])["RouteTables"], "Expected one private route table.")
    require(routes["VpcId"] == resources["Network"] and
            {route.get("GatewayId") for route in routes["Routes"]} == {"local"},
            "Reference cell route table has a route outside its own VPC.")
    subnets = {resources[name] for name in ("ComputeA", "ComputeB", "DataA", "DataB")}
    require({association.get("SubnetId") for association in routes["Associations"]} == subnets,
            "Private route table associations do not match the cell's subnets.")
    return {
        **snapshot,
        "instanceId": verify_host(call, resources),
        **verify_database(call, resources, protect),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("snapshot", "verify"))
    parser.add_argument("environment", choices=("dev", "staging", "production"))
    parser.add_argument("expected_account")
    arguments = parser.parse_args()
    if not re.fullmatch(r"[0-9]{12}", arguments.expected_account):
        parser.error("expected_account must be a 12-digit AWS account ID.")

    try:
        snapshot = cell_snapshot(aws, arguments.environment, arguments.expected_account)
        result = verify_cell(aws, snapshot) if arguments.operation == "verify" else snapshot
    except (subprocess.CalledProcessError, ValueError, KeyError) as error:
        print(f"Reference cell validation failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
