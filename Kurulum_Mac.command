#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_ID="com.applepremierestudio.binpackager"
TARGET_BASE="$HOME/Library/Application Support/Adobe/CEP/extensions"
TARGET_DIR="$TARGET_BASE/$EXT_ID"

echo "============================================================"
echo "  BinPackager Pro — macOS Kurulum / Installer (Adobe CEP)"
echo "============================================================"
echo ""
echo "▶ Adobe CEP geliştirici modu (PlayerDebugMode) etkinleştiriliyor..."
for ver in 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25 26 27 28; do
  defaults write "com.adobe.CSXS.${ver}" PlayerDebugMode 1 2>/dev/null || true
done

mkdir -p "$TARGET_BASE"
rm -rf "$TARGET_DIR"
mkdir -p "$TARGET_DIR"

echo "▶ Eklenti dosyaları kopyalanıyor..."
cp -R "$SCRIPT_DIR/CSXS" "$TARGET_DIR/"
cp -R "$SCRIPT_DIR/css" "$TARGET_DIR/"
cp -R "$SCRIPT_DIR/js" "$TARGET_DIR/"
cp -R "$SCRIPT_DIR/jsx" "$TARGET_DIR/"
cp -R "$SCRIPT_DIR/lib" "$TARGET_DIR/"
cp "$SCRIPT_DIR/index.html" "$TARGET_DIR/"
cp "$SCRIPT_DIR/.debug" "$TARGET_DIR/"

echo ""
echo "✅ Kurulum başarıyla tamamlandı! / Installation complete!"
echo "   Konum / Location: $TARGET_DIR"
echo ""
echo "   Premiere Pro'yu yeniden başlatıp şu menüden açabilirsiniz:"
echo "   Window > Extensions > BinPackager Pro"
echo ""

if [ -t 0 ]; then
  read -r -p "Kapatmak için Enter tuşuna basın / Press Enter to close..." _
fi
