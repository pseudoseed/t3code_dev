# Shared setup for the PseudoCode ship and upstream sync scripts. Source it, do not run it.

repo_root() {
  git -C "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" rev-parse --show-toplevel
}

# The exact Node package.json pins, which the t3 CLI build insists on. Homebrew's is left out: its
# SQLite plans queries differently from the Node we ship, so the server suite fails on it.
pinned_node_bin() {
  local root="$1" version dir
  version="$(sed -n '/"engines"/,/}/s/^ *"node": *"\([0-9][^"]*\)".*/\1/p' "$root/package.json")"
  if [ -z "$version" ]; then
    echo "Could not read engines.node from $root/package.json." >&2
    return 1
  fi
  for dir in "${NVM_DIR:-$HOME/.nvm}/versions/node/v$version" \
    "$HOME/.vite-plus/js_runtime/node/$version" \
    "$HOME/.local/share/vite-plus/js_runtime/node/$version"; do
    if [ -x "$dir/bin/node" ]; then
      echo "$dir/bin"
      return
    fi
  done
  echo "Node $version not found in nvm or vite-plus. Install it with: nvm install $version" >&2
  return 1
}

# /usr/bin first: Xcode's export step passes rsync flags only Apple's rsync accepts.
# Cargo: the desktop build compiles a Rust resource monitor; Homebrew's rustup is keg-only.
setup_path() {
  local root="$1" node_bin rustup_bin
  node_bin="$(pinned_node_bin "$root")" || exit 1
  rustup_bin="$(brew --prefix rustup 2>/dev/null || true)/bin"
  export PATH="/usr/bin:$node_bin:$rustup_bin:$HOME/.cargo/bin:$root/node_modules/.bin:$PATH"
}

# Branding and identifiers live in .env.local. The desktop build reads T3CODE_APP_NAME and
# T3CODE_APP_ICON from the environment only, so exporting them here is what makes the fork's
# name and icon reach the artifact.
load_env_local() {
  local root="$1"
  if [ ! -f "$root/.env.local" ]; then
    echo "Missing $root/.env.local. Copy it from another worktree." >&2
    exit 1
  fi
  set -a
  # shellcheck disable=SC1091
  . "$root/.env.local"
  set +a
}

# A release is built from fork main as merged on GitHub, so its tag can point at the exact
# commit that produced the artifact. Anything else is a build of code main does not have.
require_main_head() {
  git fetch --quiet origin main
  if [ "$(git rev-parse HEAD)" != "$(git rev-parse origin/main)" ]; then
    echo "HEAD is not origin/main. Merge the release PR, then build from origin/main:" >&2
    echo "  git switch --detach origin/main" >&2
    exit 1
  fi
  if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "Uncommitted changes. A release builds exactly what origin/main holds." >&2
    exit 1
  fi
}

# SHA256SUMS lists every t3 archive on the release, from the hashes GitHub records on upload.
# Rebuilding it from the release, rather than editing the last copy, means the macOS script and
# the Linux workflow cannot drop each other's lines. pseudocode-linux.yml repeats this query.
write_release_sums() {
  local repo="$1" tag="$2" out="$3" id
  id="$(gh release view "$tag" --repo "$repo" --json databaseId --jq .databaseId)"
  gh api "repos/$repo/releases/$id/assets" --paginate \
    --jq '.[] | select(.state == "uploaded" and (.name | test("^t3-.*[.](tar[.]gz|zip)$"))) | "\(.digest | ltrimstr("sha256:"))  \(.name)"' \
    | sort -k2 > "$out"
  if [ ! -s "$out" ] || grep -qvE '^[0-9a-f]{64}  t3-' "$out"; then
    echo "Could not build SHA256SUMS from the release's asset hashes:" >&2
    cat "$out" >&2
    return 1
  fi
}

require_vars() {
  local missing=()
  for name in "$@"; do
    [ -n "${!name:-}" ] || missing+=("$name")
  done
  if [ ${#missing[@]} -gt 0 ]; then
    echo "Missing in .env.local: ${missing[*]}" >&2
    exit 1
  fi
}
