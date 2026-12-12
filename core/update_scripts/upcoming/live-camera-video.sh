#!/bin/bash

set -xeu

export LC_ALL=C

# Live camera video is an endless multipart response, so lighttpd must pass each frame on
# instead of buffering the whole body. New images ship this block; existing units get it here.
CONFIG=/etc/lighttpd/conf-available/50-pioreactorui.conf
if [ ! -f "$CONFIG" ]; then
    echo "Missing $CONFIG; skipping the live camera video route." >&2
    exit 0
fi

# Nothing to do on a retry, or on a unit that already has the block.
if grep -Fq '/unit_api/camera/live\.mjpg$' "$CONFIG"; then
    exit 0
fi

BACKUP=$(mktemp)
TEMP=$(mktemp "${CONFIG}.XXXXXX")
trap 'rm -f "$BACKUP" "$TEMP"' EXIT
cp -p "$CONFIG" "$BACKUP"
cp "$CONFIG" "$TEMP"
cat >> "$TEMP" <<'EOF'

# Live camera video is an endless multipart response; pass each frame on as Flask yields it
# instead of buffering the whole body.
$HTTP["url"] =~ "^(/api\.fcgi)?/unit_api/camera/live\.mjpg$" {
  server.stream-response-body = 2
}
EOF
chmod 0644 "$TEMP"
chown root:root "$TEMP"
mv "$TEMP" "$CONFIG"
if ! /usr/sbin/lighttpd -tt -f /etc/lighttpd/lighttpd.conf; then
    cp -p "$BACKUP" "$CONFIG"
    echo 'Live camera video configuration failed validation; restored previous configuration.' >&2
    exit 1
fi
