const assert = require("assert"), C = require("../core");
let bad = 0; const T = (n, f) => { try { f(); console.log("ok   " + n); } catch (e) { bad++; console.log("FAIL " + n + "\n" + e.stack); } };
const tag = (text, q, x = {}, from = 0) => { const a = text.indexOf(q, from), b = a + q.length; assert(a >= 0, q); return { id: "t" + a, a, b, quote: q, kind: "fix", note: "", ...C.identity(text, { a, b, quote: q }), ...x }; };
const edit = (old, s, e, n, undo) => ({ old, text: old.slice(0, s) + n + old.slice(e), edits: [{ s, e, n: n.length }], undo });

T("TODO comments in many languages, and no false ones", () => {
  const f = s => C.todos(s).map(x => x.words);
  for (const [l, w] of [["x = 1  # TODO: tidy", "TODO: tidy"], ["  // FIXME later", "FIXME later"], ["/* HACK: old IE */", "HACK: old IE"], ["{/* TODO: icon */}", "TODO: icon"], ["<!-- TODO add nav -->", "TODO add nav"], ["-- TODO(sam): index", "TODO(sam): index"], [" * @TODO write docs", "TODO write docs"], ["TODO: buy milk", "TODO: buy milk"], ["// BUG", "BUG"]]) assert.deepStrictEqual(f(l), [w], l);
  for (const l of ['s = "TODO"', "const TODO = 1", "TODO = 1", "TODO_LIST.push(x)", "todo.add()", "// see TODO.txt list", 'u = "http://TODO"', "class TODO {", "// TODO_LIST"]) assert.deepStrictEqual(f(l), [], l);
  const t = "a\n\n  // TODO: b\n", x = C.todos(t)[0]; assert.strictEqual(t.slice(x.a, x.b), "TODO: b"); assert.strictEqual(x.line, 2);
});
T("a repeated short line stays with its own neighbours", () => {
  const old = "function a() {\n  return null;\n}\nfunction b() {\n  return null;\n}\n", t = tag(old, "return null;", {}, 30);
  const now = "import x from 'x';\n\n" + old, r = C.reanchor(now, [t])[0]; assert(!r.gone); assert(now.slice(0, r.a).includes("function b"));
  const fixed = old.replace("function b() {\n  return null;\n}", "function b() {\n  return 5;\n}"); assert(C.reanchor(fixed, [t])[0].gone, "does not jump to the other one");
});
T("reformatting in the editor keeps the tag, a change on disk ticks it off", () => {
  const old = "if(a){\nfoo(a,b)\nbar(c)\n}\n", t = tag(old, "foo(a,b)\nbar(c)"), n = "if (a) {\n  foo(a, b)\n  bar(c)\n}\n", e = edit(old, 0, old.length, n);
  const r = C.follow([t], e, true)[0]; assert(!r.gone); assert.strictEqual(n.slice(r.a, r.b), "foo(a, b)\n  bar(c)"); assert.strictEqual(r.quote, "foo(a, b)\n  bar(c)");
  assert(C.follow([t], edit(old, old.indexOf("a,b"), old.indexOf("a,b") + 3, "a"), false)[0].gone); const k = C.follow([t], edit(old, old.indexOf("a,b"), old.indexOf("a,b") + 3, "a"), true)[0]; assert.strictEqual(k.quote, "foo(a)\nbar(c)");
});
T("the same line in two functions: fixing the tagged one ticks it off", () => {
  const old = "function a(x) {\n  if (!x) {\n    throw new Error(\"missing value\");\n  }\n}\n\nfunction b(y) {\n  if (!y) {\n    throw new Error(\"missing value\");\n  }\n  return 1;\n}\n", t = tag(old, 'throw new Error("missing value");');
  const fixed = old.replace('throw new Error("missing value");', "return null;"), more = fixed.replace("return 1", "return 2"); for (const n of [fixed, more]) { assert(C.reanchor(n, [t])[0].gone, n); let i = 0; while (n[i] === old[i]) i++; let k = 0; while (n[n.length - 1 - k] === old[old.length - 1 - k]) k++; assert(C.follow([t], edit(old, i, old.length - k, n.slice(i, n.length - k)), false)[0].gone, "open file"); }
});
T("repeated blocks: the tag stays in its own block", () => {
  const block = n => `  { "name": "${n}",\n    "type": "string",\n    "required": true\n  }`, join = l => "[\n" + l.map(block).join(",\n") + "\n]\n", old = join(["one", "two", "three", "four"]), t = tag(old, '"required": true', {}, old.indexOf('"two"'));
  for (const l of [["two", "three", "four"], ["zero", "one", "two", "three", "four"], ["one", "two"], ["four", "three", "two", "one"]]) { const n = join(l), r = C.reanchor(n, [t])[0]; assert(!r.gone, l); assert.strictEqual(n.slice(0, r.a).match(/"name": "(\w+)"/g).pop(), '"name": "two"', l); }
  assert(C.reanchor(join(["one", "three", "four"]), [t])[0].gone);
});
T("throwing typing away brings the tag back, saving it does not", () => {
  const old = "x = 1\ny = add(a, b)\n", t = tag(old, "add(a, b)"), e = edit(old, t.a + 4, t.a + 5, "qq"), m = C.follow([t], e, true); assert.strictEqual(m[0].quote, "add(qq, b)");
  const back = edit(e.text, t.a + 4, t.a + 6, "a"); for (const r of [C.follow(m, back, false)[0], C.reanchor(old, m)[0]]) { assert(!r.gone); assert.strictEqual(r.quote, "add(a, b)"); assert(!r.orig); }
  const d = edit(old, t.a, t.b, ""), g = C.follow([t], d, true); assert(g[0].gone); assert(!C.reanchor(old, g)[0].gone, "deleted, then thrown away"); assert(C.reanchor(old, C.settled(g))[0].gone); assert(C.reanchor(old, C.settled(m))[0].gone);
});
T("cut and paste takes the tag along", () => { const old = "a();\nmoveMe(1);\nb();\n", t = tag(old, "moveMe(1);"), c = edit(old, 5, 16, ""), g = C.follow([t], c, true), p = edit(c.text, 10, 10, "moveMe(1);\n"), r = C.follow(g, p, true)[0]; assert(!r.gone); assert.strictEqual(r.a, 10); });
T("typing the same code somewhere else does not bring a deleted tag back", () => {
  const old = "function a() {\n  return null;\n}\nb();\n", go = (q, s, e, n) => { const t = tag(old, q), c = edit(old, s, e, ""), g = C.follow([t], c, true); return C.follow(g, edit(c.text, c.text.length, c.text.length, n), true)[0]; };
  assert(go("}", old.indexOf("}"), old.indexOf("}") + 1, "}").gone); const i = old.indexOf("  return"); assert(go("return null;", i, i + 15, "function q() {\n  if (!q) return null;\n}\n").gone);
  const t = tag(old, "return null;"), c = edit(old, i, i + 15, ""), g = C.settled(C.follow([t], c, true)); assert(!C.follow(g, edit(c.text, 0, 0, "return null;\n"), true)[0].gone, "cut, saved, pasted");
});
T("very common lines: right place and quick in a 10,000-line file", () => {
  const old = Array.from({ length: 2500 }, (_, i) => `function f${i}() {\n  a(${i});\n  return b;\n}`).join("\n") + "\n", tags = [], all = []; for (let p = old.indexOf("}"); p >= 0; p = old.indexOf("}", p + 1)) all.push(p);
  for (let i = 0; i < 20; i++) tags.push(tag(old, "}", {}, all[2499 - i * 100])); let t0 = Date.now(); C.mark(old, tags); const mark = Date.now() - t0;
  t0 = Date.now(); const now = "// top\n" + old, r = C.reanchor(now, tags), re = Date.now() - t0; r.forEach((t, i) => { assert(!t.gone, "tag " + i); assert.strictEqual(t.a, tags[i].a + 7); });
  console.log(`     20 tags on }: mark ${mark} ms, reopen ${re} ms`); assert(mark < 400 && re < 800);
});
T("cut, paste, undo, undo: the tag is home again", () => {
  const old = "one();\ntwo();\ntagged();\n", t = tag(old, "tagged();"), c = edit(old, 14, 24, ""), p = edit(c.text, 0, 0, "tagged();\n"), u1 = edit(p.text, 0, 10, "", true), u2 = edit(u1.text, 14, 14, "tagged();\n", true);
  for (const saved of [false, true]) { let g = C.follow([t], c, true); if (saved) g = C.settled(g); g = C.follow(g, p, true); assert.strictEqual(g[0].a, 0); g = C.follow(g, u1, true); assert(g[0].gone); g = C.follow(g, u2, !saved); assert(!g[0].gone, "saved " + saved); assert.strictEqual(g[0].a, 14); }
});
T("undo brings a tag back at its own place only", () => {
  const old = "x = 1\ny = compute()\nz = 3\n", t = tag(old, "y = compute()"), e = edit(old, t.a, t.b, "y = 2"), g = C.follow([t], e, false)[0]; assert(g.gone);
  const far = C.follow([g], edit(e.text, 0, 1, "q", true), true)[0]; assert(far.gone); const back = C.follow([g], edit(e.text, t.a, t.a + 5, "y = compute()", true), true)[0]; assert(!back.gone); assert.strictEqual(back.a, t.a);
});
T("the prompt: place, code, note, problems, short surroundings", () => {
  const body = Array.from({ length: 200 }, (_, i) => `line${i}();`), text = body.join("\n") + "\n", t = tag(text, "line100();", { note: "Use `await`" });
  const p = C.prompt([{ name: "src/a.tsx", lang: "typescriptreact", text, tags: [t], info: { [t.id]: { path: "App > load", from: 0, to: 199, problems: ["Missing await (eslint)"] } } }], {});
  for (const x of ["changes below to `src/a.tsx`", "1. **Fix** (line 101, in `App > load`)", "```tsx", "Note: Use `await`", "VS Code reports: Missing await (eslint)", "Lines 93-109:"]) assert(p.includes(x), x + "\n" + p);
  assert(!p.includes("line91()") && !p.includes("line110()"), "a long function is not copied whole");
  const q = C.prompt([{ name: "a.ts", lang: "typescript", text, tags: [t], info: { [t.id]: { path: "f", from: 80, to: 130 } } }], {}); assert(q.includes("Lines 81-131:"), "a short one is");
});
T("a long tag is shortened in the note and complete below; other settings", () => {
  const text = "def f():\n" + Array.from({ length: 80 }, (_, i) => `    step(${i})`).join("\n") + "\n", t = tag(text, text.trim()), d = [{ name: "f.py", lang: "python", text, tags: [t] }], p = C.prompt(d, {});
  assert(p.includes("[... 74 lines left out here ...]")); assert.strictEqual(p.split("step(40)").length, 2); assert(!C.prompt(d, { file: "none" }).includes("step(40)")); assert(C.prompt(d, { file: "whole" }).includes("## Current code of f.py"));
});
T("indentation in the quote is moved left evenly", () => { const text = "a:\n    b:\n        c\n", t = tag(text, "b:\n        c"); assert.strictEqual(C.quoted(text, C.starts(text), t, 1500), "b:\n    c"); });
T("questions get answers, not edits", () => {
  const text = "a()\nb()\n", p = C.prompt([{ name: "a.js", lang: "javascript", text, tags: [tag(text, "a()", { kind: "ask", note: "Why?" })] }], {}); assert(p.startsWith("Please answer my questions")); assert(p.includes("marked Question, answer me") && !p.includes("Change only"));
});
T("secret files give away only what was tagged", () => {
  for (const name of [".env", "app/.env.local", "certs/server.pem", "prod.env", ".envrc", ".npmrc", "home/id_rsa"]) for (const file of ["around", "whole"]) { const text = "HOST=x\nPASSWORD=hunter2\n", p = C.prompt([{ name, lang: "properties", text, tags: [tag(text, "HOST=x")] }], { file }); assert(p.includes("HOST=x") && !p.includes("hunter2"), name + file); }
});
T("a note beside a secret line does not copy it", () => { const text = "A=1\nDB=hunter2\n", p = C.prompt([{ name: ".env", lang: "properties", text, tags: [{ id: "z", a: 4, b: 4, quote: "", kind: "add", note: "x", ...C.around(text, 4) }] }], {}); assert(!p.includes("hunter2"), p); });
T("one very long line does not flood the prompt", () => { const text = "x".repeat(50000) + "NEEDLE" + "y".repeat(50000) + "\nend\n", p = C.prompt([{ name: "a.min.js", lang: "javascript", text, tags: [tag(text, "NEEDLE")] }], {}); assert(p.length < 3500, String(p.length)); assert(/x{50}NEEDLEy{50}/.test(p)); });
T("code containing ``` keeps its fences, blank-line notes say where", () => {
  const text = "a = '''\n```\n'''\n\nb = 1\n", p = C.prompt([{ name: "a.py", lang: "python", text, tags: [tag(text, "```"), { id: "z", a: 16, b: 16, quote: "", kind: "add", note: "c = 2", ...C.around(text, 16) }] }], {}); assert(p.includes("````python")); assert(p.includes("Code: (blank line)"), p);
});
T("random edits: a tag always points at its own words", () => {
  let s = 7; const rnd = n => (s = (s * 48271) % 2147483647) % n;
  for (let k = 0; k < 400; k++) {
    let text = Array.from({ length: 12 }, (_, i) => `  call${rnd(4)}(${i});`).join("\n"), tags = [tag(text, `(${rnd(12)});`)];
    for (let i = 0; i < 15; i++) { const a = rnd(text.length + 1), b = Math.min(text.length, a + rnd(6)), e = edit(text, a, b, ["", "x", "\n", "ab\n"][rnd(4)]); tags = C.follow(tags, e, true); text = e.text; const t = tags[0]; if (!t.gone) assert.strictEqual(text.slice(t.a, t.b), t.quote); }
  }
});
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
