#!/usr/bin/env python3
"""Compress TOC placeholder paragraph spacing so the TOC fits on one page."""
import sys
import zipfile
import shutil
import re

path = sys.argv[1]
tmp = path + '.tmp'
shutil.copy(path, tmp)

with zipfile.ZipFile(tmp, 'r') as z:
    doc = z.read('word/document.xml').decode('utf-8')
    names = z.namelist()

# TOC placeholder paragraphs use pStyle TOC1/TOC2/TOC3 — tighten their spacing
# pattern: <w:pStyle w:val="TOC1"/> ... <w:spacing .../>
def tighten(m):
    seg = m.group(0)
    # remove existing spacing element in this pPr and inject compact one
    seg = re.sub(r'<w:spacing[^/]*/>', '', seg)
    return seg.replace('<w:pStyle', '<w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:pStyle', 1)

doc2 = re.sub(
    r'<w:pPr>(?:(?!</w:pPr>).)*?<w:pStyle w:val="TOC[123]"/>(?:(?!</w:pPr>).)*?</w:pPr>',
    tighten, doc, flags=re.S,
)

with zipfile.ZipFile(tmp, 'r') as zin, zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as zout:
    for item in zin.infolist():
        data = zin.read(item.filename)
        if item.filename == 'word/document.xml':
            data = doc2.encode('utf-8')
        zout.writestr(item, data)

import os
os.remove(tmp)
print('TOC spacing tightened:', doc.count('<w:pStyle w:val="TOC') , '->', doc2.count('<w:pStyle w:val="TOC'))
