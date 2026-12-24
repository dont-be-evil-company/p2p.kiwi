---
title: End-to-end encryption threat model
excerpt: |
  p2p.kiwi is a desktop WebRTC mesh. There is no application signaling
  server. Invite URLs carry SDP out of band. STUN/TURN may still observe
  connection metadata.
description: |
  p2p.kiwi is a desktop WebRTC mesh. There is no application signaling
  server. Invite URLs carry SDP out of band. STUN/TURN may still observe
  connection metadata.
order: 1
---

p2p.kiwi is a desktop WebRTC mesh. There is no application signaling
server. Invite URLs carry SDP out of band. STUN/TURN may still observe
connection metadata.

## Assets

- Chat, cursor, vote, presenter, kick, camera-state, and remote-input
  messages
- Kiwi Board documents, files, voice memos, images, and history
- Screen, camera, and microphone media
- Device identity keys
- MLS epoch secrets and exporters
- Invite bootstrap secrets (URL fragments)

## Adversaries

- Anyone who can read the invite URL path/SDP
- A compromised or curious TURN/STUN operator, or a future SFU
  - Selective Forwarding Unit (SFU) is a media server used in WebRTC applications to forward audio,
    video, and screen-sharing streams between participants
- A passive network observer
- A removed peer who still has old epoch material
- A newly joined peer who should not read earlier traffic
- A peer who replays votes, kicks, or grants

## Guarantees

- Application payloads and media keys are held by room members, not by
  TURN or a future SFU.
- Board updates and blobs are sealed with MLS exporters `board` and
  `board-blob`. Local board files are encrypted at rest.
  - Selective Forwarding Unit (SFU) is a media server used in WebRTC applications to forward audio,
    video, and screen-sharing streams between participants
- Membership changes rotate the MLS epoch. A removed member cannot
  decrypt later application or media traffic.
- A joiner receives current-epoch secrets only.
- Control operations bind epoch, room, and operation id. The sender is the MLS leaf that signed the message. Grants, kicks, vote results, and session end are accepted only from the peer whose role allows them.
- Invite bootstrap secrets stay in the URL fragment and are never
  logged or sent as HTTP query parameters.
- Native overlay IPC receives only decrypted, sanitized cursor state.
- Remote control is never granted automatically. A host grant lets a
  selected peer operate the machine as the logged-in user for the
  current share only.
- The emergency hotkey (`Ctrl+Esc` by default) is implemented in the
  Odin sidecar, outside Electron. Pressing it is a one-way off switch.
- Keyboard grab on the controlling peer is local OS capture. Key events
  still leave that machine only on the E2EE `remote-input` channel.
- The sidecar has no network listener and does not learn room
  membership or MLS state.
- Invite authentication is a per-connection HMAC over protocol version, room id, both challenges, both peer ids, both device keys, and the KeyPackage digest. Knowing the invite secret does not grant coordinator or presenter authority.
- Remote-control grants name the room, presenter, controller device, and link. A grant is delivered only to that controller. Other members receive status without a grant id.
- Bonjour login uses a short-lived PKCE transaction. The session token is not put in a callback URL.
- Bonjour signaling envelopes are version 1, signed by the sender device key, and encrypted to the pinned recipient key. The AES key is derived with HKDF. It is not the raw X25519 shared secret.

## Device trust

The first device key supplied by the Bonjour server for a peer is pinned and marked unverified. A later change is held until the user confirms it. A coordinator key carried in a direct invite is stored as verified.

A malicious signaling server can substitute a device key on first contact. This design does not prevent that.

## Non-goals

- A compromised endpoint can read plaintext available to that endpoint.
- E2EE does not hide ICE/SDP/TURN metadata.
- An unverified invite can still be socially redirected.
- Screen content is plaintext at the capturing and viewing endpoints.
- The Odin sidecar is part of the trusted local computing base for
  overlay content and for host-authorized remote input injection.
