#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
fixture="$(mktemp -d)"
export GNUPGHOME="$fixture/keyring"
mkdir -m 700 "$GNUPGHOME"
cleanup() {
  gpgconf --kill gpg-agent >/dev/null 2>&1 || true
  rm -rf "$fixture"
}
trap cleanup EXIT

mkdir -p "$fixture/scripts" "$fixture/dist" "$fixture/bin"
cp "$ROOT/scripts/ci-sign-arch.sh" "$ROOT/scripts/release.sh" "$fixture/scripts/"
cd "$fixture"

# Disposable CI-only primary key and signing subkey; no release secrets needed.
export ARCH_SIGNING_PASSPHRASE="fixture-only-test-passphrase"
gpg --batch --pinentry-mode loopback --passphrase "$ARCH_SIGNING_PASSPHRASE" \
  --quick-generate-key "Disposable Arch CI Test <fixture@example.invalid>" ed25519 cert 1d
ARCH_SIGNING_FINGERPRINT="$(gpg --batch --with-colons --list-keys | awk -F: '$1 == "fpr" && !found { print $10; found=1 }')"
export ARCH_SIGNING_FINGERPRINT
gpg --batch --pinentry-mode loopback --passphrase "$ARCH_SIGNING_PASSPHRASE" \
  --quick-add-key "$ARCH_SIGNING_FINGERPRINT" ed25519 sign 1d
ARCH_SIGNING_PRIVATE_KEY="$(gpg --batch --pinentry-mode loopback --passphrase "$ARCH_SIGNING_PASSPHRASE" \
  --armor --export-secret-subkeys "$ARCH_SIGNING_FINGERPRINT")"
export ARCH_SIGNING_PRIVATE_KEY

for arch in x86_64 aarch64; do
  printf 'fixture archive %s\n' "$arch" > "dist/p2p-kiwi_${arch}.pkg.tar.zst"
done
bash scripts/ci-sign-arch.sh
gpg --batch --dearmor < dist/p2p-kiwi-arch-signing-key.asc > fixture-public.gpg
for arch in x86_64 aarch64; do
  gpgv --keyring "$fixture/fixture-public.gpg" "dist/p2p-kiwi_${arch}.pkg.tar.zst.sig" "dist/p2p-kiwi_${arch}.pkg.tar.zst"
done

# Simulate upload argument selection without contacting GitHub or releasing anything.
cat > bin/gh <<'EOF'
#!/usr/bin/env bash
if [[ "${1:-}" == release && "${2:-}" == view ]]; then exit 1; fi
printf '%s\n' "$@" > "$MOCK_GH_LOG"
EOF
chmod +x bin/gh
export PATH="$fixture/bin:$PATH" MOCK_GH_LOG="$fixture/gh.log"

touch dist/{p2p-kiwi_amd64.deb,p2p-kiwi_amd64.snap,p2p-kiwi_x86_64.AppImage,p2p-kiwi_x86_64.flatpak,latest-linux.yml,p2p-kiwi_arm64.deb,p2p-kiwi_arm64.AppImage,p2p-kiwi_aarch64.flatpak,latest-linux-arm64.yml,p2p-kiwi-setup_x64.exe,p2p-kiwi-setup_x64.exe.blockmap,latest.yml,p2p-kiwi_universal.dmg,p2p-kiwi_universal.zip,p2p-kiwi_universal.zip.blockmap,latest-mac.yml}
VERSION=0.0.0 bash scripts/release.sh
for arch in x86_64 aarch64; do grep -Fxq "dist/p2p-kiwi_${arch}.pkg.tar.zst.sig" "$MOCK_GH_LOG"; done
test "$(grep -Fxc "dist/p2p-kiwi-arch-signing-key.asc" "$MOCK_GH_LOG")" = 1
VERSION=0.0.0 TARGET_PLATFORM=linux bash scripts/release.sh
grep -Fxq "dist/p2p-kiwi_x86_64.pkg.tar.zst.sig" "$MOCK_GH_LOG"
grep -Fxq "dist/p2p-kiwi-arch-signing-key.asc" "$MOCK_GH_LOG"
VERSION=0.0.0 TARGET_PLATFORM=linux-arm64 bash scripts/release.sh
grep -Fxq "dist/p2p-kiwi_aarch64.pkg.tar.zst.sig" "$MOCK_GH_LOG"
grep -Fxq "dist/p2p-kiwi-arch-signing-key.asc" "$MOCK_GH_LOG"

printf 'tampered\n' >> dist/p2p-kiwi_x86_64.pkg.tar.zst
if gpgv --keyring "$fixture/fixture-public.gpg" dist/p2p-kiwi_x86_64.pkg.tar.zst.sig dist/p2p-kiwi_x86_64.pkg.tar.zst; then
  echo "Error: accepted a tampered package" >&2; exit 1
fi
rm dist/*.sig dist/*.asc
if VERSION=0.0.0 bash scripts/release.sh; then echo "Error: accepted missing signatures" >&2; exit 1; fi

if ARCH_SIGNING_PASSPHRASE=wrong bash scripts/ci-sign-arch.sh; then echo "Error: accepted wrong passphrase" >&2; exit 1; fi
test ! -e dist/p2p-kiwi_x86_64.pkg.tar.zst.sig
if ARCH_SIGNING_FINGERPRINT=0000000000000000000000000000000000000000 bash scripts/ci-sign-arch.sh; then echo "Error: accepted wrong fingerprint" >&2; exit 1; fi
if env -u ARCH_SIGNING_PRIVATE_KEY bash scripts/ci-sign-arch.sh; then echo "Error: accepted missing key" >&2; exit 1; fi
rm dist/p2p-kiwi_aarch64.pkg.tar.zst
if bash scripts/ci-sign-arch.sh; then echo "Error: accepted missing package" >&2; exit 1; fi
bash scripts/ci-sign-arch.sh x86_64
gpgv --keyring "$fixture/fixture-public.gpg" dist/p2p-kiwi_x86_64.pkg.tar.zst.sig dist/p2p-kiwi_x86_64.pkg.tar.zst
echo "Arch release signing regression checks passed."
