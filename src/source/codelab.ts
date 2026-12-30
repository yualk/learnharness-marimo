// Keep the form itself bound to the notebook name so submissions invalidate downstream cells.
export const CODE_LAB_PY = String.raw`    def lh_code_lab(starter, *, language="python", label="", submit_label="Run & Check", min_height=None):
        """Python runs as trusted notebook code in a fresh namespace, not a security sandbox."""
        import marimo as mo
        from html import escape
        from reprlib import repr as short

        def hint_for(hints, key):
            return hints.get(key, hints.get("default")) if isinstance(hints, dict) else hints

        def message(exc):
            return f"{type(exc).__name__}: {exc}"

        class CodeLabResult:
            def __init__(self, submitted, rows, *, error=None, fn=None, df=None, expected_df=None, hint=None):
                self.submitted, self.rows, self.error = submitted, rows, error
                self.fn, self.df, self.expected_df = fn, df, expected_df
                self.passed, self.total = sum(r["ok"] for r in rows), len(rows)
                self.first_failure = next((r for r in rows if not r["ok"]), None)
                self.ok = error is None and self.first_failure is None and self.total > 0
                status = f"{self.passed} / {self.total} checks passing" if submitted else f"Starter code — edit & click {submit_label} (Ctrl+Enter)"
                success, failure = "light-dark(#0f766e, #2dd4bf)", "light-dark(#b91c1c, #fb7185)"
                tone = success if self.ok else (failure if submitted else "currentColor")
                body = [f'<div style="display:flex;align-items:center;gap:.45rem;margin-bottom:.25rem"><strong style="color:{tone}">{escape(status)}</strong></div>']
                for row in rows:
                    color, symbol = (success, "✓") if row["ok"] else (failure, "✗")
                    mark = f'<span style="color:{color};font-weight:700">{symbol}</span>'
                    body.append(f'<div style="border-top:1px solid color-mix(in srgb,currentColor 14%,transparent);padding:.2rem 0">{mark} {escape(str(row["name"]))}</div>')
                bad = self.first_failure
                if error:
                    body.append(f'<code style="display:block;margin-top:.35rem;color:{failure}">{escape(error)}</code>')
                elif bad:
                    for key in ("input", "expected", "actual"):
                        body.append(f'<div style="font-size:.84rem;opacity:.88">{key.capitalize()}: <code>{escape(short(bad[key]))}</code></div>')
                    hint = bad["hint"]
                if hint and not self.ok:
                    body.append(f'<div style="margin-top:.25rem;font-size:.86rem"><strong>Hint:</strong> {escape(str(hint))}</div>')
                self.panel = mo.Html('<section class="lh-code-lab" style="font-size:.88rem;line-height:1.55;overflow-wrap:anywhere;font-variant-numeric:tabular-nums">' + ''.join(body) + '</section>')

        class _LHCodeLab(mo.ui.form):
            @property
            def submitted(self):
                return self.value is not None
            @property
            def code(self):
                return self.value if self.submitted else starter

            def check_python(self, entry, cases, *, tol=1e-4, hints=None, globals_env=None):
                import math, sys, numpy as np
                env = {"math": math, "np": np, **(globals_env or {})}
                rows = [dict(name=name, input=args, expected=expected, actual=None, ok=False,
                             hint=extra[0] if extra else hint_for(hints, name)) for name, args, expected, *extra in cases]
                limit = sys.getrecursionlimit()
                try:
                    sys.setrecursionlimit(min(limit, 500))
                    exec(compile(self.code, "<challenge>", "exec"), env)
                    fn = env.get(entry)
                    if not callable(fn):
                        raise TypeError(f"Define a callable named {entry}")
                    for row in rows:
                        args, expected = row["input"], row["expected"]
                        try:
                            actual = fn(**args) if isinstance(args, dict) else fn(*args) if isinstance(args, tuple) else fn(args)
                            row["actual"] = actual
                            if isinstance(expected, (float, np.floating, np.ndarray)):
                                row["ok"] = np.shape(actual) == np.shape(expected) and bool(np.allclose(actual, expected, atol=tol, rtol=tol))
                            else:
                                row["ok"] = bool(actual == expected)
                        except (Exception, SystemExit) as exc:
                            row["actual"] = message(exc)
                except (Exception, SystemExit) as exc:
                    return CodeLabResult(self.submitted, rows, error=message(exc), hint=hint_for(hints, "error"))
                finally:
                    sys.setrecursionlimit(limit)
                return CodeLabResult(self.submitted, rows, fn=fn)

            def check_sql(self, tables, expected, *, order_sensitive=False, hints=None):
                import sqlite3, pandas as pd
                from collections import Counter
                from contextlib import closing
                allowed = {sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, sqlite3.SQLITE_FUNCTION, sqlite3.SQLITE_RECURSIVE}
                def authorize(action, arg1, arg2, db, trigger):
                    return sqlite3.SQLITE_OK if action in allowed else sqlite3.SQLITE_DENY
                def records(frame):
                    return [tuple(None if pd.isna(v) else v for v in row) for row in frame.itertuples(index=False, name=None)]
                target = pd.DataFrame()
                try:
                    with closing(sqlite3.connect(":memory:")) as conn:
                        for name, data in tables.items():
                            frame = data if isinstance(data, pd.DataFrame) else pd.DataFrame(data)
                            frame.to_sql(name, conn, index=False)
                        conn.set_authorizer(authorize)
                        target = pd.read_sql_query(expected, conn) if isinstance(expected, str) else pd.DataFrame(expected)
                        actual = pd.read_sql_query(self.code, conn)
                except Exception as exc:
                    return CodeLabResult(self.submitted, [dict(name="Query", ok=False)], error=message(exc),
                                         df=pd.DataFrame(), expected_df=target, hint=hint_for(hints, "error"))
                want, got = list(target.columns), list(actual.columns)
                key, name = "columns", "Column names and order"
                if want == got:
                    want, got = records(target), records(actual)
                    if order_sensitive:
                        key, name = "order", "Rows in order"
                        for i in range(max(len(want), len(got))):
                            if want[i:i+1] != got[i:i+1]:
                                want, got, name = want[i:i+1], got[i:i+1], f"First mismatch at row {i + 1}"
                                break
                    else:
                        a, b = Counter(want), Counter(got)
                        missing, extra = a - b, b - a
                        want, got = next(iter(missing), None), next(iter(extra), None)
                        key, name = "rows", "Rows" if not missing and not extra else f"Missing rows: {missing.total()} · Extra rows: {extra.total()}"
                row = dict(name=name, ok=want == got, input=self.code, expected=want, actual=got, hint=hint_for(hints, key))
                return CodeLabResult(self.submitted, [row], df=actual, expected_df=target)

        if min_height is None:
            min_height = max(92, min(220, len(starter.splitlines()) * 24 + 34))
        editor = mo.ui.code_editor(value=starter, language=language, label=label, min_height=min_height)
        return _LHCodeLab(editor, bordered=False, submit_button_label=submit_label)`;
