#!/bin/zsh
# Sync Codex skills for herdr-core (hc) and herdr-app to the installed versions.
# 先找 vendor/herdr-skills 的本地快照：版本和本机 hc / herdr-app 对得上就用本地，对不上再回退 GitHub。
set -euo pipefail

codex_home="${CODEX_HOME:-$HOME/.codex}"
skills_dir="$codex_home/skills"
hc_ver="$(hc --version | awk '{print $2}')"
app_ver="$(herdr-app --version | awk '{print $2}')"

vendor=""
for d in "${MUSEY_VENDOR_DIR:-}" "$(dirname "$0")/../../vendor/herdr-skills" "$codex_home/vendor/herdr-skills"; do
	if [ -n "$d" ] && [ -f "$d/VERSIONS" ]; then
		vendor="$d"
		break
	fi
done

vendored_ver() {
	[ -n "$vendor" ] || return 0
	sed -n "s/^$1=//p" "$vendor/VERSIONS" | head -1
}

tmp="$(mktemp -d)"

if [ "$(vendored_ver herdr-core)" = "$hc_ver" ] && [ -f "$vendor/herdr-core/SKILL.md" ]; then
	cp "$vendor/herdr-core/SKILL.md" "$tmp/herdr-core.md"
	src_hc="vendor"
else
	curl -fsSL "https://raw.githubusercontent.com/herdrdev/herdr-core/v${hc_ver}/skills/herdr-core/SKILL.md" -o "$tmp/herdr-core.md"
	src_hc="github"
fi

mkdir -p "$skills_dir/herdr-core" "$skills_dir/herdr-app"
cp "$tmp/herdr-core.md" "$skills_dir/herdr-core/SKILL.md"

if [ "$(vendored_ver herdr-app)" = "$app_ver" ] && [ -f "$vendor/herdr-app/SKILL.md" ]; then
	cp "$vendor/herdr-app/SKILL.md" "$skills_dir/herdr-app/SKILL.md"
	src_app="vendor"
else
	curl -fsSL "https://raw.githubusercontent.com/herdrdev/herdr-app/v${app_ver}/src/SKILL.md" -o "$tmp/herdr-app.md"
	{
		printf '%s\n' '---' 'name: herdr-app' 'description: "Drive the person'"'"'s Herdr window with the herdr-app CLI: inspect spaces, tabs, panes and agents, switch focus, open spaces or tabs, split panes, show files and overlays, and customize layouts, keys and mods. Use when changing what the person sees in Herdr; to run, read, message or wait on terminals and agents use herdr-core (hc) instead."' '---' ''
		cat "$tmp/herdr-app.md"
	} > "$skills_dir/herdr-app/SKILL.md"
	src_app="github"
fi

echo "herdr-core skill -> $skills_dir/herdr-core/SKILL.md (v$hc_ver, $src_hc)"
echo "herdr-app skill  -> $skills_dir/herdr-app/SKILL.md (v$app_ver, $src_app)"
