#!/usr/bin/env bash
# Project 3 • Windows Git Bash, macOS or Linux. No GitHub CLI required.
set -euo pipefail
mode="${1:-run}"
case "$mode" in
  help|-h|--help) echo "Usage: bash 03-edge-inspect.sh [download|setup|test|run]"; exit 0 ;;
  download|setup|test|run) ;;
  *) echo "Unknown option. Use help for usage." >&2; exit 2 ;;
esac

repo_url="https://github.com/salemmorelli1/edge-inspect.git"
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
project="${EDGE_INSPECT_DIR:-$HOME/GitHub/edge-inspect}"
if [[ -f "$script_dir/../src/edge_inspect/__init__.py" && -f "$script_dir/../pyproject.toml" ]]; then
  project="$(cd "$script_dir/.." && pwd)"
fi
if [[ ! -e "$project" ]]; then
  mkdir -p "$(dirname "$project")"
  git clone "$repo_url" "$project"
elif [[ ! -f "$project/pyproject.toml" || ! -f "$project/src/edge_inspect/__init__.py" ]]; then
  echo "Existing folder is not an Edge Inspect checkout. No files changed: $project" >&2
  exit 1
else
  echo "Reusing $project. Local work is preserved."
fi
cd "$project"
printf 'Project folder: %s\n' "$PWD"
if [[ "$mode" == download ]]; then exit 0; fi

if [[ ! -e .venv ]]; then
  if command -v py >/dev/null 2>&1 && py -3.12 -V >/dev/null 2>&1; then
    py -3.12 -m venv .venv
  else
    found=0
    for exe in python3.12 python python3 python3.13 python3.11; do
      if command -v "$exe" >/dev/null 2>&1 && "$exe" -c 'import sys;sys.exit(not ((3,11)<=sys.version_info[:2]<=(3,13)))' >/dev/null 2>&1; then
        "$exe" -m venv .venv
        found=1
        break
      fi
    done
    if [[ "$found" != 1 ]]; then echo "Install Python 3.12 with venv and reopen Git Bash." >&2; exit 1; fi
  fi
fi
python_bin=".venv/Scripts/python.exe"
if [[ ! -f "$python_bin" ]]; then python_bin=".venv/bin/python"; fi
if [[ ! -x "$python_bin" ]]; then
  echo "Existing .venv is incomplete. Move it aside and retry." >&2
  exit 1
fi
if [[ "$mode" == setup || ! -f .venv/edge-inspect-ready || pyproject.toml -nt .venv/edge-inspect-ready ]]; then
  echo "Installing the CPU runtime and test tools..."
  "$python_bin" -m pip install --disable-pip-version-check -e ".[dev]"
  "$python_bin" -m pip check
  touch .venv/edge-inspect-ready
fi
"$python_bin" -m pytest -q
if [[ "$mode" != run ]]; then echo "Checks passed. Start with bash scripts/03-edge-inspect.sh"; exit 0; fi
echo "Open http://127.0.0.1:8002/ after startup. Leave this terminal open. Press Ctrl+C to stop."
exec "$python_bin" -m edge_inspect.cli serve
