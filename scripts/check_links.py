#!/usr/bin/env python3
"""Counts the internal links of the .md pages and lists the ones that lead nowhere.

Usage: python3 scripts/check_links.py <folder>
"""
import os
import re
import sys
from urllib.parse import unquote

root = sys.argv[1]
total = broken = 0
for d, _, fs in os.walk(root):
    for f in fs:
        if not f.endswith(".md"):
            continue
        with open(os.path.join(d, f), encoding="utf-8", errors="replace") as fh:
            text = fh.read()
        for h in re.findall(r"\]\(((?:[^()\n]|\([^()\n]*\))+)\)", text):
            h = h.strip()
            if "://" in h or h.startswith(("#", "mailto:", "tel:")):
                continue
            total += 1
            if not os.path.exists(os.path.normpath(os.path.join(d, unquote(h.split("#")[0])))):
                broken += 1
                print("BROKEN", os.path.relpath(os.path.join(d, f), root), "->", h)
print(f"{total} internal links, {broken} broken")
