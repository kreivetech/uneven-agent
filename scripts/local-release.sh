#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  local-release.sh — Uneven AI release script
#
#  What this script does:
#    1. Pre-flight: tsc --noEmit, cargo clippy, npm test
#    2. Compile TypeScript
#    3. Build linux-x64 (native) and linux-arm64 (cross-compile)
#    4. Create git tag + GitHub Release with linux prebuilds
#       → Azure DevOps picks up the tag, builds darwin-arm64 (Metal+Accelerate)
#         and win32-x64, downloads the linux prebuilds from the Release,
#         uploads all 4 to the Release, and publishes to npm
#
#  Prerequisites:
#    - gh CLI                https://cli.github.com (authenticated)
#    - cargo + rustup
#    - gcc-aarch64-linux-gnu (for linux-arm64 cross-compile)
#        sudo apt-get install gcc-aarch64-linux-gnu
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
  command -v gh                        &>/dev/null || missing+=("gh CLI              →  https://cli.github.com")
  command -v cargo                     &>/dev/null || missing+=("cargo               →  https://rustup.rs")
  command -v npm                       &>/dev/null || missing+=("npm")
  command -v node                      &>/dev/null || missing+=("node ≥ 18")
  command -v aarch64-linux-gnu-gcc     &>/dev/null || missing+=("gcc-aarch64-linux-gnu  →  sudo apt-get install gcc-aarch64-linux-gnu")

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

# ── Build Linux prebuilds ──────────────────────────────────────────────────────
build_linux() {
  info "Building linux-x64 (native)..."
  cargo build --release -p uneven-core
  mkdir -p prebuilds/linux-x64
  cp target/release/libuneven_core.so prebuilds/linux-x64/uneven_core.node
  success "linux-x64 built"

  info "Building linux-arm64 (cross-compile)..."
  rustup target add aarch64-unknown-linux-gnu &>/dev/null
  CARGO_TARGET_AARCH64_UNKNOWN_LINUX_GNU_LINKER=aarch64-linux-gnu-gcc \
    cargo build --release -p uneven-core --target aarch64-unknown-linux-gnu
  mkdir -p prebuilds/linux-arm64
  cp target/aarch64-unknown-linux-gnu/release/libuneven_core.so \
     prebuilds/linux-arm64/uneven_core.node
  success "linux-arm64 built"
}

# ── Compile TypeScript ─────────────────────────────────────────────────────────
build_ts() {
  info "Compiling TypeScript..."
  npx tsc
  success "TypeScript compiled → dist/"
}

# ── Create GitHub Release with linux prebuilds ─────────────────────────────────
create_release() {
  if ! git diff --quiet HEAD -- . ':(exclude)prebuilds/'; then
    die "Uncommitted changes detected. Commit or stash before releasing."
  fi

  if gh release view "$TAG" --repo "$REPO" &>/dev/null; then
    warn "Release $TAG already exists. Delete it first if you need to re-release:"
    warn "  gh release delete $TAG --repo $REPO --yes"
    warn "  git tag -d $TAG && git push origin :refs/tags/$TAG"
    die "Aborting."
  fi

  # Stage linux prebuilds with flat names for GitHub Release assets
  cp prebuilds/linux-x64/uneven_core.node  linux-x64.node
  cp prebuilds/linux-arm64/uneven_core.node linux-arm64.node

  info "Creating GitHub Release $TAG with linux prebuilds..."
  gh release create "$TAG" \
    linux-x64.node \
    linux-arm64.node \
    --repo "$REPO" \
    --title "Release $TAG" \
    --notes "Linux prebuilds attached. Azure DevOps will add darwin-arm64 and win32-x64 and publish to npm." \
    --draft=false

  rm -f linux-x64.node linux-arm64.node

  success "Release $TAG created — linux prebuilds uploaded"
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
build_linux
create_release

echo ""
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${GREEN}${BOLD}  Release $TAG created — linux prebuilds uploaded${RESET}"
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""
echo "  Azure DevOps will now build darwin-arm64 (Metal) + win32-x64"
echo "  and publish to npm when all 4 prebuilds are ready."
echo ""
echo "  Monitor: https://dev.azure.com/$(echo "$REPO" | cut -d/ -f1)"
echo "  Release: https://github.com/$REPO/releases/tag/$TAG"
echo ""
