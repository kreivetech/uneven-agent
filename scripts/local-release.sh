#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  local-release.sh — Uneven AI release trigger
#
#  What this script does:
#    1. Pre-flight: tsc --noEmit, cargo clippy, npm test
#    2. Compile TypeScript
#    3. Create git tag + push → GitHub Actions handles everything else:
#         - Builds all 4 platform prebuilds (linux-x64, linux-arm64,
#           darwin-arm64 with Metal+Accelerate, win32-x64)
#         - Creates GitHub Release with all binaries
#         - Publishes to npm
#
#  Prerequisites:
#    - gh CLI            https://cli.github.com (authenticated)
#    - cargo + rustup
#
#  Usage:
#    ./scripts/local-release.sh
#    ./scripts/local-release.sh --skip-tests
# ──────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

# ── Flags ─────────────────────────────────────────────────────────────────────
SKIP_TESTS=false
for arg in "$@"; do
  case "$arg" in --skip-tests) SKIP_TESTS=true ;; esac
done

# ── Colors ────────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'
CYAN='\033[0;36m'; BOLD='\033[1m'; RESET='\033[0m'

info()    { echo -e "${CYAN}[release]${RESET} $*"; }
success() { echo -e "${GREEN}[release]${RESET} ✓ $*"; }
warn()    { echo -e "${YELLOW}[release]${RESET} ⚠ $*"; }
die()     { echo -e "${RED}[release]${RESET} ✗ $*" >&2; exit 1; }

# ── Version ───────────────────────────────────────────────────────────────────
VERSION=$(node -p "require('./package.json').version")
TAG="v$VERSION"

# ── Prerequisites ─────────────────────────────────────────────────────────────
check_prereqs() {
  info "Checking prerequisites..."
  local missing=()
  command -v gh    &>/dev/null || missing+=("gh CLI  →  https://cli.github.com")
  command -v cargo &>/dev/null || missing+=("cargo   →  https://rustup.rs")
  command -v npm   &>/dev/null || missing+=("npm")
  command -v node  &>/dev/null || missing+=("node ≥ 18")

  if (( ${#missing[@]} > 0 )); then
    die "Missing prerequisites:\n$(printf '  - %s\n' "${missing[@]}")"
  fi

  gh auth status &>/dev/null || die "gh CLI not authenticated — run: gh auth login"
  success "All prerequisites met"
}

# ── Pre-flight ─────────────────────────────────────────────────────────────────
preflight() {
  if [[ "$SKIP_TESTS" == "true" ]]; then
    warn "Skipping pre-flight checks (--skip-tests)"
    return
  fi

  info "TypeScript type check..."
  npx tsc --noEmit

  info "Rust clippy..."
  cargo clippy -p uneven-core -- -D warnings 2>&1 | tail -5

  info "Test suite..."
  npm test

  success "Pre-flight passed"
}

# ── Compile TypeScript ─────────────────────────────────────────────────────────
build_ts() {
  info "Compiling TypeScript..."
  npx tsc
  success "TypeScript compiled → dist/"
}

# ── Create tag + push ──────────────────────────────────────────────────────────
push_tag() {
  if ! git diff --quiet HEAD -- . ':(exclude)prebuilds/'; then
    die "Uncommitted changes detected. Commit or stash before releasing."
  fi

  if git rev-parse "$TAG" &>/dev/null; then
    warn "Tag $TAG already exists. Delete it first if you need to re-release:"
    warn "  git tag -d $TAG && git push origin :refs/tags/$TAG"
    die "Aborting."
  fi

  info "Creating git tag $TAG..."
  git tag -a "$TAG" -m "Release $TAG"

  info "Pushing tag — GitHub Actions will build all prebuilds and publish to npm..."
  git push origin "$TAG"

  success "Tag $TAG pushed"
}

# ── Main ───────────────────────────────────────────────────────────────────────
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || echo "kreivesler/uneven")

echo ""
echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${BOLD}  Uneven AI — Release Pipeline — $TAG${RESET}"
echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""

check_prereqs
preflight
build_ts
push_tag

echo ""
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${GREEN}${BOLD}  Tag pushed — CI is building all 4 prebuilds${RESET}"
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""
echo "  Monitor: https://github.com/$REPO/actions"
echo "  Release: https://github.com/$REPO/releases/tag/$TAG"
echo ""
