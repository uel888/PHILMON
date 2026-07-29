## Summary

<!-- One-paragraph description of the change. -->

## Why

<!-- What problem does this solve? Any related issue? -->

## Changes

<!-- Bulleted list of meaningful changes (omit trivial formatting). -->

## Test plan

- [ ] `npm run typecheck` passes
- [ ] `npm test` (45/45 passing)
- [ ] Manual smoke test of the dashboard (if UI change)
- [ ] Manual smoke test of Telegram alert path (if notifier change)

## Security checklist (if applicable)

- [ ] No new env vars added that bypass the `ALLOWLIST_CHAT_IDS` gate
- [ ] No secrets committed; `.env` remains gitignored
- [ ] No new dependencies with permissive licenses
