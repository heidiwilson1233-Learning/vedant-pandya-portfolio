#!/usr/bin/env python3
"""Idempotent generator: patches static workshop export with audit fixes.
Re-run after any rebuild. Source of truth: workshop/audit/catalog.json + audit-fix.js/css"""
import glob, json, os, re
ROOT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'workshop')
cat = json.load(open(f'{ROOT}/audit/catalog.json'))
inject = ('<link rel="stylesheet" href="/workshop/audit/audit-fix.css">'
          f'<script>window.__CATALOG__={json.dumps(cat)}</script>'
          '<script defer src="/workshop/audit/audit-fix.js"></script>')
changed = 0
paths = []
for dp, dn, fn in os.walk(ROOT):
    dn[:] = [d for d in dn if d not in ('_next', 'admin', 'audit')]
    paths += [os.path.join(dp, f) for f in fn if f.endswith('.html')]
for path in paths:
    h = open(path, encoding='utf-8', errors='ignore').read(); orig = h
    # enrol links carry offering id (course detail pages)
    m = re.search(r'/courses/([^/]+)/index\.html$', path)
    if m:
        h = h.replace('href="/workshop/enroll"', f'href="/workshop/enroll?offering={m.group(1)}"')
        h = h.replace('href="/workshop/enroll/"', f'href="/workshop/enroll?offering={m.group(1)}"')
    # remove editing notes / placeholders / duplicate module numbers
    h = h.replace(' — flagged for review', '').replace('flagged for review', 'introductory coverage')
    h = h.replace('Tools named in the module curriculum', 'Tools are introduced in the modules below')
    h = re.sub(r'\b(\d{2}) \1 ·', r'\1 ·', h)
    h = h.replace('Explore all 9 courses', 'Explore courses and programs')
    if 'rel="icon"' not in h and '</head>' in h:
        h = h.replace('</head>', '<link rel="icon" type="image/svg+xml" href="/workshop/favicon.svg"/></head>', 1)
    if 'audit-fix.js' not in h and '</body>' in h:
        h = h.replace('</body>', inject + '</body>')
    if h != orig:
        open(path, 'w', encoding='utf-8').write(h); changed += 1
print('patched', changed, 'html files;', len(cat), 'offerings')
