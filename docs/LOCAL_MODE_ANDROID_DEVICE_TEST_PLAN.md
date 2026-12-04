# Android Local Mode — Device Validation Plan

This checklist is required before merging the Local Mode foundation or distributing a production APK. CI builds do not replace physical-device validation.

## Safety rules

- Do not clear app storage, uninstall the app, reset SQLCipher, or delete browser cache during these checks.
- Keep a separate verified backup before any destructive maintenance.
- Do not paste API keys, Firebase tokens, or private project content into test logs.
- Use a non-production test API key where possible.
- Stop and preserve the device state if any owner mismatch, decryption error, or unexpected empty project list appears.

## Test matrix

| ID | Scenario | Expected result |
|---|---|---|
| LM-01 | Start Android app with no signed-in Firebase account | Local Mode initializes without showing the Firebase login gate |
| LM-02 | Start with one existing SQLCipher owner | Existing owner UID is adopted unchanged; existing projects and API-key records remain readable |
| LM-03 | Start with one legacy browser-cache owner and empty SQLCipher database | Native layer seals the proposed owner; backup-first migration runs and verifies the project fingerprint |
| LM-04 | Existing sealed owner differs from SQLCipher/browser owner | Local Mode fails closed; no UID is replaced and no data is deleted |
| LM-05 | More than one SQLCipher or browser-cache owner exists | Local Mode remains locked; no automatic merge or owner rewrite occurs |
| LM-06 | Create, edit, restart, and reopen a story/project | Data persists in SQLCipher under the adopted/generated local owner |
| LM-07 | Save, list, test, and delete a provider API key | Native Keystore vault works without Firebase ID-token verification; raw secrets never appear in logs |
| LM-08 | Generate a chapter and resume a checkpoint | AI traffic uses NativeAiHttp directly; project/checkpoint updates persist locally |
| LM-09 | Server Gateway preference was ON before Local Mode | UI shows Gateway OFF/disabled; Native Direct is used; saved preference is retained for a later Firebase account session |
| LM-10 | A remote API request returns 401 while Local Mode is active | Local Session and native owner remain active |
| LM-11 | Firebase account becomes available while Local Mode is active | Local owner is torn down safely before Firebase owner activation |
| LM-12 | Explicitly exit Local Mode | Native local owner is locked and app returns to the auth gate; reopening app may initialize Local Mode again |
| LM-13 | NativeAiHttp plugin is unavailable during AI generation in Local Mode or an Android account session | Request fails closed with `PROVIDER_UNAVAILABLE`; no JavaScript `fetch`, browser fallback, or API-key exposure occurs |

## Evidence to record

- Device model, Android version, app build commit SHA, and APK variant.
- Pass/fail for each test ID.
- Whether existing project count, project IDs, chapter count, backup count, and API-key metadata are unchanged.
- Redacted error codes only. Never record secrets or tokens.

## Current limitation

The CI workflow validates TypeScript, automated tests, web build, Android debug/release compilation, and JVM unit tests. The checks above require a physical Android device and cannot be claimed as passed from CI alone. The unsigned release artifact is not suitable for production distribution.
