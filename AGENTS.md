# AGENTS.md - Chicken Project Rules

## 1. Core Guardrails
- **App:** Chicken (Local-first React, TypeScript, Capacitor, Kotlin Android app).
- **Architecture:** Strictly Local-First with SQLCipher storage, Android Keystore BYOK, and fail-closed runtime behavior.
- **API Quota:** Preserve 0% Gemini API quota usage in CI/automated tests.
- **Workflow Safety:** Do not modify `.github/workflows/` files unless explicitly requested.

## 2. Output Formatting Rules (Mobile Clipboard Safe)
- Wrap EVERY section of your response inside separate, bite-sized ````markdown code blocks so I can copy them with one click on mobile without clipboard truncation.
- Keep each block under 1,500 characters (~200 words). Do NOT put the entire reply into one giant block.
- Put a short plain-text label right above each block (e.g., **Part 1: Summary**, **Part 2: Changes**).
