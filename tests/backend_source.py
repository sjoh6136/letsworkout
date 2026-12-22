"""Combined AST view of the modular backend for source-level regression tests."""

import ast
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
BACKEND_FILES = [
    ROOT / "app/common.py",
    ROOT / "app/errors.py",
    ROOT / "app/sheets_store.py",
    ROOT / "app/auth.py",
    ROOT / "app/logs.py",
    ROOT / "app/state.py",
    ROOT / "app/routines.py",
    ROOT / "app/progression.py",
    ROOT / "app/routes/auth.py",
    ROOT / "app/routes/settings.py",
    ROOT / "app/routes/history.py",
    ROOT / "app/routes/workout.py",
    ROOT / "app/routes/gym.py",
    ROOT / "app/routes/health.py",
    ROOT / "app/factory.py",
]


def _without_future_imports(text):
    return "\n".join(
        line for line in text.splitlines()
        if not line.startswith("from __future__ import")
    )


SOURCE_TEXT = "\n\n".join(
    _without_future_imports(path.read_text(encoding="utf-8-sig"))
    for path in BACKEND_FILES
)
SOURCE = ast.parse(SOURCE_TEXT)
