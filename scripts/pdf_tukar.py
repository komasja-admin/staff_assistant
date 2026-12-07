"""
Penukar PDF untuk AI Staff Assistant (tanpa AI).

  python pdf_tukar.py semak                 -> cetak "ok" jika pustaka tersedia
  python pdf_tukar.py docx IN.pdf OUT.docx  -> PDF ke Word (pdf2docx); cetak JSON {"halaman", "aksara"}
  python pdf_tukar.py jadual IN.pdf         -> cetak JSON jadual setiap halaman (PyMuPDF)

Pasang: pip install pdf2docx   (PyMuPDF dipasang bersama)
"""

import contextlib
import json
import logging
import sys
import warnings

warnings.filterwarnings("ignore")
logging.disable(logging.CRITICAL)


def out(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False))
    sys.stdout.flush()


def text_chars(doc):
    return sum(len("".join(p.get_text("text").split())) for p in doc)


def cmd_semak():
    import pdf2docx  # noqa: F401
    import pymupdf  # noqa: F401

    print("ok")


def fix_full_width_lines():
    """pdf2docx menganggap satu baris penuh lebar sebagai 'tengah' (jarak kiri = jarak kanan).
    Baris begini sebenarnya teks biasa; tukar kepada 'justify' supaya ia tidak jadi terpusat bila diedit."""
    try:
        from pdf2docx.common.share import TextAlignment
        from pdf2docx.text.TextBlock import TextBlock
    except Exception:
        return
    original = TextBlock._parse_alignment

    def patched(self, bbox, text_direction_param, *args, **kwargs):
        result = original(self, bbox, text_direction_param, *args, **kwargs)
        if result == TextAlignment.CENTER:
            idx0, idx1, _ = text_direction_param
            width = abs(bbox[idx1] - bbox[idx0])
            if width and self.left_space < 0.03 * width and self.right_space < 0.03 * width:
                return TextAlignment.JUSTIFY
        return result

    TextBlock._parse_alignment = patched


def cmd_docx(src, dst):
    import pymupdf
    from pdf2docx import Converter

    fix_full_width_lines()

    with pymupdf.open(src) as doc:
        pages, chars = doc.page_count, text_chars(doc)
    # pdf2docx mencetak log; alihkan ke stderr supaya stdout hanya JSON.
    with contextlib.redirect_stdout(sys.stderr):
        cv = Converter(src)
        try:
            cv.convert(dst, multi_processing=False)
        finally:
            cv.close()
    out({"halaman": pages, "aksara": chars})


def clean(v):
    if v is None:
        return ""
    return " ".join(str(v).split())


def lines_as_rows(page):
    """Untuk halaman tanpa jadual bergaris: susun perkataan ikut baris dan pecah kepada sel
    apabila jarak antara perkataan besar (jadual tanpa garisan)."""
    words = page.get_text("words")  # x0, y0, x1, y1, teks, blok, baris, no
    rows = {}
    for w in words:
        rows.setdefault((w[5], w[6]), []).append(w)
    result = []
    for key in sorted(rows, key=lambda k: (min(w[1] for w in rows[k]), min(w[0] for w in rows[k]))):
        ws = sorted(rows[key], key=lambda w: w[0])
        cells, cur, last_x1 = [], [], None
        for w in ws:
            height = max(w[3] - w[1], 1)
            if last_x1 is not None and w[0] - last_x1 > height * 1.5:
                cells.append(" ".join(cur))
                cur = []
            cur.append(w[4])
            last_x1 = w[2]
        if cur:
            cells.append(" ".join(cur))
        result.append(cells)
    return result


def cmd_jadual(src):
    import pymupdf

    pages = []
    with pymupdf.open(src) as doc:
        chars = text_chars(doc)
        for i, page in enumerate(doc, start=1):
            tables = []
            try:
                found = page.find_tables()
                for t in found.tables:
                    rows = [[clean(c) for c in r] for r in t.extract()]
                    rows = [r for r in rows if any(r)]
                    if rows:
                        tables.append(rows)
            except Exception:
                pass
            pages.append({"halaman": i, "jadual": tables, "baris": [] if tables else lines_as_rows(page)})
    out({"aksara": chars, "halaman": pages})


def main():
    args = sys.argv[1:]
    if args[:1] == ["semak"]:
        cmd_semak()
    elif args[:1] == ["docx"] and len(args) == 3:
        cmd_docx(args[1], args[2])
    elif args[:1] == ["jadual"] and len(args) == 2:
        cmd_jadual(args[1])
    else:
        sys.stderr.write(__doc__)
        sys.exit(2)


if __name__ == "__main__":
    main()
