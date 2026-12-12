#!/usr/bin/env bash

set -euo pipefail

TMP_DIR_NAME="${TMP_DIR_NAME:-xdg-temp}"

echo "Using temporary directory: $TMP_DIR_NAME"
echo "To change it, run: task TMP_DIR_NAME=<new-directory-name> dev"

mkdir -p "/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-config-home" \
  "/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-data-home/applications" \
  "/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-cache-home"


browser_path=""

# Force xdg-open to open web pages in google-chrome-stable
chrome_path=$(which google-chrome-stable || which google-chrome || which chromium-browser || which chromium || which chrome)
if [ -n "$chrome_path" ]; then
  cat << 'EOF' > "/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-data-home/applications/google-chrome.desktop"
[Desktop Entry]
Version=1.0
Name=Google Chrome
Exec=/usr/bin/google-chrome-stable %U
Terminal=false
Icon=google-chrome
Type=Application
Categories=Network;WebBrowser;
MimeType=text/html;text/xml;application/xhtml+xml;x-scheme-handler/http;x-scheme-handler/https;
EOF
  cat << 'EOF' > "/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-config-home/mimeapps.list"
[Default Applications]
text/html=google-chrome.desktop
x-scheme-handler/http=google-chrome.desktop
x-scheme-handler/https=google-chrome.desktop
x-scheme-handler/about=google-chrome.desktop
x-scheme-handler/unknown=google-chrome.desktop
EOF
fi

env XDG_CONFIG_HOME="/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-config-home" \
  XDG_DATA_HOME="/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-data-home" \
  XDG_CACHE_HOME="/tmp/p2p-kiwi/$TMP_DIR_NAME/xdg-cache-home" \
  pnpm run dev
