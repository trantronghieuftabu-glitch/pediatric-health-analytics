"""Compile SQLAlchemy Boolean identity predicates as valid T-SQL predicates.

SQL Server has BIT but no IS TRUE / IS FALSE syntax. Keep nullable IS NOT
semantics, without scattering engine checks through business queries.
"""
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.sql.elements import BinaryExpression, True_, False_
from sqlalchemy.sql import operators


@compiles(BinaryExpression, "mssql")
def boolean_identity(expression, compiler, **kwargs):
    if expression.operator not in (operators.is_, operators.is_not) or not isinstance(expression.right, (True_, False_)):
        return compiler.visit_binary(expression, **kwargs)
    left = compiler.process(expression.left, **kwargs)
    value = "1" if isinstance(expression.right, True_) else "0"
    if expression.operator is operators.is_not:
        return f"({left} IS NULL OR {left} <> {value})"
    return f"({left} IS NOT NULL AND {left} = {value})"
