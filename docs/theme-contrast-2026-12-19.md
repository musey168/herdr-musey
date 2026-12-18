# herdr-app 深浅色主题与终端对比度体检（2026-12-19）

对象：本机 herdr-app 0.1.21（`~/.config/herdr-app`）、herdr-core(hc) 0.1.23。
方法：真机切换 appearance → `herdr-app shot` 截图 → 取像素色值 → 按 WCAG 相对亮度算对比度。
全部数字来自本次实跑，可按文末命令复现。

## 1. 结论

1. 深色外观（graphite）没问题：彩色文本 6.5–7.8:1，达标，本次不动它。
2. 浅色外观（默认 Paper 主题）有两类问题：
   - 16 色索引色在浅底上是粉彩色，绿 1.39:1、蓝 2.00:1，远低于 AA 的 4.5:1；
   - 真彩色程序输出（codex 等自带 24 位色）不归主题管，绿 1.41:1、粉 2.20:1，几乎读不出来。
3. 应用自带的 `minimum_contrast` 只能把低对比色拉成灰：4.5 时彩色全变中性灰（色相丢失），
   真彩色绿也只到 3.28:1 —— 它是阈值近似，不是保底结果。
4. 处理办法分两层：16 色归主题（自建 `musey-light` 主题，5.05–16.71:1 且保留色相），
   真彩色靠 `minimum_contrast=4.5` 压暗（实测落到 3.3–4.8:1）。
   真彩色要彻底到 4.5:1，只能让终端区域固定深色，或让程序改用 16 色。

## 2. 实测数字

截图取色（终端底色 `#f9f9f9`，深色模式底色 `#17191d`）：

| 颜色 | 来源 | 浅底 | 深底 |
|---|---|---:|---:|
| `#a9e4a4` 绿 | Paper 主题 ANSI 绿 | 1.39 | 12.00 |
| `#a6e3a1` 绿 | codex 真彩色绿 | 1.41 | 11.84 |
| `#89b4fa` 蓝 | codex 真彩色蓝 | 2.00 | 8.36 |
| `#fab387` 橙 | codex 真彩色橙 | 1.68 | 9.94 |
| `#f38ba8` 粉 | codex 真彩色粉 | 2.20 | 7.60 |
| `#996e53` 橙（压暗后） | minimum_contrast=4.5 | 4.24 | 3.95 |
| `#6c9469` 绿（压暗后） | minimum_contrast=4.5 | 3.28 | 5.09 |
| `#9e5a6d` 粉（压暗后） | minimum_contrast=4.5 | 4.82 | 3.47 |

修复后 16 色（`themes/musey-light.json`，对白底）：最差 `#6b6f75` = 5.05:1，最好 `#1c1e21` = 16.71:1。
用 `scripts/check-theme-contrast.py` 可复验。

## 3. 改了什么

| 位置 | 改动 |
|---|---|
| `~/.config/herdr-app/themes/musey-light.json` | 新增：白底 + 16 色 AA 调色板（仓库同源文件 `themes/musey-light.json`） |
| `~/.config/herdr-app/settings.json` | 新增 `theme: {light: musey-light, dark: graphite}`；`minimum_contrast` 由 1.0 改为 4.5；`appearance` 保持 dark |
| `~/.config/herdr-app/layouts/.state/main.json` | 主题点击态 `theme` 改为 `{light: musey-light, dark: graphite}`（应用自己写入） |

深色半边保持 graphite 原样，深色外观界面零变化。

## 4. 证据

- 修复前浅色：`docs/assets/before-light.png`（codex 会话，绿/粉/橙在白底上发飘）
- 修复后浅色：`docs/assets/after-light.png`（同会话，彩色被压暗，可读）
- 修复后深色：`docs/assets/after-dark.png`（与修复前一致）
- 16 色对照：Paper 主题下 ANSI 色几乎全是灰（`#7c7d80` 3.91:1，色相丢失），换 `musey-light` 后红 `#971928`、绿 `#0c652c`、蓝 `#4643a1` 均 ≥ 5.9:1 且色相在。
- 复现命令：

```sh
python3 scripts/check-theme-contrast.py themes/musey-light.json
herdr-app shot /tmp/shot.png            # 取当前窗口截图
python3 -c "import json;print(json.load(open('$HOME/.config/herdr-app/settings.json'))['theme'])"
```

## 5. 影响面

- 只动 appearance=light 这一侧；deep 侧（graphite）未改。
- 改的是终端文字配色与主题解析，不动布局、不动 mods、不动 herdr-core、不重启任何服务。
- `minimum_contrast=4.5` 对深色外观也生效：深色下原本达标的彩色（≥6.5:1）不会被改，
  只压暗仍低于 4.5 的个别颜色。

## 6. 回滚

```sh
# 恢复原设置（原始 settings.json 备份）
cp /tmp/settings.json.bak-1797626283 ~/.config/herdr-app/settings.json
# 主题点击态回默认 Paper
herdr-app do app.theme --name paper
# 移除自建主题
mv ~/.config/herdr-app/themes/musey-light.json ~/.Trash/
```

## 7. 现状

- 浅色主题 = `musey-light`（AA 调色板）+ `minimum_contrast=4.5`；深色主题 = graphite 原样。
- 临时探针空间（theme-probe / theme-probe2 / theme-probe3）已关闭，探针主题文件已删除。
- 遗留：真彩色程序输出在浅底仍是 3.3–4.8:1，要到 4.5:1 需终端区域固定深色（下一步候选）。
