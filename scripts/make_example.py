#!/usr/bin/env python3
"""Writes a small fictional Notion export (two workspaces) into example/notion-export/.

The layout copies Notion's "Markdown & CSV" export: 32-character IDs in every name,
links that use those names, databases as Name.md + Name_all.csv + Name/ folder.
Run it again to regenerate the example (IDs are fixed, so the output is stable).
"""
import hashlib, os, shutil
from urllib.parse import quote

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "example", "notion-export")

def uid(name):  # stable fake Notion ID
    return hashlib.md5(name.encode()).hexdigest()

def fname(title, ext=".md"):
    return f"{title} {uid(title)}{ext}"

def link(*parts):  # relative link the way Notion writes it
    return "/".join(quote(p) for p in parts)

def write(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)

def csv_cell(v):
    return '"' + v.replace('"', '""') + '"' if any(c in v for c in ',"\n') else v

def write_db(base, title, cols, rows, bodies):
    """Database: <title>.md, <title>_all.csv and one page per row in <title>/."""
    folder = f"{title} {uid(title)}"
    write(os.path.join(base, fname(title)), f"# {title}\n\n[{title}]({link(fname(title, '_all.csv'))})\n")
    lines = [",".join(cols)] + [",".join(csv_cell(r.get(c, "")) for c in cols) for r in rows]
    write(os.path.join(base, fname(title, "_all.csv")), "﻿" + "\n".join(lines) + "\n")
    for r in rows:
        props = "\n".join(f"{c}: {r[c]}" for c in cols[1:] if r.get(c))
        body = bodies.get(r[cols[0]], "")
        write(os.path.join(base, folder, fname(r[cols[0]])), f"# {r[cols[0]]}\n\n{props}\n\n{body}".rstrip() + "\n")
    return folder

def acme(root):
    exp = os.path.join(root, "Acme Studio", "Export-" + "1f0e2d3c-4b5a-4968-8776-655443322110")
    att = os.path.join(exp, "attachments", "6a1b2c3d-0000-4000-8000-000000000001")
    write(os.path.join(att, "roadmap.svg"), """<svg xmlns="http://www.w3.org/2000/svg" width="720" height="240" viewBox="0 0 720 240">
<rect width="720" height="240" rx="12" fill="#f7f6f3"/>
<g font-family="-apple-system, Helvetica, Arial" font-size="15" fill="#37352f">
<text x="32" y="44" font-weight="700" font-size="18">Roadmap 2026</text>
<rect x="32" y="72" width="260" height="34" rx="6" fill="#dbeddb"/><text x="46" y="94">Q1 · Website redesign</text>
<rect x="220" y="122" width="300" height="34" rx="6" fill="#d3e5ef"/><text x="234" y="144">Q2 · Mobile app beta</text>
<rect x="420" y="172" width="268" height="34" rx="6" fill="#fadec9"/><text x="434" y="194">Q3 · Public launch</text>
</g></svg>""")
    projects = write_db(exp, "Projects",
        ["Name", "Status", "Tags", "Owner", "Due", "Budget", "Website", "Shipped"],
        [
            {"Name": "Website redesign", "Status": "Done", "Tags": "Design, Web", "Owner": "Lina", "Due": "March 14, 2026", "Budget": "12000", "Website": "https://example.com", "Shipped": "Yes"},
            {"Name": "Mobile app beta", "Status": "In progress", "Tags": "Mobile, Product", "Owner": "Sam", "Due": "June 30, 2026", "Budget": "48000", "Shipped": "No"},
            {"Name": "Public launch", "Status": "Not started", "Tags": "Marketing", "Owner": "Lina", "Due": "September 15, 2026", "Budget": "20000", "Shipped": "No"},
            {"Name": "Pricing page", "Status": "In progress", "Tags": "Web, Marketing", "Owner": "Noah", "Due": "May 2, 2026", "Budget": "3000", "Website": "https://example.com/pricing", "Shipped": "No"},
            {"Name": "Onboarding emails", "Status": "Done", "Tags": "Marketing, Product", "Owner": "Sam", "Due": "February 20, 2026", "Budget": "1500", "Shipped": "Yes"},
            {"Name": "Design system", "Status": "In progress", "Tags": "Design", "Owner": "Noah", "Due": "July 10, 2026", "Budget": "9000", "Shipped": "No"},
        ],
        {
            "Website redesign": "## Goal\n\nA faster site that explains the product in one screen.\n\n- [x] New homepage\n- [x] Case studies\n- [ ] Blog migration\n\n> Ship small, ship often.",
            "Mobile app beta": "<aside>\n📱 Beta testers get the build on Fridays.\n\n</aside>\n\n## Open questions\n\n1. Offline mode for v1?\n2. Push notifications: opt-in screen wording.\n",
            "Pricing page": "Three plans, one highlighted. Monthly price shown as $19 per seat, not $228 per year.",
        })
    notes = os.path.join(exp, f"Notes {uid('Notes')}")
    write(os.path.join(exp, fname("Notes")), f"# Notes\n\n[Maths cheat sheet]({link('Notes ' + uid('Notes'), fname('Maths cheat sheet'))})\n\n[Engineering handbook]({link('Notes ' + uid('Notes'), fname('Engineering handbook'))})\n")
    write(os.path.join(notes, fname("Maths cheat sheet")), r"""# Maths cheat sheet

## Compound growth

A value $V_0$ growing at rate $r$ for $n$ periods:

$$
V_n = V_0 \, (1 + r)^n
$$

## Gross rental yield

$$
\text{Yield} = \frac{\text{Yearly rent}}{\text{Purchase price}} \times 100
$$

## Normal distribution

$$
f(x) = \frac{1}{\sigma\sqrt{2\pi}} \, e^{-\frac{1}{2}\left(\frac{x-\mu}{\sigma}\right)^2}
$$

The mean is $\mu$ and the variance is $\sigma^2$.
""")
    write(os.path.join(notes, fname("Engineering handbook")), """# Engineering handbook

<aside>
💡 Everything here is a convention, not a law. Change it in a pull request.

</aside>

## Local setup

```bash
git clone https://github.com/acme/app.git
cd app && npm install
npm run dev -- --port 3002
```

## Retry helper

```python
import time

def retry(fn, attempts=3, delay=0.5):
    for i in range(attempts):
        try:
            return fn()
        except Exception:
            if i == attempts - 1:
                raise
            time.sleep(delay * 2 ** i)
```

## Review checklist

- [x] Tests pass
- [x] No secrets in the diff
- [ ] Screenshots for UI changes

| Environment | URL | Deploys |
| --- | --- | --- |
| Staging | staging.acme.test | every merge |
| Production | acme.test | Tuesdays |

https://docs.github.com/en/pull-requests
""")
    write(os.path.join(exp, fname("Home")), f"""# 🏠 Home

<aside>
👋 Welcome to the Acme Studio wiki. Start with the roadmap, then the projects below.

</aside>

![roadmap.svg](attachments/6a1b2c3d-0000-4000-8000-000000000001/roadmap.svg)

## Projects in progress

[Untitled]({link(fname('Projects'))})

sort: 
Due: ascending

## Notes

[Notes]({link(fname('Notes'))})
""")

def personal(root):
    exp = os.path.join(root, "Personal", "Export-" + "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d")
    write_db(exp, "Reading list",
        ["Title", "Author", "Status", "Rating", "Finished"],
        [
            {"Title": "Deep Work", "Author": "Cal Newport", "Status": "Read", "Rating": "5", "Finished": "January 12, 2026"},
            {"Title": "The Mom Test", "Author": "Rob Fitzpatrick", "Status": "Read", "Rating": "4", "Finished": "February 3, 2026"},
            {"Title": "Atomic Habits", "Author": "James Clear", "Status": "Reading"},
            {"Title": "Thinking, Fast and Slow", "Author": "Daniel Kahneman", "Status": "To read"},
        ],
        {"Deep Work": "Best idea: schedule every minute of the work day, then protect the deep blocks."})
    write(os.path.join(exp, fname("🍝 Recipes")), "# 🍝 Recipes\n\n## Tomato pasta (2 people)\n\n- [x] 200 g spaghetti\n- [x] 400 g tomatoes\n- [ ] Basil\n\nCook the pasta 1 minute less than the box says, finish it in the sauce.\n")

if __name__ == "__main__":
    shutil.rmtree(OUT, ignore_errors=True)
    acme(OUT)
    personal(OUT)
    print("Example export written to", os.path.normpath(OUT))
