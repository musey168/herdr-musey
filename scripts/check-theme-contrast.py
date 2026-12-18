#!/usr/bin/env python3
"""检查 herdr-app 主题的 16 色 ANSI 调色板对比度（WCAG 相对亮度公式）。

用法: python3 scripts/check-theme-contrast.py themes/musey-light.json [最低对比度]
退出码 0 = 全部达标；1 = 有颜色不达标。
"""
import json
import sys


def relative_luminance(hex_color: str) -> float:
    h = hex_color.lstrip('#')
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))

    def lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)


def contrast(a: str, b: str) -> float:
    la, lb = relative_luminance(a), relative_luminance(b)
    hi, lo = max(la, lb), min(la, lb)
    return (hi + 0.05) / (lo + 0.05)


def main() -> int:
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    path = sys.argv[1]
    floor = float(sys.argv[2]) if len(sys.argv) > 2 else 4.5
    theme = json.load(open(path))
    bg = theme['background']
    rows = [(f'ansi[{i}]', c, contrast(c, bg)) for i, c in enumerate(theme['ansi'])]
    rows.append(('foreground', theme['foreground'], contrast(theme['foreground'], bg)))
    worst = min(r[2] for r in rows)
    for name, color, ratio in rows:
        flag = 'OK ' if ratio >= floor else 'FAIL'
        print(f'{flag} {name:12} {color} contrast={ratio:.2f} (floor {floor})')
    print(f'worst={worst:.2f} theme={path}')
    return 0 if worst >= floor else 1


if __name__ == '__main__':
    sys.exit(main())
