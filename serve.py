"""WSGI entry point and backwards-compatible backend exports."""

from __future__ import annotations

import os

from app.factory import create_app
from app.services import *  # noqa: F401,F403 - compatibility for tools/tests


app = create_app()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8080"))
    app.run(host="0.0.0.0", port=port)
