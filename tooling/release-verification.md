# Verify a release candidate

Use this checklist with [Release coverage](../documentation/release-coverage.md) and the [npm release workflow](../.github/workflows/npm-release.yml). Record each result and its evidence on the release review issue, including failed or unavailable checks. For a private destination, identify its artifact set, registry, access rules, and signing requirements before applying the checks below.

## Rehearse and inspect the artifacts

1. From the candidate commit, run **npm release** with `publish` off. Record the commit, CI URL, job results, toolchain versions, and artifact identifiers. Expect a JavaScript build, clean installs on all four OS/architecture targets, successful archive verification, and a skipped publish job.
2. Download the five artifact groups from that run into one directory. Expect seven archives at the candidate version: Web, MCP, CLI, and the four platform servers. Record individual archive hashes and file manifests. Inspect the actual packed contents, including the built UI in the CLI and the native server notices.

   ```sh
   node tooling/release-npm.ts --artifacts-directory ./artifacts
   for archive in ./artifacts/*.tgz; do
     shasum -a 256 "$archive"
     tar -tzf "$archive"
     tar -xOzf "$archive" package/package.json
   done
   ```

3. Compare each manifest to the package's expected files, entry points, platform constraints, and publishable dependency versions. Review bundled UI assets, source maps and embedded sources, generated files, and the server binary's notices. Confirm redistribution rights for first-party and third-party code and assets, and record the license and ownership evidence. Check the extracted archive contents for secrets, local configuration, private/customer data, and unintended fixtures or private code. Preserve only redacted findings in review evidence.
4. Use the matching platform archive for the clean install and Workflow smoke test. Record the exact archive hashes and installed dependency graph. The same local probe is available for the current host.

   ```sh
   node tooling/test-installed-temporal-server.ts --host --artifacts-directory ./artifacts
   ```

## Verify dependencies and incident ownership

From an isolated checkout at the candidate revision, run `pnpm install --frozen-lockfile` and `pnpm audit --prod --json`. Run `npm ls --omit=dev --all --json` and `npm audit --omit=dev --json` inside a separate clean consumer installed from the exact candidate tarballs with a lockfile. Record command exit codes, registry, date, and dependency paths. Check the Go dependency graph from [go.mod](../cli/go.mod) against current advisories and retain its notice evidence. Classify findings by whether they reach a shipped consumer, build input, or fixture.

Record the reporting channel, responsible maintainer, affected package/version and consumers, remediation or accepted disposition, and the verification required before resuming a held release. For a dependency incident, assess affected versions, contain exposure, rebuild from the corrected lockfile, repeat the archive and consumer checks, and record the notification, deprecation, or rollback decision. [npm audit](https://docs.npmjs.com/cli/v11/commands/npm-audit/)

## Verify identity, signing, and destination

Before a publish decision, confirm registry ownership, intended visibility, version availability, and the workflow's trusted publisher configuration for each package. Record the candidate commit, workflow run, artifact hashes, and action/tool versions used to produce the release set. Compare the candidate's actual signing and attestation evidence with the destination's approved policy and record who approved the result.

For a released version, compare the registry tarball integrity with the reviewed archive and verify registry signatures and any attestations from a clean registry install with `npm audit signatures --json --include-attestations`. Record the signer and provenance subject, source revision and workflow when present. GitHub Actions artifact hashes, npm registry signatures, npm OIDC publisher authentication, and build provenance establish different facts. npm's automatic provenance requires both a public package and a public source repository. For private source or private artifacts, record the approved signing and provenance evidence for that channel. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/#automatic-provenance-generation) · [npm signature verification](https://docs.npmjs.com/cli/v11/commands/npm-audit/#audit-signatures)

After a release publishes, run the Worker conformance test against it from npm. Run it by hand on Linux from a checkout with dependencies installed, whose workspace catalog pins the Temporal SDK version the release supports. Go is not needed. The command type-checks the test with the repository's compiler options, which skip declaration files. A second pass reads them and fails only on errors in the declarations of `sempiternal-web` and `@lostgradient/backchannel`, because without the skip the declarations of `@temporalio/worker` 1.26.0 do not type-check. Attach the output, which lists the dependency tree and each package's version, tarball URL and integrity, to the release review issue.

```sh
node tooling/test-packed-customer-worker.ts --published <version>
```
