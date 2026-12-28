#!/usr/bin/env bash
set -euo pipefail

# Sign the final, stable Arch package filenames produced by build-arch.sh.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

: "${ARCH_SIGNING_PRIVATE_KEY:?Set the ARCH_SIGNING_PRIVATE_KEY Actions secret}"
: "${ARCH_SIGNING_PASSPHRASE:?Set the ARCH_SIGNING_PASSPHRASE Actions secret}"
: "${ARCH_SIGNING_FINGERPRINT:?Set the ARCH_SIGNING_FINGERPRINT Actions variable}"
fingerprint="${ARCH_SIGNING_FINGERPRINT^^}"
if [[ ! "$fingerprint" =~ ^[0-9A-F]{40}$ ]]; then
  echo "Error: ARCH_SIGNING_FINGERPRINT must be the full primary OpenPGP fingerprint" >&2
  exit 1
fi

packages=()
if [[ $# -eq 0 ]]; then
  set -- x86_64 aarch64
fi
for arch in "$@"; do
  case "$arch" in
    x86_64|aarch64) packages+=("dist/p2p-kiwi_${arch}.pkg.tar.zst") ;;
    *) echo "Error: unsupported Arch architecture: $arch" >&2; exit 1 ;;
  esac
done
for package in "${packages[@]}"; do
  if [[ ! -s "$package" ]]; then
    echo "Error: missing or empty Arch package: $package" >&2
    exit 1
  fi
done

umask 077
GNUPGHOME="$(mktemp -d)"
export GNUPGHOME
cleanup() {
  gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf "$GNUPGHOME"
}
trap cleanup EXIT

# Keep credentials out of files and command-line arguments.
private_key="$ARCH_SIGNING_PRIVATE_KEY"
passphrase="$ARCH_SIGNING_PASSPHRASE"
unset ARCH_SIGNING_PRIVATE_KEY ARCH_SIGNING_PASSPHRASE
printf '%s\n' "$private_key" | gpg --batch --import
unset private_key
gpg --batch --list-secret-keys "$fingerprint" >/dev/null

# Pin the primary fingerprint; GnuPG may choose its dedicated signing subkey.
actual="$(gpg --batch --with-colons --list-keys "$fingerprint" | awk -F: '$1 == "fpr" && !found { print $10; found=1 }')"
if [[ "$actual" != "$fingerprint" ]]; then
  echo "Error: imported key does not match the configured primary fingerprint" >&2
  exit 1
fi
gpg --batch --export "$fingerprint" > "$GNUPGHOME/public.gpg"
gpg --batch --armor --export "$fingerprint" > "$GNUPGHOME/p2p-kiwi-arch-signing-key.asc"

# Binary detached signatures use the exact filenames pacman expects.
# Verify against the pinned public key before allowing any release upload.
for package in "${packages[@]}"; do
  signature="$GNUPGHOME/$(basename "$package").sig"
  printf '%s\n' "$passphrase" | gpg --batch --pinentry-mode loopback --passphrase-fd 0 \
    --local-user "$fingerprint" --no-armor --detach-sign --output "$signature" "$package"
  gpgv --keyring "$GNUPGHOME/public.gpg" "$signature" "$package"
done
unset passphrase

for package in "${packages[@]}"; do
  install -m 0644 "$GNUPGHOME/$(basename "$package").sig" "$package.sig"
done
install -m 0644 "$GNUPGHOME/p2p-kiwi-arch-signing-key.asc" dist/p2p-kiwi-arch-signing-key.asc
echo "Arch packages signed and verified with primary fingerprint $fingerprint"
