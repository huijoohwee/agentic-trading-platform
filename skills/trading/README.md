# Trading skill consumer snapshot

The authoritative skill is [Agentic OS `skills/trading/SKILL.md`](https://github.com/huijoohwee/agentic-os/blob/3cf00a57d87a3a585d3c49d4684a2e55a940af39/skills/trading/SKILL.md).
This repository's [`INSTRUCTIONS.md`](INSTRUCTIONS.md) is a byte-for-byte consumer snapshot served by the
Trading desk; it is not an independently editable skill source.

The current owner pin is `agentic-os@3cf00a57d87a3a585d3c49d4684a2e55a940af39` in
[`scripts/owner-revisions.json`](../../scripts/owner-revisions.json). The pinned owner bytes and local
snapshot currently have SHA-256 `5a10ce4fb2af9382569c8c53eb2534491fcdf054ff2932a6f9e0dcf15a32ec5c`.
The build resolves and checks the pinned owner, then fails if `INSTRUCTIONS.md` differs.

Change skill content at the Agentic OS owner. Refresh this snapshot and its exact revision pin only as part
of an owner-approved consumer update; do not edit `INSTRUCTIONS.md` directly.
