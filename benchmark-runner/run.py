"""Generate actual local CPU ONNX measurements and ProofGraph evidence."""
import argparse
import csv
import hashlib
import json
import math
import platform
import re
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from onnx import TensorProto, helper, numpy_helper

ROOT = Path(__file__).resolve().parents[1]
DEVICE = "macos-arm64-cpu"
SIDE = 96
CHANNELS = 16
WEIGHTS_SEED = 43127
DATA_SEED = 76499
FRAME_COUNT = 32
P95_LIMIT_MS = 4.0
EVIDENCE_MAX_AGE_HOURS = 2160
DRIFT_LIMIT = 0.00001
WARMUPS = 25
SAMPLES = 100
REPETITIONS = 3
TEST_VERSION = "onnx-cpu-v1"
POLICY_VERSION = "patch-qos-v1"
VARIANTS = {
    "baseline": ("Patch CNN 1.0 · baseline", 1),
    "regression": ("Patch CNN 1.1 · redundant export", 12),
    "corrected": ("Patch CNN 1.2 · corrected export", 1),
}
RUNTIME = {
    "library": "onnxruntime",
    "version": ort.__version__,
    "provider": "CPUExecutionProvider",
    "graphOptimization": "disabled",
    "executionMode": "sequential",
    "intraOpThreads": 1,
    "interOpThreads": 1,
}


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def digest(value: dict) -> str:
    return sha(json.dumps(value, sort_keys=True, separators=(",", ":")).encode())


def command(*args: str) -> str:
    try:
        return subprocess.check_output(args, cwd=ROOT, stderr=subprocess.DEVNULL, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        return ""


def make_model(path: Path, variant: str, towers: int) -> None:
    rng = np.random.default_rng(WEIGHTS_SEED)
    weights = []
    for layer in range(4):
        in_channels = 1 if layer == 0 else CHANNELS
        w = rng.normal(0, 0.06, (CHANNELS, in_channels, 3, 3)).astype(np.float32)
        bias = rng.normal(0, 0.03, (CHANNELS,)).astype(np.float32)
        weights.extend([numpy_helper.from_array(w, f"w{layer}"), numpy_helper.from_array(bias, f"b{layer}")])

    nodes, scores = [], []
    for tower in range(towers):
        previous = "frame"
        for layer in range(4):
            out = f"conv_{tower}_{layer}"
            active = f"relu_{tower}_{layer}"
            nodes.append(helper.make_node("Conv", [previous, f"w{layer}", f"b{layer}"], [out], pads=[1, 1, 1, 1]))
            nodes.append(helper.make_node("Relu", [out], [active]))
            previous = active
        pooled, score = f"pooled_{tower}", f"score_{tower}"
        nodes.append(helper.make_node("ReduceMean", [previous], [pooled], axes=[1, 2, 3], keepdims=0))
        nodes.append(helper.make_node("Sigmoid", [pooled], [score]))
        scores.append(score)
    nodes.append(helper.make_node("Mean", scores, ["probability"]))
    graph = helper.make_graph(
        nodes, "ProofGraph patch performance fixture", [
            helper.make_tensor_value_info("frame", TensorProto.FLOAT, [1, 1, SIDE, SIDE]),
        ], [helper.make_tensor_value_info("probability", TensorProto.FLOAT, [1])], weights,
    )
    model = helper.make_model(graph, ir_version=10, producer_name="ProofGraph benchmark", opset_imports=[helper.make_opsetid("", 17)])
    helper.set_model_props(model, {"fixture.variant": variant})
    onnx.checker.check_model(model)
    path.write_bytes(model.SerializeToString(deterministic=True))


def session(path: Path) -> ort.InferenceSession:
    settings = ort.SessionOptions()
    settings.intra_op_num_threads = RUNTIME["intraOpThreads"]
    settings.inter_op_num_threads = RUNTIME["interOpThreads"]
    settings.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    settings.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
    runtime = ort.InferenceSession(str(path), providers=[RUNTIME["provider"]], sess_options=settings)
    if runtime.get_providers() != [RUNTIME["provider"]]:
        raise RuntimeError("CPU provider configuration mismatch")
    return runtime


def measure(paths: dict, frames: np.ndarray) -> list[dict]:
    trace = []
    variants = list(paths)
    for repetition in range(REPETITIONS):
        for variant in variants[repetition:] + variants[:repetition]:
            runtime = session(paths[variant])
            for warmup in range(WARMUPS):
                runtime.run(["probability"], {"frame": frames[warmup % FRAME_COUNT]})
            for sample in range(SAMPLES):
                frame = sample % FRAME_COUNT
                inputs = {"frame": frames[frame]}
                started = time.perf_counter_ns()
                value = runtime.run(["probability"], inputs)[0]
                elapsed = time.perf_counter_ns() - started
                trace.append({
                    "variant": variant, "repetition": repetition + 1, "sample": sample + 1,
                    "frame": frame, "latency_ns": elapsed, "score": float(value[0]),
                })
    return trace


def quantile_ms(observations: list[dict], quantile: int) -> float:
    latencies = sorted(row["latency_ns"] for row in observations)
    return latencies[math.ceil(quantile * len(latencies) / 100) - 1] / 1e6


def summarize(trace: list[dict], paths: dict) -> dict:
    reference = {row["frame"]: row["score"] for row in trace if row["variant"] == "baseline"}
    report = {}
    for variant, file in paths.items():
        observations = [row for row in trace if row["variant"] == variant]
        summary = {f"p{q}_ms": quantile_ms(observations, q) for q in (50, 95, 99)}
        summary.update(
            samples=len(observations),
            p95_by_repetition_ms=[
                quantile_ms([row for row in observations if row["repetition"] == repetition], 95)
                for repetition in range(1, REPETITIONS + 1)
            ],
            latency_budget_pass=summary["p95_ms"] <= P95_LIMIT_MS,
            max_score_drift=max(abs(row["score"] - reference[row["frame"]]) for row in observations),
            model_bytes=file.stat().st_size,
            model_sha256=sha(file.read_bytes()),
        )
        summary["equivalence_pass"] = summary["max_score_drift"] <= DRIFT_LIMIT
        report[variant] = summary
    return report


def build_workspace(report: dict, context: dict) -> dict:
    releases, evidence = [], []
    for variant, metrics in report.items():
        release_id = f"patch-cnn-{variant}"
        artifacts = {
            "model": metrics["model_sha256"], "firmware": context["platformFingerprint"],
            "runtime": context["runtimeFingerprint"], "commit": context["source"]["selectedFingerprint"],
        }
        rules = [
            ("tail-latency", "Inference p95 upper bound", "ms", "p95", P95_LIMIT_MS, metrics["p95_ms"]),
            ("score-drift", "Maximum normalized output drift", "ratio", "max", DRIFT_LIMIT, metrics["max_score_drift"]),
        ]
        test = "profile-patch-cpu"
        releases.append({
            "id": release_id, "name": VARIANTS[variant][0],
            "targets": [{"id": DEVICE, "name": "Measured Apple Silicon CPU", "artifacts": artifacts}],
            "rules": [
                {
                    "id": key, "name": name, "device": DEVICE, "test": test,
                    "testVersion": TEST_VERSION, "policyVersion": POLICY_VERSION,
                    "dataset": context["datasetSha256"], "unit": unit, "statistic": statistic, "op": "lte",
                    "threshold": limit, "minSamples": SAMPLES * REPETITIONS, "maxAgeHours": EVIDENCE_MAX_AGE_HOURS,
                    "mandatory": True, "weight": 1,
                }
                for key, name, unit, statistic, limit, _ in rules
            ],
            "tests": [{"id": test, "name": "Repeat CPU profiling and compare scores", "minutes": 2,
                       "covers": [rule[0] for rule in rules]}],
        })
        for key, _, unit, statistic, _, value in rules:
            evidence.append({
                "schemaVersion": 1, "id": f"{variant}-{key}", "release": release_id, "device": DEVICE,
                "requirement": key, "artifacts": artifacts, "test": test, "testVersion": TEST_VERSION,
                "policyVersion": POLICY_VERSION, "dataset": context["datasetSha256"],
                "observedAt": context["observedAt"], "run": f"{context['runId']}-{variant}",
                "observation": {"unit": unit, "statistic": statistic, "value": value, "samples": metrics["samples"]},
                "source": {"kind": "measured", "identifier": f"Local CPU run {context['runId']} / samples.csv"},
            })
    return {"schemaVersion": 1, "releases": releases, "evidence": evidence}


def write_json(path: Path, payload: dict) -> None:
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")


def revision(allow_uncommitted: bool) -> dict:
    runner_files = ["benchmark-runner/run.py", "benchmark-runner/seal.mts", "benchmark-runner/requirements.txt",
                    "benchmark-runner/PROTOCOL.md", "src/domain.ts"]
    head = command("git", "rev-parse", "--verify", "HEAD")
    revision_sha = digest({file: sha((ROOT / file).read_bytes()) for file in runner_files})
    committed = bool(re.fullmatch("[0-9a-f]{40,64}", head)) and all(
        command("git", "rev-parse", f"HEAD:{file}") == command("git", "hash-object", file)
        and command("git", "rev-parse", f"HEAD:{file}")
        for file in runner_files
    )
    if not committed and not allow_uncommitted:
        raise ValueError("Commit benchmark inputs before running, or pass --allow-uncommitted for a labeled source-tree run.")
    return {
        "gitCommit": head if head else None, "runnerContentSha256": revision_sha,
        "commitContainsRunner": committed,
        "selectedFingerprint": head if committed else revision_sha,
        "selectedFingerprintKind": "git-commit" if committed else "uncommitted-source-content-sha256",
    }


def plot(report: dict, output: Path) -> None:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    labels = ["Baseline", "Redundant export", "Corrected export"]
    figure, axis = plt.subplots(figsize=(7.5, 3.7), layout="constrained")
    values = [entry["p95_ms"] for entry in report.values()]
    bars = axis.barh(labels, values, color=["#23665a", "#aa392e", "#23665a"], height=0.55)
    axis.axvline(P95_LIMIT_MS, color="#44546f", linestyle="--", linewidth=1, label="4 ms fixture policy")
    axis.bar_label(bars, labels=[f"{value:.3f} ms" for value in values], padding=5, color="#172b4d",
                   bbox={"facecolor": "white", "edgecolor": "none", "pad": 2})
    axis.set(xlim=(0, max(P95_LIMIT_MS, max(values)) * 1.28),
             title="CPU inference latency by export", xlabel="p95 inference latency (ms)")
    axis.invert_yaxis()
    axis.spines[["top", "right", "left"]].set_visible(False)
    axis.tick_params(axis="y", length=0)
    axis.legend(loc="lower right", frameon=False)
    figure.savefig(output, dpi=170, facecolor="white")
    plt.close(figure)


def seal_workspace(path: Path) -> None:
    subprocess.run(["node", "--import", "tsx", str(ROOT / "benchmark-runner/seal.mts"), str(path)],
                   cwd=ROOT, check=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/inference")
    parser.add_argument("--allow-uncommitted", action="store_true")
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64":
        parser.error("This evidence profile is defined for native macOS arm64.")
    args.output.mkdir(parents=True, exist_ok=True)
    source = revision(args.allow_uncommitted)
    paths = {variant: args.output / f"{variant}.onnx" for variant in VARIANTS}
    for variant, (_, towers) in VARIANTS.items():
        make_model(paths[variant], variant, towers)
    frames = np.random.default_rng(DATA_SEED).random((FRAME_COUNT, 1, 1, SIDE, SIDE), dtype=np.float32)
    os_data = {
        "system": platform.system(), "machine": platform.machine(), "release": platform.release(),
        "macOS": platform.mac_ver()[0], "macOSBuild": command("sw_vers", "-buildVersion") or None,
    }
    cpu_data = {
        "cpu": command("sysctl", "-n", "machdep.cpu.brand_string") or None,
        "hardwareModel": command("sysctl", "-n", "hw.model") or None,
        "memoryBytes": command("sysctl", "-n", "hw.memsize") or None,
    }
    runtime_package = Path(ort.__file__).parent / "capi"
    runtime_binaries = {path.name: sha(path.read_bytes()) for path in sorted(runtime_package.iterdir())
                        if path.suffix in {".so", ".dylib"}}
    trace = measure(paths, frames)
    report = summarize(trace, paths)
    observed_at = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    run_id = observed_at.replace("-", "").replace(":", "").replace(".", "")
    context = {
        "os": os_data, "hardware": cpu_data, "runtime": {**RUNTIME, "binaries": runtime_binaries},
        "runtimeFingerprint": digest({**RUNTIME, "binaries": runtime_binaries}),
        "platformFingerprint": digest({"os": os_data, "hardware": cpu_data}),
        "platformFingerprintMeaning": "Host OS and hardware metadata proxy; device firmware was not directly measured.",
        "data": "Procedurally generated grayscale frames; original untrained CNN; output equivalence only.",
        "datasetSha256": sha(frames.astype("<f4", copy=False).tobytes()), "runId": run_id, "observedAt": observed_at,
        "weightsSeed": WEIGHTS_SEED, "datasetSeed": DATA_SEED, "warmupCalls": WARMUPS,
        "samplesPerRepetition": SAMPLES, "repetitions": REPETITIONS, "shape": list(frames.shape),
        "summary": report, "source": source, "python": sys.version.split()[0],
        "onnx": onnx.__version__, "numpy": np.__version__,
        "expected": {"baseline": "pass", "regression": "fail", "corrected": "pass"},
    }
    with (args.output / "samples.csv").open("w", newline="") as output:
        writer = csv.DictWriter(output, fieldnames=trace[0].keys())
        writer.writeheader()
        writer.writerows(trace)
    write_json(args.output / "summary.json", context)
    snapshot = build_workspace(report, context)
    normal = args.output / "workspace-measured.json"
    write_json(normal, snapshot)
    seal_workspace(normal)
    stale_record = {
        **snapshot["evidence"][0], "id": "legacy-candidate-tail-latency",
        "release": "patch-cnn-regression", "source": {
            "kind": "imported", "identifier": "Controlled carry-forward of the measured baseline report",
        },
    }
    added_fault = args.output / "workspace-stale-carry-forward.json"
    write_json(added_fault, {**snapshot, "evidence": [*snapshot["evidence"], stale_record]})
    seal_workspace(added_fault)
    sealed = json.loads(added_fault.read_text())
    correction = [item for item in sealed["evidence"] if item["release"] == "patch-cnn-corrected"]
    before = [item for item in sealed["evidence"] if item["release"] != "patch-cnn-corrected"]
    write_json(args.output / "workspace-before-retest.json", {**sealed, "evidence": before})
    write_json(args.output / "corrected-evidence.json", {"evidence": correction})
    plot(report, args.output / "cpu-tail-latency.png")
    print(json.dumps({name: {key: data[key] for key in ("p95_ms", "latency_budget_pass", "max_score_drift")}
                      for name, data in report.items()}, indent=2))


if __name__ == "__main__":
    main()
