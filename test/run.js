// Runs suite.js inside a real VS Code, with its own throwaway profile. CODE=path to the VS Code program.
// This extension and a small helper that starts the suite are installed into that profile. The window stays hidden on Windows.
const { spawn, spawnSync } = require("child_process"), fs = require("fs"), os = require("os"), path = require("path");
const root = path.join(__dirname, ".."), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cdt-")), at = n => path.join(tmp, n), win = process.platform === "win32";
for (const d of ["ws", "ext", "user/User"]) fs.mkdirSync(at(d), { recursive: true });
for (const f of ["package.json", "extension.js", "core.js", "media", "test"]) fs.cpSync(path.join(root, f), at("ext/ai-dev-tools-productivity.code-tagger-" + require("../package.json").version + "/" + f), { recursive: true });
fs.cpSync(path.join(__dirname, "helper"), at("ext/test.cdt-test-helper-0.0.1"), { recursive: true });
fs.copyFileSync(path.join(__dirname, "suite.js"), at("ext/test.cdt-test-helper-0.0.1/suite.js"));
fs.writeFileSync(at("user/User/settings.json"), JSON.stringify({ "chat.disableAIFeatures": true, "workbench.startupEditor": "none", "telemetry.telemetryLevel": "off", "security.workspace.trust.enabled": false, "window.restoreWindows": "none" }));
const code = process.env.CODE || (process.platform === "darwin" ? "/Applications/Visual Studio Code.app/Contents/MacOS/Electron" : path.join(process.env.LOCALAPPDATA || "", "Programs/Microsoft VS Code/Code.exe"));
const env = { ...process.env, CDT_OUT: at("out.txt") }; for (const k of Object.keys(env)) if (/^(ELECTRON_|VSCODE_)/.test(k)) delete env[k];
const p = spawn(code, [at("ws"), "--user-data-dir=" + at("user"), "--extensions-dir=" + at("ext"), "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", ...(process.env.CDT_ARGS || "").split(" ").filter(Boolean)], { env, stdio: "ignore", detached: !win, windowsHide: true });
const read = () => fs.existsSync(env.CDT_OUT) ? fs.readFileSync(env.CDT_OUT, "utf8") : "", quiet = 45000; let t0 = Date.now(), size = 0, gone = false; p.on("exit", () => gone = true); p.on("error", e => { console.log(String(e)); gone = true; });
const timer = setInterval(() => { // stop as soon as the results are in: closing VS Code by itself is slow
  const o = read(), end = /^finished: (\d+) failed$/m.exec(o); if (o.length > size) { size = o.length; t0 = Date.now(); } // give up only when nothing new comes in
  if (!end && !gone && Date.now() - t0 < quiet) return;
  clearInterval(timer); if (!gone) try { win ? spawnSync("taskkill", ["/F", "/T", "/PID", String(p.pid)], { stdio: "ignore" }) : process.kill(-p.pid, "SIGKILL"); } catch (e) {}
  console.log(o || "VS Code did not run the tests."); if (!end) console.log("Stopped before the end. Logs: " + tmp);
  setTimeout(() => { if (end) try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch (e) {} process.exit(end && end[1] === "0" ? 0 : 1); }, 300);
}, 200);
