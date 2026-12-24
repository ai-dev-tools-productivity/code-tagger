# Code Tagger

A VS Code extension for marking up code. Tag what needs changing, in any language and across as many files as you like, then copy all your notes as one prompt and paste it into Claude. Works on Mac and Windows.

Nothing is sent anywhere. The only output is your clipboard, and your files are never edited.

It is the sibling of [Markdown Tagger](https://github.com/ai-dev-tools-productivity/markdown-tagger), which does the same for `.md` files. The two share their shortcuts and can be installed together: Code Tagger is off in Markdown files.

## Install

1. Download the `.vsix` file from the [latest release](https://github.com/ai-dev-tools-productivity/code-tagger/releases/latest). In VS Code, open the Extensions panel.
2. Click the `...` menu at the top, then **Install from VSIX...**
3. Pick the downloaded file.

## Use

1. Select the code that needs changing. With nothing selected, the current line is used.
2. Right-click and choose **Tag Code for Claude**, or press `Ctrl+Alt+T` (`Control+Option+T` on a Mac).
3. Pick what Claude should do (Change, Fix, Refactor, Handle errors, Speed up, Add tests, Document, Rename, Add after, Remove, Explain, Question) and type a note.
4. Press `Ctrl+Alt+C` (`Control+Option+C` on a Mac), or click the copy button at the top right, and paste into Claude. This copies the notes from **all** tagged files in the window. For one file, use **Copy Notes from This File Only**.

**Tag Whole Function for Claude** (`Ctrl+Alt+Shift+T`) tags the function or class the cursor is in.

The Code Tagger icon in the side bar lists every tag, and for the file you have open:

- **Problems in this file**: the errors and warnings VS Code already reports. Use the + button to turn one into a note, or the quick fix (light bulb) in the code.
- **TODOs in this file**: comments that start with TODO, FIXME, HACK, XXX or BUG.

From there you can also jump to, edit or delete tags, preview the prompt, and set an overall instruction such as "Don't add new packages".

## What gets copied

For each note: the file, line numbers, the function it is in, the tagged code, your note, and any errors VS Code reports on those lines. Below that comes the code around each tag: the whole function if it is short (under 60 lines), otherwise 8 lines either way.

From files that usually hold passwords (`.env`, `.npmrc`, `.pem`, `.key`, `id_rsa` and so on), only the text you tagged is copied, never the lines around it. Other files can hold passwords too, so check **Preview What Will Be Copied** if you are not sure.

## Good to know

- Tags move with the code as you edit or format it. If tagged code is changed on disk, for example by Claude, its tag is ticked off and no longer copied. It stays ticked off even if the old code comes back, for example after switching git branches and back. Questions stay until you clear them: use **Clear These Tags** after copying.
- A half-written note is kept if the box closes, and offered again next time.
- Function names need a language VS Code understands. JavaScript, TypeScript, JSON, HTML and CSS work by default. Others, such as Python, need their extension. Tagging works without it.
- Tags are kept by VS Code on each computer. They don't sync between computers.
- Tags on a file you haven't saved yet are lost if you close it without saving.
- Notebooks are not supported.

## Settings

- `codeTagger.fileText`: how much of each file goes into the prompt.
  - `around` (default): only the code around each tag.
  - `whole`: the whole file. Claude can then give back a complete updated file.
  - `none`: only the notes. Shortest, for a Claude that can open the files itself, such as Claude Code.
- `codeTagger.problems` (on): list errors and warnings, and add those on tagged lines to the prompt.
- `codeTagger.todos` (on): list TODO comments.

## Develop

- `node test/core.test.js` tests the logic. `node test/run.js` runs the extension in a real, hidden VS Code with a throwaway profile.
- `npm run package` builds the `.vsix`.
- To publish a version: set it in `package.json`, describe it in `CHANGELOG.md`, build and commit the `.vsix`, then push a tag such as `v1.0.0`. GitHub creates the release with those notes and the file.

## License

MIT. See the LICENSE file.
