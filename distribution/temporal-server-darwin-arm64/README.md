# temporal-server-darwin-arm64

Native `temporal-server` executable for macOS on arm64. The archive includes third-party license notices.

The platform package ships `bin/temporal-server` and `THIRD_PARTY_NOTICES.txt`. The [CLI](../../packages/sempiternal-cli/README.md) and [Node harness](../../packages/sempiternal-web/README.md#sempiternal-webtestingserver) select the binary for the host platform. Start it through `sempiternal server start` or `startTemporalServer` for configuration and lifecycle management. See the [local install and platform matrix](../../documentation/release-notes.md).
