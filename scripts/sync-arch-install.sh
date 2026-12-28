#!/usr/bin/env bash
set -euo pipefail

# Publish only a verified fingerprint and a release that actually has signed Arch assets.
: "${GITHUB_ENV:?This script is intended for GitHub Actions}"
fingerprint="${ARCH_SIGNING_FINGERPRINT:-}"
fingerprint="${fingerprint^^}"
if [[ ! "$fingerprint" =~ ^[0-9A-F]{40}$ ]]; then
  echo "::warning::No valid Arch signing fingerprint configured; signed install commands will be hidden."
  exit 0
fi

repo="dont-be-evil-company/p2p.kiwi"
if ! release="$(gh release view --repo "$repo" --json tagName,assets)"; then
  echo "::warning::Could not read the latest release; signed install commands will be hidden."
  exit 0
fi
tag="$(jq -er .tagName <<< "$release")"
if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || ! jq -e '
  [.assets[].name] as $names |
  ["p2p-kiwi_x86_64.pkg.tar.zst", "p2p-kiwi_x86_64.pkg.tar.zst.sig",
   "p2p-kiwi_aarch64.pkg.tar.zst", "p2p-kiwi_aarch64.pkg.tar.zst.sig",
   "p2p-kiwi-arch-signing-key.asc"] | all(. as $name | $names | index($name) != null)
' <<< "$release" >/dev/null; then
  echo "::warning::Latest release does not have all signed Arch assets; signed install commands will be hidden."
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
mkdir -m 700 "$tmp/gnupg"
if ! gh release download "$tag" --repo "$repo" --pattern p2p-kiwi-arch-signing-key.asc --dir "$tmp"; then
  echo "::warning::Could not download the Arch signing key; signed install commands will be hidden."
  exit 0
fi
if ! keys="$(gpg --homedir "$tmp/gnupg" --batch --with-colons --show-keys "$tmp/p2p-kiwi-arch-signing-key.asc")"; then
  echo "::warning::Invalid release signing key; signed install commands will be hidden."
  exit 0
fi
actual="$(awk -F: '$1 == "pub" { primary=1; next } $1 == "fpr" && primary { print $10; primary=0 }' <<< "$keys")"
if [[ "$actual" != "$fingerprint" ]]; then
  echo "::warning::Release public key does not match the configured primary fingerprint; signed install commands will be hidden."
  exit 0
fi

printf 'VITE_ARCH_SIGNING_FINGERPRINT=%s\nVITE_ARCH_SIGNED_RELEASE_TAG=%s\n' "$fingerprint" "$tag" >> "$GITHUB_ENV"
echo "Verified Arch signing key and release asset list for $tag"
