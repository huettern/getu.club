#!/usr/bin/env bash
# Fails if tracked files contain real-looking personal data: e-mail addresses outside the
# test and product domains (and the brand holder's address in brand/LICENSE.md), Swiss phone numbers, AHV numbers (756.0000.0000.xx placeholders allowed), or any string from an optional
# denylist file (one case-insensitive fixed string per line; kept outside this repository).
# Usage: tools/anonymity-scan.sh [denylist-file]
set -uo pipefail
cd "$(dirname "$0")/.."
files() { git ls-files -z -- . ':!pnpm-lock.yaml' ':!LICENSE' ':!*.png' ':!*.ico' ':!*.woff2' ':!*.jpg' ':!*.webp' ':!**/__snapshots__/**' ':!**/snapshots/**' ':!apps/android/gradle/verification-metadata.xml'; }
fail=0
report() { [ -n "$2" ] && { echo "anonymity: $1:"; echo "$2"; fail=1; }; }
emails=$(files | xargs -0 grep -noEIH '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}' \
  | grep -viE '@(([a-z0-9-]+\.)*[a-z0-9-]+\.(test|invalid|example)|[a-z]{1,2}\.[a-z]{2,3}|dmarc\.brevo\.com|([a-z0-9-]+\.)*getu\.club|([a-z0-9-]+\.)*example\.(com|org|net|ch)|musterdorf\.(ch|test)|localhost|users\.noreply\.github\.com|noreply\.anthropic\.com)$' \
  | grep -vE ':[^:]*@[0-9]+\.[0-9]+' | grep -v ':noahhuetter@gmail\.com$' )
report "e-mail addresses outside test domains (.test, .invalid, example.*, x.ch-style) and getu.club" "$emails"
phones=$(files | xargs -0 grep -noEIH '(\+41|0041)[ ]?[1-9][0-9]([ ]?[0-9]){7}|\b0[1-9][0-9] [0-9]{3} [0-9]{2} [0-9]{2}\b')
report "Swiss phone numbers" "$phones"
ahv=$(files | xargs -0 grep -noEIH '\b756\.[0-9]{4}\.[0-9]{4}\.[0-9]{2}\b' | grep -v ':756\.0000\.0000\.')
report "AHV numbers" "$ahv"
if [ -n "${1:-}" ]; then
  hits=$(files | xargs -0 grep -noiFIH -f <(grep -v '^\s*$' "$1"))
  report "denylisted strings" "$hits"
fi
[ "$fail" = 0 ] && echo "anonymity: clean"
exit "$fail"
