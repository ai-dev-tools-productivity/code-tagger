const vscode = require("vscode"), fs = require("fs"), path = require("path"), assert = require("assert");
const wait = ms => new Promise(r => setTimeout(r, ms)), cmd = (c, ...a) => vscode.commands.executeCommand("codeTagger." + c, ...a);
const out = s => fs.appendFileSync(process.env.CDT_OUT || path.join(require("os").tmpdir(), "cdt-out.txt"), s + "\n");
const limit = (p, name, ms = 40000) => Promise.race([p, wait(ms).then(() => { throw new Error("stalled: " + name); })]);
exports.run = async () => { try { await main(); } catch (e) { out(String(e.stack || e)); out("finished: 1 failed"); throw e; } };
async function main() {
  out("suite loaded");
  const ws = vscode.workspace.workspaceFolders[0].uri.fsPath, api = await limit(vscode.extensions.getExtension("ai-dev-tools-productivity.code-tagger").activate(), "activate");
  const until = async (f, what) => { for (let i = 0; i < 150; i++) { if (await f()) return; await wait(100); } throw new Error("timed out: " + (what || f)); };
  const make = async (n, t) => { const p = path.join(ws, n); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); const d = await vscode.workspace.openTextDocument(p), e = await vscode.window.showTextDocument(d); await until(() => vscode.window.activeTextEditor === e); await wait(150); return { d, e, u: d.uri.toString() }; };
  const pick = (e, s) => { const i = e.document.getText().indexOf(s); assert(i >= 0, s); e.selection = new vscode.Selection(e.document.positionAt(i), e.document.positionAt(i + s.length)); };
  const disk = async (d, t) => { for (let i = 0; ; i++) try { return fs.writeFileSync(d.uri.fsPath, t); } catch (e) { if (i > 20) throw e; await wait(100); } };
  const group = type => api.tree.getChildren().find(x => x.type === type), kids = type => { const g = group(type); return g ? api.tree.getChildren(g) : []; }, item = n => api.tree.getTreeItem(n), clip = () => vscode.env.clipboard.readText(), conf = () => vscode.workspace.getConfiguration("codeTagger");
  const TS = "class Cart {\r\n  items: number[] = [];\r\n\r\n  total() {\r\n    let sum = 0;\r\n    for (const i of this.items) sum += i;\r\n    return sum;\r\n  }\r\n}\r\n\r\nconst twice = (n: number) => {\r\n  return n * 2;\r\n};\r\n";
  let bad = 0; const T = {
    async "tag a selection and copy it, with the function it is in (CRLF file)"() {
      const { e, d, u } = await make("src/cart.ts", TS); await until(async () => ((await vscode.commands.executeCommand("vscode.executeDocumentSymbolProvider", d.uri)) || []).length > 1, "symbols");
      pick(e, "return sum;"); await cmd("tag", { kind: "change", note: "Round it" }); await cmd("copy"); const c = await clip();
      for (const x of ["`src/cart.ts`", "(line 7, in `Cart > total`)", "```typescript", "Note: Round it", "Lines 4-8:"]) assert(c.includes(x), x + "\n" + c); assert(!c.includes("twice"), "only the function");
      assert.strictEqual(d.isDirty, false); assert.strictEqual(fs.readFileSync(d.uri.fsPath, "utf8"), TS); assert.strictEqual(api.get(u).length, 1);
    },
    async "tag the whole function"() {
      const { e, u } = await make("src/fn.ts", TS); await until(async () => ((await vscode.commands.executeCommand("vscode.executeDocumentSymbolProvider", e.document.uri)) || []).length > 1, "symbols");
      e.selection = new vscode.Selection(5, 10, 5, 10); await cmd("tagFunction", { kind: "test" }); let q = api.get(u)[0].quote; assert(q.startsWith("total() {") && q.endsWith("}") && q.includes("return sum"), q);
      e.selection = new vscode.Selection(11, 4, 11, 4); await cmd("tagFunction", { kind: "refactor" }); q = api.get(u)[1].quote; assert(q.startsWith("const twice") && q.endsWith("};"), q);
    },
    async "errors from VS Code are listed, tagged once, and go into the prompt"() {
      const { d, e, u } = await make("src/bad.ts", "export function f() {\n  const n: number = 'x';\n  return n;\n}\n"); await until(() => kids("problemGroup").length === 1, "problem listed");
      const p = kids("problemGroup")[0]; assert.strictEqual(item(p).description, "line 2"); assert(/\(ts 2322\)$/.test(p.note), p.note);
      const acts = await vscode.commands.executeCommand("vscode.executeCodeActionProvider", d.uri, new vscode.Range(1, 8, 1, 9)); assert(acts.some(a => a.title.startsWith("Tag for Claude:")), JSON.stringify(acts.map(a => a.title)));
      pick(e, "const n: number = 'x';"); await cmd("tag", { kind: "ask", note: "Right type?" }); assert((await api.build([u])).text.includes("VS Code reports: Type 'string'"));
      await cmd("tagProblem", p); assert.strictEqual(kids("problemGroup").length, 0); const t = (await api.build([u])).text; assert(t.includes("Note: " + p.note)); assert.strictEqual(api.get(u).length, 2);
      await cmd("delete", { u, id: api.get(u)[1].id }); assert.strictEqual(kids("problemGroup").length, 1, "back in the list");
    },
    async "TODO comments are listed and tagged"() {
      const { u } = await make("tool.py", "import os\n\ndef run():\n    # TODO: check the path\n    pass\n\n# TODO: check the path\n"); await until(() => kids("todoGroup").length === 2);
      assert.strictEqual(item(kids("todoGroup")[1]).description, "line 7"); await cmd("tagTodo", kids("todoGroup")[1]); assert.strictEqual(kids("todoGroup").length, 1); assert.strictEqual(item(kids("todoGroup")[0]).description, "line 4"); assert((await api.build([u])).text.includes("(line 7"));
      await conf().update("todos", false, true); await until(() => !group("todoGroup")); await conf().update("todos", undefined, true); await until(() => group("todoGroup"));
    },
    async "Markdown files are left to Markdown Tagger"() { const { d, e } = await make("x.md", "# A\n\nhello <!-- TODO: x -->\n"); pick(e, "hello"); await cmd("tag", { kind: "fix" }); assert.strictEqual(api.get(d.uri.toString()).length, 0); assert(!api.tree.getChildren().some(x => x.u === d.uri.toString())); },
    async "tags follow typing, the first keystroke, undo, and are saved"() {
      const { e, d, u } = await make("c.js", "one();\r\n\r\nlet total = add(a, b);\r\n"); pick(e, "add(a, b)"); await cmd("tag", { kind: "fix" }); assert.strictEqual(d.isDirty, false);
      await e.edit(b => b.insert(new vscode.Position(2, 17), "x")); await wait(100); let t = api.get(u)[0]; assert(!t.gone, "first keystroke"); assert.strictEqual(t.quote, "add(ax, b)");
      await e.edit(b => b.insert(new vscode.Position(0, 0), "zero();\n")); await e.edit(b => b.delete(d.lineAt(3).range)); assert(api.get(u)[0].gone); await vscode.commands.executeCommand("undo"); await wait(100); t = api.get(u)[0]; assert(!t.gone, "undo"); assert.strictEqual(d.getText().replace(/\r/g, "").slice(t.a, t.b), t.quote);
      for (let i = 0; i < 40; i++) await e.edit(b => b.insert(new vscode.Position(0, 0), "x")); t = api.get(u)[0]; assert.strictEqual(d.getText().replace(/\r/g, "").slice(t.a, t.b), "add(ax, b)");
      await until(async () => { const s = await api.stored(u); return s && s[0].a === t.a; }, "saved"); await d.save();
    },
    async "Format Document keeps the tag"() {
      const { e, d, u } = await make("f.js", "function a(){\nif(x){\nfoo(x,1)\nbar( x )\n}\n}\n"); pick(e, "foo(x,1)\nbar( x )"); await cmd("tag", { kind: "fix" });
      await until(async () => { await vscode.commands.executeCommand("editor.action.formatDocument"); return d.getText().includes("foo(x, 1)"); }, "formatted"); await wait(100); const t = api.get(u)[0]; assert(!t.gone); assert.strictEqual(d.getText().replace(/\r/g, "").slice(t.a, t.b).replace(/\s/g, ""), "foo(x,1)bar(x)"); await d.save();
    },
    async "Revert File and closing without saving keep the tag"() {
      for (const how of ["workbench.action.files.revert", "workbench.action.revertAndCloseActiveEditor"]) {
        const { e, d, u } = await make(how.length + ".js", "x = 1;\ny = add(a, b);\n"); pick(e, "add(a, b)"); await cmd("tag", { kind: "fix" }); await e.edit(b => b.insert(new vscode.Position(1, 9), "qq")); await wait(500); assert.strictEqual(api.get(u)[0].quote, "add(aqq, b)");
        await vscode.commands.executeCommand(how); await wait(300); const now = await vscode.workspace.openTextDocument(d.uri); await vscode.window.showTextDocument(now); await wait(300); const t = api.get(u)[0]; assert(!t.gone, how); assert.strictEqual(t.quote, "add(a, b)");
      }
    },
    async "code changed on disk is ticked off, the rest stays"() {
      const { e, d, u } = await make("e.js", "a = bad();\n\nkeep = good();\n"); pick(e, "a = bad();"); await cmd("tag", { kind: "fix" }); pick(e, "keep = good();"); await cmd("tag", { kind: "ask", note: "Why?" });
      await disk(d, "// new\na = better();\n\nkeep = good();\n"); await until(() => d.getText().includes("better")); await wait(100); const t = api.get(u); assert.deepStrictEqual(t.map(x => !!x.gone), [true, false]); assert.strictEqual(d.getText().slice(t[1].a, t[1].b), "keep = good();"); const p = (await api.build([u])).text; assert(!p.includes("**Fix**") && p.includes("Why?"));
    },
    async "a half-written note survives Escape and is offered again"() {
      const ask = () => { const p = api.askNote("change", "", "new"); return { p, b: api.box() }; };
      let { p, b } = ask(); assert.strictEqual(b.value, ""); await wait(200); b.value = "half a thou"; await vscode.commands.executeCommand("workbench.action.closeQuickOpen"); await wait(300); if (api.box()) b.hide(); assert.strictEqual(await limit(p, "closed", 5000), undefined); assert.deepStrictEqual(api.drafts(), { new: "half a thou" });
      ({ p, b } = ask()); assert.strictEqual(b.value, "half a thou"); b.hide(); await p; assert.strictEqual(api.drafts().new, "half a thou", "still there");
      const q = api.askNote("change", "old note", "some-tag"); assert.strictEqual(api.box().value, "old note", "another tag's note is not mixed up"); api.box().value = "rewrite"; api.box().hide(); await q; assert.deepStrictEqual(api.drafts(), { new: "half a thou", "some-tag": "rewrite" }, "each box keeps its own");
      const { e, u } = await make("n.js", "one();\ntwo();\n"); pick(e, "one();"); await cmd("tag", { kind: "fix", note: "n" }); assert.strictEqual(api.drafts()["some-tag"], "rewrite"); const id = api.get(u)[0].id;
      const ed = cmd("edit", { u, id }); await wait(500); await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem"); await until(() => api.box(), "note box"); api.box().value = "longer"; await cmd("delete", { u, id }); api.box().hide(); await limit(ed, "edit", 5000); assert.strictEqual(api.drafts().new, "half a thou; longer", "tag deleted meanwhile");
    },
    async "files together, clear and undo, rename keeps tags"() {
      await cmd("copy"); const c = await clip(), files = api.mine().length; assert(files > 4 && c.includes("## src/cart.ts") && c.includes("## tool.py"), c.slice(0, 400));
      const r = await api.build(api.mine()), n = r.n, gone = api.remove(r.copied, "x"); assert.strictEqual((await api.build(api.mine())).n, 0); api.restore(gone); api.restore(gone); assert.strictEqual((await api.build(api.mine())).n, n, "undo, only once");
      const w = new vscode.WorkspaceEdit(); w.renameFile(vscode.Uri.file(path.join(ws, "src")), vscode.Uri.file(path.join(ws, "lib"))); await vscode.workspace.applyEdit(w); await wait(700); assert.strictEqual(api.get(vscode.Uri.file(path.join(ws, "lib/cart.ts")).toString()).length, 1); assert(!api.mine().some(x => x.includes("/src/")));
      fs.unlinkSync(path.join(ws, "e.js")); await cmd("copy"); assert((await clip()).includes("lib/cart.ts"), "a deleted file does not stop the rest");
    },
    async "rows are unique and refresh only when changed; clicking a row jumps"() {
      await vscode.commands.executeCommand("workbench.view.extension.codeTagger"); await until(() => api.view.visible); const { u } = await make("v.py", "# TODO: a\n# TODO: a\nx = 1\n"); await until(() => kids("todoGroup").length === 2); await wait(800);
      const ids = api.tree.getChildren().flatMap(g => [item(g).id, ...api.tree.getChildren(g).map(k => item(k).id)]); assert(ids.every(Boolean)); assert.strictEqual(new Set(ids).size, ids.length); let fired = 0; const l = api.tree.onDidChangeTreeData(() => fired++); api.refresh(); api.refresh(); assert.strictEqual(fired, 0); l.dispose();
      const c = item(kids("todoGroup")[1]).command; await vscode.commands.executeCommand(c.command, ...c.arguments); assert.strictEqual(vscode.window.activeTextEditor.selection.active.line, 1); assert.strictEqual(u, vscode.window.activeTextEditor.document.uri.toString());
    },
    async "unsaved file, blank line, preview"() {
      const d = await vscode.workspace.openTextDocument({ language: "javascript", content: "a();\n\nb();\n" }), e = await vscode.window.showTextDocument(d); await wait(150); e.selection = new vscode.Selection(1, 0, 1, 0); await cmd("tag", { kind: "add", note: "log it" }); const u = d.uri.toString(); assert((await api.build([u])).text.includes("(blank line)"));
      await cmd("preview"); const pre = () => vscode.workspace.textDocuments.find(x => x.uri.scheme === "code-tagger-preview"); await until(() => pre() && pre().getText().includes("log it")); await cmd("delete", { u, id: api.get(u)[0].id }); await until(() => !pre().getText().includes("log it"), "preview follows");
      await cmd("tag", { kind: "add", note: "again" }); await vscode.window.showTextDocument(d); await cmd("tag", { kind: "fix", note: "keep me" }); await api.writeTemp(); assert(api.untitled()[u].length, "kept for a restart"); const n = api.get(u).length, to = vscode.Uri.file(path.join(ws, "named.js"));
      fs.writeFileSync(to.fsPath, ""); const f = await vscode.workspace.openTextDocument(to), w = new vscode.WorkspaceEdit(); await wait(200); w.insert(to, new vscode.Position(0, 0), d.getText()); await vscode.workspace.applyEdit(w); await wait(300);
      assert.strictEqual(api.get(u).length, n, "a file with the same text does not take the tags"); assert.strictEqual(api.get(to.toString()).length, 0); const x = new vscode.WorkspaceEdit(); x.insert(to, new vscode.Position(0, 1), " "); await vscode.workspace.applyEdit(x); await f.save(); // like format on save
      await vscode.window.showTextDocument(d); await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor"); await until(() => api.get(to.toString()).filter(t => !t.gone).length === n, "tags follow into the named file once the untitled one closes"); const now = f.getText().replace(/\r/g, ""); for (const t of api.get(to.toString())) assert.strictEqual(now.slice(t.a, t.b), t.quote);

    }
  };
  for (const [n, f] of Object.entries(T)) try { const t0 = Date.now(); await limit(f(), n); out(`ok   ${n} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); } catch (x) { bad++; out("FAIL " + n + "\n" + x.stack); }
  out(`finished: ${bad} failed`);
}
