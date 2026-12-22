# Security Specification — Per-Account Google Cloud Sync

## 1. Data Invariants
1. **Strict Single-User Isolation**: Every cloud document lives under `/users/{userId}/...`, where `userId == request.auth.uid` and `data.ownerId == request.auth.uid` (or `data.uid == request.auth.uid` on profile). No user can ever read, list, create, or update another user's data.
2. **No Hard Deletion**: Client sync never wipes browser storage (`localStorage` / `IndexedDB`) and `firestore.rules` explicitly sets `allow delete: if false;` across all collections. Removed items use a soft `deleted: true` flag so data is never permanently destroyed.
3. **Verified Identity on Writes**: All `create` and `update` rules require `request.auth != null && request.auth.token.email_verified == true`.
4. **Immutable Ownership & Creation Timestamps**: `ownerId` (or `uid`) and `createdAt` cannot change after creation. `createdAt == request.time` on create; `updatedAt == request.time` on create and update.
5. **Bounded Payloads & Strict Keys**: Every collection validates `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, ID regex `^[a-zA-Z0-9_\-]+$` (`<= 128`), bounded string lengths, and bounded array lengths (`mediaRefs <= 10`, `tags <= 25`, `dataUrl <= 750000`).
6. **PII Isolation**: `email`, `displayName`, and `photoURL` live solely under `/users/{userId}/profile/account` with owner-only `get` and `list: if false;`.

## 2. The "Dirty Dozen" Payloads (Expected: `PERMISSION_DENIED`)
1. **Cross-user read** of `/users/victimUid/cards/card-1` by `attackerUid`.
2. **Cross-user list** of `/users/victimUid/presets` by `attackerUid`.
3. **Unauthenticated read/write** on `/users/u1/profile/account`.
4. **Unverified email write** (`email_verified: false`) creating `/users/u1/cards/card-1`.
5. **Identity spoofing**: `u1` creating `/users/u1/cards/card-1` with `ownerId: "victimUid"`.
6. **Ghost field / shadow update**: `u1` creating `/users/u1/cards/card-1` with extra `isAdmin: true`.
7. **Immutable owner tampering**: `u1` updating `/users/u1/cards/card-1` changing `ownerId`.
8. **Client timestamp forgery**: `u1` creating `/users/u1/datasets/d1` with a past/future `createdAt` instead of `request.time`.
9. **ID poisoning**: `u1` writing `/users/u1/folders/invalid$id!` or a 200-character ID.
10. **Value poisoning**: `u1` updating `/users/u1/cards/card-1` setting `prompt` to a number or > 200,000 chars.
11. **Unbounded array attack**: `u1` creating `/users/u1/presets/p1` with 26 tags or non-map element at index 0.
12. **Hard delete attempt**: `u1` calling `deleteDoc` on `/users/u1/cards/card-1` or `/users/u1/profile/account`.
