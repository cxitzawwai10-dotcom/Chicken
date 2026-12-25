# Stage 1 → 2 → 3 → 4 Multi-Character Checklist

- [ ] Stage 2: Only assign `CHR_XX` IDs to speaking, active, or recurring characters; keep extras as unnamed background.
- [ ] Stage 3: When a chapter has many characters, add a prompt rule to focus on 1–3 characters per beat (warning only; do not hard-fail).
- [ ] Stage 4: Perform a 0-token visual merge per shot using only that shot's active `characterIds`, not all characters in the chapter.
- [ ] Stage 3/4: Investigate why Run #8 used 4,281 output tokens for approximately 810 words (reasoning tokens: 0).
- [ ] Stage 2: Only assign `LOC_XX` IDs to key/recurring locations; treat minor passing spots as background description.
- [ ] Stage 3: Avoid keeping all 8–12 beats stuck in one flat spot when the story moves; use specific sub-areas or `locationIds`.
- [ ] Stage 4: Perform a 0-token visual merge per shot using only that shot's active `locationIds`.
