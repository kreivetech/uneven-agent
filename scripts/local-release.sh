#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  local-release.sh — Full local release pipeline for Uneven AI
#
#  What runs here (Linux machine):
#    - Pre-flight: tsc --noEmit, cargo clippy, npm test
#    - Native builds: linux-x64 (native) + linux-arm64 (cross-compile)
#    - TypeScript compile
#    - Create git tag + GitHub Release with Linux binaries
#    - Wait for GitHub Actions darwin + win32 builds (~15-20 min)
#    - Download those artifacts, upload to the release
#    - npm publish with all 5 platform prebuilds
#
#  What stays in GitHub Actions (release.yml):
#    - darwin-x64  (requires macOS hardware)
#    - darwin-arm64 (requires macOS hardware)
#    - win32-x64   (requires MSVC/Windows)
#    These 3 jobs upload their .node files directly to the release created here.
#
#  Prerequisites (script will verify all):
#    - gh CLI            https://cli.github.com
#    - NPM_TOKEN         export NPM_TOKEN=<your-token>
#    - cargo + rustup
#    - gcc-aarch64-linux-gnu     → sudo apt-get install gcc-aarch64-linux-gnu
#
#  Usage:
#    NPM_TOKEN=<token> ./scripts/local-release.sh
#    NPM_TOKEN=<token> ./scripts/local-release.sh --skip-tests   (skip preflight)
#    NPM_TOKEN=<token> ./scripts/local-release.sh --skip-wait    (don't wait for darwin/win, publish immediately with only Linux prebuilds)
# ──────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

# ── Flags ─────────────────────────────────────────────────────────────────────
SKIP_TESTS=false
SKIP_WAIT=false
for arg in "$@"; do
  case "$arg" in
    --skip-tests) SKIP_TESTS=true ;;
    --skip-wait)  SKIP_WAIT=true  ;;
  esac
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

# Run ID is populated in wait_actions() and used in collect_remote_builds()
ACTIONS_RUN_ID=""
# Set to true by build_linux() if MinGW is available and win32 was built locally
WIN32_LOCAL=false

# ── Prerequisites ─────────────────────────────────────────────────────────────
check_prereqs() {
  info "Checking prerequisites..."
  local missing=()

  command -v gh    &>/dev/null || missing+=("gh CLI  →  https://cli.github.com")
  command -v cargo &>/dev/null || missing+=("cargo   →  https://rustup.rs")
  command -v npm   &>/dev/null || missing+=("npm")
  command -v node  &>/dev/null || missing+=("node ≥ 18")
  command -v aarch64-linux-gnu-gcc &>/dev/null \
    || missing+=("gcc-aarch64-linux-gnu  →  sudo apt-get install gcc-aarch64-linux-gnu")
  [[ -n "${NPM_TOKEN:-}" ]] \
    || missing+=("NPM_TOKEN env var  →  export NPM_TOKEN=<your-npm-token>")

  if (( ${#missing[@]} > 0 )); then
    echo ""
    die "Missing prerequisites:\n$(printf '  - %s\n' "${missing[@]}")"
  fi

  # Rust targets
  for target in aarch64-unknown-linux-gnu; do
    if ! rustup target list --installed 2>/dev/null | grep -q "^${target}"; then
      info "Adding Rust target $target..."
      rustup target add "$target"
    fi
  done

  # Verify gh is authenticated
  if ! gh auth status &>/dev/null; then
    die "gh CLI is not authenticated. Run: gh auth login"
  fi

  success "All prerequisites met"
}

# ── Pre-flight: type check + lint + tests ─────────────────────────────────────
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

# ── Build native binaries (Linux + Windows via cross-compile) ────────────────
build_linux() {
  local size

  # linux-x64 — native
  info "Building linux-x64 (native)..."
  cargo build --release -p uneven-core --target x86_64-unknown-linux-gnu
  mkdir -p prebuilds/linux-x64
  cp target/x86_64-unknown-linux-gnu/release/libuneven_core.so \
     prebuilds/linux-x64/uneven_core.node
  size=$(du -sh prebuilds/linux-x64/uneven_core.node | cut -f1)
  success "linux-x64  $size"

  # linux-arm64 — cross-compile
  info "Building linux-arm64 (aarch64 cross-compile)..."
  cargo build --release -p uneven-core --target aarch64-unknown-linux-gnu
  mkdir -p prebuilds/linux-arm64
  cp target/aarch64-unknown-linux-gnu/release/libuneven_core.so \
     prebuilds/linux-arm64/uneven_core.node
  size=$(du -sh prebuilds/linux-arm64/uneven_core.node | cut -f1)
  success "linux-arm64  $size"

  # win32-x64 — MinGW cross-compile (x86_64-pc-windows-gnu)
  # Uses C ABI via NAPI — compatible with Node.js on Windows despite MinGW vs MSVC.
  if command -v x86_64-w64-mingw32-gcc &>/dev/null; then
    info "Building win32-x64 (MinGW cross-compile)..."
    cargo build --release -p uneven-core --target x86_64-pc-windows-gnu
    mkdir -p prebuilds/win32-x64
    cp target/x86_64-pc-windows-gnu/release/uneven_core.dll \
       prebuilds/win32-x64/uneven_core.node
    size=$(du -sh prebuilds/win32-x64/uneven_core.node | cut -f1)
    success "win32-x64  $size  (MinGW)"
    WIN32_LOCAL=true
  else
    warn "gcc-mingw-w64-x86-64 not found — win32-x64 will be built by GitHub Actions"
    warn "To build locally: sudo apt-get install gcc-mingw-w64-x86-64 && rustup target add x86_64-pc-windows-gnu"
    WIN32_LOCAL=false
  fi
}

# ── Compile TypeScript ─────────────────────────────────────────────────────────
build_ts() {
  info "Compiling TypeScript..."
  npx tsc
  success "TypeScript compiled → dist/"
}

# ── Create tag + GitHub Release ───────────────────────────────────────────────
create_release() {
  # Abort if there are uncommitted changes
  if ! git diff --quiet HEAD; then
    die "Uncommitted changes detected. Commit or stash before releasing."
  fi

  # Check tag
  if git rev-parse "$TAG" &>/dev/null; then
    warn "Tag $TAG already exists locally. If you want to re-release, delete it first:"
    warn "  git tag -d $TAG && git push origin :refs/tags/$TAG"
    die "Aborting to avoid overwriting an existing release."
  fi

  info "Creating git tag $TAG..."
  git tag -a "$TAG" -m "Release $TAG"

  info "Pushing tag to GitHub (this triggers the darwin+win32 Actions build)..."
  git push origin "$TAG"

  info "Creating GitHub Release $TAG..."
  local assets=(
    "prebuilds/linux-x64/uneven_core.node#linux-x64.node"
    "prebuilds/linux-arm64/uneven_core.node#linux-arm64.node"
  )
  if [[ "${WIN32_LOCAL:-false}" == "true" ]]; then
    assets+=("prebuilds/win32-x64/uneven_core.node#win32-x64.node")
  fi

  gh release create "$TAG" \
    --title "Uneven AI $TAG" \
    --generate-notes \
    "${assets[@]}"

  if [[ "${WIN32_LOCAL:-false}" == "true" ]]; then
    success "GitHub Release $TAG created — Linux + Windows binaries uploaded"
    info "Darwin builds are running on GitHub Actions now..."
  else
    success "GitHub Release $TAG created — Linux binaries uploaded"
    info "Darwin + win32 builds are running on GitHub Actions now..."
  fi
}

# ── Wait for GitHub Actions (darwin + win32) ──────────────────────────────────
wait_actions() {
  if [[ "$SKIP_WAIT" == "true" ]]; then
    warn "--skip-wait: publishing immediately with Linux-only prebuilds"
    warn "darwin and win32 users will see a 'binary not found' warning until Actions completes"
    return
  fi

  local what="darwin + win32"
  [[ "${WIN32_LOCAL:-false}" == "true" ]] && what="darwin"
  info "Waiting for GitHub Actions run ($what builds) — ~15-20 min..."
  echo ""

  # Give Actions a moment to register the run
  local attempts=0
  while [[ -z "$ACTIONS_RUN_ID" ]] && (( attempts < 24 )); do
    sleep 5
    ACTIONS_RUN_ID=$(
      gh run list \
        --workflow=release.yml \
        --event=push \
        --limit=5 \
        --json databaseId,headBranch \
        --jq ".[] | select(.headBranch == \"$TAG\") | .databaseId" \
        2>/dev/null | head -1 || true
    )
    (( attempts++ ))
  done

  if [[ -z "$ACTIONS_RUN_ID" ]]; then
    warn "Could not detect the GitHub Actions run for $TAG."
    warn "You can wait manually, then re-run with:"
    warn "  npm publish --access public  (after darwin/win artifacts are uploaded to the release)"
    die "Could not find run. Check: gh run list --workflow=release.yml"
  fi

  info "Actions run ID: $ACTIONS_RUN_ID"
  info "You can monitor it at: https://github.com/$(gh repo view --json nameWithOwner -q .nameWithOwner)/actions/runs/$ACTIONS_RUN_ID"
  echo ""

  gh run watch "$ACTIONS_RUN_ID" --exit-status \
    || die "Actions build failed. Check: gh run view $ACTIONS_RUN_ID"

  success "darwin + win32 builds completed"
}

# ── Collect remote prebuilds + upload to release ──────────────────────────────
collect_remote_builds() {
  if [[ "$SKIP_WAIT" == "true" ]]; then
    return
  fi

  local remote_targets=(prebuild-darwin-x64 prebuild-darwin-arm64)
  [[ "${WIN32_LOCAL:-false}" != "true" ]] && remote_targets+=(prebuild-win32-x64)

  info "Downloading ${remote_targets[*]} artifacts from Actions..."

  for name in "${remote_targets[@]}"; do
    local platform="${name#prebuild-}"
    mkdir -p "prebuilds/$platform"
    gh run download "$ACTIONS_RUN_ID" \
      --name "$name" \
      --dir "prebuilds/$platform" \
      || die "Failed to download artifact $name. Run: gh run view $ACTIONS_RUN_ID"
    local size
    size=$(du -sh "prebuilds/$platform/uneven_core.node" | cut -f1)
    success "Downloaded $platform  $size"
  done

  info "Uploading remote-built binaries to GitHub Release $TAG..."
  local upload_assets=(
    "prebuilds/darwin-x64/uneven_core.node#darwin-x64.node"
    "prebuilds/darwin-arm64/uneven_core.node#darwin-arm64.node"
  )
  [[ "${WIN32_LOCAL:-false}" != "true" ]] && \
    upload_assets+=("prebuilds/win32-x64/uneven_core.node#win32-x64.node")

  gh release upload "$TAG" "${upload_assets[@]}"

  success "All 5 platform binaries uploaded to release"
  echo ""
  echo "  Prebuilds:"
  find prebuilds -name "*.node" | sort | while IFS= read -r f; do
    printf "    %-35s %s\n" "$f" "$(du -sh "$f" | cut -f1)"
  done
  echo ""
}

# ── Publish to npm ─────────────────────────────────────────────────────────────
publish_npm() {
  info "Publishing uneven-ai@$VERSION to npm..."
  NODE_AUTH_TOKEN="$NPM_TOKEN" npm publish --access public

  info "Deprecating older versions..."
  NODE_AUTH_TOKEN="$NPM_TOKEN" npm deprecate \
    "uneven-ai@<$VERSION" \
    "Upgrade to uneven-ai@$VERSION — latest stable release." \
    2>/dev/null \
    || warn "Deprecate skipped (no prior versions or insufficient permissions)"

  success "uneven-ai@$VERSION published to npm"
}

# ── Main ───────────────────────────────────────────────────────────────────────
echo ""
echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${BOLD}  Uneven AI — Local Release Pipeline — $TAG${RESET}"
echo -e "${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""

check_prereqs
preflight
build_linux
build_ts
create_release
wait_actions
collect_remote_builds
publish_npm

echo ""
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo -e "${GREEN}${BOLD}  Release $TAG complete!${RESET}"
echo -e "${GREEN}${BOLD}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${RESET}"
echo ""
echo "  npm:    https://www.npmjs.com/package/uneven-ai/v/$VERSION"
REPO=$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || echo "kreivesler/uneven")
echo "  GitHub: https://github.com/$REPO/releases/tag/$TAG"
echo ""
