// Code Tagger: tag code in any file and copy the notes as one prompt for Claude.
// Nothing is sent anywhere; the only output is the clipboard. Your files are never edited.
const vscode = require("vscode"), os = require("os");
const C = require("./core");
const SCHEMES = ["file", "untitled", "vscode-remote", "vscode-vfs"], PREVIEW = "code-tagger-preview", BIG = 1e6, MOST = 200;
// Markdown files belong to the Markdown Tagger extension, which uses the same shortcuts.
const isCode = d => !!d && SCHEMES.includes(d.uri.scheme) && !["markdown", "mdx"].includes(d.languageId) && !/\.(md|markdown|mdx)$/i.test(d.uri.path);

let finish = async () => {};
function activate(ctx) {
  const store = ctx.globalState, changed = new vscode.EventEmitter(), previewChanged = new vscode.EventEmitter();
  const texts = new Map(), todos = new Map(), temp = new Map(); // text of files with tags, TODO comments, tags of unsaved files
  const cfg = k => vscode.workspace.getConfiguration("codeTagger").get(k), color = id => new vscode.ThemeColor(id);
  const setContext = (k, v) => vscode.commands.executeCommand("setContext", "codeTagger." + k, v);
  const deco = vscode.window.createTextEditorDecorationType({
    backgroundColor: color("codeTagger.highlight"), borderColor: color("codeTagger.border"), borderStyle: "solid", borderWidth: "0 0 1px 0",
    overviewRulerColor: color("codeTagger.border"), overviewRulerLane: vscode.OverviewRulerLane.Center, rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
  });
  const status = vscode.window.createStatusBarItem("codeTagger.status", vscode.StatusBarAlignment.Right, 90);
  status.name = "Code Tagger"; status.command = "codeTagger.copy";
  let lastUri = null;

  // ---- saved tags: one list per file. Tags of unsaved (untitled) files are kept with the window, as VS Code does with the files.
  const K = "file:";
  // VS Code echoes saved state back late, so a read right after a write can be old: the live copy is kept here.
  const cache = new Map(), dirty = new Set(), sent = new Map(); let timer = null, recheck = null, savedAt = 0;
  function get(u) {
    if (u.startsWith("untitled:")) return temp.get(u) || [];
    if (!cache.has(u)) cache.set(u, store.get(K + u) || []);
    return cache.get(u);
  }
  function put(u, tags) {
    if (u.startsWith("untitled:")) { if (tags.length) temp.set(u, tags); else temp.delete(u); saveTemp(); return; }
    cache.set(u, tags); dirty.add(u); if (!timer) timer = setTimeout(flush, 250);
  }
  const restored = new Map(Object.entries(ctx.workspaceState.get("untitled") || {})); let tempTimer = null;
  const writeTemp = () => { clearTimeout(tempTimer); tempTimer = null; return ctx.workspaceState.update("untitled", Object.fromEntries([...restored, ...temp])); };
  const saveTemp = () => { if (!tempTimer) tempTimer = setTimeout(writeTemp, 250); };
  const kept = u => { const s = cache.get(u); return s && s.length ? s : undefined; };
  const was = u => JSON.stringify(store.get(K + u)), stale = u => cache.has(u) && was(u) !== JSON.stringify(kept(u)) && sent.get(u).has(was(u));
  async function flush() {
    if (tempTimer) await writeTemp();
    clearTimeout(timer); timer = null; const list = [...new Set([...dirty, ...[...sent.keys()].filter(stale)])]; dirty.clear(); savedAt = Date.now();
    for (const u of list) { if (!sent.has(u)) sent.set(u, new Set([was(u)])); sent.get(u).add(JSON.stringify(kept(u))); }
    clearTimeout(recheck); if (sent.size) recheck = setTimeout(settle, 1000);
    await Promise.all(list.map(u => store.update(K + u, kept(u))));
  }
  // A late echo can also put an older version back, so look again a moment later and save once more if it did.
  // Only once, and only over something this window wrote or replaced itself: another window's newer tags are left alone.
  function settle() { recheck = null; for (const u of sent.keys()) if (!dirty.has(u) && stale(u)) store.update(K + u, kept(u)); sent.clear(); }
  finish = flush;

  const keyOf = d => d.uri.toString(), textOf = d => C.clean(d.getText()), newId = () => Math.random().toString(36).slice(2, 10);
  const openDoc = u => vscode.workspace.textDocuments.find(d => keyOf(d) === u);
  const live = u => get(u).filter(t => !t.gone), plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const saved = () => [...new Set([...store.keys().filter(k => k.startsWith(K)).map(k => k.slice(K.length)), ...cache.keys(), ...temp.keys()])];
  // files of this window: open ones and those inside its folders
  const mine = () => saved().filter(u => get(u).length && (openDoc(u) || vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(u)))).sort();
  function range(text, t) {
    const st = C.starts(text), p = o => { const l = C.lineAt(st, o); return new vscode.Position(l, o - st[l]); };
    return new vscode.Range(p(Math.min(t.a, text.length)), p(Math.min(t.b, text.length)));
  }
  const offset = (st, text, pos) => Math.min(text.length, (pos.line < st.length ? st[pos.line] : text.length) + pos.character);
  function nameOf(uri) {
    if (uri.scheme === "untitled") return uri.path.split("/").pop();
    if (vscode.workspace.getWorkspaceFolder(uri)) return vscode.workspace.asRelativePath(uri).replace(/\\/g, "/");
    const p = uri.fsPath, home = os.homedir(); // keep the user name out of the prompt
    return (p.toLowerCase().startsWith(home.toLowerCase()) ? "~" + p.slice(home.length) : p).replace(/\\/g, "/");
  }

  // ---- keeping up with edits
  // A file without tags may be one we know: an untitled file that was just saved under a name, or one VS Code brought back after a restart.
  // VS Code can open it empty and fill it a moment later, so this is also tried on edits.
  const moving = new Map();
  function moved(from) {
    const m = moving.get(from); moving.delete(from); if (!m || Date.now() - m.when > 10000 || get(m.to).length) return;
    const d = openDoc(m.to); if (!d) return; const text = textOf(d); texts.set(m.to, text); put(m.to, C.reanchor(text, m.tags)); temp.delete(from); saveTemp();
  }
  function adopt(d) {
    const u = keyOf(d); if (!(temp.size || restored.size) || get(u).length) return;
    const text = textOf(d); if (!text) return;
    if (d.uri.scheme === "untitled") {
      if (!restored.has(u)) return; const tags = C.reanchor(text, restored.get(u)); restored.delete(u); if (tags.some(t => !t.gone)) { texts.set(u, text); put(u, tags); } else saveTemp();
    } else { // Another file may just happen to hold the same text, so the tags only move once the untitled file closes, which it does right after a save.
      const from = [...temp.keys()].find(k => texts.get(k) === text); if (from) moving.set(from, { to: u, text, tags: C.settled(get(from)), when: Date.now() });
    }
  }
  function load(d) {
    if (!isCode(d)) return;
    const u = keyOf(d); adopt(d);
    if (get(u).length) { const text = textOf(d), tags = C.reanchor(text, get(u)); texts.set(u, text); put(u, d.isDirty ? tags : C.settled(tags)); }
    scan(d);
  }
  const timers = new Map(), first = new Map(); // first: edits that arrived while the file still counted as saved
  function changes(e, old, text) {
    const st = C.starts(old); return { old, text, undo: e.reason !== undefined, edits: e.contentChanges.map(c => ({ s: offset(st, old, c.range.start), e: offset(st, old, c.range.end), n: C.clean(c.text).length })).sort((x, y) => y.s - x.s) };
  }
  function edited(e) {
    const d = e.document; if (!isCode(d)) return;
    const u = keyOf(d); const tags = get(u); if (!tags.length && e.contentChanges.length) { adopt(d); if (get(u).length) { refresh(); return; } }
    if (!e.contentChanges.length) { // VS Code reports the first keystroke in a saved file before calling the file edited
      const f = first.get(u); first.delete(u);
      if (f && d.isDirty && f.text === texts.get(u)) { put(u, C.follow(f.tags, f, true)); refresh(); }
      return;
    }
    for (const [from, m] of moving) if (Date.now() - m.when > 10000) moving.delete(from); else if (m.to === u) {
      const text = textOf(d); if (text !== m.text) { m.tags = C.follow(m.tags, changes(e, m.text, text), true); m.text = text; } // the same text: this is the edit that filled the file
    } // format on save, while the tags are on their way
    first.delete(u);
    if (tags.length) {
      const old = texts.get(u), text = textOf(d); texts.set(u, text);
      if (old === undefined) put(u, C.reanchor(text, tags));
      else {
        const f = { tags, ...changes(e, old, text) }; if (!d.isDirty) first.set(u, f);
        put(u, C.follow(tags, f, d.isDirty));
      }
      refresh();
    } else texts.delete(u);
    clearTimeout(timers.get(u)); timers.set(u, setTimeout(() => { timers.delete(u); if (get(u).length && !d.isClosed) put(u, C.mark(textOf(d), get(u))); scan(d); refresh(); }, 350));
  }

  // ---- what VS Code and the code itself already point out
  const overlaps = (x, y) => x.a <= y.b && x.b >= y.a;
  function scan(d) { // TODO comments
    if (d.isClosed || !isCode(d)) return;
    const text = cfg("todos") ? d.getText() : ""; todos.set(keyOf(d), !text || text.length > BIG ? [] : C.todos(C.clean(text)).slice(0, MOST));
  }
  const openTodos = u => (todos.get(u) || []).filter(x => !live(u).some(t => t.b > t.a && overlaps(t, x)));
  const say = g => { const code = g.code && typeof g.code === "object" ? g.code.value : g.code, src = [g.source, code].filter(x => x || x === 0).join(" "); return g.message.trim() + (src ? ` (${src})` : ""); };
  const reported = uri => vscode.languages.getDiagnostics(uri).filter(g => g.severity <= vscode.DiagnosticSeverity.Warning).sort((x, y) => x.range.start.compareTo(y.range.start));
  const problems = u => !cfg("problems") ? [] : reported(vscode.Uri.parse(u)).map(g => ({ g, note: say(g) })).filter(x => !live(u).some(t => t.auto === x.note && nearLine(u, t, x.g))).slice(0, MOST);
  const nearLine = (u, t, g) => { const text = texts.get(u); return text === undefined || range(text, t).intersection(g.range) !== undefined; };

  // ---- functions and classes, from the language support VS Code has for the file
  async function symbols(uri) {
    try { return await Promise.race([vscode.commands.executeCommand("vscode.executeDocumentSymbolProvider", uri), new Promise(r => setTimeout(r, 2500))]) || []; } catch (e) { return []; }
  }
  // the symbols around these lines, outermost first. One-line symbols are left out.
  function chain(list, from, to) {
    const rangeOf = s => s.range || s.location.range, holds = s => { const r = rangeOf(s); return r.start.line <= from && r.end.line >= to && r.end.line > r.start.line; };
    if (list.length && !list[0].range) return list.filter(holds).sort((x, y) => rangeOf(y).end.line - rangeOf(y).start.line - (rangeOf(x).end.line - rangeOf(x).start.line)).map(s => ({ s, r: rangeOf(s) })); // older, flat list
    const out = []; for (let at = list, s; (s = at.find(holds)); at = s.children || []) out.push({ s, r: s.range }); return out;
  }

  // ---- drawing
  const current = () => { const e = vscode.window.activeTextEditor; return e && isCode(e.document) ? e.document : null; };
  // the panel keeps showing the last code file while focus is elsewhere
  const target = () => current() || (lastUri && vscode.window.visibleTextEditors.some(e => keyOf(e.document) === lastUri) ? openDoc(lastUri) : null);
  function hover(u, t) {
    const m = new vscode.MarkdownString(); m.isTrusted = { enabledCommands: ["codeTagger.edit", "codeTagger.delete"] };
    m.appendMarkdown(`**${C.KINDS[t.kind][0]}** `); m.appendText(t.note || C.KINDS[t.kind][1]);
    const a = encodeURIComponent(JSON.stringify([{ u, id: t.id }])); m.appendMarkdown(`\n\n[Edit](command:codeTagger.edit?${a}) | [Delete](command:codeTagger.delete?${a})`); return m;
  }
  let shown = null;
  function refresh() {
    for (const e of vscode.window.visibleTextEditors) if (isCode(e.document)) {
      const u = keyOf(e.document), tags = live(u), text = tags.length ? textOf(e.document) : "";
      e.setDecorations(deco, tags.map(t => {
        const r = range(text, t);
        return { range: r, hoverMessage: hover(u, t), renderOptions: r.isEmpty ? { after: { contentText: `  ${C.KINDS[t.kind][0]}: ${t.note}`.slice(0, 80), color: color("editorCodeLens.foreground"), fontStyle: "italic" } } : undefined };
      }));
    }
    const d = current(), t = target(); if (d) lastUri = keyOf(d);
    const files = mine().filter(u => live(u).length), n = files.reduce((a, u) => a + live(u).length, 0);
    setContext("active", !!d); setContext("hasFile", !!t); setContext("hasTags", n > 0);
    if (d || n) { status.text = `$(code) ${plural(n, "code tag")}`; status.tooltip = n ? `Copy ${plural(n, "note")} from ${plural(files.length, "file")} for Claude` : "No tags yet. Select code and choose Tag Code for Claude."; }
    if (d) status.show(); else status.hide();
    const o = store.get("overall"), m = o ? `Overall: ${o}` : undefined; if (view.message !== m) view.message = m;
    // A refresh makes VS Code drop every row for a moment, and a click in that moment is lost. So only refresh when a row really changed.
    const now = view.visible ? rows() : null; if (now === null || now !== shown) changed.fire();
    shown = now; previewChanged.fire(previewUri);
  }
  const rows = () => { const out = [], walk = n => { const i = tree.getTreeItem(n); out.push([i.id, i.label, i.description, i.tooltip, i.contextValue, i.iconPath && i.iconPath.id, i.command && i.command.arguments]); tree.getChildren(n).forEach(walk); }; tree.getChildren().forEach(walk); return JSON.stringify(out); };
  const redo = () => { flush(); refresh(); }; // after a command: save at once

  // ---- side panel
  const short = s => { const x = s.replace(/\s+/g, " ").trim(); return x.length > 70 ? x.slice(0, 69) + "…" : x; };
  const numbered = list => { const seen = new Map(); return list.map(x => { const n = (seen.get(x.key) || 0) + 1; seen.set(x.key, n); return { ...x, key: x.key + "|" + n }; }); }; // the same row keeps its id
  const tree = {
    onDidChangeTreeData: changed.event,
    getChildren(n) {
      if (!n) {
        const d = target(), cur = d && keyOf(d), out = mine().map(u => ({ type: "file", u })).sort((x, y) => (y.u === cur) - (x.u === cur));
        if (cur) { const at = out[0] && out[0].u === cur ? 1 : 0; out.splice(at, 0, ...(problems(cur).length ? [{ type: "problemGroup", u: cur }] : []), ...(openTodos(cur).length ? [{ type: "todoGroup", u: cur }] : [])); }
        return out;
      }
      if (n.type === "file") return [...get(n.u)].sort((x, y) => x.a - y.a).map(t => ({ type: t.gone ? "changed" : "tag", u: n.u, id: t.id, t }));
      if (n.type === "problemGroup") return numbered(problems(n.u).map(x => ({ type: "problem", u: n.u, note: x.note, bad: x.g.severity === vscode.DiagnosticSeverity.Error, at: [x.g.range.start.line, x.g.range.start.character, x.g.range.end.line, x.g.range.end.character], key: x.note })));
      if (n.type === "todoGroup") return numbered(openTodos(n.u).map(x => ({ type: "todo", u: n.u, x, key: x.words })));
      return [];
    },
    getTreeItem(n) {
      const S = vscode.TreeItemCollapsibleState, icon = (i, c) => new vscode.ThemeIcon(i, c && color(c)), show = arg => ({ command: "codeTagger.reveal", title: "Show", arguments: [arg] }); let i;
      if (n.type === "file") { i = new vscode.TreeItem(nameOf(vscode.Uri.parse(n.u)), S.Expanded); i.description = plural(live(n.u).length, "tag"); i.iconPath = icon("file-code"); i.id = n.u; }
      else if (n.type === "problemGroup") { i = new vscode.TreeItem("Problems in this file", S.Expanded); i.description = String(problems(n.u).length); i.iconPath = icon("warning"); i.id = "problems"; }
      else if (n.type === "todoGroup") { i = new vscode.TreeItem("TODOs in this file", S.Expanded); i.description = String(openTodos(n.u).length); i.iconPath = icon("checklist"); i.id = "todos"; }
      else if (n.type === "problem") { i = new vscode.TreeItem(short(n.note)); i.description = `line ${n.at[0] + 1}`; i.tooltip = n.note; i.iconPath = n.bad ? icon("error", "problemsErrorIcon.foreground") : icon("warning", "problemsWarningIcon.foreground"); i.command = show({ u: n.u, at: n.at }); i.id = `${n.u}#problem|${n.key}`; }
      else if (n.type === "todo") { i = new vscode.TreeItem(short(n.x.words)); i.description = `line ${n.x.line + 1}`; i.tooltip = n.x.words; i.iconPath = icon("circle-large-outline", "editorInfo.foreground"); i.command = show({ u: n.u, at: [n.x.line, 0, n.x.line, 0] }); i.id = `${n.u}#todo|${n.key}`; }
      else {
        const text = texts.get(n.u), [p, q] = text !== undefined ? C.span(startsOf(text), n.t) : [];
        i = new vscode.TreeItem(`${C.KINDS[n.t.kind][0]}: ${short(n.t.note || n.t.quote) || "blank line"}`); i.id = `${n.u}#${n.id}`;
        i.description = n.t.gone ? "code changed, won't be copied" : p === undefined ? "" : p === q ? `line ${p + 1}` : `lines ${p + 1}-${q + 1}`;
        i.iconPath = n.t.gone ? icon("check", "disabledForeground") : icon("tag", "codeTagger.border"); i.tooltip = `${n.t.quote}\n\n${n.t.note || C.KINDS[n.t.kind][1]}`; if (!n.t.gone) i.command = show({ u: n.u, id: n.id });
      }
      i.contextValue = n.type; return i;
    }
  };
  let last = { text: null }; const startsOf = text => (last.text === text ? last : last = { text, st: C.starts(text) }).st;
  const view = vscode.window.createTreeView("codeTagger.tags", { treeDataProvider: tree, showCollapseAll: false });

  // ---- writing a note
  let box = null, making = 0;
  async function askKind(now) {
    const items = Object.entries(C.KINDS).map(([k, v]) => ({ label: v[0], description: v[1] || C.NEEDS_NOTE[k], k })); if (now) items.sort((x, y) => (y.k === now) - (x.k === now));
    const p = await vscode.window.showQuickPick(items, { title: "What should Claude do?", placeHolder: "Pick one, then add a note", ignoreFocusOut: true }); return p && p.k;
  }
  // A half-written note is kept when the box closes for any reason (Escape, reload, crash), and offered again next time, selected so typing replaces it.
  // Each has its own place: "new" for new tags, otherwise the id of the tag being edited.
  let drafts = store.get("drafts") || {};
  function keepDraft(key, v) { const { [key]: old, ...rest } = drafts; if (old === v) return; drafts = v ? { ...rest, [key]: v } : rest; return store.update("drafts", drafts); }
  function askNote(kind, value, key) {
    return new Promise(done => {
      const b = box = vscode.window.createInputBox(), needs = C.NEEDS_NOTE[kind]; let ok = false, wait = null;
      const keep = v => keepDraft(key, v && v.trim() && v !== value ? v : undefined);
      b.title = C.KINDS[kind][0]; b.ignoreFocusOut = true; b.prompt = needs || `Note for Claude (optional). Left empty: "${C.KINDS[kind][1]}"`; b.value = drafts[key] || value;
      if (b.value !== value) b.valueSelection = [0, b.value.length];
      b.onDidChangeValue(v => { b.validationMessage = undefined; clearTimeout(wait); wait = setTimeout(() => keep(v), 200); });
      b.onDidAccept(() => { if (needs && !b.value.trim()) { b.validationMessage = needs; return; } ok = true; b.hide(); });
      b.onDidHide(async () => { clearTimeout(wait); const v = b.value; b.dispose(); if (box === b) box = null; await keep(v); done(ok ? v.trim() : undefined); }); // the draft goes once the tag is saved
      b.show();
    });
  }

  // ---- commands
  const editor = () => { const e = vscode.window.activeTextEditor; if (e && isCode(e.document)) return e; vscode.window.showInformationMessage("Open a code file first. For Markdown files, use Markdown Tagger."); };
  function pick(text, a, b) { // trims spaces; nothing left means a note on a blank line
    const from = a; while (a < b && /\s/.test(text[a])) a++; while (b > a && /\s/.test(text[b - 1])) b--;
    const st = C.starts(text), at = st[C.lineAt(st, from)]; if (a >= b) return { id: newId(), a: at, b: at, quote: "", ...C.around(text, at) };
    return { id: newId(), a, b, quote: text.slice(a, b), ...C.identity(text, { a, b, quote: text.slice(a, b) }) };
  }
  const pickRange = (text, r) => { const st = C.starts(text); return pick(text, offset(st, text, r.start), offset(st, text, r.end)); };
  // The right-click menu passes the file's address here; tests pass {kind, note} to skip the boxes.
  function tag(arg) {
    const e = editor(); if (!e) return; const d = e.document, text = textOf(d);
    return addTags(d, text, e.selections.map(s => pickRange(text, s.isEmpty ? d.lineAt(s.active.line).range : s)), arg);
  }
  async function tagFunction(arg) {
    const e = editor(); if (!e) return; const d = e.document, l = e.selection, V = vscode.SymbolKind, version = d.version;
    const around = chain(await symbols(d.uri), l.start.line, l.end.line).reverse(), kinds = [V.Function, V.Method, V.Constructor, V.Class, V.Interface, V.Enum, V.Struct];
    const hit = around.find(x => kinds.includes(x.s.kind)) || around[0];
    if (!hit || d.version !== version) return vscode.window.showInformationMessage("VS Code can't tell which function this is. Select the code and choose Tag Code for Claude instead.");
    const text = textOf(d); return addTags(d, text, [pickRange(text, new vscode.Range(hit.r.start.line, 0, hit.r.end.line, d.lineAt(hit.r.end.line).text.length))], arg);
  }
  async function addTags(d, text, picks, arg) {
    const u = keyOf(d), preset = arg && arg.kind && C.KINDS[arg.kind]; let kind, note; making++;
    try { kind = preset ? arg.kind : await askKind(); if (!kind) return; note = preset ? arg.note || "" : await askNote(kind, "", "new"); } finally { making--; }
    if (note === undefined || C.NEEDS_NOTE[kind] && !note.trim()) return;
    // the file may have changed while the boxes were open
    if (d.isClosed && d.uri.scheme !== "untitled") try { d = await vscode.workspace.openTextDocument(d.uri); } catch (e) {} // its tab was replaced by another file
    const now = textOf(d), fresh = (now === text ? picks : C.reanchor(now, picks)).filter(t => !t.gone).map(t => ({ ...t, kind, note: note.trim(), ...(arg && arg.auto ? { auto: arg.auto } : {}) }));
    if (d.isClosed || !fresh.length) return vscode.window.showWarningMessage("That code changed while you were writing the note. Select it again: your note is kept.");
    texts.set(u, now); put(u, [...get(u), ...fresh]); redo(); if (!preset) await keepDraft("new");
  }
  async function edit(n) {
    if (!n) return; const t = get(n.u).find(x => x.id === n.id); if (!t) return;
    const kind = await askKind(t.kind); if (!kind) return; const note = await askNote(kind, t.note, t.id);
    if (!get(n.u).some(x => x.id === n.id)) { // deleted meanwhile: offer the text for the next new tag instead
      const text = drafts[t.id]; if (!text) return; await keepDraft("new", [drafts.new, text].filter(Boolean).join("; ")); await keepDraft(t.id);
      vscode.window.showWarningMessage("That tag was deleted while you were editing it. Your note is kept, and offered for the next tag you add."); return;
    }
    if (note === undefined) return;
    put(n.u, get(n.u).map(x => x.id === n.id ? { ...x, kind, note } : x)); redo(); await keepDraft(t.id);
  }
  // removing never asks first; it offers Undo instead. list: [[file, tag ids]]
  function remove(list, msg) {
    const out = list.map(([u, ids]) => [u, get(u).filter(t => ids.includes(t.id))]).filter(([, tags]) => tags.length); if (!out.length) return;
    for (const [u, tags] of out) put(u, get(u).filter(t => !tags.includes(t))); redo();
    vscode.window.showInformationMessage(msg, "Undo").then(a => { if (a === "Undo") restore(out); }); return out;
  }
  function restore(out) {
    for (const [u, tags] of out) { const d = openDoc(u), have = get(u); if (d) texts.set(u, textOf(d)); put(u, [...have, ...(d ? C.reanchor(textOf(d), tags) : tags).filter(t => !have.some(x => x.id === t.id))]); } redo();
  }
  function tagProblem(n) {
    const d = n && openDoc(n.u); if (!d) return; const [l1, c1, l2, c2] = n.at, text = textOf(d); let r = d.validateRange(new vscode.Range(l1, c1, l2, c2));
    if (!d.getText(r).trim()) r = d.lineAt(r.start.line).range;
    return addTags(d, text, [pickRange(text, r)], { kind: "fix", note: n.note, auto: n.note });
  }
  function tagTodo(n) {
    const d = n && openDoc(n.u); if (!d) return; scan(d);
    const x = (todos.get(n.u) || []).filter(x => x.words === n.x.words).sort((p, q) => Math.abs(p.a - n.x.a) - Math.abs(q.a - n.x.a))[0]; if (!x) { refresh(); return; }
    const text = textOf(d); return addTags(d, text, [pick(text, x.a, x.b)], { kind: "change", note: "Do what this comment says, then remove the comment." });
  }
  async function build(uris) {
    const docs = [], missing = []; let n = 0; const copied = [];
    for (const u of uris) {
      let d; try { d = openDoc(u) || await vscode.workspace.openTextDocument(vscode.Uri.parse(u)); } catch (e) { missing.push(nameOf(vscode.Uri.parse(u))); continue; }
      const list = live(u).length ? await symbols(d.uri) : [], text = textOf(d), tags = C.reanchor(text, get(u)).filter(t => !t.gone), info = {}, found = cfg("problems") ? reported(d.uri) : []; if (!tags.length) continue;
      const st = C.starts(text);
      for (const t of tags) {
        const [i, j] = C.span(st, t), c = chain(list, i, j), inner = c[c.length - 1];
        info[t.id] = { path: c.slice(-3).map(x => short(x.s.name)).join(" > "), ...(inner ? { from: inner.r.start.line, to: inner.r.end.line } : {}), problems: [...new Set(found.filter(g => g.range.start.line <= j && g.range.end.line >= i).map(say))].slice(0, 5) };
      }
      docs.push({ name: nameOf(d.uri), lang: d.languageId, text, tags, info }); n += tags.length; copied.push([u, tags.map(t => t.id)]);
    }
    return { missing, n, copied, text: C.prompt(docs, { overall: store.get("overall"), file: cfg("fileText") }) };
  }
  async function copy(uris) {
    const r = await build(uris);
    if (r.missing.length) vscode.window.showWarningMessage(`Skipped, file not found: ${r.missing.join(", ")}`);
    if (!r.text) return vscode.window.showInformationMessage("Nothing to copy yet. Select some code and choose Tag Code for Claude.");
    await vscode.env.clipboard.writeText(r.text);
    vscode.window.showInformationMessage(`Copied ${plural(r.n, "note")} from ${plural(r.copied.length, "file")}. Paste into Claude.`, "Clear These Tags").then(a => { if (a) remove(r.copied, "Copied tags cleared."); });
  }
  const previewUri = vscode.Uri.parse(PREVIEW + ":Code notes for Claude.txt");
  const cmds = {
    tag, tagFunction, edit, tagProblem, tagTodo,
    delete: n => n && remove([[n.u, [n.id]]], "Tag deleted."),
    clear: () => { const d = target(); if (d) return remove([[keyOf(d), get(keyOf(d)).map(t => t.id)]], "All tags in this file cleared."); },
    clearAll: () => remove(mine().map(u => [u, get(u).map(t => t.id)]), "All tags cleared."),
    copy: () => copy(mine()),
    copyFile: () => { const d = target(); return copy(d ? [keyOf(d)] : []); },
    preview: async () => { previewChanged.fire(previewUri); await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(previewUri), { viewColumn: vscode.ViewColumn.Beside, preview: true, preserveFocus: true }); },
    overall: async () => {
      const v = await vscode.window.showInputBox({ title: "Overall instruction", value: store.get("overall") || "", prompt: "Added to the top of every copy. Leave empty for none.", placeHolder: "Don't add new packages", ignoreFocusOut: true });
      if (v !== undefined) { await store.update("overall", v.trim() || undefined); refresh(); }
    },
    reveal: async n => {
      let d; try { d = await vscode.workspace.openTextDocument(vscode.Uri.parse(n.u)); } catch (e) { return vscode.window.showWarningMessage(`File not found: ${nameOf(vscode.Uri.parse(n.u))}`); }
      const t = n.id && get(n.u).find(x => x.id === n.id); if (n.id && (!t || t.gone)) return;
      const r = t ? range(textOf(d), t) : d.validateRange(new vscode.Range(...n.at)), seen = vscode.window.visibleTextEditors.find(x => keyOf(x.document) === n.u);
      const e = await vscode.window.showTextDocument(d, seen && seen.viewColumn ? { viewColumn: seen.viewColumn } : {}); e.selection = new vscode.Selection(r.start, r.end); e.revealRange(r, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    }
  };
  for (const [k, f] of Object.entries(cmds)) ctx.subscriptions.push(vscode.commands.registerCommand("codeTagger." + k, f));

  const relocate = (from, to) => { for (const u of saved()) if (u === from || u.startsWith(from + "/")) { const s = get(u); put(u, []); put(to + u.slice(from.length), s); } };
  let soon = null;
  ctx.subscriptions.push(deco, status, view, changed, previewChanged,
    vscode.workspace.registerTextDocumentContentProvider(PREVIEW, { onDidChange: previewChanged.event, provideTextDocumentContent: async () => (await build(mine())).text || "Nothing tagged yet." }),
    vscode.languages.registerCodeActionsProvider(SCHEMES.map(scheme => ({ scheme })), {
      provideCodeActions(d, r, c) {
        if (!isCode(d)) return [];
        return c.diagnostics.filter(g => g.severity <= vscode.DiagnosticSeverity.Warning).map(g => {
          const a = new vscode.CodeAction(`Tag for Claude: ${short(g.message)}`, vscode.CodeActionKind.QuickFix), p = g.range; a.diagnostics = [g];
          a.command = { command: "codeTagger.tagProblem", title: a.title, arguments: [{ u: keyOf(d), note: say(g), at: [p.start.line, p.start.character, p.end.line, p.end.character] }] }; return a;
        });
      }
    }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }),
    vscode.languages.onDidChangeDiagnostics(e => { const d = target(); if (d && e.uris.some(x => x.toString() === keyOf(d))) { clearTimeout(soon); soon = setTimeout(refresh, 300); } }),
    vscode.workspace.onDidOpenTextDocument(d => { if (isCode(d)) { load(d); refresh(); } }),
    vscode.workspace.onDidCloseTextDocument(d => { const u = keyOf(d); todos.delete(u); first.delete(u); if (moving.has(u)) { moved(u); refresh(); } setTimeout(() => { if (!openDoc(u)) { texts.delete(u); if (temp.delete(u)) saveTemp(); refresh(); } }, 2000); }),
    vscode.workspace.onDidSaveTextDocument(d => { if (isCode(d) && get(keyOf(d)).length) put(keyOf(d), C.settled(get(keyOf(d)))); }),
    vscode.workspace.onDidChangeTextDocument(edited),
    vscode.workspace.onDidRenameFiles(e => { for (const f of e.files) relocate(f.oldUri.toString(), f.newUri.toString()); vscode.workspace.textDocuments.forEach(load); redo(); }),
    vscode.window.onDidChangeActiveTextEditor(refresh), vscode.window.onDidChangeVisibleTextEditors(refresh), view.onDidChangeVisibility(refresh),
    vscode.window.onDidChangeWindowState(w => { // another window may have changed tags: read them again
      if (!w.focused || dirty.size || sent.size || making || Date.now() - savedAt < 2000) return; cache.clear(); if (!box) drafts = store.get("drafts") || {}; vscode.workspace.textDocuments.forEach(load); refresh();
    }),
    vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration("codeTagger")) { vscode.workspace.textDocuments.forEach(scan); refresh(); } }));
  vscode.workspace.textDocuments.forEach(load); refresh();
  return { get, tree, view, refresh, build, mine, restore, remove, problems, openTodos, askNote, box: () => box, drafts: () => drafts, writeTemp, untitled: () => ctx.workspaceState.get("untitled"), stored: async u => { await flush(); return store.get(K + u); } }; // for the tests
}
module.exports = { activate, deactivate: () => finish() };
