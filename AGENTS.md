# Agent Instructions

Follow the authoritative ADLC runtime governance in `node_modules/agentic-os`:

- `node_modules/agentic-os/guides/SYSTEM-PROMPT-RUNTIME.md`
- `node_modules/agentic-os/docs/adlc-runtime-rules.md`
- `node_modules/agentic-os/docs/START-WORKFLOW.md`
- `node_modules/agentic-os/docs/RELEASE-WORKFLOW.md`

Start all authored work in a registered lane (`npm run lane -- <scope> --write=<paths>`), keep canonical checkouts read-only, enforce `$0` FOSS runtime bounds (`<600L/file`, `<500kB/chunk`), and verify with `npm run build`, `npm run check`, and `npm run check:runtime` before `npm run land`.
