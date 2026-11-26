#!/usr/bin/env python3
"""Cleans an unzipped Notion "Markdown & CSV" export, in place.

- removes the 32-character ID from every file and folder name
  ("Areas 0a2efd5ca84f4a138041f4742e7103fc.md" -> "Areas.md");
- when two pages end up with the same name in a folder, keeps the start of the ID
  ("Untitled 8be3.md"), longer if needed;
- folds the nameless folders (Export-<uuid>, raw teamspace IDs) into their parent;
- rewrites the Markdown links between pages to follow the new names;
- recreates the database index pages Notion sometimes leaves out.

Nothing is overwritten: on a name collision the script stops before moving anything.

Usage: python3 scripts/clean_export.py <unzipped-workspace-folder>
The folder is changed in place, so keep the original zip.
"""
import os
import re
import sys
from urllib.parse import quote, unquote

ID_RE = re.compile(r"^(.*?)\s+([0-9a-f]{32})(_all)?(\.[A-Za-z0-9]+)?$")
LINK_RE = re.compile(r"(\]\()((?:[^()\n]|\([^()\n]*\))+)(\))")


def clean(name, taken):
    m = ID_RE.match(name)
    if not m:
        return name
    base, uid, all_suffix, ext = m.group(1).strip() or "Sans titre", m.group(2), m.group(3) or "", m.group(4) or ""
    cand = f"{base}{all_suffix}{ext}"
    # Doublon dans le dossier : suffixe d'identifiant, allongé jusqu'à être unique
    # (des pages créées le même jour partagent souvent les premiers caractères).
    for n in (4, 8, 12, 32):
        if cand.lower() not in taken:
            break
        cand = f"{base} {uid[:n]}{all_suffix}{ext}"
    return cand


BARE_RE = re.compile(r"^(Export-[0-9a-f-]{36}|[0-9a-f]{32})$")


def plan(root):
    """Ancien chemin absolu -> nouveau chemin absolu, pour tout l'arbre.

    Les dossiers sans nom (« Export-<uuid> », identifiant brut de teamspace)
    disparaissent : leur contenu remonte d'un niveau.
    """
    mapping = {root: root}
    taken_by_dir = {}
    for dirpath, dirnames, filenames in os.walk(root):
        new_dir = mapping[dirpath]
        taken = taken_by_dir.setdefault(new_dir, set())
        entries = sorted(dirnames + filenames)
        taken |= {e.lower() for e in entries if not ID_RE.match(e) and not BARE_RE.match(e)}
        for name in entries:
            old = os.path.join(dirpath, name)
            if name in dirnames and BARE_RE.match(name):
                mapping[old] = new_dir
                continue
            target = clean(name, taken)
            taken.add(target.lower())
            mapping[old] = os.path.join(new_dir, target)
    return mapping


def main(root):
    root = os.path.abspath(root)
    mapping = plan(root)
    missing = set()  # pages visées par un lien mais absentes de l'export

    # 1. Réécrire les liens des .md à leur emplacement actuel, vers les chemins finaux.
    changed = 0
    for old_path, new_path in mapping.items():
        if not old_path.endswith(".md") or not os.path.isfile(old_path):
            continue
        old_dir, new_dir = os.path.dirname(old_path), os.path.dirname(new_path)
        with open(old_path, encoding="utf-8", errors="surrogateescape") as f:
            text = f.read()

        def fix(m):
            href = m.group(2).strip()
            if "://" in href or href.startswith(("#", "mailto:")):
                return m.group(0)
            anchor = ""
            if "#" in href:
                href, anchor = href.split("#", 1)
                anchor = "#" + anchor
            target_old = os.path.normpath(os.path.join(old_dir, unquote(href)))
            target_new = mapping.get(target_old)
            if target_new is None:
                # Page d'index de base que Notion n'a pas exportée : elle sera créée à l'étape 3.
                parent_new = mapping.get(os.path.dirname(target_old))
                if parent_new is None or not target_old.endswith(".md"):
                    return m.group(0)
                target_new = os.path.join(parent_new, clean(os.path.basename(target_old), set()))
                missing.add(target_new)
            rel = os.path.relpath(target_new, new_dir)
            return f"{m.group(1)}{quote(rel)}{anchor}{m.group(3)}"

        new_text = LINK_RE.sub(fix, text)
        if new_text != text:
            with open(old_path, "w", encoding="utf-8", errors="surrogateescape") as f:
                f.write(new_text)
            changed += 1

    # 2. Déplacer chaque fichier vers son chemin final, puis supprimer les dossiers vidés.
    moved = 0
    for old_path, new_path in mapping.items():
        if os.path.isfile(old_path) and old_path != new_path:
            if os.path.exists(new_path):
                raise SystemExit(f"Name collision, nothing was overwritten: {new_path}")
            os.makedirs(os.path.dirname(new_path), exist_ok=True)
            os.rename(old_path, new_path)
            moved += 1
    for dirpath, _, _ in sorted(os.walk(root), key=lambda t: t[0].count(os.sep), reverse=True):
        if dirpath != root and not os.listdir(dirpath):
            os.rmdir(dirpath)
        elif dirpath != root and os.listdir(dirpath) == [".DS_Store"]:
            os.remove(os.path.join(dirpath, ".DS_Store"))
            os.rmdir(dirpath)
    # 3. Pages d'index que Notion n'a pas exportées (bases dont on n'a que le CSV
    #    et le dossier, ou pages visées par un lien) : les recréer.
    candidates = set(missing)
    for dirpath, _, filenames in os.walk(root):
        for fn in filenames:
            if fn.endswith("_all.csv"):
                candidates.add(os.path.join(dirpath, fn[: -len("_all.csv")] + ".md"))
    stubs = 0
    for index in sorted(candidates):
        if os.path.exists(index):
            continue
        dirpath, base = os.path.dirname(index), os.path.basename(index)[:-3]
        csv, sub = base + "_all.csv", os.path.join(dirpath, base)
        if not os.path.isdir(dirpath) or not (os.path.exists(os.path.join(dirpath, csv)) or os.path.isdir(sub)):
            continue
        lines = [f"# {base}", ""]
        if os.path.exists(os.path.join(dirpath, csv)):
            lines += [f"[Tableau complet (CSV)]({quote(csv)})", ""]
        if os.path.isdir(sub):
            for page in sorted(os.listdir(sub)):
                if page.endswith(".md"):
                    lines.append(f"- [{page[:-3]}]({quote(base + '/' + page)})")
        lines += ["", "_Page recreated: the Notion export did not include this index._"]
        with open(index, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        stubs += 1
    files = sum(len(fs) for _, _, fs in os.walk(root))
    print(f"{moved} files moved/renamed, {changed} pages with rewritten links, "
          f"{stubs} database index pages recreated, {files} files in total")


if __name__ == "__main__":
    main(sys.argv[1])
