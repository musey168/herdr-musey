#!/bin/zsh
# Sync Codex skills for herdr-core (hc) and herdr-app to the installed versions.
set -euo pipefail

skills_dir="$HOME/.codex/skills"
hc_ver="$(hc --version | awk '{print $2}')"
app_ver="$(herdr-app --version | awk '{print $2}')"
tmp="$(mktemp -d)"

curl -fsSL "https://raw.githubusercontent.com/herdrdev/herdr-core/v${hc_ver}/skills/herdr-core/SKILL.md" -o "$tmp/herdr-core.md"
curl -fsSL "https://raw.githubusercontent.com/herdrdev/herdr-app/v${app_ver}/src/SKILL.md" -o "$tmp/herdr-app.md"

mkdir -p "$skills_dir/herdr-core" "$skills_dir/herdr-app"
cp "$tmp/herdr-core.md" "$skills_dir/herdr-core/SKILL.md"
{
  printf '%s\n' '---' 'name: herdr-app' 'description: "Drive the person'"'"'s Herdr window with the herdr-app CLI: inspect spaces, tabs, panes and agents, switch focus, open spaces or tabs, split panes, show files and overlays, and customize layouts, keys and mods. Use when changing what the person sees in Herdr; to run, read, message or wait on terminals and agents use herdr-core (hc) instead."' '---' ''
  cat "$tmp/herdr-app.md"
} > "$skills_dir/herdr-app/SKILL.md"

echo "herdr-core skill -> $skills_dir/herdr-core/SKILL.md (v$hc_ver)"
echo "herdr-app skill  -> $skills_dir/herdr-app/SKILL.md (v$app_ver)"
