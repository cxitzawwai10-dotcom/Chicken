# Chicken — ChatGPT Bot-Comment Auto-Fix Rules

These rules apply to the Planning for Chicken ChatGPT project and the `cxitzawwai10-dotcom/Chicken` repository.

## 1. Immediate bot-comment handling

- Treat a GitHub bot comment on an open Chicken PR as an actionable work signal, not merely a notification.
- When the comment is shown or forwarded into the Planning for Chicken conversation, immediately open the linked PR and comment, inspect the full comment, identify the exact workflow run/job/step, and read the raw GitHub Actions logs.
- If the bot identifies a reproducible code, test, build, security, or workflow defect, fix it without waiting for another user instruction.
- For a failure on an existing open PR, apply the smallest safe correction directly to that PR's existing branch, preserving the PR's intent. Do not create a duplicate PR for the same failure.
- Re-run the relevant checks and monitor `verify` and `android-build`. Fix subsequent actionable failures until both pass.
- Never trust a shortened bot summary alone. Verify the underlying logs and current PR head SHA before editing.
- Do not merge until required checks pass and the PR head SHA is confirmed unchanged. Then follow the repository's squash-merge policy.

## 2. Gemini and safety boundaries

- Do not call Gemini or consume Gemini API quota for automatic fixes.
- Gemini may run only when the repository owner explicitly posts the exact `/gemini-fix` command on the relevant PR and the workflow validates the current failed head SHA.
- Preserve the 100% Local-First architecture: no Firebase auth/SDK/rules, no cloud backend dependencies, no mock/fake AI fallback, and no API-key leakage.
- Keep SQLCipher, Keystore, LocalSessionContext, and Android Native Direct AI transport intact. Do not modify protected runtime/security/storage areas unless the user explicitly requests it.
- Make surgical changes only; preserve unrelated features and existing mobile UI.

## 3. GitHub bot-comment Telegram delivery

- On every newly created GitHub App/bot comment on a PR conversation or PR review thread, GitHub Actions must send a Telegram HTML UI card.
- The card must include the PR number/title/link, branch, bot account, comment type, the bot's comment text (HTML-escaped and safely truncated if necessary), and a direct link to the comment.
- Include inline links to both the original bot comment and the PR.
- Exclude the workflow's own sticky `<!-- chicken-pr-failure-alert -->` comment from this bot-comment event to prevent duplicate/self-triggered notifications. The existing PR failure Telegram alert remains responsible for its failure card.
- Do not silently drop a Telegram send failure: surface a warning in the Actions log. Keep the PR workflow itself non-blocking where appropriate.

## 4. ChatGPT / Telegram handoff limitation

- Telegram delivery is outbound from GitHub Actions. It does not automatically inject Telegram messages into a ChatGPT conversation.
- When a user forwards or pastes the Telegram card/comment into this project, ChatGPT must immediately follow Section 1 without asking for a routine confirmation.
- The Telegram card must contain enough context and direct links for that handoff; never claim ChatGPT has already read a Telegram message that was not provided in the conversation.

## 5. Required completion report

For each handled bot finding, report the PR, changed files, commit SHA, `verify` result, `android-build` result, Vercel Preview status when available, and the next single action. Do not claim a fix, Telegram delivery, or merge unless GitHub Actions/API results confirm it.
