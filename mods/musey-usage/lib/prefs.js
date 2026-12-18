// 来源：github.com/nozikov/herdr-usage-limits（MIT）mods/usage-limits/lib/prefs.js
// 只留 Musey 面板用到的偏好：显示哪个 provider/窗口、是否显示重置时间与进度条、是否折叠。
const listOf = (p, key) => [...(p?.[key] ?? [])];

const normalize = (p) => ({
  hidden: listOf(p, "hidden"),
  hiddenWindows: listOf(p, "hiddenWindows"),
  shownWindows: listOf(p, "shownWindows"),
  showResetTime: p?.showResetTime === true,
  showBars: p?.showBars !== false,
  folded: listOf(p, "folded"),
});

export function effectivePrefs(saved) {
  return normalize(saved ?? {});
}

const windowKey = (providerId, windowId) => `${providerId}:${windowId}`;

export function isShown(prefs, providerId, windowId, offBarByDefault = false) {
  if (prefs.hidden.includes(providerId)) return false;
  if (windowId == null) return true;
  const key = windowKey(providerId, windowId);
  return offBarByDefault ? prefs.shownWindows.includes(key) : !prefs.hiddenWindows.includes(key);
}

const flip = (list, item) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);

export function toggleProvider(prefs, providerId) {
  return { ...normalize(prefs), hidden: flip(prefs.hidden, providerId) };
}

export function toggleWindow(prefs, providerId, windowId, offBarByDefault = false) {
  const n = normalize(prefs);
  const key = windowKey(providerId, windowId);
  return offBarByDefault ? { ...n, shownWindows: flip(n.shownWindows, key) } : { ...n, hiddenWindows: flip(n.hiddenWindows, key) };
}

export function toggleShowResetTime(prefs) {
  return { ...normalize(prefs), showResetTime: !prefs.showResetTime };
}

export function toggleShowBars(prefs) {
  return { ...normalize(prefs), showBars: !prefs.showBars };
}

export const isFolded = (prefs, providerId) => prefs.folded.includes(providerId);

export function toggleFolded(prefs, providerId) {
  const n = normalize(prefs);
  return { ...n, folded: flip(n.folded, providerId) };
}
