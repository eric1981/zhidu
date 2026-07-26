"""arxiv 论文拉取: metadata + PDF 文本提取 (复用自 P0)"""
import os
import re
import tempfile
import arxiv
import fitz  # PyMuPDF
import requests


def normalize_arxiv_id(paper_id: str) -> str:
    if not paper_id:
        raise ValueError("空的 arxiv id")
    m = re.search(r"(\d{4}\.\d{4,5})(v\d+)?", paper_id)
    if not m:
        raise ValueError(f"无法识别 arxiv id: {paper_id}")
    return m.group(0)


def fetch_paper(paper_id: str) -> dict:
    aid = normalize_arxiv_id(paper_id)
    print(f"[fetch] 拉取 arxiv 论文: {aid}")

    client = arxiv.Client()
    search = arxiv.Search(id_list=[aid])
    results = list(client.results(search))
    if not results:
        raise RuntimeError(f"arxiv 上找不到: {aid}")

    paper = results[0]
    pdf_url = paper.pdf_url

    with tempfile.TemporaryDirectory() as tmpdir:
        pdf_path = os.path.join(tmpdir, f"{aid}.pdf")
        print(f"[fetch] 下载 PDF: {pdf_url}")
        _download_pdf(pdf_url, pdf_path)
        full_text = _extract_text_from_pdf(pdf_path)

    return {
        "arxiv_id": aid,
        "title": paper.title,
        "authors": [a.name for a in paper.authors],
        "abstract": paper.summary,
        "categories": [c for c in paper.categories],
        "published": paper.published.strftime("%Y-%m-%d"),
        "pdf_url": pdf_url,
        "full_text": full_text,
    }


def search_latest(categories: list, max_results: int = 5) -> list:
    """按领域拉取最新论文 metadata (不含正文)"""
    print(f"[fetch] 拉取最新论文: categories={categories} max={max_results}")
    client = arxiv.Client()
    query = " OR ".join(f"cat:{c}" for c in categories)
    search = arxiv.Search(query=query, max_results=max_results, sort_by=arxiv.SortCriterion.SubmittedDate)
    out = []
    for paper in client.results(search):
        out.append({
            "arxiv_id": paper.entry_id.split("/abs/")[-1],
            "title": paper.title,
            "authors": [a.name for a in paper.authors],
            "abstract": paper.summary,
            "categories": [c for c in paper.categories],
            "published": paper.published.strftime("%Y-%m-%d"),
            "pdf_url": paper.pdf_url,
        })
    return out


def _download_pdf(url: str, dest: str) -> None:
    headers = {"User-Agent": "arxiv-reader/0.1 (research prototype)"}
    last_err = None
    for attempt in range(3):
        try:
            resp = requests.get(url, headers=headers, timeout=(15, 300), stream=True)
            resp.raise_for_status()
            with open(dest, "wb") as f:
                for chunk in resp.iter_content(chunk_size=65536):
                    if chunk:
                        f.write(chunk)
            return
        except (requests.exceptions.Timeout, requests.exceptions.ConnectionError) as e:
            last_err = e
            print(f"[fetch] 下载失败 attempt {attempt+1}/3: {e}")
    raise RuntimeError(f"PDF 下载重试 3 次仍失败: {last_err}")


def _extract_text_from_pdf(pdf_path: str) -> str:
    doc = fitz.open(pdf_path)
    parts = [page.get_text("text") for page in doc]
    doc.close()
    raw = "\n".join(parts)
    text = re.sub(r"-\n(\w)", r"\1", raw)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def truncate_for_llm(text: str, abstract: str, max_chars: int = 30000) -> str:
    if len(text) <= max_chars:
        return text
    head = text[: int(max_chars * 0.75)]
    tail = text[-int(max_chars * 0.25):]
    return head + "\n\n[... 中间部分省略 ...]\n\n" + tail
