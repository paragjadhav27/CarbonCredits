"""Compatibility delegator for the canonical backend entrypoint."""

import os
import runpy
import sys


if __name__ == "__main__":
    backend_dir = os.path.join(os.path.dirname(__file__), "backend")
    sys.path.insert(0, backend_dir)
    runpy.run_path(os.path.join(backend_dir, "main.py"), run_name="__main__")
