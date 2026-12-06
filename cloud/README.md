# Orca cloud contracts

This directory holds the wire contracts that the Orca runtime shares with Orca's
hosted services. The hosted services themselves (relay, relay-edge, push,
connector-wake, …) are not part of orca-lite; only their contracts ship here,
because `src/main`, the CLI, and the RPC relay types import them.

This directory is an independent pnpm workspace inside the Orca monorepo. Run
its commands from `cloud/`, not the repository root. The source is covered by
the repository's root [MIT license](../LICENSE).

## Packages

- `packages/relay-contract`: the wire contract shared by the relay and the
  runtime (frame shapes, close codes, admission budgets, splice state machine).
- `packages/push-contract`: the wire contract for the mobile push gateway, which
  the runtime imports to describe push registrations and deliveries.
- `packages/connector-contract`: the wire contract between Orca and the
  connector service, which receives Slack, Linear and GitHub events for signed-in
  Orcas. The hosted service is run by Orca and is not in this repository; Orca
  talks to it only through this contract.
- `packages/cloud-database` and `packages/postgres-schema`: retained for the CI
  selection scripts; no hosted service in this repository consumes them.

## Local development

```sh
cd cloud
pnpm install
pnpm build
pnpm test
```
