# Prints the designed guide to PDF with Chrome (two passes: the second fills in the contents page numbers).
# Usage (in tools/guide): python build-pdf.py
import json, os, re, shutil, subprocess, sys
import pymupdf

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '..', '..', 'docs', 'guide')
BUILD = os.path.join(HERE, 'build')
CHROME = next(p for p in [r'C:\Program Files\Google\Chrome\Application\chrome.exe',
                          r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'] if os.path.exists(p))
os.makedirs(BUILD, exist_ok=True)

def html(edition, out, pages=None):
    args = ['node', os.path.join(HERE, 'print.js'), edition, out]
    if pages:
        pj = out + '.pages.json'
        json.dump(pages, open(pj, 'w'))
        args.append(pj)
    subprocess.run(args, check=True, cwd=HERE)

def pdf(src, dst):
    subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--no-pdf-header-footer', '--no-margins',
                    '--virtual-time-budget=4000', '--print-to-pdf=' + dst, 'file:///' + src.replace('\\', '/')],
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def find_pages(path, edition):
    sys.path.insert(0, HERE)
    doc = pymupdf.open(path)
    pages = {}
    for i, pg in enumerate(doc):
        t = pg.get_text()
        if '@@dev@@' in t and 'dev' not in pages:
            pages['dev'] = i + 1
        for n in range(1, 10):
            if ('@@p%d@@' % n) in t and ('p%d' % n) not in pages:
                pages['p%d' % n] = i + 1
        for m in re.findall(r'@@s(\d+)@@', t):
            pages.setdefault('s' + m, i + 1)
    return pages

# the graphic organizer as a picture (Word edition) and for the Help page
subprocess.run(['node', os.path.join(HERE, 'organizer.js')], check=True, cwd=HERE)
subprocess.run([CHROME, '--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=2', '--window-size=1600,1080',
                '--screenshot=' + os.path.join(BUILD, 'organizer.png'), 'file:///' + os.path.join(BUILD, 'organizer.html').replace('\\', '/')],
               check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
shutil.copy(os.path.join(BUILD, 'organizer.svg'), os.path.join(HERE, '..', '..', 'public', 'img', 'bims-organizer.svg'))

for edition, name in [('full', 'Mandaug-BIMS-User-Guide'), ('residents', 'Mandaug-BIMS-Guide-for-Residents')]:
    src = os.path.join(BUILD, name + '.html')
    dst = os.path.join(OUT, name + '.pdf')
    html(edition, src)
    pdf(src, dst)
    pages = find_pages(dst, edition)
    html(edition, src, pages)
    pdf(src, dst)
    print(name, 'pages:', len(pymupdf.open(dst)), pages)

# Full-page designed pages (cover, profile, part dividers, back cover) as pictures for the Word edition.
IMG = os.path.join(BUILD, 'img')
os.makedirs(IMG, exist_ok=True)
for edition, name in [('full', 'Mandaug-BIMS-User-Guide'), ('residents', 'Mandaug-BIMS-Guide-for-Residents')]:
    doc = pymupdf.open(os.path.join(OUT, name + '.pdf'))
    keys = {}
    for i, pg in enumerate(doc):
        t = pg.get_text()
        key = None
        if i == 0: key = 'cover'
        elif i == len(doc) - 1: key = 'back'
        elif '@@dev@@' in t: key = 'dev1'
        elif 'IN HIS OWN WORDS' in t.replace(' ', '') or 'INHISOWNWORDS' in t.replace(' ', '').replace('\n', ''): key = 'dev2'
        else:
            for n in range(1, 10):
                if ('@@p%d@@' % n) in t: key = 'p%d' % n
        if key:
            pg.get_pixmap(dpi=150).save(os.path.join(IMG, '%s-%s.png' % (edition, key)))
            keys[key] = i + 1
    print(edition, 'images:', sorted(keys))
subprocess.run(['node', os.path.join(HERE, 'make.js')], check=True, cwd=HERE)
