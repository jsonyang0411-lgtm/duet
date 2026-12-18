"""One bounded Python calculation. Interpret a small AST, never execute Python bytecode from input.

Values are scalars, lists and dictionaries. No attribute lookup, mutation, callables
as values, imports, file handles, dynamic dispatch on user types or ambient globals.
"""
from __future__ import annotations

import ast
import json
import operator
import re
import sys
import tracemalloc
from decimal import Decimal, Inexact, getcontext

MAX_BYTES = 512 * 1024
MAX_REPORT = 12000
MAX_MEMORY = 64 * 1024 * 1024
MAX_STEPS = 150000
OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv}
COMPARE = {ast.Eq: operator.eq, ast.NotEq: operator.ne, ast.Lt: operator.lt,
           ast.LtE: operator.le, ast.Gt: operator.gt, ast.GtE: operator.ge}


class Denied(Exception):
    pass


def restrict(event, args):
    if event in ("open", "exec", "compile", "import", "builtins.breakpoint") or event.startswith(
            ("os.", "socket.", "subprocess.", "ctypes.", "shutil.", "winreg.", "sys.")):
        raise Denied()


def number(x):
    if type(x) in (int, str) and re.fullmatch(r"[+-]?[0-9]{1,30}(?:\.[0-9]{1,12})?", str(x)):
        x = Decimal(x)
    if type(x) is not Decimal or not x.is_finite() or not -60 <= x.adjusted() <= 60:
        raise Denied("数值格式或范围不支持。")
    return x


def index(rows, key, value, aggregate=True):
    result = {}
    if not isinstance(rows, list):
        raise Denied()
    for row in rows:
        k, v = row[key], number(row[value])
        if not isinstance(k, str) or not k.strip():
            raise Denied("分组键不能为空。")
        if k in result and not aggregate:
            raise Denied("同一个键有多行，不能直接比价，请先分组。")
        result[k] = number(result.get(k, 0) + v)
    return result


def difference(a, b, key, value, prices=False):
    left, right = (index(rows, key, value, not prices) for rows in (a, b))
    keys = dict.fromkeys([*left, *right])
    if prices:
        return [{key: k, "左表": left.get(k), "右表": right.get(k)} for k in keys if left.get(k) != right.get(k)]
    return {k: number(left.get(k, 0) - right.get(k, 0)) for k in keys}


def total(items):
    if not isinstance(items, list):
        raise Denied()
    return number(sum((number(x) for x in items), Decimal(0)))


FUNCTIONS = {"sum": total, "len": len, "decimal": number, "group": index, "balance": difference,
             "compare": lambda a, b, key, value: difference(a, b, key, value, True)}


class Calculator:
    def __init__(self, tables):
        self.env = {"tables": tables}
        self.steps = 0

    def tick(self, cost=1):
        self.steps += cost
        if self.steps > MAX_STEPS or tracemalloc.get_traced_memory()[1] > MAX_MEMORY:
            raise Denied("超过计算量或内存上限，请缩小数据范围。")

    def name(self, node):
        if not isinstance(node, ast.Name) or node.id.startswith("_") or node.id in FUNCTIONS or node.id == "tables":
            raise Denied()
        return node.id

    def expr(self, n):
        self.tick()
        if isinstance(n, ast.Name):
            return self.env[n.id]
        if isinstance(n, ast.Constant):
            if type(n.value) in (int, str, bool, type(None)):
                return n.value
            if type(n.value) is float:
                return number(ast.get_source_segment(self.source, n))
        if isinstance(n, ast.Subscript):
            obj, key = self.expr(n.value), self.expr(n.slice)
            if isinstance(obj, (list, dict)):
                return obj[key]
        if isinstance(n, ast.List):
            return [self.expr(x) for x in n.elts]
        if isinstance(n, ast.Dict):
            return {self.expr(k): self.expr(v) for k, v in zip(n.keys, n.values)}
        if isinstance(n, ast.UnaryOp) and isinstance(n.op, ast.USub):
            return -number(self.expr(n.operand))
        if isinstance(n, ast.BinOp) and type(n.op) in OPS:
            a, b = number(self.expr(n.left)), number(self.expr(n.right))
            return number(OPS[type(n.op)](a, b))
        if isinstance(n, ast.Compare) and len(n.ops) == 1 and type(n.ops[0]) in COMPARE:
            a, b = self.expr(n.left), self.expr(n.comparators[0])
            if not isinstance(a, (list, dict)) and not isinstance(b, (list, dict)):
                return COMPARE[type(n.ops[0])](a, b)
        if isinstance(n, ast.IfExp):
            return self.expr(n.body if self.expr(n.test) else n.orelse)
        if isinstance(n, (ast.ListComp, ast.GeneratorExp)) and len(n.generators) == 1:
            gen = n.generators[0]
            name = self.name(gen.target)
            values = self.expr(gen.iter)
            if gen.is_async or not isinstance(values, (list, dict)) or name in self.env:
                raise Denied()
            result = []
            for v in values:
                self.tick()
                self.env[name] = v
                if all(self.expr(test) for test in gen.ifs):
                    result.append(self.expr(n.elt))
            self.env.pop(name, None)
            return result
        if isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in FUNCTIONS and not n.keywords:
            args = [self.expr(arg) for arg in n.args]
            self.tick(sum(len(arg) for arg in args if isinstance(arg, (list, dict))))
            return FUNCTIONS[n.func.id](*args)
        raise Denied()

    def calculate(self, source):
        if not isinstance(source, str) or not 0 < len(source) <= 4096:
            raise Denied()
        self.source = source
        tree = ast.parse(source)
        if not tree.body or not isinstance(tree.body[-1], ast.Expr) or sum(1 for _ in ast.walk(tree)) > 500:
            raise Denied()
        for n in ast.walk(tree):
            if isinstance(n, ast.Call) and (not isinstance(n.func, ast.Name) or n.func.id not in FUNCTIONS):
                raise Denied()
            if isinstance(n, (ast.Attribute, ast.Lambda, ast.NamedExpr, ast.JoinedStr)):
                raise Denied()
        sys.addaudithook(restrict)
        for line in tree.body[:-1]:
            if not isinstance(line, ast.Assign) or len(line.targets) != 1:
                raise Denied()
            name = self.name(line.targets[0])
            self.env[name] = self.expr(line.value)
        value = self.expr(tree.body[-1].value)
        chunks, size = [], 0
        for part in json.JSONEncoder(ensure_ascii=False, default=str).iterencode(value):
            size += len(part.encode("utf-8"))
            if size > MAX_REPORT:
                raise Denied("报告超过 12000 字节，请先汇总或筛选。")
            chunks.append(part)
        self.tick()
        return "".join(chunks)


def main():
    if sys.platform.startswith("linux"):
        import resource
        resource.setrlimit(resource.RLIMIT_AS, (256 * 1024 * 1024,) * 2)
    tracemalloc.start(1)
    getcontext().prec = 48
    getcontext().traps[Inexact] = True
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise Denied()
        request = json.loads(raw, parse_float=Decimal)
        if set(request) != {"code", "tables"} or not isinstance(request["tables"], list):
            raise Denied()
        answer = {"text": Calculator(request["tables"]).calculate(request["code"])}
    except Denied as exc:
        answer = {"text": str(exc) or "只支持赋值、算术、索引、列表推导和指定的对账函数。", "error": True}
    except Exception:
        answer = {"text": "未算出结果，请检查语法、列名、索引和数字精度。", "error": True}
    sys.stdout.buffer.write(json.dumps(answer, ensure_ascii=False).encode("utf-8"))


if __name__ == "__main__":
    main()
