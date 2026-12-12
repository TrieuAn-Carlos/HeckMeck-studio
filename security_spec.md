# Heckmeck Studio Security Specification

## 1. Data Invariants
1. **Strict 3-Member Private Workspace**: `/workspaces/{workspaceId}` can hold at most 3 authenticated member UIDs (`memberUids.size() <= 3`) and at most 3 allowlisted emails (`allowedEmails.size() <= 3`).
2. **Verified Identity Gate**: Every read and write across all collections requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Master Gate Isolation**: Every subcollection (`members`, `canvases`, `elements`, `edges`, `architectureNodes`, `gameDesignDocs`, `workItems`, `notebookPages`, `snapshots`) verifies membership against the parent `/workspaces/{workspaceId}` document.
4. **Zero PII Exposure**: `/inviteCodes/{codeId}` contains no emails or user lists and forbids `list` queries. `/workspaces/{workspaceId}/members/{memberId}` stores only display name, role label, accent color, and photo URL—never raw email addresses.
5. **No Orphaned Canvas Elements**: Every `elements/{elementId}` and `edges/{edgeId}` creation verifies the parent `canvases/{canvasId}` exists (`existsAfter`).
6. **Immutability & Server Timestamps**: `ownerUid`, `createdBy`, `createdAt`, and `joinedAt` are immutable after creation. All `createdAt` / `updatedAt` timestamps must strictly equal `request.time`.
7. **Strict Shape & Boundary Validation**: Every write passes a standalone `isValid[Entity]` helper enforcing exact allowed keys, types, string `.size()` caps, and bounded list sizes.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection**: Creating a `CanvasElement` with an extra `"isAdmin": true` ghost key -> rejected by `hasOnly(...)`.
2. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` matching an allowlisted email -> rejected by `isVerified()`.
3. **4th Member Overflow**: User #4 attempting `joinByCode` when `memberUids.size() == 3` -> rejected by `existing().memberUids.size() < 3`.
4. **Wrong Invite Code Claim**: Non-member attempting `joinByCode` with `lastClaimedCode: "GUESS-000"` -> rejected by `incoming().lastClaimedCode == existing().inviteCode`.
5. **UID Spoofing on Join**: User B attempting to add User C's UID to `memberUids` -> rejected by `request.auth.uid in incoming().memberUids && incoming().memberUids.size() == existing().memberUids.size() + 1`.
6. **CreatedBy Spoofing**: Member A creating a `WorkItem` with `createdBy: "member-b-uid"` -> rejected by `data.createdBy == request.auth.uid`.
7. **Timestamp Forgery**: Member updating `ArchitectureNode` with client-supplied `updatedAt` != `request.time` -> rejected by `incoming().updatedAt == request.time`.
8. **ID Poisoning**: Creating a document at `/workspaces/heckmeck-main/canvases/../../evil!id` -> rejected by `isValidId()`.
9. **Resource Exhaustion / 1MB String**: Setting `NotebookPage.content` to a 50,000-character string -> rejected by `data.content.size() <= 25000`.
10. **Invite Code Enumeration**: Any user running `list` on `/inviteCodes` or `/workspaces` -> rejected by `allow list: if false`.
11. **Member Profile Hijacking**: Member A attempting to update `/members/{memberB}` -> rejected by `memberId == request.auth.uid`.
12. **Immutable Field Mutation**: Member updating `ArchitectureNode.createdBy` or `createdAt` -> rejected by `affectedKeys().hasOnly(...)` and immutability checks.
13. **Silent Revision Bypass**: Member updating an element, edge, architecture node, game design doc, work item or notebook page without raising `rev`, or raising it by more than 1 (which would hide the edit from an approved MCP proposal's stale check) -> rejected by `incoming().rev == existing().rev + 1`. The client always writes `rev: increment(1)`.

## 3. Shared activity
- Only verified workspace members read or append `activity`. Events are immutable even for the author and owner. Rules require auth UID, request time, bounded metadata, allowed field names and restricted transition syntax. Only the verified MCP owner may set proposal attribution. MCP review, audit snapshots and approvals remain owner-only.
- UID and commit time are authoritative. Actor display name, title and reported diff are client statements. Rules cannot prove a client reported every edit or told the truth about the change. Never rely on this feed for access control, rollback or compliance.
- The writer selects names only for text fields. Values are restricted to the entity title, display identity, status, owner and identifiers. No bodies, before/after snapshots, invite data or OAuth material.
- `npm run verify` launches a loopback-only demo Firestore emulator (Java and the cached Firebase Firestore emulator JAR required). It must reject unverified and outside users, spoofed UID, forged clock, extra keys, forbidden fields, excessive title length, negative revision, unsupported verbs, unauthorized proposals and all updates/deletes.
