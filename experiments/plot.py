"""Render the retained synthetic optimizer results as a presentation figure."""
import argparse
import json
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.ticker import FixedLocator, FuncFormatter, NullLocator


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path, default=Path("artifacts/optimizer/summary.json"))
    parser.add_argument("--output", type=Path, default=Path("artifacts/optimizer/optimizer-p95.png"))
    args = parser.parse_args()
    data = json.loads(args.input.read_text(encoding="utf-8"))["summary"]
    profiles = [
        ("sparse", "Sparse · one policy"),
        ("dense-slice", "Dense · one policy"),
        ("sparse-wide", "Sparse · full release"),
    ]
    methods = [
        ("single-pass scan", "One-pass scan", "#a9462e"),
        ("release index", "Release index", "#b87930"),
        ("static requirement index", "Requirement index", "#688095"),
        ("frozen optimizer", "Frozen estimate", "#5677d2"),
        ("adaptive optimizer", "Adaptive", "#007965"),
        ("standalone oracle", "Oracle alone", "#8c609d"),
    ]
    plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 10})
    fig, axes = plt.subplots(1, 3, figsize=(12.6, 4.8), sharey=True)
    for ax, (distribution, label) in zip(axes, profiles, strict=True):
        for key, pretty, color in methods:
            rows = [r for r in data if r["distribution"] == distribution and r["method"] == key]
            ax.plot([r["size"] for r in rows], [r["p95Ms"] for r in rows],
                    label=pretty, color=color, marker="o", markersize=4, linewidth=2)
        ax.set(xscale="log", yscale="log", title=label, xlabel="Evidence records")
        ax.set_xticks([100, 1_000, 10_000, 100_000], ["100", "1k", "10k", "100k"])
        ax.yaxis.set_major_locator(FixedLocator([0.1, 0.2, 0.5, 1, 2, 5]))
        ax.yaxis.set_major_formatter(FuncFormatter(lambda value, _: f"{value:g}"))
        ax.yaxis.set_minor_locator(NullLocator())
        ax.grid(axis="y", alpha=0.2)
        ax.spines[["right", "top"]].set_visible(False)
    axes[0].set_ylabel("Local query p95 (ms, log scale)")
    fig.suptitle("Index benefits depend on scope and verification cost", x=0.075, y=0.98,
                 ha="left", weight="bold", fontsize=19)
    fig.text(0.075, 0.895, "Apple M5 Pro · synthetic workloads · 25 paired timings per configuration",
             color="#40556a")
    handles, labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, labels, loc="lower center", bbox_to_anchor=(0.5, 0.085), ncol=6, frameon=False)
    fig.text(0.075, 0.04, "Paired methods include the independent verifier. Oracle-alone timing is a reference floor. Index build is reported separately.",
             color="#40556a", fontsize=9)
    fig.subplots_adjust(left=0.08, right=0.975, top=0.79, bottom=0.26, wspace=0.16)
    fig.savefig(args.output, dpi=175, facecolor="white")


if __name__ == "__main__":
    main()
