#!/usr/bin/env python3
"""Render the disposable dev template without a CloudFormation transform."""

from pathlib import Path
import sys


def render(template):
    replacements = {
        "Transform: AWS::LanguageExtensions\n": "",
        "AllowedValues: [dev, staging, production]": "AllowedValues: [dev]",
        (
            "Conditions:\n"
            "  IsDevelopment: !Equals [!Ref Environment, dev]\n"
            "  ProtectDatabase: !Not [!Condition IsDevelopment]\n"
        ): "",
        "DeletionPolicy: !If [IsDevelopment, Delete, Snapshot]": "DeletionPolicy: Delete",
        "UpdateReplacePolicy: !If [IsDevelopment, Delete, Snapshot]": "UpdateReplacePolicy: Delete",
        "DeleteAutomatedBackups: !If [IsDevelopment, true, false]": "DeleteAutomatedBackups: true",
        "DeletionProtection: !If [ProtectDatabase, true, false]": "DeletionProtection: false",
    }
    for source, target in replacements.items():
        if template.count(source) != 1:
            raise ValueError(f"Expected exactly one template fragment matching {source!r}")
        template = template.replace(source, target)
    return template


if __name__ == "__main__":
    source = Path(__file__).with_name("environment.yaml")
    sys.stdout.write(render(source.read_text()))
