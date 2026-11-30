from __future__ import annotations

import re
from pathlib import Path

import streamlit as st
import streamlit.components.v1 as components

BASE_DIR = Path(__file__).resolve().parent

CANDIDATE_HTML_PATHS = [
    BASE_DIR / "simulator.html",
    BASE_DIR / "public" / "simulator.html",
    BASE_DIR / "dist" / "index.html",
    BASE_DIR / "public" / "index.html",
    BASE_DIR / "index.html",
]


def _inline_local_assets(html_text: str, html_dir: Path) -> str:
    """dist/index.html 등에서 참조하는 로컬 CSS/JS 번들을 단일 HTML로 인라인 처리합니다."""
    resolved_root = html_dir.resolve()

    def replace_css(match: re.Match[str]) -> str:
        href = match.group(1).lstrip("/")
        asset_path = (html_dir / href).resolve()
        if asset_path.is_file() and str(asset_path).startswith(str(resolved_root)):
            css = asset_path.read_text(encoding="utf-8").replace("</style", "<\\/style")
            return f"<style>\n{css}\n</style>"
        return match.group(0)

    def replace_js(match: re.Match[str]) -> str:
        src = match.group(1).lstrip("/")
        asset_path = (html_dir / src).resolve()
        if asset_path.is_file() and str(asset_path).startswith(str(resolved_root)):
            js = asset_path.read_text(encoding="utf-8").replace("</script", "<\\/script")
            return f'<script type="module">\n{js}\n</script>'
        return match.group(0)

    html_text = re.sub(
        r'<link\b[^>]*rel=["\']stylesheet["\'][^>]*href=["\']([^"\']+)["\'][^>]*>',
        replace_css,
        html_text,
    )
    html_text = re.sub(
        r'<script\b[^>]*type=["\']module["\'][^>]*src=["\']([^"\']+)["\'][^>]*></script>',
        replace_js,
        html_text,
    )
    return html_text


def find_simulator_html() -> tuple[Path | None, str | None, bool]:
    """루트, public/, dist/ 경로를 순회하여 HTML 시뮬레이터 파일을 안전하게 탐색합니다."""
    for candidate in CANDIDATE_HTML_PATHS:
        if not candidate.is_file():
            continue
        raw_html = candidate.read_text(encoding="utf-8")
        # 루트 index.html이 Vite 개발 엔트리(/src/main.tsx)인 경우 단독 실행이 불가하므로 우선 건너뜀
        if candidate == BASE_DIR / "index.html" and "/src/main.tsx" in raw_html:
            continue
        return candidate, _inline_local_assets(raw_html, candidate.parent), False

    root_index = BASE_DIR / "index.html"
    if root_index.is_file():
        return root_index, root_index.read_text(encoding="utf-8"), True

    return None, None, False


def main() -> None:
    st.set_page_config(
        page_title="엔탈피 공조 시뮬레이터",
        page_icon="🌿",
        layout="wide",
        initial_sidebar_state="collapsed",
    )

    st.markdown(
        """
        <style>
            .block-container {
                padding-top: 0.5rem;
                padding-bottom: 0.5rem;
                padding-left: 0.75rem;
                padding-right: 0.75rem;
                max-width: 100%;
            }
            header[data-testid="stHeader"] {
                height: 2.25rem;
                background: transparent;
            }
            iframe[title="st.iframe"],
            div[data-testid="stHtml"] iframe {
                width: 100% !important;
                border: none !important;
            }
        </style>
        """,
        unsafe_allow_html=True,
    )

    html_path, html_content, is_unbundled_vite = find_simulator_html()

    if html_path is None or html_content is None:
        searched_list = "\n".join(f"- `{p.relative_to(BASE_DIR)}`" for p in CANDIDATE_HTML_PATHS)
        st.error("HTML 시뮬레이터 파일을 찾을 수 없습니다.")
        st.info(
            "아래 경로 중 한 곳에 `simulator.html` 또는 빌드된 `index.html` 파일을 배치해 주세요.\n\n"
            f"{searched_list}"
        )
        return

    if is_unbundled_vite:
        st.warning(
            f"찾은 `{html_path.name}` 파일은 Vite 개발용 엔트리(`/src/main.tsx`)여서 단독 HTML로 실행할 수 없습니다. "
            "`public/simulator.html` 또는 `simulator.html` (단일 번들 HTML)을 배치해 주세요."
        )
        return

    components.html(html_content, height=1360, scrolling=True)


if __name__ == "__main__":
    main()
