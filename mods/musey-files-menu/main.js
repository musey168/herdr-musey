// 文件面板的右键菜单：打开 / 用默认程序打开 / 在访达中显示 / 复制路径 / 重命名 / 新建 / 移到废纸篓。
// props: { on, root, path (相对 root；null 是根目录空白处), dir, open }
import { View, div } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import { props, closeOverlay, theme, window, run, exec, home } from "herdr";
import { baseName, joinPath, menuItems, parentDir, renameTarget, validateName } from "./lib/menu.js";

const enc = (text) => encodeURIComponent(text);
const message = (error) => String(error?.message ?? error ?? "未知错误").replace(/^Error:\s*/, "");

const TRASH_SH = [
  'dest="$2"',
  'mkdir -p "$dest"',
  'name=$(basename "$1")',
  'target="$dest/$name"',
  'i=1',
  'while [ -e "$target" ] || [ -L "$target" ]; do',
  '  i=$((i+1))',
  '  target="$dest/$name $i"',
  'done',
  'mv "$1" "$target"',
].join("\n");

async function homeOn(on) {
  if (!on) return home();
  const sh = await exec("sh", ["-c", 'printf %s "$HOME"'], { on }).catch(() => null);
  if (sh?.code === 0 && sh.stdout.trim()) return sh.stdout.trim();
  const ps = await exec("powershell.exe", ["-NoProfile", "-Command", "[Console]::Write($HOME)"], { on }).catch(() => null);
  return ps?.code === 0 ? ps.stdout.trim() : "";
}

export default class FilesMenu extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.at = 0;
    this.mode = "menu";
    this.note = null;
    this.busy = false;
    this.input = null;
    this.handle.focus();
  }

  items() {
    const p = props() ?? {};
    return menuItems({ path: p.path, dir: p.dir, open: p.open }, window()?.platform ?? "macos");
  }

  choose(id, cx) {
    const p = props() ?? {};
    const abs = p.path ? joinPath(p.root, p.path) : p.root;
    if (id === "open") { run(`musey-zh-files.files-open-${enc(p.path)}`); closeOverlay(p.overlay); }
    else if (id === "expand") { run(`musey-zh-files.files-toggle-${enc(p.path)}`); closeOverlay(p.overlay); }
    else if (id === "refresh") { run("musey-zh-files.files-refresh"); closeOverlay(p.overlay); }
    else if (id === "copy") { cx.write_to_clipboard(abs); closeOverlay(p.overlay); }
    else if (id === "reveal") this.reveal(abs, p.dir);
    else if (id === "default") this.openDefault(abs);
    else if (id === "rename") this.prompt("rename", baseName(p.path), cx);
    else if (id === "newFile") this.prompt("newFile", "", cx);
    else if (id === "newDir") this.prompt("newDir", "", cx);
    else if (id === "trash") this.trash(abs, p.path, p.dir, cx);
  }

  async reveal(abs, dir) {
    const p = props() ?? {};
    closeOverlay(p.overlay);
    const platform = window()?.platform;
    try {
      if (platform === "macos") await exec("open", p.path ? ["-R", abs] : [abs], { on: p.on });
      else if (platform === "windows") await exec("explorer", p.path ? [`/select,${abs}`] : [abs], { on: p.on });
      else await exec("xdg-open", [p.path && !dir ? parentDir(abs) : abs], { on: p.on });
    } catch {}
  }

  async openDefault(abs) {
    closeOverlay(props()?.overlay);
    const platform = window()?.platform;
    try {
      if (platform === "macos") await exec("open", [abs]);
      else if (platform === "windows") await exec("cmd", ["/c", "start", "", abs]);
      else await exec("xdg-open", [abs]);
    } catch {}
  }

  async trash(abs, rel, dir, cx) {
    if (this.busy) return;
    const p = props() ?? {};
    this.busy = true; this.note = null; cx.notify();
    try {
      const platform = window()?.platform;
      const userHome = await homeOn(p.on);
      if (platform === "windows") {
        const win = abs.replace(/'/g, "''");
        const call = dir
          ? `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('${win}','OnlyErrorDialogs','SendToRecycleBin')`
          : `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${win}','OnlyErrorDialogs','SendToRecycleBin')`;
        const r = await exec("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName Microsoft.VisualBasic; ${call}`], { on: p.on });
        if (r.code !== 0) throw new Error(r.stderr.trim() || `退出码 ${r.code}`);
      } else if (platform === "linux") {
        const gio = await exec("gio", ["trash", "--", abs], { on: p.on }).catch(() => null);
        if (gio?.code !== 0) await this.trashVia(userHome ? `${userHome}/.local/share/Trash/files` : "", abs);
      } else {
        await this.trashVia(userHome ? `${userHome}/.Trash` : "", abs);
      }
      run(`musey-zh-files.files-removed-${enc(rel)}`);
      closeOverlay(p.overlay);
    } catch (error) {
      this.busy = false;
      this.note = `移到废纸篓失败：${message(error)}`;
      cx.notify();
    }
  }

  async trashVia(dest, abs) {
    if (!dest) throw new Error("找不到废纸篓");
    const r = await exec("sh", ["-c", TRASH_SH, "trash", abs, dest], { on: props()?.on });
    if (r.code !== 0) throw new Error(r.stderr.trim() || `退出码 ${r.code}`);
  }

  prompt(mode, value, cx) {
    this.mode = mode;
    this.note = null;
    this.input = InputState.new({ value, placeholder: mode === "rename" ? "新名称" : mode === "newDir" ? "文件夹名" : "文件名" });
    if (value) {
      const dot = value.lastIndexOf(".");
      this.input.set_selected_range({ start: 0, end: dot > 0 ? dot : value.length });
    }
    this.input.on("change", (_e, cx) => cx.notify());
    this.input.on("submit", (_e, cx) => this.submit(cx));
    this.input.focus();
    cx.timer.after(120, () => { if (this.input) this.input.focus(); });
    cx.notify();
  }

  async submit(cx) {
    if (this.busy || !this.input) return;
    const p = props() ?? {};
    const name = this.input.value().trim();
    const invalid = validateName(name);
    if (invalid) { this.note = invalid; cx.notify(); return; }
    this.busy = true; this.note = null; cx.notify();
    try {
      if (this.mode === "rename") {
        const to = renameTarget(p.path, name);
        if (to === p.path) { closeOverlay(p.overlay); return; }
        const target = joinPath(p.root, to);
        if (await this.exists(target, p.on)) throw new Error("同名文件已存在");
        const r = await exec("mv", [joinPath(p.root, p.path), target], { on: p.on });
        if (r.code !== 0) throw new Error(r.stderr.trim() || `mv 退出码 ${r.code}`);
        run(`musey-zh-files.files-renamed-${enc(p.path)}/${enc(to)}`);
      } else if (this.mode === "newFile" || this.mode === "newDir") {
        const target = joinPath(p.root, name);
        if (await this.exists(target, p.on)) throw new Error("同名文件已存在");
        const r = this.mode === "newFile"
          ? await exec("sh", ["-c", ': > "$1"', "create", target], { on: p.on })
          : await exec("mkdir", ["-p", target], { on: p.on });
        if (r.code !== 0) throw new Error(r.stderr.trim() || `退出码 ${r.code}`);
        run(this.mode === "newFile" ? `musey-zh-files.files-open-${enc(name)}` : "musey-zh-files.files-refresh");
      }
      closeOverlay(p.overlay);
    } catch (error) {
      this.busy = false;
      this.note = message(error);
      cx.notify();
    }
  }

  async exists(path, on) {
    const r = await exec("sh", ["-c", 'test -e "$1" || test -L "$1"', "exists", path], { on });
    return r.code === 0;
  }

  render(cx) {
    const t = theme();
    return this.mode === "menu" ? this.renderMenu(t, cx) : this.renderPrompt(t, cx);
  }

  renderMenu(t, cx) {
    const items = this.items();
    const p = props() ?? {};
    return v_flex().id("files-menu").w_full().p(5).bg(t.popover).text_size(12.8)
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.at = (this.at + 1) % items.length;
        else if (e.key === "up") this.at = (this.at + items.length - 1) % items.length;
        else if (e.key === "enter") this.choose(items[this.at]?.[0], cx);
        else if (e.key === "escape") closeOverlay(p.overlay);
        else return;
        cx.notify();
      })
      .children(items.map(([id, label], i) => h_flex().id(`fm-${id}`).h(31).px(8).gap(9).rounded(7).items_center()
        .text_color(id === "trash" ? t.ansi1 : t.foreground)
        .when(i === this.at, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover))
        .cursor_pointer()
        .on_click((_e, cx) => this.choose(id, cx))
        .child(div().flex_1().truncate().child(label))))
      .when(Boolean(this.note), (el) => el.child(div().px(8).pt(4).pb(6).text_size(11.5).text_color(t.ansi1).child(this.note)));
  }

  renderPrompt(t, cx) {
    const p = props() ?? {};
    const title = this.mode === "rename" ? `重命名 ${baseName(p.path)}` : this.mode === "newDir" ? "新建文件夹" : "新建文件";
    const button = (id, label, primary, onClick) => h_flex().id(id).h(28).px(11).items_center().rounded(7)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12).cursor_pointer()
      .hover((s) => s.opacity(0.86)).on_click(onClick).child(label);
    return v_flex().id("files-menu-prompt").w_full().p(14).bg(t.popover).text_color(t.foreground)
      .child(div().text_size(13).font_semibold().child(title))
      .child(Input.new(this.input).h(34).mt(10).px(9).rounded(8).border_1().border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
      .when(Boolean(this.note), (el) => el.child(div().pt(6).text_size(11.5).text_color(t.ansi1).child(this.note)))
      .child(h_flex().pt(12).gap(8).justify_end()
        .child(button("fm-cancel", "取消", false, () => closeOverlay(p.overlay)))
        .child(button("fm-ok", this.mode === "rename" ? "保存" : "创建", true, (_e, cx) => this.submit(cx))));
  }
}
