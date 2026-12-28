#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

PKGNAME="p2p-kiwi"
ARCH_LICENSE="LicenseRef-DBECL-1.0"
BIN_NAME="p2p-kiwi"
PKGREL="${PKGREL:-1}"
PKGDEST="${PKGDEST:-$ROOT/dist}"
WORKDIR="$PKGDEST/arch-pkg"

usage() {
  cat <<'EOF'
Usage: ./scripts/build-arch.sh [options] [appimage]

Build an Arch Linux package (.pkg.tar.zst) that installs the AppImage and a
user-writable launcher, so the installed app can update itself.

Options:
  --from-source       Build an AppImage with electron-builder, then package it
  --appimage PATH     Package an existing AppImage
  -h, --help          Show this help

If no AppImage is given, sources are built.

Environment:
  VERSION             Version written into the package and the launcher seed
                      (default: current package.json version)
  PKGREL              Package release number (default: 1)
  PKGDEST             Output directory (default: dist)

Examples:
  ./scripts/build-arch.sh
  ./scripts/build-arch.sh dist/p2p-kiwi_x86_64.AppImage
  ./scripts/build-arch.sh --appimage dist/p2p-kiwi_arm64.AppImage
EOF
}

need_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "Error: '$1' is required but not installed." >&2
    shift
    if [[ $# -gt 0 ]]; then
      echo "$*" >&2
    fi
    exit 1
  fi
}

host_eb_arch() {
  case "$(uname -m)" in
    x86_64) echo "x64" ;;
    aarch64) echo "arm64" ;;
    *)
      echo "Error: unsupported host architecture $(uname -m)" >&2
      exit 1
      ;;
  esac
}

appimage_to_arch() {
  local name
  name="$(basename "$1")"
  case "$name" in
    *_x86_64.*|*amd64*|*_x64.*) echo "x86_64" ;;
    *_arm64.*|*aarch64*) echo "aarch64" ;;
    *)
      case "$(uname -m)" in
        x86_64|aarch64) uname -m ;;
        *)
          echo "Error: cannot tell the architecture of $name" >&2
          exit 1
          ;;
      esac
      ;;
  esac
}

sanitize_pkgver() {
  echo "$1" | tr '-' '_'
}

quote_single() {
  printf "%s" "$1" | sed "s/'/'\\\\''/g"
}

find_built_appimage() {
  local eb_arch="$1"
  local candidates=()
  if [[ "$eb_arch" == "arm64" ]]; then
    candidates=("$ROOT/dist/${BIN_NAME}_arm64.AppImage" "$ROOT/dist/${BIN_NAME}_aarch64.AppImage")
  else
    candidates=(
      "$ROOT/dist/${BIN_NAME}_x86_64.AppImage"
      "$ROOT/dist/${BIN_NAME}_amd64.AppImage"
      "$ROOT/dist/${BIN_NAME}_x64.AppImage"
    )
  fi
  local f
  for f in "${candidates[@]}"; do
    if [[ -f "$f" ]]; then
      echo "$f"
      return 0
    fi
  done
  echo "Error: could not find an AppImage in dist/ for $eb_arch" >&2
  ls -l "$ROOT/dist" || true
  exit 1
}

build_appimage_from_source() {
  local eb_arch="$1"
  need_cmd pnpm "Install pnpm, then run: pnpm install && pnpm run install:electron"
  need_cmd jq "Install jq (pacman -S jq)"
  if [[ ! -x "$ROOT/node_modules/.bin/electron-builder" ]]; then
    echo "Error: electron-builder is missing. Run: pnpm install" >&2
    exit 1
  fi

  local version="${VERSION:-$(jq -r .version package.json)}"
  VERSION="$version" ./scripts/set-version.sh

  local eb_args=(--x64)
  if [[ "$eb_arch" == "arm64" ]]; then
    eb_args=(--arm64)
  fi

  echo "Building Linux AppImage from sources (version $version, arch $eb_arch)..."
  pnpm run build
  ./node_modules/.bin/electron-builder --linux appimage --publish never "${eb_args[@]}"
}

sha256_file() {
  sha256sum "$1" | awk '{print $1}'
}

write_pkgbuild() {
  local pkgver="$1"
  local app_version="$2"
  local arch="$3"
  local pkgdesc="$4"
  local maintainer="$5"
  local url="$6"
  shift 6
  local sums=("$@")

  cat > "$WORKDIR/PKGBUILD" <<EOF
# Maintainer: ${maintainer}

pkgname=${PKGNAME}
pkgver=${pkgver}
pkgrel=${PKGREL}
pkgdesc='$(quote_single "$pkgdesc")'
arch=('${arch}')
url='$(quote_single "$url")'
license=('${ARCH_LICENSE}')
depends=(
  'alsa-lib'
  'at-spi2-core'
  'fuse2'
  'gtk3'
  'libnotify'
  'libsecret'
  'libxss'
  'libxtst'
  'nss'
  'xdg-utils'
)
provides=('${BIN_NAME}')
conflicts=('${BIN_NAME}')
options=('!strip' '!debug')
source=(
  'p2p-kiwi.AppImage'
  'arch-launcher.sh'
  'p2p-kiwi.desktop'
  'p2p-kiwi-udev.hook'
  'p2p-kiwi-udev'
  '70-p2p-kiwi-input.rules'
  'LICENSE'
  'icon.svg'
  'icon-16.png'
  'icon-32.png'
  'icon-48.png'
  'icon-64.png'
  'icon-128.png'
  'icon-256.png'
  'icon-512.png'
  'icon-1024.png'
)
noextract=('p2p-kiwi.AppImage')
sha256sums=(
$(printf "  '%s'\n" "${sums[@]}")
)

package() {
  install -Dm755 "\$srcdir/p2p-kiwi.AppImage" "\$pkgdir/usr/lib/p2p-kiwi/p2p-kiwi.AppImage"
  printf '%s\\n' '${app_version}' > "\$pkgdir/usr/lib/p2p-kiwi/VERSION"
  install -Dm755 "\$srcdir/arch-launcher.sh" "\$pkgdir/usr/bin/${BIN_NAME}"
  install -Dm644 "\$srcdir/p2p-kiwi.desktop" "\$pkgdir/usr/share/applications/${BIN_NAME}.desktop"
  install -Dm644 "\$srcdir/p2p-kiwi-udev.hook" "\$pkgdir/usr/share/libalpm/hooks/p2p-kiwi-udev.hook"
  install -Dm755 "\$srcdir/p2p-kiwi-udev" "\$pkgdir/usr/share/libalpm/scripts/p2p-kiwi-udev"
  install -Dm644 "\$srcdir/70-p2p-kiwi-input.rules" "\$pkgdir/usr/lib/udev/rules.d/70-p2p-kiwi-input.rules"
  install -Dm644 "\$srcdir/LICENSE" "\$pkgdir/usr/share/licenses/${PKGNAME}/LICENSE"
  install -Dm644 "\$srcdir/icon.svg" "\$pkgdir/usr/share/icons/hicolor/scalable/apps/${BIN_NAME}.svg"
  install -Dm644 "\$srcdir/icon-16.png" "\$pkgdir/usr/share/icons/hicolor/16x16/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-32.png" "\$pkgdir/usr/share/icons/hicolor/32x32/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-48.png" "\$pkgdir/usr/share/icons/hicolor/48x48/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-64.png" "\$pkgdir/usr/share/icons/hicolor/64x64/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-128.png" "\$pkgdir/usr/share/icons/hicolor/128x128/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-256.png" "\$pkgdir/usr/share/icons/hicolor/256x256/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-512.png" "\$pkgdir/usr/share/icons/hicolor/512x512/apps/${BIN_NAME}.png"
  install -Dm644 "\$srcdir/icon-1024.png" "\$pkgdir/usr/share/icons/hicolor/1024x1024/apps/${BIN_NAME}.png"
}
EOF
}

APPIMAGE=""
FROM_SOURCE=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --from-source)
      FROM_SOURCE=1
      shift
      ;;
    --appimage)
      if [[ $# -lt 2 ]]; then
        echo "Error: --appimage requires a path" >&2
        exit 1
      fi
      APPIMAGE="$2"
      shift 2
      ;;
    *.AppImage)
      APPIMAGE="$1"
      shift
      ;;
    *)
      echo "Error: unknown argument '$1'" >&2
      usage >&2
      exit 1
      ;;
  esac
done

if [[ -n "$APPIMAGE" && "$FROM_SOURCE" -eq 1 ]]; then
  echo "Error: use either --from-source or an AppImage, not both" >&2
  exit 1
fi

need_cmd bsdtar "Install libarchive (pacman -S libarchive)"
need_cmd makepkg "Install base-devel (pacman -S --needed base-devel)"
need_cmd sha256sum
need_cmd cmp
need_cmd jq "Install jq (pacman -S jq)"

if [[ "$(id -u)" -eq 0 ]]; then
  echo "Error: makepkg cannot run as root. Run this script as a normal user." >&2
  exit 1
fi

if [[ -z "$APPIMAGE" ]]; then
  FROM_SOURCE=1
fi

EB_ARCH="$(host_eb_arch)"
if [[ "$FROM_SOURCE" -eq 1 ]]; then
  build_appimage_from_source "$EB_ARCH"
  APPIMAGE="$(find_built_appimage "$EB_ARCH")"
fi

if [[ ! -f "$APPIMAGE" ]]; then
  echo "Error: AppImage not found: $APPIMAGE" >&2
  exit 1
fi

APPIMAGE="$(cd "$(dirname "$APPIMAGE")" && pwd)/$(basename "$APPIMAGE")"
arch="$(appimage_to_arch "$APPIMAGE")"
app_version="${VERSION:-$(jq -r .version package.json)}"
pkgver="$(sanitize_pkgver "$app_version")"
pkgdesc="$(jq -r .description package.json)"
url="$(jq -r .homepage package.json)"
maintainer="$(jq -r '"\(.author.name) <\(.author.email)>"' package.json)"

# Keep the custom Arch SPDX identifier aligned with the application license.
if [[ "$(jq -r .license package.json)" != "${ARCH_LICENSE#LicenseRef-}" ]]; then
  echo "Error: package.json license does not match $ARCH_LICENSE" >&2
  exit 1
fi

mkdir -p "$WORKDIR" "$PKGDEST"
rm -rf "${WORKDIR:?}/"*
cp "$APPIMAGE" "$WORKDIR/p2p-kiwi.AppImage"
cp "$ROOT/build/linux/arch-launcher.sh" "$WORKDIR/arch-launcher.sh"
cp "$ROOT/build/linux/p2p-kiwi.desktop" "$WORKDIR/p2p-kiwi.desktop"
cp "$ROOT/build/linux/p2p-kiwi-udev.hook" "$WORKDIR/p2p-kiwi-udev.hook"
cp "$ROOT/build/linux/p2p-kiwi-udev" "$WORKDIR/p2p-kiwi-udev"
cp "$ROOT/build/udev/70-p2p-kiwi-input.rules" "$WORKDIR/70-p2p-kiwi-input.rules"
cp "$ROOT/LICENSE" "$WORKDIR/LICENSE"
cp "$ROOT/build/icon.svg" "$WORKDIR/icon.svg"
for size in 16 32 48 64 128 256 512 1024; do
  cp "$ROOT/build/icons/${size}x${size}.png" "$WORKDIR/icon-${size}.png"
done

sums=()
for file in \
  p2p-kiwi.AppImage \
  arch-launcher.sh \
  p2p-kiwi.desktop \
  p2p-kiwi-udev.hook \
  p2p-kiwi-udev \
  70-p2p-kiwi-input.rules \
  LICENSE \
  icon.svg \
  icon-16.png \
  icon-32.png \
  icon-48.png \
  icon-64.png \
  icon-128.png \
  icon-256.png \
  icon-512.png \
  icon-1024.png
do
  sums+=("$(sha256_file "$WORKDIR/$file")")
done

write_pkgbuild "$pkgver" "$app_version" "$arch" "$pkgdesc" "$maintainer" "$url" "${sums[@]}"

echo "Building Arch package (pkgname=$PKGNAME pkgver=$pkgver arch=$arch)..."
makepkg_flags=(-f --clean --nodeps)
# makepkg names the archive with CARCH, which stays the host architecture even
# when --ignorearch is set. The AppImage arch has to be CARCH or the aarch64
# package is written as x86_64 and the lookup below misses it.
makepkg_env=(PKGDEST="$PKGDEST")
if [[ "$(uname -m)" != "$arch" ]]; then
  echo "Warning: host is $(uname -m) but the AppImage is $arch; building with CARCH=$arch" >&2
  makepkg_env+=(CARCH="$arch")
fi

(
  cd "$WORKDIR"
  env "${makepkg_env[@]}" makepkg "${makepkg_flags[@]}"
)

mapfile -t artifacts < <(
  cd "$WORKDIR"
  env "${makepkg_env[@]}" makepkg --packagelist
)
if [[ ${#artifacts[@]} -eq 0 || ! -f ${artifacts[0]} ]]; then
  echo "Error: makepkg finished but no package was found in $PKGDEST" >&2
  printf '  %s\n' "${artifacts[@]}" >&2
  exit 1
fi

# Validate the actual archive before exposing it as a release artifact.
pkginfo="$(bsdtar -xOf "${artifacts[0]}" .PKGINFO)"
if [[ "$(grep '^license = ' <<< "$pkginfo")" != "license = $ARCH_LICENSE" ]]; then
  echo "Error: generated package license metadata does not match $ARCH_LICENSE" >&2
  exit 1
fi
if ! bsdtar -xOf "${artifacts[0]}" "usr/share/licenses/$PKGNAME/LICENSE" | cmp -s "$ROOT/LICENSE" -; then
  echo "Error: installed package license does not match the repository LICENSE" >&2
  exit 1
fi

stable="$PKGDEST/${PKGNAME}_${arch}.pkg.tar.zst"
cp "${artifacts[0]}" "$stable"

echo
echo "Arch package ready:"
echo "  $stable"
echo
echo "Install with:"
echo "  sudo pacman -U $stable"
