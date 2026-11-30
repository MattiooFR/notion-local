# notion-local

**Leave Notion without losing the Notion experience.**
Export your workspaces once, and get a local site that looks and works like Notion — sidebar, databases as tables and boards, full-text search, equations, code, videos — that you can also **edit**. Your notes stay plain Markdown and CSV files on your disk. No account, no server in the cloud, no subscription.

🇫🇷 [Version française](README.fr.md)

![Home page of the example workspace](docs/home.jpg)

I built this with [Claude Code](https://claude.com/claude-code) to move 5 Notion workspaces (4,677 pages, 160 databases, 8 GB of files) to my Mac before cancelling my subscription. The whole process is below.

## What you get

| | |
|---|---|
| **Sidebar** like Notion: workspaces, page tree, ⌘\\ to hide it | **Databases** as tables (typed columns, coloured tags, relations) or boards (Kanban), with the sorts saved in Notion |
| **Search** (⌘K) in titles *and* text, with snippets, preview, filters (workspace, inside a page, type, year), `"exact phrase"`, `-exclude`, typo correction | **Rows** show their properties at the top, like Notion |
| **Equations** (KaTeX), **code** with syntax colours and a Copy button | **Videos**, PDFs, attachments, bookmarks, callouts, to-dos, backlinks |
| Light and dark theme | Works **offline from plain files** (`file://`), or through a small local server to **edit** |

![Board view](docs/board.jpg)
![Search](docs/search.jpg)

## Quick start with the example

```bash
git clone https://github.com/MattiooFR/notion-local.git
cd notion-local && npm install

cp -R example/notion-export /tmp/my-archive          # a fake 2-workspace Notion export
for w in /tmp/my-archive/*/; do python3 scripts/clean_export.py "$w"; done
node build.mjs /tmp/my-archive                       # read-only site
open "/tmp/my-archive/Ouvrir comme Notion.html"

node serve.mjs /tmp/my-archive                       # or: editable, on http://127.0.0.1:3018
```

Requires Node 20+ and Python 3. No other dependency than the three npm packages below.

## Move your own Notion

**1. Export each workspace.** In Notion: *Settings → General → Export*. Choose **Markdown & CSV**, turn on **Include private pages** and **Create folders for subpages**. When the export is ready, the download link arrives in Notion's in-app **Inbox** (look there, not only in your email). The link expires after 7 days.

**2. Unzip without breaking accents.** On macOS, `unzip` can mangle non-ASCII names; use:

```bash
mkdir -p ~/NotionArchive/"My workspace"
ditto -x -k "Export-xxxx.zip" ~/NotionArchive/"My workspace"
```

Keep the zips somewhere: they are your untouched original.

**3. Clean each workspace folder.** Notion puts a 32-character ID in every file name and link. This removes them, rewrites the links, and recreates the database index pages Notion sometimes forgets:

```bash
python3 scripts/clean_export.py ~/NotionArchive/"My workspace"
python3 scripts/check_links.py  ~/NotionArchive/"My workspace"   # should say 0 broken (or explain each one)
```

**4. Build and open.**

```bash
node build.mjs ~/NotionArchive
open ~/NotionArchive/"Ouvrir comme Notion.html"
```

`~/NotionArchive` holds one folder per workspace. The site goes to `~/NotionArchive/_site/` and is rebuilt from the Markdown every time (about 2 seconds for 4,700 pages).

The archive folder is also a valid **Obsidian vault**, and an AI assistant like Claude Code can read and search it directly: it's just text.

## Editing

```bash
node serve.mjs ~/NotionArchive          # http://127.0.0.1:3018
```

![Editor](docs/editor.jpg)

- **Click and type, like in Notion.** The page is a stack of blocks; there is no edit mode and no save button. Enter adds a block, Backspace merges, Tab indents, and every change is saved on its own.
- **`/` opens the block menu**: text, headings, lists, to-dos, quote, callout, code, equation, table, divider, sub-page. Markdown shortcuts work too (`# `, `- `, `1. `, `[] `, `> `, ` ``` `, `---`, `$$`), with ⌘B / ⌘I / ⌘U / ⌘E / ⌘K for formatting and ⌘Z to undo.
- **The handle on the left of a block** moves it by drag and drop, or opens a menu to turn it into another block, edit its Markdown source or delete it.
- **Title, row properties and database cells** are edited with a click. Checkboxes toggle in place.
- A block you don't touch keeps its Markdown **byte for byte**; only the blocks you edit are rewritten. Paste or drop an image and it is stored next to your pages.
- **＋** next to any page in the sidebar creates a sub-page. On a database it creates a new row, with one empty line per property.
- A property changed on a row or in a table cell is written to both the row page and the database CSV, so the table and the board stay in sync.
- **Previous versions are kept** in `_historique/` (and the CSV too), at most one copy every ten minutes per file. The *Versions* menu brings one back.
- A save is **refused if the file changed on disk** since the page was loaded (another editor, Obsidian, a sync tool…). Nothing is overwritten silently.
- The server listens on `127.0.0.1` only and refuses requests coming from other websites.

Opened as plain files, the site stays read-only.

## What the Notion export does not contain

These are lost by Notion's export, not by this tool:

- database **filters**, the **view types** other than table (gallery, calendar…), column order and the real **tag colours** — every row is shown, colours are assigned;
- page **icons and covers**, except emoji at the start of a title;
- **toggles** (exported as plain lists), **columns**, text **colours**, image captions.

## How it works

- `scripts/clean_export.py` — plans every rename first, then moves files; stops on any collision.
- `build.mjs` — walks the folders, types each database column (date, number, checkbox, select, multi-select, URL, relation…), matches each CSV row to its page, renders Markdown with [marked](https://github.com/markedjs/marked), equations with [KaTeX](https://katex.org), code with [highlight.js](https://highlightjs.org), and writes one HTML page per Markdown file plus a 5 MB search index for 4,700 pages.
- `serve.mjs` — serves the same files, plus a small JSON API (page blocks, save, cells, new page, upload, history).
- `assets/` — the Notion look (`notion.css`), sidebar and views (`app.js`), search (`search-ui.js`), block rendering (`blockdom.js`), editor (`edit.js`).
- `blocks.mjs` — splits a Markdown page into blocks and joins it back without changing a byte.

The interface is in French for now; pull requests for other languages are welcome.

## License

MIT. marked (MIT), KaTeX (MIT) and highlight.js (BSD-3-Clause) keep their own licenses.
Notion is a trademark of Notion Labs, Inc. This project is not affiliated with Notion.
