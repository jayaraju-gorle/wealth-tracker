---
trigger: always_on
description: Ensure remote agent sessions always verify, commit, and push changes to GitHub before ending.
---
# Remote Environment Git Persistence Policy

Because remote agent sandboxes are ephemeral once a session ends:

1. **Never leave completed work uncommitted or unpushed.** Every completed task that modifies files must be committed and pushed to `origin` before ending the session.
2. **Branch safely:** Create or work on a dedicated branch (e.g. `agent/<short-topic>`) unless the user explicitly asks to commit to `main`.
3. **Never rewrite pushed history:** Do not run `git push --force`, rebase, or amend commits that have already been pushed.
4. **Never commit secrets or runtime logs:** Exclude `.env`, `.env.*` (except `.env.example`), credentials, `*.log`, and `*.err`.
5. **Verify before pushing:** Run `npm run build` (and tests/lint if configured) before committing.
6. **Report clearly:** In your final response, include the exact branch name, commit SHA, and PR URL (if opened).
