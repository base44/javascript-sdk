#!/usr/bin/env python3
"""Read the values the SDK mirrors from apper source, with Python's ast module (apper is
never imported or run), and print them as JSON for sync-sdk.mjs.

  models       InvokeLLM model presets apper offers: the RuntimeModel enum minus
               _LEGACY_RUNTIME_MODELS and "automatic", in enum order. Launch previews
               (_LAUNCH_PREVIEW_RUNTIME_MODELS) count as offered: the docs list them.
               They're also listed under "preview", because each one is open per app
               owner under a launch flag this check can't read, so a person confirms
               the flag is released to everyone before the PR merges. Staff-only
               models (STAFF_RUNTIME_MODELS) are left out: customer apps can't use them.
  tool-status  values of the status Literal on apper's ToolCall model
  connectors   connectors in the seed catalog that aren't behind a feature flag or in beta

Gated connectors are counted but not named: this repo is public, and naming them would
announce unreleased integrations.

Usage: extract_apper.py --apper DIR {models,tool-status,connectors}
"""

from __future__ import annotations

import argparse
import ast
import json
import io
import pathlib
import re
import sys
import tokenize

MODELS_FILE = "backend/app/integrations/core/runtime_model_config.py"
MESSAGE_FILE = "backend/app/ai/models/message.py"
SEED_FILE = "backend/app/external_auth/integrations/config/connectors.json"
CONSTANTS_FILE = "backend/app/external_auth/models/constants.py"
FLAG_CHECK = re.compile(r"flag|require_feature", re.IGNORECASE)
# Names in the models file that mean a gate. Each known one is handled below; a new one
# (another gated set, a staff check) stops the run until this script handles it too.
GATE_NAME = re.compile(r"staff|gated", re.IGNORECASE)
KNOWN_GATE_NAMES = {"STAFF_RUNTIME_MODELS", "_GATED_RUNTIME_MODELS"}
KNOWN_GATED_SETS = {"_LAUNCH_PREVIEW_RUNTIME_MODELS", "STAFF_RUNTIME_MODELS"}


def module(apper: pathlib.Path, rel: str) -> tuple[str, ast.Module]:
    text = (apper / rel).read_text()
    try:
        return text, ast.parse(text)
    except SyntaxError:
        # The traceback would print apper source into this public repo's logs.
        raise SystemExit(f"Can't parse {rel}") from None


def assigned(tree: ast.Module, name: str, required: bool = True) -> ast.expr | None:
    for node in tree.body:
        target = node.target if isinstance(node, ast.AnnAssign) else node.targets[0] if isinstance(node, ast.Assign) else None
        if isinstance(target, ast.Name) and target.id == name:
            return node.value
    if not required:
        return None
    raise SystemExit(f"No module-level {name}")


def member_set(tree: ast.Module, name: str, members: dict[str, str]) -> set[str]:
    """Members named in an optional module-level frozenset({RuntimeModel.X, ...})."""
    node = assigned(tree, name, required=False)
    names = {e.attr for e in node.args[0].elts} if node is not None else set()
    if names - members.keys():
        raise SystemExit(f"{name} names members RuntimeModel doesn't have: {sorted(names - members.keys())}")
    return names


def models(apper: pathlib.Path) -> dict:
    text, tree = module(apper, MODELS_FILE)
    # A flag in this file's code means a gate the check can't read, so it stops rather than
    # publish a gated model in the public SDK. Comments don't count: the one on the launch
    # previews names their launch flag, and those are documented.
    tokens = [t for t in tokenize.generate_tokens(io.StringIO(text).readline) if t.type != tokenize.COMMENT]
    if FLAG_CHECK.search("".join(t.string for t in tokens)):
        raise SystemExit(f"{MODELS_FILE} now mentions feature flags; update extract_apper.py to leave gated models out")
    unknown_gates = {t.string for t in tokens if t.type == tokenize.NAME and GATE_NAME.search(t.string)} - KNOWN_GATE_NAMES
    if unknown_gates:
        raise SystemExit(f"{MODELS_FILE} has gate names this check doesn't handle: {sorted(unknown_gates)}")
    gated_node = assigned(tree, "_GATED_RUNTIME_MODELS", required=False)
    gated_sets = {n.id for n in ast.walk(gated_node) if isinstance(n, ast.Name)} if gated_node is not None else set()
    if gated_sets - KNOWN_GATED_SETS:
        raise SystemExit(f"_GATED_RUNTIME_MODELS includes sets this check doesn't handle: {sorted(gated_sets - KNOWN_GATED_SETS)}")
    enum = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "RuntimeModel")
    members = {s.targets[0].id: s.value.value for s in enum.body if isinstance(s, ast.Assign) and isinstance(s.value, ast.Constant)}
    legacy_node = assigned(tree, "_LEGACY_RUNTIME_MODELS")
    legacy = {e.attr for e in legacy_node.args[0].elts}  # frozenset({RuntimeModel.X, ...})
    unknown = legacy - members.keys()
    if unknown:
        raise SystemExit(f"_LEGACY_RUNTIME_MODELS names members RuntimeModel doesn't have: {sorted(unknown)}")
    # Both optional: apper may drop a set when it's empty.
    preview = member_set(tree, "_LAUNCH_PREVIEW_RUNTIME_MODELS", members)
    staff = member_set(tree, "STAFF_RUNTIME_MODELS", members)
    offered = [v for k, v in members.items() if k not in legacy and k not in staff and v != "automatic"]
    return {"offered": offered, "preview": [members[k] for k in members if k in preview and members[k] in offered]}


def tool_status(apper: pathlib.Path) -> dict:
    _, tree = module(apper, MESSAGE_FILE)
    cls = next(n for n in tree.body if isinstance(n, ast.ClassDef) and n.name == "ToolCall")
    field = next(s for s in cls.body if isinstance(s, ast.AnnAssign) and isinstance(s.target, ast.Name) and s.target.id == "status")
    literal = next(
        n for n in ast.walk(field.annotation)
        if isinstance(n, ast.Subscript) and isinstance(n.value, ast.Name) and n.value.id == "Literal"
    )
    values = literal.slice.elts if isinstance(literal.slice, ast.Tuple) else [literal.slice]
    return {"values": [v.value for v in values]}


def connectors(apper: pathlib.Path) -> dict:
    seed = json.loads((apper / SEED_FILE).read_text())
    _, tree = module(apper, CONSTANTS_FILE)
    flagged = {k.value for k in assigned(tree, "INTEGRATION_FEATURE_FLAGS").keys}
    public, gated = [], 0
    for entry in seed:
        display = entry.get("display", {})
        if entry["integration_type"] in flagged or display.get("display_status") == "beta":
            gated += 1
        else:
            public.append({"type": entry["integration_type"], "name": display["display_name"]})
    return {"connectors": public, "gated": gated}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apper", type=pathlib.Path, required=True)
    parser.add_argument("check", choices=["models", "tool-status", "connectors"])
    args = parser.parse_args()
    extract = {"models": models, "tool-status": tool_status, "connectors": connectors}[args.check]
    json.dump(extract(args.apper), sys.stdout)
    return 0


if __name__ == "__main__":
    sys.exit(main())
