"""Generate the two copyright-free test PDFs of the clean-machine test.

Usage: python make_test_pdfs.py OUT_DIR, then print each HTML file to PDF with
headless Chrome (--headless=new --no-pdf-header-footer --print-to-pdf=...).
short: 2 pages; long: 20 pages (three 8-page chunks). Text, a table and a
simple equation per page; the words are generated, not copied.
"""
import random, sys
random.seed(7)
W = ("the model reads each page and keeps the native text layer when it is reliable while tables figures and equations "
     "are detected by layout analysis so that the Markdown output follows the reading order of the document and remains "
     "easy to edit in a notes application the test checks that installation conversion stopping and resuming all work").split()
def para(n=90):
    w = [random.choice(W) for _ in range(n)]; w[0] = w[0].capitalize(); return " ".join(w) + "."
def page(i):
    rows = "".join(f"<tr><td>Item {i}.{r}</td><td>{random.randint(1,99)}</td><td>{random.random():.3f}</td></tr>" for r in range(5))
    return (f"<h2>Section {i}</h2><p>{para()}</p><p>{para()}</p>"
            f"<p class=eq><i>E</i> = <i>m</i><i>c</i><sup>2</sup> &nbsp;&nbsp; (eq. {i})</p><p>{para()}</p>"
            f"<table><tr><th>Name</th><th>Count</th><th>Ratio</th></tr>{rows}</table><p>{para(70)}</p>")
def doc(title, n):
    css = "body{font-family:Georgia,serif;font-size:12pt;margin:2cm} section{page-break-after:always} .eq{text-align:center;font-size:14pt} table{border-collapse:collapse;margin:1em auto} td,th{border:1px solid #444;padding:3px 10px}"
    body = "".join(f"<section>{page(i+1)}</section>" for i in range(n))
    return f"<!doctype html><html><head><meta charset=utf-8><title>{title}</title><style>{css}</style></head><body><h1>{title}</h1>{body}</body></html>"
out = sys.argv[1]
open(f"{out}/short.html","w",encoding="utf-8").write(doc("Markmill test document (short)", 2))
open(f"{out}/long.html","w",encoding="utf-8").write(doc("Markmill test document (long)", 20))
