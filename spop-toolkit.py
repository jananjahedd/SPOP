#!/usr/bin/env python3
"""SPOP Toolkit v4 — Human-in-the-loop DSPy with real metric and Evaluate.

A dspy.BaseLM subclass (HumanLM) lets dspy.Evaluate, dspy.ChainOfThought,
dspy.Example, and dspy.ChatAdapter all run natively. The only substitution
is that the LM is a human pasting responses from Copilot. A HumanMetric
class provides a cached rubric-based dspy metric so candidate programs can
be scored on a devset and the optimization loop has a formal objective.

Requirements:
    pip install dspy scipy numpy
"""

from __future__ import annotations

import hashlib
import json
import re
import statistics
from datetime import datetime
from pathlib import Path
from typing import Any
import dspy


DATA_DIR = Path("spop_data")
TASKS_FILE = DATA_DIR / "tasks.json"
ITERATIONS_FILE = DATA_DIR / "iterations.json"
SCORES_FILE = DATA_DIR / "scores.json"
DEMOS_FILE = DATA_DIR / "demos.json"
DEVSET_FILE = DATA_DIR / "devsets.json"
LM_CACHE_FILE = DATA_DIR / "lm_cache.json"
METRIC_CACHE_FILE = DATA_DIR / "metric_cache.json"
EXPORT_DIR = DATA_DIR / "exports"

RUBRIC_DIMS: list[dict[str, str]] = [
    {"id": "accuracy", "name": "Accuracy / Correctness"},
    {"id": "relevance", "name": "Relevance / Specificity"},
    {"id": "format", "name": "Format Compliance"},
    {"id": "actionability", "name": "Actionability"},
    {"id": "tone", "name": "Tone / Professionalism"},
]

FAILURE_CATS: list[str] = [
    "missing_context", "ambiguity", "format_drift", "hallucination",
    "incomplete_output", "wrong_granularity", "tone_mismatch",
    "instruction_ignored", "edge_case_failure", "other",
]

CONDITIONS: dict[str, str] = {"A": "Naive", "B": "Best-Practice", "C": "SPOP"}


def ensure_dirs() -> None:
    """Create the data and export directories if they do not yet exist."""
    DATA_DIR.mkdir(exist_ok=True)
    EXPORT_DIR.mkdir(exist_ok=True)


def load_json(path: Path, default: Any = None) -> Any:
    """Load a JSON file, returning default (or empty list) if missing."""
    if path.exists():
        with open(path) as f:
            return json.load(f)
    return default if default is not None else []


def save_json(path: Path, data: Any) -> None:
    """Write data as JSON to path, creating parent directories if needed."""
    ensure_dirs()
    with open(path, "w") as f:
        json.dump(data, f, indent=2, default=str)


def get_task(tid: str) -> dict | None:
    """Return the task dict with the given id, or None if not found."""
    for t in load_json(TASKS_FILE, []):
        if t["id"] == tid:
            return t
    return None


def save_task(task: dict) -> None:
    """Persist a task dict, replacing any existing entry with the same id."""
    tasks = [t for t in load_json(TASKS_FILE, []) if t["id"] != task["id"]]
    tasks.append(task)
    save_json(TASKS_FILE, tasks)


def get_iterations(tid: str) -> list[dict]:
    """Return all logged iteration entries belonging to the given task id."""
    return [i for i in load_json(ITERATIONS_FILE, []) if i["task_id"] == tid]


def add_iteration(entry: dict) -> None:
    """Append a single iteration log entry to the iterations file."""
    iters = load_json(ITERATIONS_FILE, [])
    iters.append(entry)
    save_json(ITERATIONS_FILE, iters)


def multiline_input(prompt: str = "") -> str:
    """Read multiple indented input lines from stdin until a line
    containing only 'END' (case-insensitive) is entered. Blank lines
    are preserved so multi-paragraph pastes survive intact.
    """
    if prompt:
        print(prompt)
    print("    (type END on its own line when finished)")
    lines: list[str] = []
    while True:
        try:
            line = input("    ")
        except EOFError:
            break
        if line.strip().upper() == "END":
            break
        lines.append(line)
    return "\n".join(lines)


def _hash(text: str) -> str:
    """Return a short stable hash of a string, used for cache keys."""
    return hashlib.sha256(text.encode()).hexdigest()[:16]


def _display_prompt_box(rendered: str, width: int = 72) -> None:
    """Print a rendered prompt inside an ASCII box for easy copy pasting."""
    import textwrap
    header = "PASTE THIS INTO COPILOT"
    sub = "(This is the exact prompt DSPy would send to an API)"
    print(f"\n  ┌{'─' * (width - 2)}┐")
    print(f"  │ {header:^{width - 4}} │")
    print(f"  │ {sub:^{width - 4}} │")
    print(f"  ├{'─' * (width - 2)}┤")
    for line in rendered.split("\n"):
        wrapped = textwrap.wrap(line, width - 4) or [""]
        for w in wrapped:
            print(f"  │ {w:<{width - 4}} │")
    print(f"  └{'─' * (width - 2)}┘")


def _parse_submodules_from_paste(raw: str) -> list[dict]:
    """Extract sub-modules from a free-form LLM response paste.

    Handles several common formats an LLM might produce, including
    Name/Signature/Criteria blocks, numbered lists, markdown headers,
    and pipe-separated lines. Unparseable blocks are skipped rather
    than crashing the pipeline.
    """
    text = (raw or "").strip()
    if not text:
        return []

    text = re.sub(r"\[\[\s*##[^#]*##\s*\]\]", "", text)
    text = re.sub(r"^\s*[-*]\s+", "", text, flags=re.MULTILINE)

    header_split = re.split(
        r"\n(?=\s*(?:\d+[\.\)]|Name\s*[:=]|##|\*\*Name))",
        text,
        flags=re.IGNORECASE,
    )
    if len(header_split) > 1:
        blocks = [b.strip() for b in header_split if b.strip()]
    else:
        blocks = [b.strip() for b in re.split(r"\n\s*\n", text) if b.strip()]

    submodules: list[dict] = []
    for i, block in enumerate(blocks, 1):
        if "|" in block and "\n" not in block.strip() and block.count("|") >= 1:
            parts = [p.strip() for p in block.split("|")]
            submodules.append({
                "name": parts[0] or f"module_{i}",
                "signature": parts[1] if len(parts) > 1 else "",
                "objective": parts[2] if len(parts) > 2 else "",
            })
            continue

        name = ""
        signature = ""
        objective = ""

        name_match = re.search(
            r"(?:^|\n)\s*(?:\d+[\.\)]\s*)?(?:\*\*)?"
            r"Name(?:\*\*)?\s*[:=]\s*(.+?)(?:\n|$)",
            block,
            re.IGNORECASE,
        )
        if name_match:
            name = name_match.group(1).strip(" *#")
        else:
            header = re.match(
                r"\s*(?:#+\s*|\d+[\.\)]\s*|\*\*)([^\n:*]+?)(?:\*\*|:|\n|$)",
                block,
            )
            if header:
                candidate = header.group(1).strip()
                if len(candidate) <= 60 and candidate.lower() != "name":
                    name = candidate

        sig_match = re.search(
            r"(?:\*\*)?Signature(?:\*\*)?\s*[:=]\s*(.+?)(?:\n(?:\s*(?:\*\*)?"
            r"(?:Criteria|Objective|Description|Purpose)\b)|\n\s*\n|$)",
            block,
            re.IGNORECASE | re.DOTALL,
        )
        if sig_match:
            signature = sig_match.group(1).strip().replace("\n", " ")

        obj_match = re.search(
            r"(?:\*\*)?(?:Criteria|Objective|Description|Purpose)(?:\*\*)?"
            r"\s*[:=]\s*(.+?)(?:\n\s*\n|$)",
            block,
            re.IGNORECASE | re.DOTALL,
        )
        if obj_match:
            objective = obj_match.group(1).strip().replace("\n", " ")

        if not name and not signature and not objective:
            continue
        if not name:
            name = f"module_{i}"

        submodules.append({
            "name": name[:60],
            "signature": signature[:200],
            "objective": objective[:300],
        })

    return submodules


class HumanLM(dspy.BaseLM):
    """A dspy LM backend that collects responses from a human pasting from
    Copilot. Instead of trusting the raw paste (which is often malformed),
    this class inspects the rendered prompt to find which output fields
    DSPy expects, collects them one at a time, and then formats the
    response in the exact shape the adapter will parse.
    """

    def __init__(self, model: str = "human-copilot") -> None:
        super().__init__(model=model)
        self.history: list[dict[str, Any]] = []

    def _load_cache(self) -> dict[str, Any]:
        """Load the persistent prompt cache from disk."""
        if LM_CACHE_FILE.exists():
            with open(LM_CACHE_FILE) as f:
                return json.load(f)
        return {}

    def _save_cache(self, cache: dict[str, Any]) -> None:
        """Persist the prompt cache to disk."""
        ensure_dirs()
        with open(LM_CACHE_FILE, "w") as f:
            json.dump(cache, f, indent=2)

    def _render(
        self,
        prompt: str | None,
        messages: list[dict] | None,
    ) -> str:
        """Flatten a prompt or message list into one displayable string."""
        if messages is not None:
            parts = []
            for m in messages:
                role = m.get("role", "user").upper()
                content = m.get("content", "")
                parts.append(f"[{role}]\n{content}")
            return "\n\n".join(parts)
        return prompt or ""

    def _detect_format(self, rendered: str) -> str:
        """Return 'json' if the current adapter wants JSON, else 'chat'."""
        if "Outputs will be a JSON object" in rendered:
            return "json"
        if "Respond with a JSON object" in rendered:
            return "json"
        return "chat"

    def _extract_output_fields(self, rendered: str) -> list[str]:
        """Parse the rendered prompt to find expected output field names.

        Uses non-whitespace matching so field names with colons, commas,
        or parentheses still parse correctly.
        """
        chat_matches = re.findall(
            r"`\[\[\s*##\s*([^\s#]+?)\s*##\s*\]\]`",
            rendered,
        )
        if chat_matches:
            seen: set[str] = set()
            ordered: list[str] = []
            for name in chat_matches:
                if name == "completed" or name in seen:
                    continue
                seen.add(name)
                ordered.append(name)
            if ordered:
                return ordered

        output_section = re.search(
            r"Your output fields are:\s*\n(.*?)(?=\nAll interactions|\nInputs will|\nIn adhering|\Z)",
            rendered,
            re.DOTALL,
        )
        if output_section:
            names = re.findall(r"`([^`\s]+)`", output_section.group(1))
            seen = set()
            ordered = []
            for name in names:
                if name in seen:
                    continue
                seen.add(name)
                ordered.append(name)
            if ordered:
                return ordered

        return []

    def _format_chat(self, values: dict[str, str]) -> str:
        """Format field values in ChatAdapter's [[ ## field ## ]] style."""
        parts = []
        for name, value in values.items():
            parts.append(f"[[ ## {name} ## ]]\n{value}")
        parts.append("[[ ## completed ## ]]")
        return "\n\n".join(parts)

    def _format_json(self, values: dict[str, str]) -> str:
        """Format field values as a JSON object string."""
        return json.dumps(values, indent=2)

    def _collect_fields(self, fields: list[str]) -> dict[str, str]:
        """Prompt the user for each output field one at a time."""
        print("\n [HumanLM] Copy Copilot's response somewhere you can read it,")
        print(" [HumanLM] then enter each field below one at a time.")
        print(f" [HumanLM] Expected fields: {', '.join(fields)}")
        values: dict[str, str] = {}
        for name in fields:
            print(f"\n [HumanLM] Value for `{name}` (end with an empty line):")
            val = multiline_input()
            values[name] = val.strip()
        return values

    def __call__(
        self,
        prompt: str | None = None,
        messages: list[dict] | None = None,
        **kwargs: Any,
    ) -> list[str]:
        """Render the prompt, collect field values, return parseable output."""
        rendered = self._render(prompt, messages)
        fmt = self._detect_format(rendered)
        fields = self._extract_output_fields(rendered)
        base_hash = _hash(rendered)
        cache = self._load_cache()

        if base_hash in cache:
            entry = cache[base_hash]
            print(f"\n [HumanLM] cache hit ({base_hash[:8]})")
            if isinstance(entry, dict) and "values" in entry:
                values = entry["values"]
                response = (
                    self._format_json(values)
                    if fmt == "json"
                    else self._format_chat(values)
                )
            else:
                response = str(entry)
        else:
            _display_prompt_box(rendered)
            if not fields:
                print("\n [HumanLM] Warning: could not detect output fields.")
                print(" [HumanLM] Falling back to free-form paste.")
                print(" [HumanLM] Paste Copilot's response (empty line to finish):")
                response = multiline_input()
                cache[base_hash] = response
            else:
                values = self._collect_fields(fields)
                cache[base_hash] = {"values": values, "format": fmt}
                response = (
                    self._format_json(values)
                    if fmt == "json"
                    else self._format_chat(values)
                )
            self._save_cache(cache)

        self.history.append({
            "prompt": rendered,
            "response": response,
            "key": base_hash,
        })
        return [response]


class HumanMetric:
    """A cached human-rubric dspy metric usable with dspy.Evaluate.

    Signature matches dspy metric contract: (example, pred, trace=None)
    returning a float in [0, 1]. Cached by a stable hash of inputs plus
    prediction so re-runs are free.
    """

    def __init__(self, cache_file: Path = METRIC_CACHE_FILE) -> None:
        self.cache_file = cache_file

    def _load(self) -> dict[str, dict]:
        """Load the persistent metric cache from disk."""
        if self.cache_file.exists():
            with open(self.cache_file) as f:
                return json.load(f)
        return {}

    def _save(self, cache: dict[str, dict]) -> None:
        """Persist the metric cache to disk."""
        ensure_dirs()
        with open(self.cache_file, "w") as f:
            json.dump(cache, f, indent=2)

    def _key(self, example: dspy.Example, pred: Any) -> str:
        """Produce a stable cache key from example inputs and prediction."""
        try:
            inputs = {k: str(example.get(k)) for k in example.inputs().keys()}
        except Exception:
            inputs = {"_str": str(example)}
        payload = json.dumps(
            {"inputs": inputs, "pred": str(pred)},
            sort_keys=True,
        )
        return _hash(payload)

    def __call__(
        self,
        example: dspy.Example,
        pred: Any,
        trace: Any = None,
    ) -> float:
        """Return a cached or newly collected rubric score in [0, 1]."""
        cache = self._load()
        key = self._key(example, pred)
        if key in cache:
            return cache[key]["normalized_score"]

        print("\n  [Metric] New prediction to rate")
        print(f"    Input:      {str(example)[:120]}")
        print(f"    Prediction: {str(pred)[:300]}")
        scores: dict[str, int] = {}
        for dim in RUBRIC_DIMS:
            while True:
                raw = input(f"    {dim['name']:<30} (1-5): ").strip()
                if raw.isdigit() and 1 <= int(raw) <= 5:
                    scores[dim["id"]] = int(raw)
                    break

        mean = statistics.mean(scores.values())
        normalized = (mean - 1) / 4.0
        cache[key] = {
            "scores": scores,
            "mean": mean,
            "normalized_score": normalized,
            "timestamp": datetime.now().isoformat(),
        }
        self._save(cache)
        return normalized


def configure_dspy() -> tuple[HumanLM, HumanMetric]:
    """Install the HumanLM as the default DSPy LM and return (lm, metric)."""
    lm = HumanLM()
    dspy.settings.configure(lm=lm)
    metric = HumanMetric()
    return lm, metric


class DecomposeTask(dspy.Signature):
    """Break a complex task into atomic sub-objectives with typed I/O signatures."""

    task_description: str = dspy.InputField(
        desc="Full description of the task to optimize"
    )
    sub_objectives: str = dspy.OutputField(
        desc="Numbered list of sub-objectives; for each: name, typed signature, criteria"
    )


class DiagnosePrompt(dspy.Signature):
    """Critically analyze a program's failures across the standard rubric
    dimensions."""

    task_description: str = dspy.InputField(desc="The task this program targets")
    current_instructions: str = dspy.InputField(desc="Current signature instructions")
    failure_examples: str = dspy.InputField(
        desc="Worst-scoring dev examples with inputs, predictions, and scores"
    )
    optimization_history: str = dspy.InputField(
        desc="Previous iterations with scores, diagnosed failures, techniques applied"
    )
    failure_modes: str = dspy.OutputField(
        desc="List of failures: category, description, severity, fix direction"
    )
    overall_assessment: str = dspy.OutputField(desc="Short overall quality assessment")


class RefinePrompt(dspy.Signature):
    """Revise signature instructions to address diagnosed failure modes."""

    task_description: str = dspy.InputField(desc="The task this program targets")
    current_instructions: str = dspy.InputField(desc="Current instructions to improve")
    failure_modes: str = dspy.InputField(desc="Diagnosed failure modes to fix")
    techniques_tried: str = dspy.InputField(
        desc="Techniques already applied in prior iterations - do not repeat"
    )
    revised_instructions: str = dspy.OutputField(
        desc="The complete revised instructions, self-contained and ready to use"
    )
    changes_made: str = dspy.OutputField(
        desc="List of changes: what was changed, which failure it fixes, technique used"
    )


class StressTestPrompt(dspy.Signature):
    """Generate adversarial test inputs that would expose weaknesses in a program."""

    task_description: str = dspy.InputField(desc="The task being tested")
    current_instructions: str = dspy.InputField(desc="The current program instructions")
    edge_cases: str = dspy.OutputField(
        desc="3-4 adversarial inputs: description, why challenging, expected failure"
    )


def build_task_signature(task: dict) -> type[dspy.Signature]:
    """Dynamically construct a dspy.Signature from a task's sub-modules.

    Sub-module names are aggressively sanitized into valid Python
    identifiers so the resulting signature field names parse cleanly
    through DSPy's adapters. Collisions are resolved with a numeric
    suffix, and empty or invalid names fall back to positional defaults.
    """

    def sanitize(raw: str, index: int) -> str:
        """Turn an arbitrary string into a valid snake_case identifier."""
        cleaned = re.sub(r"[^0-9a-zA-Z]+", "_", raw or "").strip("_").lower()
        if not cleaned or not cleaned[0].isalpha():
            cleaned = f"module_{index}"
        return cleaned[:40]

    fields: dict[str, tuple[type, Any]] = {
        "task_input": (
            str,
            dspy.InputField(desc=f"Input for: {task['description']}"),
        ),
    }
    used_names: set[str] = {"task_input"}
    for i, mod in enumerate(task.get("sub_modules", []), 1):
        name = sanitize(mod.get("name", ""), i)
        original = name
        suffix = 2
        while name in used_names:
            name = f"{original}_{suffix}"
            suffix += 1
        used_names.add(name)
        fields[name] = (
            str,
            dspy.OutputField(
                desc=mod.get("objective") or mod.get("name") or name
            ),
        )
    if len(fields) == 1:
        fields["output"] = (str, dspy.OutputField(desc="Task output"))

    instructions = task.get("current_instructions") or task["description"]
    return dspy.Signature(fields, instructions=instructions)


def build_program(task: dict) -> dspy.Module:
    """Build a ChainOfThought program with attached few-shot demos for a task."""
    sig = build_task_signature(task)
    cot = dspy.ChainOfThought(sig)
    demos = _select_demo_examples(task, sig)
    if demos:
        cot.predict.demos = demos
    return cot


def _select_demo_examples(
    task: dict,
    sig: type[dspy.Signature],
    k: int = 2,
) -> list[dspy.Example]:
    """Convert the top-k saved demos into dspy.Example objects."""
    all_demos = load_json(DEMOS_FILE, [])
    task_demos = [d for d in all_demos if d["task_id"] == task["id"]]
    if not task_demos:
        return []
    ranked = sorted(task_demos, key=lambda d: d.get("score", 0), reverse=True)[:k]
    output_fields = list(sig.output_fields.keys())
    first_output = output_fields[0] if output_fields else "output"
    examples: list[dspy.Example] = []
    for demo in ranked:
        ex = dspy.Example(task_input=demo["input"], **{first_output: demo["output"]})
        examples.append(ex.with_inputs("task_input"))
    return examples


def load_devset(tid: str) -> list[dspy.Example]:
    """Load the persisted devset for a task as dspy.Example objects."""
    all_devsets = load_json(DEVSET_FILE, {})
    raw = all_devsets.get(tid, []) if isinstance(all_devsets, dict) else []
    return [
        dspy.Example(task_input=entry["input"]).with_inputs("task_input")
        for entry in raw
    ]


def save_devset(tid: str, entries: list[dict]) -> None:
    """Persist raw devset entries for a task."""
    all_devsets = load_json(DEVSET_FILE, {})
    if not isinstance(all_devsets, dict):
        all_devsets = {}
    all_devsets[tid] = entries
    save_json(DEVSET_FILE, all_devsets)


def add_devset_inputs(tid: str) -> None:
    """Interactively append devset inputs for a task."""
    existing = load_json(DEVSET_FILE, {})
    if not isinstance(existing, dict):
        existing = {}
    entries = existing.get(tid, [])
    print("  Enter devset inputs (empty line to finish):")
    while True:
        inp = input("    > ").strip()
        if not inp:
            break
        entries.append({"input": inp})
    existing[tid] = entries
    save_json(DEVSET_FILE, existing)
    print(f"  ✓ Devset for {tid} now has {len(entries)} inputs\n")


def evaluate_program(
    program: dspy.Module,
    devset: list[dspy.Example],
    metric: HumanMetric,
) -> tuple[float, list[tuple[dspy.Example, Any, float]]]:
    """Run the program on each devset example and return mean score plus
    per-example tuples. Uses a manual loop so individual failures don't
    crash the whole run.
    """
    if not devset:
        print("  [evaluate] Empty devset, skipping.")
        return 0.0, []

    per_example: list[tuple[dspy.Example, Any, float]] = []
    scores: list[float] = []
    for i, ex in enumerate(devset, 1):
        print(f"  [evaluate] Example {i}/{len(devset)}")
        try:
            pred = program(**ex.inputs())
        except Exception as inner:
            print(f"  [evaluate] program call failed on example {i}: {inner}")
            continue
        try:
            sc = float(metric(ex, pred))
        except Exception as inner:
            print(f"  [evaluate] metric failed on example {i}: {inner}")
            continue
        scores.append(sc)
        per_example.append((ex, pred, sc))

    mean_score = statistics.mean(scores) if scores else 0.0
    return mean_score, per_example


def stage_1_decompose(task: dict) -> list[dict]:
    """Run the decomposition stage via HumanLM and auto-parse sub-modules
    from the raw paste. The user reviews and confirms or re-enters.
    """
    tid = task["id"]
    print("\n  ◇ STAGE 1 — DECOMPOSE")
    print(f"  {'─' * 50}")
    print("  Running: dspy.ChainOfThought(DecomposeTask)(task_description=...)")

    decomposer = dspy.ChainOfThought(DecomposeTask)
    pred = decomposer(task_description=task["description"])

    raw_subobjectives = str(getattr(pred, "sub_objectives", "")) or str(pred)
    sub_modules = _parse_submodules_from_paste(raw_subobjectives)

    if not sub_modules:
        print("\n  [!] Auto-parser found nothing in the DSPy prediction.")
        print("      Paste sub-objectives manually (empty line to finish):")
        manual = multiline_input()
        sub_modules = _parse_submodules_from_paste(manual)

    print(f"\n  Auto-parsed {len(sub_modules)} sub-module(s):")
    for i, m in enumerate(sub_modules, 1):
        print(f"    {i}. {m['name']}")
        if m.get("signature"):
            print(f"       sig: {m['signature'][:70]}")
        if m.get("objective"):
            print(f"       obj: {m['objective'][:70]}")

    confirm = input(
        "\n  Use these? (y = yes, n = re-enter manually): "
    ).strip().lower()
    if confirm == "n":
        print("  Paste or type sub-modules again (empty line to finish):")
        manual = multiline_input()
        sub_modules = _parse_submodules_from_paste(manual)
        print(f"  Re-parsed {len(sub_modules)} sub-module(s)")

    if not sub_modules:
        print("  [!] Still no sub-modules. Creating a single default module.")
        sub_modules = [{
            "name": "main_output",
            "signature": "",
            "objective": task["description"][:200],
        }]

    add_iteration({
        "task_id": tid,
        "stage": 1,
        "stage_name": "Decompose",
        "iteration": 0,
        "timestamp": datetime.now().isoformat(),
        "dspy_module": "dspy.ChainOfThought(DecomposeTask)",
        "raw_prediction": str(pred),
        "sub_modules": sub_modules,
    })
    task["sub_modules"] = sub_modules
    save_task(task)
    print(f"\n  ✓ {len(sub_modules)} sub-modules recorded\n")
    return sub_modules


def stage_2_prototype(task: dict, metric: HumanMetric) -> float | None:
    """Build the initial program, evaluate it on the devset, record baseline."""
    tid = task["id"]
    print("\n  △ STAGE 2 — PROTOTYPE")
    print(f"  {'─' * 50}")

    sig = build_task_signature(task)
    print(f"  Input fields:  {list(sig.input_fields.keys())}")
    print(f"  Output fields: {list(sig.output_fields.keys())}")

    if input("  Collect few-shot demos now? (y/n): ").strip().lower() == "y":
        _collect_demos_interactive(tid)

    program = build_program(task)
    print(f"  Program:       dspy.ChainOfThought with {len(program.predict.demos)} demo(s)")

    devset = load_devset(tid)
    if not devset:
        print("  No devset found. Add devset inputs first (menu 8).")
        baseline = None
    else:
        print(f"  Evaluating baseline on {len(devset)} devset example(s)...")
        baseline, _ = evaluate_program(program, devset, metric)
        print(f"  ✓ Baseline metric score: {baseline:.3f}")

    task["current_instructions"] = sig.instructions
    task["baseline_score"] = baseline
    task["latest_score"] = baseline
    save_task(task)

    add_iteration({
        "task_id": tid,
        "stage": 2,
        "stage_name": "Prototype",
        "iteration": 0,
        "timestamp": datetime.now().isoformat(),
        "dspy_module": "dspy.ChainOfThought(TaskSig)",
        "instructions": sig.instructions,
        "num_demos": len(program.predict.demos),
        "baseline_score": baseline,
    })
    print("  ✓ Prototype recorded\n")
    return baseline


def _collect_demos_interactive(tid: str) -> None:
    """Prompt for few-shot demos interactively and append them to the demos file."""
    demos = load_json(DEMOS_FILE, [])
    while True:
        inp = input("    Demo input (empty=done): ").strip()
        if not inp:
            break
        out = multiline_input("    Output (end with empty line):")
        sc = input("    Quality (1-5): ").strip()
        demos.append({
            "task_id": tid,
            "input": inp,
            "output": out,
            "score": int(sc) if sc.isdigit() else 3,
            "timestamp": datetime.now().isoformat(),
        })
    save_json(DEMOS_FILE, demos)


def stage_3_diagnose(
    task: dict,
    metric: HumanMetric,
    iteration: int,
) -> tuple[list[dict], float]:
    """Evaluate the current program and diagnose failures on the worst cases."""
    tid = task["id"]
    print(f"\n  ○ STAGE 3 — DIAGNOSE (Iteration {iteration})")
    print(f"  {'─' * 50}")

    program = build_program(task)
    devset = load_devset(tid)
    if not devset:
        print("  No devset, cannot diagnose. Add devset inputs first.")
        return [], 0.0

    print(f"  Running program on {len(devset)} dev example(s)...")
    mean_score, per_example = evaluate_program(program, devset, metric)
    print(f"  Current metric score: {mean_score:.3f}")

    worst = sorted(per_example, key=lambda x: x[2])[:3]
    failure_examples = "\n\n".join(
        f"INPUT: {str(ex)[:200]}\nPRED: {str(pred)[:400]}\nSCORE: {sc:.2f}"
        for ex, pred, sc in worst
    ) or "No per-example results available."

    history_str = _build_history_string(tid)

    diagnoser = dspy.ChainOfThought(DiagnosePrompt)
    pred = diagnoser(
        task_description=task["description"],
        current_instructions=task.get("current_instructions", ""),
        failure_examples=failure_examples,
        optimization_history=history_str,
    )

    print("\n  Copilot response captured. Log the diagnosed failures.")
    print(f"  Categories: {', '.join(f'{i}={c}' for i, c in enumerate(FAILURE_CATS))}")
    failures = _collect_failures_interactive()

    add_iteration({
        "task_id": tid,
        "stage": 3,
        "stage_name": "Diagnose",
        "iteration": iteration,
        "timestamp": datetime.now().isoformat(),
        "dspy_module": "dspy.ChainOfThought(DiagnosePrompt)",
        "metric_score": mean_score,
        "worst_examples": [
            {"input": str(ex), "pred": str(pr), "score": sc}
            for ex, pr, sc in worst
        ],
        "raw_prediction": str(pred),
        "failure_modes": failures,
    })

    task["latest_score"] = mean_score
    save_task(task)
    print(f"  ✓ {len(failures)} failures logged; score={mean_score:.3f}\n")
    return failures, mean_score


def _collect_failures_interactive() -> list[dict]:
    """Prompt the human for a list of diagnosed failure mode dicts."""
    failures: list[dict] = []
    print("  Enter 'category_num: description' (empty to finish):\n")
    while True:
        line = input("    > ").strip()
        if not line:
            break
        try:
            parts = line.split(":", 1)
            cat_idx = int(parts[0].strip())
            desc = parts[1].strip() if len(parts) > 1 else ""
            category = FAILURE_CATS[cat_idx] if cat_idx < len(FAILURE_CATS) else "other"
        except (ValueError, IndexError):
            category = "other"
            desc = line
        sev = input("      Severity (high/medium/low): ").strip() or "medium"
        fix = input("      Fix direction: ").strip()
        failures.append({
            "category": category,
            "description": desc,
            "severity": sev,
            "fix_direction": fix,
        })
    return failures


def _build_history_string(tid: str) -> str:
    """Format prior diagnose/refine iterations as an OPRO-style history string."""
    iters = get_iterations(tid)
    lines: list[str] = []
    for it in iters:
        if it["stage"] == 3:
            sc = it.get("metric_score", "?")
            fms = [f["category"] for f in it.get("failure_modes", [])]
            lines.append(
                f"Iter {it['iteration']}: score={sc}, failures=[{', '.join(fms)}]"
            )
        if it["stage"] == 4:
            techs = [c.get("technique", "?") for c in it.get("changes", [])]
            if techs:
                lines.append(f"Iter {it['iteration']} fix: [{', '.join(techs)}]")
    return "\n".join(lines) if lines else "First iteration, no history yet."


def stage_4_refine(
    task: dict,
    failures: list[dict],
    metric: HumanMetric,
    iteration: int,
) -> float | None:
    """Propose revised instructions, install them on the task, re-evaluate."""
    tid = task["id"]
    print(f"\n  □ STAGE 4 — REFINE (Iteration {iteration})")
    print(f"  {'─' * 50}")

    tried = _previously_tried_techniques(tid)
    fm_str = "\n".join(
        f"[{f['severity'].upper()}] {f['category']}: {f['description']}"
        f" -> fix: {f.get('fix_direction', '?')}"
        for f in failures
    ) or "No failures supplied."

    refiner = dspy.ChainOfThought(RefinePrompt)
    pred = refiner(
        task_description=task["description"],
        current_instructions=task.get("current_instructions", ""),
        failure_modes=fm_str,
        techniques_tried=", ".join(tried) if tried else "None yet",
    )

    revised = str(getattr(pred, "revised_instructions", "")).strip() or task.get(
        "current_instructions", ""
    )

    changes = _collect_changes_interactive()

    task["current_instructions"] = revised
    save_task(task)

    program = build_program(task)
    devset = load_devset(tid)
    if devset:
        print(f"  Re-evaluating refined program on {len(devset)} example(s)...")
        new_score, _ = evaluate_program(program, devset, metric)
        print(f"  ✓ New metric score: {new_score:.3f}")
    else:
        new_score = None

    task["latest_score"] = new_score
    save_task(task)

    add_iteration({
        "task_id": tid,
        "stage": 4,
        "stage_name": "Refine",
        "iteration": iteration,
        "timestamp": datetime.now().isoformat(),
        "dspy_module": "dspy.ChainOfThought(RefinePrompt)",
        "raw_prediction": str(pred),
        "revised_instructions": revised,
        "changes": changes,
        "post_refine_score": new_score,
    })
    print("  ✓ Refinement recorded\n")
    return new_score


def _previously_tried_techniques(tid: str) -> list[str]:
    """Return the list of techniques applied in prior refine iterations."""
    tried: list[str] = []
    for it in get_iterations(tid):
        if it["stage"] == 4:
            for c in it.get("changes", []):
                tried.append(c.get("technique", "unknown"))
    return tried


def _collect_changes_interactive() -> list[dict]:
    """Prompt for a structured list of change records made during refine."""
    changes: list[dict] = []
    print("  Log changes made (empty description to finish):")
    while True:
        desc = input("    Change: ").strip()
        if not desc:
            break
        technique = input("    Technique: ").strip()
        target = input("    Fixes which failure? ").strip()
        changes.append({
            "description": desc,
            "technique": technique,
            "target": target,
        })
    return changes


def stage_5_stress_test(task: dict, iteration: int) -> list[str]:
    """Generate edge cases via HumanLM and log pass/fail results for each."""
    tid = task["id"]
    print(f"\n  ⬡ STAGE 5 — STRESS-TEST (Iteration {iteration})")
    print(f"  {'─' * 50}")

    tester = dspy.ChainOfThought(StressTestPrompt)
    pred = tester(
        task_description=task["description"],
        current_instructions=task.get("current_instructions", ""),
    )

    print("\n  Copilot generated edge cases. Now test each one and log results.")
    results: list[dict] = []
    while True:
        desc = input(f"\n    Test #{len(results) + 1} description (empty to finish): ").strip()
        if not desc:
            break
        adversarial = input("    Adversarial? (y/n): ").strip().lower() == "y"
        passed = input("    Passed? (y/n): ").strip().lower() == "y"
        bp = input("    Breakpoint: ").strip() if not passed else ""
        results.append({
            "input": desc,
            "adversarial": adversarial,
            "passed": passed,
            "breakpoint": bp,
        })

    new_failures: list[str] = []
    if any(not r["passed"] for r in results):
        prev_cats = {
            fm["category"]
            for it in get_iterations(tid)
            if it["stage"] == 3
            for fm in it.get("failure_modes", [])
        }
        print(f"\n  Previously known: {', '.join(prev_cats) or 'none'}")
        print("  NEW failure modes (empty to finish):")
        while True:
            nf = input("    > ").strip()
            if not nf:
                break
            new_failures.append(nf)

    pass_rate = (
        sum(1 for r in results if r["passed"]) / len(results) if results else 0.0
    )
    add_iteration({
        "task_id": tid,
        "stage": 5,
        "stage_name": "Stress-Test",
        "iteration": iteration,
        "timestamp": datetime.now().isoformat(),
        "dspy_module": "dspy.ChainOfThought(StressTestPrompt)",
        "raw_prediction": str(pred),
        "results": results,
        "new_failure_modes": new_failures,
        "pass_rate": round(pass_rate, 3),
    })
    passed_n = sum(1 for r in results if r["passed"])
    print(f"  ✓ {passed_n}/{len(results)} passed, {len(new_failures)} new failures\n")
    return new_failures


def stage_6_convergence(task: dict) -> bool:
    """Check metric score plateau and clean stress rounds to decide if converged."""
    tid = task["id"]
    iters = get_iterations(tid)
    stress = sorted(
        [i for i in iters if i["stage"] == 5],
        key=lambda x: x["iteration"],
    )
    diags = sorted(
        [i for i in iters if i["stage"] == 3],
        key=lambda x: x["iteration"],
    )
    total_iter = max(
        (i["iteration"] for i in iters if i.get("iteration", 0) > 0),
        default=0,
    )

    print("\n  ◎ STAGE 6 — CONVERGENCE")
    print(f"  {'─' * 50}")

    clean = 0
    for s in reversed(stress):
        if not s.get("new_failure_modes"):
            clean += 1
        else:
            break

    scores = [
        d.get("metric_score") for d in diags if d.get("metric_score") is not None
    ]
    plateau = False
    if len(scores) >= 3:
        last3 = scores[-3:]
        plateau = (max(last3) - min(last3)) <= 0.05

    print(
        f"  Clean rounds: {clean}/3 | Iterations: {total_iter}/8 | "
        f"Plateau: {'yes' if plateau else 'no'}"
    )
    if scores:
        trajectory = " -> ".join(f"{s:.2f}" for s in scores)
        print(f"  Metric trajectory: {trajectory}")

    converged = (
        clean >= 3 or total_iter >= 8 or (plateau and clean >= 2)
    )
    if clean >= 3:
        reason = f"No new failures x{clean}"
    elif total_iter >= 8:
        reason = f"Max iterations ({total_iter})"
    elif converged:
        reason = f"Metric plateau + {clean} clean"
    else:
        reason = ""

    if converged:
        print(f"\n  ★ CONVERGED - {reason}\n")
    else:
        print("\n  ✗ Not converged. Continue iterating.\n")

    add_iteration({
        "task_id": tid,
        "stage": 6,
        "stage_name": "Converge",
        "iteration": total_iter,
        "timestamp": datetime.now().isoformat(),
        "converged": converged,
        "reason": reason,
        "clean_rounds": clean,
        "scores": scores,
        "plateau": plateau,
    })
    return converged


def score_condition(tid: str, condition: str) -> None:
    """Collect a human rubric score for a given task/condition and persist it."""
    task = get_task(tid)
    if not task:
        print(f"  Task {tid} not found.")
        return

    test_input = input(f"\n  Scoring {tid}/{condition}. Test input: ").strip()
    scores_data = {
        "task_id": tid,
        "condition": condition,
        "test_input": test_input,
        "timestamp": datetime.now().isoformat(),
        "scores": {},
    }
    for d in RUBRIC_DIMS:
        while True:
            s = input(f"    {d['name']:<30} (1-5): ").strip()
            if s.isdigit() and 1 <= int(s) <= 5:
                scores_data["scores"][d["id"]] = int(s)
                break
    scores_data["notes"] = input("  Notes: ").strip()
    all_scores = load_json(SCORES_FILE, [])
    all_scores.append(scores_data)
    save_json(SCORES_FILE, all_scores)
    total = sum(scores_data["scores"].values())
    mean = total / len(RUBRIC_DIMS)
    print(f"  ✓ {total}/{len(RUBRIC_DIMS) * 5} (mean={mean:.2f})\n")


def compute_stats() -> None:
    """Compute Wilcoxon signed-rank and Cliff's delta for conditions A, B, C."""
    try:
        from scipy.stats import wilcoxon
        import numpy as np
    except ImportError:
        print("  pip install scipy numpy")
        return

    all_scores = load_json(SCORES_FILE, [])
    if not all_scores:
        print("  No scores.")
        return

    by_c: dict[str, list[float]] = {"A": [], "B": [], "C": []}
    for s in all_scores:
        by_c[s["condition"]].append(statistics.mean(s["scores"].values()))

    print(f"\n{'═' * 60}\n  STATISTICAL ANALYSIS\n{'═' * 60}")
    print(f"\n  {'Cond':<30} {'N':>4} {'Mean':>7} {'SD':>7} {'Med':>7}")
    print(f"  {'─' * 55}")
    for c in "ABC":
        v = by_c[c]
        if v:
            sd = statistics.stdev(v) if len(v) > 1 else 0.0
            print(
                f"  {c}: {CONDITIONS[c]:<26} {len(v):>4} "
                f"{statistics.mean(v):>7.3f} {sd:>7.3f} {statistics.median(v):>7.3f}"
            )

    def cliff(x: list[float], y: list[float]) -> float:
        """Return Cliff's delta effect size between two samples."""
        more = sum(1 for a in x for b in y if a > b)
        less = sum(1 for a in x for b in y if a < b)
        return (more - less) / (len(x) * len(y)) if x and y else 0.0

    def interp(d: float) -> str:
        """Interpret a Cliff's delta magnitude using Romano et al. thresholds."""
        d = abs(d)
        if d < 0.147:
            return "negligible"
        if d < 0.33:
            return "small"
        if d < 0.474:
            return "medium"
        return "large"

    print(f"\n  {'Pair':<10} {'W':>8} {'p':>10} {'δ':>8} {'Effect':>10}")
    print(f"  {'─' * 46}")
    for c1, c2 in [("A", "B"), ("A", "C"), ("B", "C")]:
        v1, v2 = by_c[c1], by_c[c2]
        if len(v1) < 2 or len(v2) < 2:
            print(f"  {c1}v{c2} - insufficient data")
            continue
        n = min(len(v1), len(v2))
        x, y = np.array(v1[:n]), np.array(v2[:n])
        if np.all(x == y):
            print(f"  {c1}v{c2} - identical")
            continue
        try:
            stat, pval = wilcoxon(x, y)
        except Exception:
            print(f"  {c1}v{c2} - error")
            continue
        cd = cliff(v1, v2)
        if pval < 0.001:
            sig = "***"
        elif pval < 0.01:
            sig = "**"
        elif pval < 0.05:
            sig = "*"
        else:
            sig = "ns"
        print(
            f"  {c1}v{c2:<7} {stat:>8.1f} {pval:>9.4f}{sig:<3} "
            f"{cd:>7.3f} {interp(cd):>10}"
        )
    print()


def export_all() -> None:
    """Write a timestamped JSON export of all persisted state to the export dir."""
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    export = {
        "metadata": {
            "framework": "SPOP v4 — HITL DSPy with metric and Evaluate",
            "exported_at": datetime.now().isoformat(),
            "dspy_components_used": [
                "dspy.Signature",
                "dspy.ChainOfThought",
                "dspy.ChatAdapter",
                "dspy.Example",
                "dspy.InputField",
                "dspy.OutputField",
                "dspy.BaseLM (HumanLM subclass)",
                "dspy.Evaluate",
            ],
        },
        "tasks": load_json(TASKS_FILE, []),
        "iterations": load_json(ITERATIONS_FILE, []),
        "scores": load_json(SCORES_FILE, []),
        "demos": load_json(DEMOS_FILE, []),
        "devsets": load_json(DEVSET_FILE, {}),
        "metric_cache": load_json(METRIC_CACHE_FILE, {}),
    }
    path = EXPORT_DIR / f"spop_export_{ts}.json"
    save_json(path, export)
    print(f"\n  ✓ {path}\n")


def add_task() -> dict:
    """Interactively create and persist a new task."""
    tasks = load_json(TASKS_FILE, [])
    tid = f"T{len(tasks) + 1:03d}"
    task: dict[str, Any] = {
        "id": tid,
        "task_type": input(f"\n  [{tid}] Task type: ").strip(),
        "description": input("  Description: ").strip(),
        "created_at": datetime.now().isoformat(),
        "prompts": {
            "A": input("  Condition A (naive) prompt: ").strip(),
            "B": input("  Condition B (best-practice) prompt: ").strip(),
            "C": None,
        },
        "test_inputs": [],
        "sub_modules": [],
        "current_instructions": None,
        "baseline_score": None,
        "latest_score": None,
    }
    print("  Test inputs (empty to finish):")
    while True:
        ti = input("    > ").strip()
        if not ti:
            break
        task["test_inputs"].append(ti)
    tasks.append(task)
    save_json(TASKS_FILE, tasks)
    print(f"  ✓ {tid} created\n")
    return task


def run_full(tid: str, metric: HumanMetric) -> None:
    """Execute the full SPOP pipeline for a task until convergence or user exit."""
    task = get_task(tid)
    if not task:
        print(f"  {tid} not found")
        return

    print(f"\n{'═' * 60}\n  SPOP PIPELINE — {tid}\n{'═' * 60}")
    stage_1_decompose(task)
    input("  Enter to continue -> Stage 2...")
    task = get_task(tid)
    stage_2_prototype(task, metric)

    converged = False
    it = 0
    while not converged:
        task = get_task(tid)
        it += 1
        print(f"\n{'═' * 60}\n  ITERATION {it}\n{'═' * 60}")
        failures, _ = stage_3_diagnose(task, metric, it)
        input("  Enter -> Refine...")
        task = get_task(tid)
        stage_4_refine(task, failures, metric, it)
        input("  Enter -> Stress-test...")
        task = get_task(tid)
        stage_5_stress_test(task, it)
        task = get_task(tid)
        converged = stage_6_convergence(task)
        if not converged and input("  Continue? (y/n): ").strip().lower() != "y":
            break

    print("  ★ Done. Optimized instructions ready for evaluation.\n")


def dashboard() -> None:
    """Print a short summary of tasks, iterations, and scores to the terminal."""
    tasks = load_json(TASKS_FILE, [])
    iters = load_json(ITERATIONS_FILE, [])
    scores = load_json(SCORES_FILE, [])
    print(f"\n  Tasks: {len(tasks)} | Logs: {len(iters)} | Scores: {len(scores)}")
    for t in tasks:
        ti = [i for i in iters if i["task_id"] == t["id"]]
        mx = max(
            (i["iteration"] for i in ti if i.get("iteration", 0) > 0),
            default=0,
        )
        cv = any(i.get("converged") for i in ti if i["stage"] == 6)
        marker = "★" if cv else ("⟳" if mx > 0 else "·")
        latest = t.get("latest_score")
        score_str = f"{latest:.3f}" if isinstance(latest, (int, float)) else "-"
        print(
            f"  {t['id']}: {t['description'][:40]:<40} "
            f"iter={mx} score={score_str} {marker}"
        )
    print()


def main() -> None:
    """Run the interactive SPOP menu loop."""
    ensure_dirs()
    _, metric = configure_dspy()
    while True:
        print(f"\n{'━' * 48}")
        print("  SPOP v4 — HITL DSPy + metric + Evaluate")
        print(f"{'━' * 48}")
        print("   1. Dashboard        7. Stage 2: Prototype")
        print("   2. Add task         8. Add devset inputs")
        print("   3. List tasks       9. Score condition")
        print("   4. Run FULL        10. Statistics")
        print("   5. Run iteration   11. Export")
        print("   6. Stage 1: Decompose    0. Quit")
        print(f"{'━' * 48}")

        c = input("  → ").strip()
        if c == "0":
            break
        if c == "1":
            dashboard()
        elif c == "2":
            add_task()
        elif c == "3":
            for t in load_json(TASKS_FILE, []):
                print(f"  {t['id']}: {t['description'][:60]}")
        elif c == "4":
            run_full(input("  Task ID: ").strip(), metric)
        elif c == "5":
            tid = input("  Task ID: ").strip()
            task = get_task(tid)
            if task and task.get("current_instructions"):
                prev_it = max(
                    (i["iteration"] for i in get_iterations(tid)
                     if i.get("iteration", 0) > 0),
                    default=0,
                )
                it_n = prev_it + 1
                failures, _ = stage_3_diagnose(task, metric, it_n)
                task = get_task(tid)
                stage_4_refine(task, failures, metric, it_n)
                task = get_task(tid)
                stage_5_stress_test(task, it_n)
                task = get_task(tid)
                stage_6_convergence(task)
        elif c == "6":
            task = get_task(input("  Task ID: ").strip())
            if task:
                stage_1_decompose(task)
        elif c == "7":
            task = get_task(input("  Task ID: ").strip())
            if task:
                stage_2_prototype(task, metric)
        elif c == "8":
            add_devset_inputs(input("  Task ID: ").strip())
        elif c == "9":
            tid = input("  Task ID: ").strip()
            cond = input("  Condition (A/B/C): ").strip().upper()
            score_condition(tid, cond)
        elif c == "10":
            compute_stats()
        elif c == "11":
            export_all()


if __name__ == "__main__":
    main()
