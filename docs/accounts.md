# Accounts

Baku is a local tool with no accounts, OAuth, or external sign-in. The `accounts` manifest block is absent,
`presentation.v1.json` declares no connection flow, `status` reports an empty `accounts` list, and every method sets
`accounts: "none"`. A missing local prerequisite is reported as a binary or platform problem, never as a sign-in prompt.
