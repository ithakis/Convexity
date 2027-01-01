"""The page's script, as the browser runs it: every file of ``static/js`` that
index.html loads, in order. For the tests that read it as text."""

import re
from pathlib import Path

STATIC = Path(__file__).resolve().parent.parent / "src" / "convexity" / "static"
INDEX = (STATIC / "index.html").read_text(encoding="utf-8")
JS_FILES = re.findall(r'<script src="/static/(js/[\w-]+\.js)">', INDEX)
APP_JS = "\n".join((STATIC / f).read_text(encoding="utf-8") for f in JS_FILES)
