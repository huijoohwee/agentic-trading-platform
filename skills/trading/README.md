# Trading skill consumer snapshot

The authoritative skill is indexed as [`skill/trading`](https://github.com/huijoohwee/agentic-gateway/blob/1ac83d0a593bc63fa811a8a1127d4375354d5b5d/references/README.md#skilltrading).
Gateway pins the owner revision and content digest. This repository's
[`INSTRUCTIONS.md`](INSTRUCTIONS.md) is a byte-for-byte consumer snapshot served by the Trading desk; it is
not an independently editable skill source.

The build reads the exact Agentic OS revision from [the owner pins](../../scripts/owner-revisions.json).
It verifies the owner checkout against the installed package and requires the local skill snapshot
to match the pinned owner bytes.

Change skill content at the Agentic OS owner. Refresh this snapshot and its exact revision pin only as part
of an owner-approved consumer update; do not edit `INSTRUCTIONS.md` directly.
