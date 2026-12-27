#!/usr/bin/env bash
# Publish the extracted verified-replay artifact of the current main commit.
# Run this from a clone of salemmorelli1/edge-inspect using an authorized Git account.
set -euo pipefail
if [[ $# -ne 1 || ! -f "$1/index.html" ]]; then
  echo "Usage: bash scripts/release-pages.sh /path/to/extracted/verified-replay" >&2
  exit 2
fi
artifact="$(cd "$1" && pwd)"
origin="$(git remote get-url origin)"
case "$origin" in
  https://github.com/salemmorelli1/edge-inspect|https://github.com/salemmorelli1/edge-inspect.git|git@github.com:salemmorelli1/edge-inspect.git) ;;
  *) echo "Expected the Edge Inspect repository as origin." >&2; exit 1 ;;
esac
git fetch origin main
revision="$(git rev-parse FETCH_HEAD)"
if [[ "$revision" != "$(git rev-parse HEAD)" ]] || ! grep -Fq "data-revision=\"$revision\"" "$artifact/index.html"; then
  echo "The artifact, checkout and main must have the same revision. No site files changed." >&2
  exit 1
fi
files=(index.html app.js style.css mark.svg data/{report,outage,patchy,online}.json)
for file in "${files[@]}"; do
  if [[ ! -s "$artifact/$file" || -L "$artifact/$file" ]]; then
    echo "Missing or invalid file: $file" >&2
    exit 1
  fi
done
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
git -c core.autocrlf=false clone --single-branch --branch gh-pages --depth 1 "$origin" "$work/site"
cd "$work/site"
git config core.autocrlf false
mkdir -p data
for file in "${files[@]}"; do
  cp "$artifact/$file" "$file"
done
printf '\n' > .nojekyll
git add -- .nojekyll "${files[@]}"
if git diff --cached --quiet; then
  echo "Already published."
  exit 0
fi
git diff --cached --stat
git commit -m "Publish verified replay from $revision"
git push origin HEAD:gh-pages
