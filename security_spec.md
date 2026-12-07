# Phase 0: Security Specification — Cinematic AI Studio (Phase 1 Auth & Isolation)

## 1. Data Invariants

1. **Identity Integrity:** A `/users/{userId}` document may only be read, created, or updated by the authenticated Firebase user whose `request.auth.uid == userId`, and incoming `uid` must match both `userId` and `request.auth.uid`.
2. **PII Isolation:** `/users/{userId}` contains PII (`email`, `displayName`, `photoURL`). Collection `list` on `/users` is completely denied (`allow list: if false;`), and `get` is denied to all non-owners.
3. **Project Index Master Gate:** A `/users/{userId}/projects/{projectId}` document cannot exist unless the parent `/users/{userId}` profile document exists and belongs to `request.auth.uid`.
4. **Immutable Ownership & Provenance:** `uid`, `ownerUid`, `projectId`, and `createdAt` cannot be modified after document creation. `createdAt` and `updatedAt` must equal `request.time`.
5. **No Shadow Fields:** Only explicitly allowlisted keys defined in `firebase-blueprint.json` are accepted; unknown fields (`isAdmin`, `role`, `apiKey`, etc.) are rejected.
6. **Backend Verification:** All Express `/api/projects*`, `/api/studio*`, `/api/local-foundation*`, and `/api/animation-references*` routes verify `Authorization: Bearer <idToken>` using Firebase Admin `verifyIdToken` and never trust client-supplied `uid` or `owner_uid` fields.

## 2. Adversarial ("Dirty Dozen") Payloads Rejected by Rules

1. **Cross-User Profile Read:** Authenticated `userB` requests `get /users/userA` -> `PERMISSION_DENIED`.
2. **Users Collection Enumeration:** Authenticated `userA` requests `list /users` -> `PERMISSION_DENIED`.
3. **UID Spoof on Profile Create:** Authenticated `userA` writes `/users/userA` with `{ uid: "userB", ... }` -> `PERMISSION_DENIED`.
4. **Shadow Role Injection:** Authenticated `userA` writes `/users/userA` with extra field `{ isAdmin: true }` -> `PERMISSION_DENIED`.
5. **Immutable `createdAt` Tampering:** `userA` updates `/users/userA` changing `createdAt` -> `PERMISSION_DENIED`.
6. **Client-Forged Timestamp:** `userA` writes `/users/userA` with static ISO string or past timestamp instead of `request.time` -> `PERMISSION_DENIED`.
7. **ID Poisoning:** `userA` targets `/users/userA/projects/../../../etc/passwd` or 500-char ID -> `PERMISSION_DENIED` (`isValidId`).
8. **Orphaned Subcollection Write:** `userA` creates `/users/userA/projects/PROJECT_001` before `/users/userA` profile exists -> `PERMISSION_DENIED` (Master Gate `exists()`).
9. **Cross-Tenant Project Index Hijack:** `userB` attempts to write `/users/userA/projects/PROJECT_001` with `ownerUid: "userB"` -> `PERMISSION_DENIED`.
10. **Oversized String DoW:** `userA` writes a `displayName` > 120 chars or `title` > 300 chars -> `PERMISSION_DENIED`.
11. **Unbounded Genre List / Non-String Element:** `userA` writes `genre` with > 12 items or `[123]` -> `PERMISSION_DENIED`.
12. **Unauthenticated Write to `/test/connection`:** Any client attempts `setDoc(doc(db, 'test', 'connection'), ...)` -> `PERMISSION_DENIED`.
