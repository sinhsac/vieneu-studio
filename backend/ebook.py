"""Smart E-book importer (EPUB, DOCX, PDF, TXT, MD) & Multi-Voice Novel dialogue splitter."""
from __future__ import annotations

import html
import re
import xml.etree.ElementTree as ET
import zipfile
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from backend.audiobook import split_into_chapters


class _SimpleXHTMLTextExtractor(HTMLParser):
    BLOCK_TAGS = {"p", "div", "br", "h1", "h2", "h3", "h4", "h5", "li", "blockquote", "section", "tr"}
    SKIP_TAGS = {"script", "style", "head", "nav"}

    def __init__(self) -> None:
        super().__init__()
        self._skip = 0
        self._in_heading = False
        self.headings: List[str] = []
        self._cur_heading: List[str] = []
        self.paragraphs: List[str] = []
        self._cur: List[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS:
            self._skip += 1
        elif t in ("h1", "h2", "h3"):
            self._flush()
            self._in_heading = True
        elif t in self.BLOCK_TAGS and self._skip == 0:
            self._flush()

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in self.SKIP_TAGS and self._skip > 0:
            self._skip -= 1
        elif t in ("h1", "h2", "h3") and self._in_heading:
            h = re.sub(r"\s+", " ", html.unescape("".join(self._cur_heading))).strip()
            self._cur_heading.clear()
            self._in_heading = False
            if h:
                self.headings.append(h)
                self.paragraphs.append(h)
        elif t in self.BLOCK_TAGS and self._skip == 0:
            self._flush()

    def handle_data(self, data: str) -> None:
        if self._skip > 0:
            return
        if self._in_heading:
            self._cur_heading.append(data)
        else:
            self._cur.append(data)

    def _flush(self) -> None:
        s = re.sub(r"\s+", " ", html.unescape("".join(self._cur))).strip()
        self._cur.clear()
        if s:
            self.paragraphs.append(s)


def _strip_ns(tag: str) -> str:
    return tag.split("}", 1)[-1] if "}" in tag else tag


def extract_epub(path: Path) -> Dict[str, Any]:
    """Pure-stdlib EPUB extractor reading OPF spine order, title, author, and chapters."""
    book_title = path.stem
    author = ""
    chapters: List[Dict[str, str]] = []

    with zipfile.ZipFile(path, "r") as zf:
        names = set(zf.namelist())
        opf_path: Optional[str] = None

        if "META-INF/container.xml" in names:
            try:
                root = ET.fromstring(zf.read("META-INF/container.xml"))
                for elem in root.iter():
                    if _strip_ns(elem.tag) == "rootfile" and elem.attrib.get("full-path"):
                        opf_path = elem.attrib["full-path"]
                        break
            except Exception:
                pass

        if not opf_path:
            opf_path = next((n for n in sorted(names) if n.lower().endswith(".opf")), None)

        ordered_docs: List[str] = []
        if opf_path and opf_path in names:
            opf_dir = str(Path(opf_path).parent)
            if opf_dir == ".":
                opf_dir = ""
            opf_root = ET.fromstring(zf.read(opf_path))

            manifest: Dict[str, str] = {}
            spine_ids: List[str] = []

            for elem in opf_root.iter():
                tag = _strip_ns(elem.tag)
                if tag == "title" and (elem.text or "").strip() and book_title == path.stem:
                    book_title = elem.text.strip()
                elif tag == "creator" and (elem.text or "").strip() and not author:
                    author = elem.text.strip()
                elif tag == "item":
                    iid = elem.attrib.get("id", "")
                    href = elem.attrib.get("href", "")
                    mtype = elem.attrib.get("media-type", "")
                    if iid and href and ("html" in mtype or href.lower().endswith((".xhtml", ".html", ".htm"))):
                        full = f"{opf_dir}/{href}".lstrip("/") if opf_dir else href
                        manifest[iid] = full
                elif tag == "itemref":
                    idref = elem.attrib.get("idref", "")
                    if idref:
                        spine_ids.append(idref)

            for sid in spine_ids:
                doc_p = manifest.get(sid)
                if doc_p and doc_p in names:
                    ordered_docs.append(doc_p)

        if not ordered_docs:
            ordered_docs = [
                n for n in sorted(names)
                if n.lower().endswith((".xhtml", ".html", ".htm")) and "nav" not in n.lower() and "toc" not in n.lower()
            ]

        for doc_p in ordered_docs:
            try:
                raw_html = zf.read(doc_p).decode("utf-8", errors="replace")
            except Exception:
                continue
            parser = _SimpleXHTMLTextExtractor()
            parser.feed(raw_html)
            parser._flush()
            if not parser.paragraphs:
                continue
            body_paras = list(parser.paragraphs)
            heading = parser.headings[0] if parser.headings else ""
            if heading and body_paras and body_paras[0] == heading:
                body_paras = body_paras[1:]
            body_text = "\n\n".join(body_paras).strip()
            if len(body_text) < 20:
                continue
            ch_title = heading or f"Chapter {len(chapters) + 1}"
            chapters.append({"title": ch_title[:120], "text": body_text})

    if not chapters:
        raise ValueError("Could not extract readable chapters from EPUB file.")

    return {"title": book_title, "author": author, "chapters": chapters}


def extract_docx(path: Path) -> Dict[str, Any]:
    """Pure-stdlib DOCX extractor splitting chapters by Heading 1/2 styles or chapter regex."""
    book_title = path.stem
    author = ""
    paragraphs: List[Tuple[bool, str]] = []

    with zipfile.ZipFile(path, "r") as zf:
        if "docProps/core.xml" in zf.namelist():
            try:
                core = ET.fromstring(zf.read("docProps/core.xml"))
                for elem in core.iter():
                    tag = _strip_ns(elem.tag)
                    if tag == "title" and (elem.text or "").strip():
                        book_title = elem.text.strip()
                    elif tag == "creator" and (elem.text or "").strip():
                        author = elem.text.strip()
            except Exception:
                pass

        if "word/document.xml" not in zf.namelist():
            raise ValueError("Invalid DOCX archive (missing word/document.xml).")

        root = ET.fromstring(zf.read("word/document.xml"))
        for p in root.iter():
            if _strip_ns(p.tag) != "p":
                continue
            is_heading = False
            texts: List[str] = []
            for child in p.iter():
                ctag = _strip_ns(child.tag)
                if ctag == "pStyle":
                    val = next((v for k, v in child.attrib.items() if k.endswith("val")), "")
                    if val.lower().startswith(("heading1", "heading2", "title", "heading 1", "heading 2")):
                        is_heading = True
                elif ctag == "t" and child.text:
                    texts.append(child.text)
            line = re.sub(r"\s+", " ", "".join(texts)).strip()
            if line:
                paragraphs.append((is_heading, line))

    if not paragraphs:
        raise ValueError("DOCX file contains no readable text.")

    has_headings = sum(1 for h, _ in paragraphs if h) >= 2
    if has_headings:
        chapters: List[Dict[str, str]] = []
        cur_title = "Opening"
        cur_lines: List[str] = []
        for is_h, line in paragraphs:
            if is_h:
                if cur_lines:
                    chapters.append({"title": cur_title[:120], "text": "\n\n".join(cur_lines)})
                    cur_lines = []
                cur_title = line
            else:
                cur_lines.append(line)
        if cur_lines:
            chapters.append({"title": cur_title[:120], "text": "\n\n".join(cur_lines)})
        if chapters:
            return {"title": book_title, "author": author, "chapters": chapters}

    full_text = "\n\n".join(line for _, line in paragraphs)
    return {"title": book_title, "author": author, "chapters": split_into_chapters(full_text)}


def extract_ebook(path: Path, filename: str) -> Dict[str, Any]:
    """Import .epub, .docx, .pdf, .txt, or .md into {title, author, chapters}."""
    ext = Path(filename or path.name).suffix.lower()
    if ext == ".epub":
        return extract_epub(path)
    if ext == ".docx":
        return extract_docx(path)
    if ext == ".pdf":
        text = ""
        title = Path(filename).stem
        author = ""
        try:
            import fitz  # PyMuPDF
            doc = fitz.open(str(path))
            meta = doc.metadata or {}
            if meta.get("title"):
                title = str(meta["title"]).strip()
            if meta.get("author"):
                author = str(meta["author"]).strip()
            pages = []
            for page in doc:
                pg = page.get_text("text").strip()
                # Strip isolated page numbers on first/last line
                lines = [ln for ln in pg.splitlines() if not re.fullmatch(r"\s*[-–—]?\s*\d{1,4}\s*[-–—]?\s*", ln)]
                cleaned = "\n".join(lines).strip()
                if cleaned:
                    pages.append(cleaned)
            doc.close()
            text = "\n\n".join(pages)
        except ImportError:
            try:
                from pypdf import PdfReader  # type: ignore
                reader = PdfReader(str(path))
                pages = [(p.extract_text() or "").strip() for p in reader.pages]
                text = "\n\n".join(pg for pg in pages if pg)
            except ImportError:
                raise ValueError("PDF import requires PyMuPDF or pypdf (install with: uv sync --extra pdf).")
        if not text.strip():
            raise ValueError("PDF contains no extractable text (scanned PDF?).")
        return {"title": title, "author": author, "chapters": split_into_chapters(text)}

    raw = path.read_text(encoding="utf-8-sig", errors="replace").strip()
    if not raw:
        raise ValueError("Uploaded file is empty.")
    return {"title": Path(filename).stem, "author": "", "chapters": split_into_chapters(raw)}


_QUOTE_RE = re.compile(r'([“"«][^”"»]{2,}[”"»])')


def split_novel_dialogue_segments(text: str) -> List[Dict[str, str]]:
    """Split novel text into alternating 'narrator' and 'dialogue' segments for multi-voice audiobook mode."""
    raw = (text or "").replace("\r\n", "\n").strip()
    if not raw:
        return []

    segments: List[Dict[str, str]] = []

    def _push(role: str, chunk: str) -> None:
        c = chunk.strip()
        if not c:
            return
        # Merge consecutive segments of the same role
        if segments and segments[-1]["role"] == role:
            segments[-1]["text"] = f"{segments[-1]['text']}\n{c}"
        else:
            segments.append({"role": role, "text": c})

    for para in raw.split("\n"):
        line = para.strip()
        if not line:
            continue
        # Leading em-dash / en-dash / hyphen dialogue convention in Vietnamese/French novels: "— Xin chào!"
        if re.match(r"^(?:(?:—|–)\s*\S|-\s+\S)", line):
            spoken = re.sub(r"^(?:—|–|-)\s*", "", line).strip()
            _push("dialogue", spoken)
            continue

        pos = 0
        for m in _QUOTE_RE.finditer(line):
            before = line[pos : m.start()].strip()
            if before:
                _push("narrator", before)
            quoted = m.group(1).strip('“”"«» ').strip()
            if quoted:
                _push("dialogue", quoted)
            pos = m.end()
        tail = line[pos:].strip()
        if tail:
            _push("narrator", tail)

    return segments
