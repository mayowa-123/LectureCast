# LectureCast Offline-First Behavior

LectureCast remains the same lecture-broadcasting product. This change does not introduce WhatsApp features or any unrelated product capabilities. The WhatsApp-style reference is limited to the experience: immediate local saves, resilient reloads, clear status, and consistent recovery after reconnecting.

## What is now durable

The frontend uses IndexedDB through `offline-store.js` for local records and an outbox of pending operations. A service worker caches the existing app shell and previously visited same-origin pages. Firestore browser persistence is enabled so synchronized Firestore data remains available across reloads and short connection interruptions.

The following existing workflows now have offline-first support in the current implementation:

| Existing workflow | Offline behavior |
| --- | --- |
| Lecturer notes | The latest notes are saved locally first. Offline changes are queued and published to the existing Realtime Database path after reconnecting. Students can render the last saved notes snapshot offline. |
| Student Q&A | A question receives a stable local ID, renders immediately, and is queued for replay when the device is offline or the network write fails. Previously synchronized questions are cached for offline viewing. |
| Student class enrollment | Enrollment and the existing realtime presence record are saved locally and queued for the same existing Firebase paths when offline. |
| Profile preferences | Preference changes are written to local state and queued for the existing Firestore user document update when offline. |
| Cached pages and synchronized data | Previously visited app pages and Firestore-backed data can remain available without a connection. |

## Status semantics

Every page displays a shared status indicator. `Offline · saved on this device` means local persistence succeeded. A pending count means the action is waiting for replay. `Online · all changes saved` means the outbox is empty. The status indicator never claims that a remote server write succeeded when the action is only local.

## Online-only boundaries

Authentication for a new session, first-time data discovery, live audio transport, realtime presence, WebRTC, server-side AI generation, and any final publication that requires a remote service still require connectivity. The application should continue to make these boundaries explicit rather than pretending that realtime network operations are available offline.

## Replay safety

Remote writes use stable IDs or fixed paths wherever the current workflow allows it. The outbox records operation IDs, dedupe keys, retry counts, last errors, and bounded retry times. Replay failures remain pending for a later retry instead of being discarded.

## Verification

All current frontend JavaScript files pass `node --check`, `git diff --check` reports no whitespace errors, IndexedDB initializes with `meta`, `outbox`, and `records` stores, and the service worker registers successfully under a local HTTP server.
