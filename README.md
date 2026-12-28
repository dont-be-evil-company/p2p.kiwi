<div align="center">

![p2p.kiwi logo](logo.png)

# `p2p.kiwi` - P2P Conferencing and Screen Sharing

[![Downloads](https://img.shields.io/github/downloads/dont-be-evil-company/p2p.kiwi/total.svg?style=for-the-badge)](https://p2p.kiwi/)
[![Discord](https://the-dont-be-evil-company.com/assets/badges/discord.svg)](https://the-dont-be-evil-company.com/discord)
[![GitHub release (latest by date)](https://img.shields.io/github/v/release/dont-be-evil-company/p2p.kiwi?style=for-the-badge)](https://github.com/dont-be-evil-company/p2p.kiwi/releases/latest)

[Install](#install) •
[Website](https://p2p.kiwi/) •
[Privacy Policy](./PRIVACY.md) •
[Terms of Service](./TOS.md) •
[Code of Conduct](./CODE_OF_CONDUCT.md)

<p></p>

`p2p.kiwi` P2P Conferencing and Screen Sharing is a simple and
easy-to-use screen sharing tool for Mac, Windows, and Linux.

It utilizes a peer-to-peer connection to share your screen with others,
without the need for an account. STUN and optional TURN servers are still
used to exchange ICE connectivity information.

That is not a signaling server for chat or media keys.

![p2p.kiwi open-graph image](open-graph.png)

</div>

## Install

Head over to [p2p.kiwi/install](https://p2p.kiwi/install)
to download the latest version for your platform.

### Arch Linux: signed release packages

Signed releases include a detached `.pkg.tar.zst.sig` signature for each Arch
package and the public key `p2p-kiwi-arch-signing-key.asc`. Before first use,
obtain the maintainer’s full signing-key fingerprint from the
[official Arch install page](https://p2p.kiwi/install?type=archlinux) or another
trusted channel, download the public key from the release, and compare its
fingerprint:

```sh
gpg --show-keys --with-fingerprint p2p-kiwi-arch-signing-key.asc
```

Only after verifying the fingerprint, add and locally trust the key in pacman:

```sh
sudo pacman-key --add p2p-kiwi-arch-signing-key.asc
sudo pacman-key --lsign-key '<verified-primary-fingerprint>'
```

Then install directly (replace `<version>` with a signed release version):

```sh
sudo pacman -U "https://github.com/dont-be-evil-company/p2p.kiwi/releases/download/v<version>/p2p-kiwi_$(uname -m).pkg.tar.zst"
```

Keep signature verification enabled (`RemoteFileSigLevel = Required` in
`/etc/pacman.conf`); pacman retrieves the adjacent `.sig` automatically.

#### Maintainer: release signing setup

Configure the following GitHub Actions settings before publishing a release:

- Secret `ARCH_SIGNING_PRIVATE_KEY`: ASCII-armored, passphrase-protected
  OpenPGP private signing key or exported signing subkey.
- Secret `ARCH_SIGNING_PASSPHRASE`: its passphrase.
- Repository variable `ARCH_SIGNING_FINGERPRINT`: full 40-hex primary key
  fingerprint. The website build checks the release key against this value
  and publishes the fingerprint and version-specific install commands only
  when the matching key and both package/signature pairs are present.

Use a dedicated release signing key, keep the primary/recovery material offline,
and never commit private keys or passphrases. For example, export only the
secret subkeys with `gpg --armor --export-secret-subkeys <fingerprint>` and
store that output directly in the Actions secret. Do not copy it into chat.

CI signs the final archives, verifies each against the pinned public key, and
fails before publishing if signing or verification fails. For manual Linux
releases, run `bash scripts/ci-sign-arch.sh x86_64` (or `aarch64`) after building
the package, supplying the same signing settings securely via the environment.

## `E2EE` (End-to-End Encryption)

> [!WARNING]
> Don't determine whether the call is `E2EE` by checking whether WebRTC reports `DTLS-SRTP`.
> `DTLS-SRTP` is expected to encrypt transport.
>
> Our actual `E2EE` guarantee comes from [`MLS`-managed application keys](https://www.rfc-editor.org/rfc/rfc9420.html) encrypting the media with [`SFrame`](https://www.rfc-editor.org/rfc/rfc9605.html).

### `E2EE` (End-to-End Encryption) Architecture

```
┌─────────────────────────────────────────────┐
│                  MLS                        │
│       membership + E2EE key management      │
├─────────────────────────────────────────────┤
│                 SFrame                      │
│       E2EE encryption of media frames       │
├─────────────────────────────────────────────┤
│               DTLS-SRTP                     │
│          WebRTC transport security          │
├─────────────────────────────────────────────┤
│               ICE / UDP                     │
│               networking                    │
└─────────────────────────────────────────────┘
```

**`MLS` answers:**
"Who is in this encrypted group, and what cryptographic secrets should they possess?"

**`SFrame` answers:**
"How do I encrypt this video/audio frame so infrastructure carrying it can't read it?"

**`DTLS-SRTP`** answers:
"How do I securely transport WebRTC media over this connection?"

### `E2EE` (End-to-End Encryption) Example

```
     MLS Group
┌─────────────────┐
│ Alice Bob Carol │
└────────┬────────┘
         │
 derives E2EE keys
         │
         ▼
      SFrame
   encrypt media
         │
         ▼
     DTLS-SRTP
         │
 WebRTC transport
         │
         ▼
        Peer
```
