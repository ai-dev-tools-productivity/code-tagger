// Pure logic, no VS Code access. Offsets are into text with \n line endings.
const KINDS = {
  change: ["Change", ""],
  fix: ["Fix", "Fix the bug here."],
  refactor: ["Refactor", "Make this simpler and easier to read. Keep what it does the same."],
  errors: ["Handle errors", "Handle errors, empty values and edge cases here."],
  speed: ["Speed up", "Make this faster. Keep what it does the same."],
  test: ["Add tests", "Write tests for this, in the style of the project's existing tests."],
  document: ["Document", "Add a short comment that says what this does and why."],
  rename: ["Rename", ""],
  add: ["Add after", ""],
  remove: ["Remove", "Delete this, and tidy up anything it leaves unused."],
  explain: ["Explain", "Explain what this does and why it is done this way."],
  ask: ["Question", ""]
};
const NEEDS_NOTE = { change: "Say what to change", rename: "Write the new name", add: "Say what to add", ask: "Write your question" };
const ANSWER = ["explain", "ask"]; // these get an answer, not an edit
const clean = s => String(s).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
function starts(text) { const a = [0]; for (let i = 0; i < text.length; i++) if (text[i] === "\n") a.push(i + 1); return a; }
function lineAt(st, off) { let lo = 0, hi = st.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (st[m] <= off) lo = m; else hi = m - 1; } return lo; }
const span = (st, t) => [lineAt(st, t.a), lineAt(st, Math.max(t.a, t.b - 1))];

// ---- TODO comments. Each result: {a, b, line, words}
// The word has to come right after a comment mark, so a TODO inside a string or a name is not picked up.
const TODO = /(?:(?<!:)\/\/|#|\/\*|<!--|--|;|%|"""|'''|^\s*\*|^)[\s*!/@#-]*\b(TODO|FIXME|HACK|XXX|BUG)\b(?![\w.=[-])/;
function todos(text) {
  const st = starts(text), out = [];
  text.split("\n").forEach((l, i) => {
    if (l.length > 2000) return;
    const m = TODO.exec(l); if (!m) return;
    if (/^\s*$/.test(l.slice(0, m.index + m[0].length - m[1].length)) && !/^\s*\w+\s*(\([^)]*\))?:/.test(l)) return; // no comment mark: only "TODO: ..."
    const a = m.index + m[0].length - m[1].length, words = l.slice(a).replace(/\s*(\*\/\s*\}?|-->|"""|''').*$/, "").trimEnd();
    out.push({ a: st[i] + a, b: st[i] + a + words.length, line: i, words });
  });
  return out;
}

// ---- keeping tags on their code
// Follow one edit: characters s..e of the old text became len new characters.
// covered = the whole tagged text was replaced; touched = the edit reached inside it.
function shift(t, s, e, len) {
  const d = len - (e - s);
  if (t.a === t.b ? e <= t.a && !(s === t.a) : e <= t.a) return { ...t, a: t.a + d, b: t.b + d };
  if (s >= t.b) return t;
  if (s <= t.a && e >= t.b) return { ...t, a: s, b: s + len, covered: true };
  return { ...t, a: s < t.a ? s + len : t.a, b: e > t.b ? s : t.b + d, touched: true };
}
// The code on either side, without spaces: indentation says little, and it changes when code is formatted.
const NEAR = 200, REGION = 1000, MANY = 5000;
const sides = (text, a, b) => ({ before: text.slice(Math.max(0, a - REGION), a).replace(/\s+/g, "").slice(-NEAR), after: text.slice(b, b + REGION).replace(/\s+/g, "").slice(0, NEAR) });
// How many characters next to a..b are the same as next to the tag (x), going outwards: [above, below]. Stops at the first difference, so it is quick.
const gap = c => c === 32 || c > 8 && c < 14 || c > 127 && /\s/.test(String.fromCharCode(c));
function alike(x, text, a, b) {
  let n = 0, k = 0;
  for (let i = a - 1; i >= 0 && n < x.before.length; i--) { const c = text.charCodeAt(i); if (gap(c)) continue; if (c !== x.before.charCodeAt(x.before.length - 1 - n)) break; n++; }
  for (let i = b; i < text.length && k < x.after.length; i++) { const c = text.charCodeAt(i); if (gap(c)) continue; if (c !== x.after.charCodeAt(k)) break; k++; }
  return [n, k];
}
let memo = { text: null }; // several tags are often on the same common line, such as }
function places(text, q) {
  if (memo.text !== text) memo = { text, found: new Map() };
  let out = memo.found.get(q); if (!out) { out = []; for (let p = text.indexOf(q); p >= 0; p = text.indexOf(q, p + 1)) out.push([p, p + q.length]); memo.found.set(q, out); } return out;
}
// The same line often appears many times in code. So a tag remembers which of them it is (nth of count),
// and how much the others look like it at most, above and below (rival, [-1, -1] if there are none).
function identity(text, t) {
  if (!t.quote) return {};
  const me = sides(text, t.a, t.b), all = places(text, t.quote), nth = all.findIndex(h => h[0] === t.a), rival = [-1, -1];
  for (let i = Math.max(0, nth - MANY); i < Math.min(all.length, nth + MANY); i++) if (i !== nth) { const n = alike(me, text, all[i][0], all[i][1]); rival[0] = Math.max(rival[0], n[0]); rival[1] = Math.max(rival[1], n[1]); }
  return { ...me, nth, count: all.length, rival };
}
const at = (text, t, a, b) => { const r = { ...t, a, b, quote: text.slice(a, b), gone: false }; return { ...r, ...identity(text, r) }; };
const mark = (text, tags) => tags.map(t => t.gone || !t.quote || text.slice(t.a, t.b) !== t.quote ? t : { ...t, ...identity(text, t) });
// Find a tag's code again, inside lo..hi. Null when it is gone, or when only a look-alike is left.
// loose: only the spacing may differ, as after formatting.
function findAgain(text, t, lo = 0, hi = text.length, loose) {
  const q = t.quote; if (!q) return null;
  let hits = places(text, q); const inside = h => h[0] >= lo && h[1] <= hi;
  if (loose && !hits.some(inside)) {
    const map = []; let bare = ""; for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) { bare += text[i]; map.push(i); }
    const w = q.replace(/\s+/g, ""); hits = w ? places(bare, w).map(([p, e]) => [map[p], map[e - 1] + 1]) : [];
  }
  const rival = t.rival || [-1, -1], mid = t.nth || 0, ok = hits.map((h, i) => ({ h, i })).filter(x => Math.abs(x.i - mid) <= MANY && inside(x.h)).map(({ h, i }) => {
    const [up, down] = alike(t, text, h[0], h[1]), n = up + down;
    // Looks more like it than any other copy did? Above counts first: that is where the name of a function or block is.
    // Below counts only while no copy is missing: when a whole block is removed, the one above it gets the same neighbour below.
    return { h, i, n, sure: n < 8 ? 0 : up > Math.max(rival[0], 3) ? 2 : down > Math.max(rival[1], 3) && hits.length >= (t.count || 1) ? 1 : 0 };
  }); if (!ok.length) return null;
  const top = ok.reduce((x, y) => (y.sure - x.sure || y.n - x.n || Math.abs(x.h[0] - t.a) - Math.abs(y.h[0] - t.a)) > 0 ? y : x);
  if (top.sure) return top.h;
  const same = hits.length === t.count && ok.find(x => x.i === t.nth); // as many copies as before: it is still the nth
  return same && (q.length >= 20 || same.n >= 4 || t.count > 1) ? same.h : null;
}
// A note on a blank line has no code to look for, so it remembers the written lines around it.
function around(text, a) {
  const rows = text.split("\n"), i = lineAt(starts(text), a); let p = i - 1, n = i;
  while (p >= 0 && !rows[p].trim()) p--; while (n < rows.length && !rows[n].trim()) n++;
  return { prev: p >= 0 ? rows[p].trim() : "", next: n < rows.length ? rows[n].trim() : "", rows: rows.length, line: i };
}
// Its new place, or null when that can't be told or something has been written there (so the note is done).
function blankAgain(text, t, guess) {
  const st = starts(text), rows = text.split("\n").map(r => r.trim()), g = Math.min(guess === undefined ? t.line || 0 : guess, st.length - 1), here = around(text, st[g]);
  if (here.prev === t.prev && here.next === t.next) return st[g];
  if (!t.prev && !t.next) return here.prev || here.next ? null : st[g];
  const near = l => l.length ? l.reduce((x, y) => Math.abs(y - g) < Math.abs(x - g) ? y : x) : -1, all = w => w ? rows.flatMap((r, i) => r === w ? [i] : []) : [];
  const after = i => { let j = i + 1; while (j < rows.length && !rows[j]) j++; return j; }; // next written line
  const P = all(t.prev), N = all(t.next), spot = (p, n) => st[Math.min(p + 1 < n ? p + 1 : n, rows.length - 1)];
  const pair = near(P.filter(p => (t.next ? rows[after(p)] === t.next : after(p) >= rows.length)));
  if (pair >= 0) return spot(pair, after(pair));
  if (!t.prev && after(-1) < rows.length && rows[after(-1)] === t.next) return st[0];
  if (P.length && N.length && N.some(n => n > near(P))) return null; // both lines are there with new code between them
  if (N.length) { const n = near(N); let p = n - 1; while (p >= 0 && !rows[p]) p--; return spot(p, n); }
  if (P.length) { const p = near(P); return spot(p, after(p)); }
  return rows.length === t.rows && !rows[g] ? st[g] : null; // both reworded, but the layout is the same
}
// Put tags back on code that changed while we weren't watching. A ticked-off note stays that way, unless undo (revive) or orig brings it back.
function reanchor(text, tags, revive) {
  return tags.map(t => {
    if (t.gone && !revive) return original(text, t) || t;
    if (!t.quote) { const a = blankAgain(text, t); return a === null ? original(text, t) || { ...t, gone: true } : { ...t, a, b: a, ...around(text, a), gone: false }; }
    const same = text.slice(t.a, t.b) === t.quote, s = same && sides(text, t.a, t.b);
    if (same && s.before === t.before && s.after === t.after) return at(text, t, t.a, t.b);
    const p = findAgain(text, t); if (p) return at(text, t, p[0], p[1]);
    return same && t.count === 1 ? at(text, t, t.a, t.b) : original(text, t) || { ...t, gone: true };
  });
}
// orig: how the tag was in the saved file, before typing changed or removed its code. Used when that typing is thrown away.
const KEEP = ["a", "b", "quote", "before", "after", "nth", "count", "rival", "prev", "next", "rows", "line"];
const remember = (old, t) => t.orig || Object.fromEntries(Object.entries({ ...t, ...identity(old, t) }).filter(([k]) => KEEP.includes(k)));
function original(text, t) { if (!t.orig) return null; const { orig, ...r } = t, b = reanchor(text, [{ ...r, ...orig, gone: false }])[0]; return b.gone ? null : b; }
const settled = tags => tags.map(({ orig, ...t }) => t); // the file was saved: there is nothing left to throw away
// Follow edits made while the file is open. edits: [{s, e, n}] in old offsets, last one first.
// typed = changed here in the editor. Otherwise it changed on disk (by Claude, git...), and changed code counts as done.
function follow(tags, { old, text, edits, undo }, typed) {
  const st = starts(old), sn = starts(text), bare = s => s.replace(/\s+/g, "");
  const place = c => c.s + edits.reduce((n, x) => x.s < c.s ? n + x.n - (x.e - x.s) : n, 0), added = c => text.slice(place(c), place(c) + c.n); // where an edit ended up, and its new code
  return tags.map(t0 => {
    let t = { ...t0 }; for (const c of edits) t = shift(t, c.s, c.e, c.n);
    const { covered, touched, ...r } = t;
    const out = typed && t0.quote && !t0.gone && edits.find(c => !c.n && c.s <= t0.a && c.e >= t0.b), piece = out && old.slice(out.s, out.e);
    if (piece && bare(piece).length >= 5) r.cut = { code: bare(piece), at: t0.a - out.s };
    const lost = () => typed ? { ...r, orig: remember(old, t0), gone: true } : original(text, r) || { ...r, gone: true };
    if (t0.gone) { // an undo that reaches this tag's own place brings it back there, and so does pasting code that was cut
      const back = (undo || typed) && r.cut && edits.find(c => c.n >= r.quote.length && bare(added(c)) === r.cut.code), c = back || undo && edits.find(c => c.s <= t0.b && c.e >= t0.a); if (!c) return !typed && original(text, r) || r;
      if (!r.quote) return reanchor(text, [r], true)[0];
      const from = place(c), to = from + c.n, near = back ? from + r.cut.at : r.a, len = r.quote.length, lo = back ? from : Math.max(0, from - len), hi = back ? to - len : to;
      let p = -1; for (let i = text.indexOf(r.quote, lo); i >= 0 && i <= hi; i = text.indexOf(r.quote, i + 1)) if (p < 0 || Math.abs(i - near) < Math.abs(p - near)) p = i;
      return p < 0 ? r : at(text, r, p, p + len); // it keeps the cut piece: undoing the paste and then the cut brings the tag home
    }
    if (!r.quote) { // a note on a blank line
      const l0 = lineAt(sn, r.a), put = l => ({ ...r, a: sn[l], b: sn[l], ...around(text, sn[l]) });
      if (typed && !covered) { // joined to the end of the line above (Backspace): the note still belongs after that line
        if (!text.slice(sn[l0], r.a).trim()) return put(l0);
        return l0 + 1 < sn.length ? put(l0 + 1) : lost();
      }
      const c = covered && edits.find(c => c.s <= t0.a && c.e >= t0.a), p = blankAgain(text, r, l0 + (c ? lineAt(st, t0.a) - lineAt(st, c.s) : 0));
      return p === null ? lost() : put(lineAt(sn, p));
    }
    if (covered) { const p = findAgain(text, { ...t0, ...identity(old, t0) }, r.a, r.b, typed); return p ? at(text, typed && text.slice(p[0], p[1]) !== t0.quote ? { ...r, orig: remember(old, t0) } : r, p[0], p[1]) : lost(); }
    if (!touched || text.slice(r.a, r.b) === r.quote) return { ...r, ...sides(text, r.a, r.b) };
    return typed && text.slice(r.a, r.b).trim() ? { ...r, quote: text.slice(r.a, r.b), ...sides(text, r.a, r.b), orig: remember(old, t0) } : lost();
  });
}

// ---- the prompt
const LANG = { typescriptreact: "tsx", javascriptreact: "jsx", shellscript: "bash", plaintext: "text", "objective-c": "objectivec", "objective-cpp": "objectivec", bat: "batch", jsonc: "json" };
const SECRET = /(^|\/)(\.env[^/]*|[^/]*\.(env|pem|key|ppk|pfx|p12|keystore|jks|tfvars)|\.(npmrc|netrc|pgpass|pypirc|git-credentials)|id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i; // only what was tagged leaves these files
const fenceFor = s => "`".repeat(Math.max(3, ...[...s.matchAll(/`+/g)].map(m => m[0].length + 1)));
const tick = s => { const f = s.includes("`") ? "``" : "`"; return f + (f.length > 1 ? ` ${s} ` : s) + f; };
// Shorten without splitting an emoji in half.
const first = (s, n) => s.slice(0, n).replace(/[\uD800-\uDBFF]$/, ""), last = (s, n) => s.slice(-n).replace(/^[\uDC00-\uDFFF]/, "");
const REACH = 8, SCOPE = 60, LONG = 600, WIDE = 200; // lines either way, longest function shown whole, long line, characters kept of it
const isLong = (rows, i, j) => rows.slice(i, j + 1).some(l => l.length > LONG);
// The tagged code as it looks in the file: with the first line's indentation, then moved left.
function quoted(text, st, t, max) {
  const lead = text.slice(st[lineAt(st, t.a)], t.a); let rows = ((/^\s*$/.test(lead) ? lead : "") + text.slice(t.a, t.b)).split("\n");
  const pads = rows.filter(l => l.trim()).map(l => l.match(/^\s*/)[0]); let n = Math.min(...pads.map(p => p.length)); while (n && pads.some(p => p.slice(0, n) !== pads[0].slice(0, n))) n--;
  rows = rows.map(l => l.slice(Math.min(n, l.match(/^\s*/)[0].length)));
  if (rows.length > 10) rows = [...rows.slice(0, 4), `[... ${rows.length - 7} lines left out here ...]`, ...rows.slice(-3)];
  const s = rows.join("\n"); return s.length > max ? first(s, max / 2) + "\n[... middle left out here ...]\n" + last(s, max / 2) : s;
}
// Only the lines Claude needs: the function around each tag if it is short, otherwise a few lines either way.
// Returns runs of lines: [{from, to, rows}], line numbers from 0. info[id] may hold the function's lines, {from, to}.
function parts(text, tags, info = {}) {
  const rows = text.split("\n"), st = starts(text), keep = new Map();
  for (const t of tags) {
    const [i, j] = span(st, t), s = info[t.id] || {}, fits = s.to - s.from < SCOPE;
    let from = Math.max(0, fits ? Math.min(s.from, i) : i - REACH), to = Math.min(rows.length - 1, fits ? Math.max(s.to, j) : j + REACH);
    while (from < i && !rows[from].trim()) from++; while (to > j && !rows[to].trim()) to--;
    for (let k = from; k <= to; k++) {
      const l = rows[k], mine = k >= i && k <= j; if (keep.has(k) && !(mine && l.length > LONG && !keep.get(k).mine)) continue;
      const c = Math.max(0, (k === i ? t.a - st[i] : 0) - WIDE);
      keep.set(k, { mine, s: l.length > LONG ? (c ? "[...] " : "") + first(l.slice(c), 2 * WIDE) + (c + 2 * WIDE < l.length ? " [...]" : "") : l });
    }
  }
  const out = [];
  for (const i of [...keep.keys()].sort((x, y) => x - y)) {
    const run = out[out.length - 1];
    if (run && i - run.to <= 3 && !isLong(rows, run.to + 1, i - 1)) { for (let k = run.to + 1; k < i; k++) run.rows.push(rows[k]); run.rows.push(keep.get(i).s); run.to = i; }
    else out.push({ from: i, to: i, rows: [keep.get(i).s] });
  }
  return out;
}
const lines = (i, j) => i === j ? `line ${i + 1}` : `lines ${i + 1}-${j + 1}`;
// docs: [{name, lang, text, tags, info: {tagId: {path, from, to, problems}}}]
// opt.file: "around" (the code around each tag), "whole" or "none"
function prompt(docs, opt) {
  const file = opt.file || "around", list = docs.map(d => ({ d, info: d.info || {}, tags: d.tags.filter(t => !t.gone).sort((x, y) => x.a - y.a) })).filter(x => x.tags.length);
  if (!list.length) return "";
  const all = list.flatMap(x => x.tags), has = k => all.some(t => t.kind === k), many = list.length > 1, answers = all.some(t => ANSWER.includes(t.kind)), edits = all.some(t => !ANSWER.includes(t.kind));
  const what = many ? `these ${list.length} files` : tick(list[0].d.name), o = [], code = (s, lang) => { const f = fenceFor(s); o.push(f + (LANG[lang] || lang || ""), s, f); };
  o.push(edits ? `Please make the changes below to ${what}.` : `Please answer my questions about ${what}.`, "");
  if (opt.overall && opt.overall.trim()) o.push("Overall: " + opt.overall.trim(), "");
  o.push("Rules:");
  if (edits) o.push("- Change only what the notes ask for. Follow the style of the code around it, and don't reformat or tidy anything else.",
    "- If a change also needs edits elsewhere (callers, imports, types, tests), make those too and tell me which.");
  o.push("- Line numbers are from my copy. If they don't match, go by the quoted code.");
  if (has("rename")) o.push("- For items marked Rename, change every place that uses the name.");
  if (answers) o.push(`- For items marked ${["explain", "ask"].filter(has).map(k => KINDS[k][0]).join(" or ")}, answer me and don't edit the code.`);
  if (edits) o.push("- If a note is unclear, ask me before changing that part.");
  if (file === "around") o.push("- To keep this short, only the code around each note is included. If you need more, open the file if you can, or ask me for it.");
  let n = 0;
  for (const { d, tags, info } of list) {
    const st = starts(d.text), rows = d.text.split("\n");
    o.push("", many ? `## ${d.name}` : "## Notes");
    for (const t of tags) {
      const [i, j] = span(st, t), x = info[t.id] || {};
      o.push("", `${++n}. **${KINDS[t.kind][0]}** (${lines(i, j)}${x.path ? `, in ${tick(x.path)}` : ""})`);
      if (t.quote.trim()) { const q = quoted(d.text, st, t, 1500), f = fenceFor(q); o.push("   Code:", "   " + f + (LANG[d.lang] || d.lang || ""), ...q.split("\n").map(l => "   " + l), "   " + f); }
      else o.push(rows[i].trim() && !SECRET.test(d.name) ? `   Place: right before ${tick(first(rows[i].trim(), 80))}` : rows[i].trim() ? "   Place: right before this line (left out, because it may hold a password or key)" : "   Code: (blank line)");
      o.push("   Note: " + (t.note.trim() || KINDS[t.kind][1]).split("\n").join("\n   "));
      for (const p of (x.problems || []).filter(p => !t.note.includes(p))) o.push("   VS Code reports: " + p.replace(/\s*\n\s*/g, " "));
    }
  }
  if (file !== "none") for (const { d, tags, info } of list) {
    if (SECRET.test(d.name)) { o.push("", `I left out the rest of ${tick(d.name)}, because it may hold passwords or keys.`); continue; }
    if (file === "whole") { o.push("", `## Current code of ${d.name}`, ""); code(d.text.replace(/\n$/, ""), d.lang); continue; }
    o.push("", `## Parts of ${d.name}`);
    for (const p of parts(d.text, tags, info)) { const l = lines(p.from, p.to); o.push("", l[0].toUpperCase() + l.slice(1) + ":"); code(p.rows.join("\n"), d.lang); }
  }
  if (edits) o.push("", file === "none"
    ? "Edit the code directly and run the project's tests or checks if it has any. Then give me a short list of what you changed, by note number."
    : `If you can edit files on my computer, edit the code directly, run the project's tests or checks if it has any, and finish with a short list of what you changed, by note number. Otherwise give me ${file === "whole" ? `the complete updated ${many ? "files, each in its own" : "file in one"} code block` : "only the new code for each note, by note number, each in its own code block, and don't write out the whole file"}.`);
  return o.join("\n") + "\n";
}
module.exports = { KINDS, NEEDS_NOTE, clean, starts, lineAt, span, todos, shift, sides, identity, mark, settled, findAgain, around, blankAgain, reanchor, follow, quoted, parts, prompt };
