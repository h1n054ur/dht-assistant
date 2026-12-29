#!/usr/bin/env bash
# Local source checks for rules that a compiler cannot catch.
set -uo pipefail
fail=0

# Match code, not prose: these rules are explained in comments that necessarily
# name the thing being banned.
strip_comments() { grep -vE ':[0-9]+:[[:space:]]*(//|\*|/\*)'; }

if grep -rn '@theme inline' src/ | strip_comments | grep .; then
  echo "::error::@theme inline is banned; it breaks dark mode via :root substitution"; fail=1
fi

if grep -rniE 'pbkdf2|bcryptjs' src/ | strip_comments | grep .; then
  echo "::error::PBKDF2/bcrypt password hashing is banned; Better Auth uses scrypt"; fail=1
fi

if grep -rEn '#[0-9a-fA-F]{3,8}\b' src/client/components src/client/routes | strip_comments | grep .; then
  echo "::error::literal hex colour in a component; use a theme token"; fail=1
fi

if grep -rEn '\b(margin-left|margin-right|padding-left|padding-right|text-left|text-right)\b' src/client | strip_comments | grep .; then
  echo "::error::physical CSS property; use logical properties"; fail=1
fi

# Native dialogs cannot be themed or translated, look like the browser rather
# than the application, and block the tab on some platforms. Use the Modal in
# components/ui/modal.tsx, built from the Tailwind Plus dialog.
if grep -rEn 'window\.(prompt|confirm|alert)\(' src/client | strip_comments | grep .; then
  echo "::error::native browser dialog; use the themed Modal component"; fail=1
fi

# Browser behaviour checks need a running local app and explicit fixture
# configuration. Run scripts/behaviour/drive.mjs separately when needed.
# Unit tests run here so the local gate reports their failures too.
if ! bun run --silent test >/tmp/gates-test.log 2>&1; then
  echo "::error::unit tests failed"
  tail -30 /tmp/gates-test.log
  fail=1
fi

[ "$fail" -eq 0 ] && echo "gates pass"
exit $fail
