"""Retired launcher. Graduation now uses the standard Uvicorn dev command."""
import sys

if __name__ == "__main__":
    print("Use: uvicorn app.main:app --reload --port 8000 (Graduation Parent: Count V2).", file=sys.stderr)
    raise SystemExit(2)
