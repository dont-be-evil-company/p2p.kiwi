# Security hardening

Internal developer note. This is not part of the published docs and it is not an exploit writeup.

Crypto protocol version is 3. Older invite authenticators, envelope layouts, and login callbacks are rejected. There is no downgrade path.

## MLS lifecycle

`RoomCrypto` applies a Welcome only from `AwaitingWelcome`, and only after the candidate group id, local credential, and coordinator leaf match. A rejection leaves epoch keys, fingerprints, and leaf maps unchanged. Key packages are single-use. The leaf signature key is the device Ed25519 key.

Tests: `src/renderer/src/crypto/roomCrypto.test.ts`.

## Peer identity

Each link has its own authentication state. A Bonjour or mesh id seen before Hello is an expected hint, not an authenticated identity. Invite links prove knowledge of the bootstrap secret with an HMAC over a fresh transcript. Mesh links sign that transcript with the device key already pinned to the peer. MLS admission requires the authenticated link, a matching credential, and the coordinator role. Pending key packages stay on the link that sent them.

Tests: `src/renderer/src/session/trustBoundary.test.ts`, `src/renderer/src/crypto/invite.test.ts`.

## Remote control

A grant binds the room, presenter, controller fingerprint, link, and input kind. Status broadcasts omit the grant id and generation. Plaintext remote input is not injected. The bridge drops a write when disarm lands before that write is sent.

Tests: `src/renderer/src/session/remoteControlState.test.ts`, `src/main/sidecar/remoteControlBridge.test.ts`, `src/renderer/src/session/trustBoundary.test.ts`.

## Bonjour login

One in-memory transaction holds the state and PKCE verifier for two minutes. A callback must carry exactly one code and one state. Invalid callbacks do not replace the saved session or publish a device key. The server mints a one-time code and returns the session token only from `POST /auth/electron/token`.

Tests: `src/main/bonjour/loginTransaction.test.ts`, `src/main/bonjour/urls.test.ts`, `src/main/bonjour/loopback.test.ts`, and `src/authCode.test.ts` in the Bonjour server.

## Signaling envelopes

Version 1 envelopes sign a transcript with the sender device key and encrypt with HKDF-SHA-256 and AES-256-GCM. Decryption requires the sender key already pinned in the main process. The first server-supplied key is trust-on-first-use and unverified. A later key is held until the user confirms it. A coordinator key from a direct invite is stored as verified.

Tests: `src/main/bonjour/envelope.test.ts`.

## Remaining assumptions

- JavaScript cannot guarantee that a zeroized key buffer is gone from the heap or from copies made by the runtime.
- A malicious signaling server can substitute a device key on first contact. Pinning does not prevent that.
- A sidecar frame that has already been written to the local socket cannot be recalled. Disarm stops frames that have not yet been written.
