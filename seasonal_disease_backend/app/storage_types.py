"""Portable Unicode and microsecond timestamp storage; SQLite files stay untouched."""
from sqlalchemy import Unicode, UnicodeText, DateTime as SQLDateTime
from sqlalchemy.dialects.mssql import DATETIME2

String = Unicode
Text = UnicodeText
DateTime = SQLDateTime().with_variant(DATETIME2(precision=6), "mssql")
