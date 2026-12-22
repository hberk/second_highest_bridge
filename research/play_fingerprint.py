"""Which code a deal's replay ran, so a later robot version can reuse it.

The robot table is deterministic: ai.py imports no RNG, and a board is a pure
function of the deal, the board position and the code. So a deal played under
one robot version plays exactly the same under another if every function that
ran while it was played is unchanged, and every module-level name those
functions read holds the same value. A change to a bidding rule that the
deal's 16 boards never reach (a switch read only in auctions the deal doesn't
have) then leaves the deal's lines as they were, and the replay can keep
them instead of playing the deal again.

What is recorded, per deal (`Recorder`, Python 3.12+ through sys.monitoring,
so a function costs one callback the first time it runs in a deal and nothing
after):
- `code`: a hash of each code object of this repository that ran. The hash is
  of what the code does (bytecode, constants, names, argument layout, nested
  code), never of its line numbers, so editing one function doesn't change the
  hash of the functions below it;
- `names`: a hash, for every name that code reads, of what that name holds in
  every repository module that has it, taken in a fresh process after
  --set. Data is hashed by value (sets sorted, so the hash seed doesn't
  matter), functions by their code and defaults, classes by their contents.

A deal is reused (`reusable`) only if every recorded code hash is among the
current code's hashes and every recorded name hashes the same now. Anything
the fingerprint can't see makes it miss, never match: an object with no
stable repr hashes differently every run. Before each recorded deal the
module-level caches (the dicts and lists that are empty at import) are
emptied, so no deal leans on a value an earlier deal computed.

Not covered, as robot_version doesn't cover them either: data files read
after import, and the Python version (recorded, and it must match).
"""
from __future__ import annotations

import dis
import hashlib
import sys
import types
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set

ROOT = Path(__file__).resolve().parent.parent
#: Code under these folders is never robot code.
EXCLUDED = ('research', 'tests', 'frontend', 'server', '.venv', 'venv')

MONITORING = hasattr(sys, 'monitoring')
#: The hash of a name no repository module holds.
ABSENT = 'absent'



def _is_repo_file(filename: str) -> bool:
    try:
        rel = Path(filename).resolve().relative_to(ROOT)
    except (ValueError, OSError):
        return False
    return rel.suffix == '.py' and rel.parts[0] not in EXCLUDED


def repo_modules() -> List[types.ModuleType]:
    return [m for name, m in sorted(sys.modules.items())
            if getattr(m, '__file__', None) and _is_repo_file(m.__file__)]


def code_hash(code: types.CodeType) -> str:
    digest = hashlib.sha256()
    _feed_code(digest, code)
    return digest.hexdigest()[:16]


def _feed_code(digest, code: types.CodeType) -> None:
    for part in (code.co_qualname if hasattr(code, 'co_qualname') else code.co_name,
                 code.co_argcount, code.co_posonlyargcount, code.co_kwonlyargcount,
                 code.co_flags, code.co_names, code.co_varnames, code.co_freevars,
                 code.co_cellvars):
        digest.update(repr(part).encode())
    digest.update(code.co_code)
    for const in code.co_consts:
        if isinstance(const, types.CodeType):
            _feed_code(digest, const)
        else:
            digest.update(_canon(const).encode())


def _canon(value, depth: int = 0) -> str:
    """A text that is the same for equal values in any process."""
    if depth > 12:
        return '<deep>'
    d = depth + 1
    if value is None or isinstance(value, (bool, int, float, complex, str, bytes)):
        return f"{type(value).__name__}:{value!r}"
    if isinstance(value, (list, tuple)):
        return f"{type(value).__name__}[" + ','.join(_canon(v, d) for v in value) + ']'
    if isinstance(value, (set, frozenset)):
        return f"{type(value).__name__}{{" + ','.join(sorted(_canon(v, d) for v in value)) + '}'
    if isinstance(value, dict):
        items = sorted((_canon(k, d), _canon(v, d)) for k, v in value.items())
        return 'dict{' + ','.join(f"{k}:{v}" for k, v in items) + '}'
    if type(value) is object:
        return 'sentinel'   # a bare object(): only its identity matters
    if isinstance(value, types.ModuleType):
        return f"module:{value.__name__}"
    if isinstance(value, types.FunctionType):
        return (f"function:{code_hash(value.__code__)}:{_canon(value.__defaults__, d)}:"
                f"{_canon(value.__kwdefaults__, d)}")
    if isinstance(value, (types.BuiltinFunctionType, types.MethodType)):
        return f"builtin:{getattr(value, '__qualname__', value)!r}"
    if isinstance(value, type):
        if value.__module__ in ('builtins', 'typing'):
            return f"type:{value.__qualname__}"
        attrs = {k: v for k, v in vars(value).items()
                 if not (k.startswith('__') and k.endswith('__'))}
        return f"class:{value.__module__}.{value.__qualname__}:{_canon(attrs, d)}"
    if isinstance(value, (staticmethod, classmethod)):
        return f"{type(value).__name__}:{_canon(value.__func__, d)}"
    if isinstance(value, property):
        return f"property:{_canon(value.fget, d)}:{_canon(value.fset, d)}"
    try:
        state = vars(value)
    except TypeError:
        state = None
    if state is not None and type(value).__module__ not in ('builtins',):
        return f"obj:{_canon(type(value), d)}:{_canon(state, d)}"
    # No stable form (an object at an address): different every run, so it
    # never matches. Safe, at the cost of reuse.
    return f"opaque:{value!r}"


def name_hashes(names: Iterable[str], modules: Optional[List[types.ModuleType]] = None) -> Dict[str, str]:
    """For each name, a hash of what it holds in every repository module."""
    modules = modules if modules is not None else repo_modules()
    out = {}
    for name in sorted(set(names)):
        digest = hashlib.sha256()
        for module in modules:
            if name in vars(module):
                digest.update(module.__name__.encode())
                digest.update(_canon(vars(module)[name]).encode())
        out[name] = digest.hexdigest()[:16]
    return out


def all_names(modules: List[types.ModuleType]) -> Set[str]:
    return {n for m in modules for n in vars(m)}


def all_code_hashes(modules: Optional[List[types.ModuleType]] = None) -> Set[str]:
    """Every code object the repository's modules define, nested ones included."""
    modules = modules if modules is not None else repo_modules()
    seen: Set[str] = set()

    def walk(code: types.CodeType) -> None:
        seen.add(code_hash(code))
        for const in code.co_consts:
            if isinstance(const, types.CodeType):
                walk(const)

    def visit(obj, depth=0) -> None:
        if isinstance(obj, types.FunctionType):
            walk(obj.__code__)
        elif isinstance(obj, (staticmethod, classmethod)):
            visit(obj.__func__)
        elif isinstance(obj, property):
            for f in (obj.fget, obj.fset, obj.fdel):
                if f is not None:
                    visit(f)
        elif isinstance(obj, type) and depth == 0:
            for v in vars(obj).values():
                visit(v, 1)

    for module in modules:
        for value in vars(module).values():
            if isinstance(value, type) and value.__module__ != module.__name__:
                continue
            visit(value)
    return seen


def python_version() -> str:
    return f"{sys.version_info[0]}.{sys.version_info[1]}"


def _names_by_line(code: types.CodeType) -> Dict[int, Set[str]]:
    """Each line of `code` and the names its instructions load or store."""
    out: Dict[int, Set[str]] = {}
    line = code.co_firstlineno
    for ins in dis.get_instructions(code):
        if ins.positions is not None and ins.positions.lineno is not None:
            line = ins.positions.lineno
        if ins.opname in _NAME_OPS and isinstance(ins.argval, str):
            out.setdefault(line, set()).add(ins.argval)
    return out


_NAME_OPS = {'LOAD_GLOBAL', 'LOAD_NAME', 'LOAD_ATTR', 'LOAD_METHOD', 'LOAD_FROM_DICT_OR_GLOBALS',
             'STORE_GLOBAL', 'STORE_NAME', 'DELETE_GLOBAL', 'IMPORT_NAME', 'IMPORT_FROM',
             'LOAD_SUPER_ATTR'}


class Recorder:
    """Records the repository code each deal runs, line by line (Python 3.12+).

    A line's names count only if the line ran: a switch tested on a line the
    deal never reaches doesn't tie the deal to the switch. The code hash is
    still of the whole function, so any edit to a function that ran misses."""

    TOOL = 4   # sys.monitoring tool id, one of the free ones (0-5)

    def __init__(self) -> None:
        self.ran: Dict[types.CodeType, Set[int]] = {}
        self.active = MONITORING
        self._caches: List[object] = []
        self._lines: Dict[types.CodeType, Dict[int, Set[str]]] = {}
        self._repo: Dict[str, bool] = {}
        if not self.active:
            return
        mon = sys.monitoring
        if mon.get_tool(self.TOOL) is None:
            mon.use_tool_id(self.TOOL, 'play_fingerprint')
        mon.register_callback(self.TOOL, mon.events.LINE, self._line)
        self._modules = repo_modules()
        # Runtime caches: module-level dicts and lists still empty now.
        for module in self._modules:
            for value in vars(module).values():
                if isinstance(value, (dict, list)) and not value:
                    self._caches.append(value)
        # Every name's value now, before any robot runs: the import-time state
        # (after --set) that the code read.
        self._snapshot = name_hashes(all_names(self._modules), self._modules)

    def _line(self, code, line):
        repo = self._repo.get(code.co_filename)
        if repo is None:
            repo = self._repo[code.co_filename] = _is_repo_file(code.co_filename)
        if repo:
            self.ran.setdefault(code, set()).add(line)
        return sys.monitoring.DISABLE

    def begin(self) -> None:
        if not self.active:
            return
        for cache in self._caches:
            cache.clear()
        self.ran.clear()
        sys.monitoring.restart_events()
        sys.monitoring.set_events(self.TOOL, sys.monitoring.events.LINE)

    def end(self) -> Optional[dict]:
        """The fingerprint of what ran since begin(), or None without monitoring."""
        if not self.active:
            return None
        sys.monitoring.set_events(self.TOOL, 0)
        names: Set[str] = set()
        for code, lines in self.ran.items():
            table = self._lines.get(code)
            if table is None:
                table = self._lines[code] = _names_by_line(code)
            for line in lines:
                names |= table.get(line, set())
        # A name no module holds (a builtin, an attribute of a value) is kept as
        # absent: a module that gains it later then no longer matches.
        return {'python': python_version(),
                'code': sorted({code_hash(c) for c in self.ran}),
                'names': {n: self._snapshot.get(n, ABSENT) for n in sorted(names)}}


class Current:
    """The code as it is now, to test recorded fingerprints against."""

    def __init__(self) -> None:
        # Made before any robot runs, so the names hold their import-time values.
        self.modules = repo_modules()
        self.codes = all_code_hashes(self.modules)
        self.names = name_hashes(all_names(self.modules), self.modules)

    def reusable(self, fingerprint: Optional[dict]) -> bool:
        if not fingerprint or fingerprint.get('python') != python_version():
            return False
        if not self.codes.issuperset(fingerprint['code']):
            return False
        return all(self.names.get(n, ABSENT) == h for n, h in fingerprint['names'].items())
