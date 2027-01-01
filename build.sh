#!/bin/sh

set -eu

cd "$(dirname "$0")"

filename="mailhops-rdap.xpi"
temporary="mailhops-rdap.tmp.zip"

trap 'rm -f "$temporary"' EXIT

rm -f "$temporary"

zip -q -r "$temporary" \
    manifest.json \
    content \
    css \
    images \
    js \
    _locales \
    data/public_suffix_list.dat \
    data/iana-dns.json \
    data/README.md \
    LICENSE \
    PRIVACY.md

unzip -tq "$temporary"

mv -f "$temporary" "$filename"

echo "Created: $filename"
