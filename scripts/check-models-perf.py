"""Validate the measurements emitted by the macOS XCTest performance suite."""

from decimal import Decimal
from pathlib import Path
import re
import sys


def check(lines):
    budgets_ms = {
        "testFullPipeline_completesUnderBudget": 400,
        "testFilterSort_alone_completesUnderBudget": 100,
        "testScopeCounts_alone_completesUnderBudget": 50,
    }
    required = {name: [] for name in budgets_ms}
    worst = []
    cache_cases = {
        "testCachePublishesPipelineCountsAndReusesUnchangedInput",
        "testCacheRetainsLatestResultAndReusesEmptySearches",
    }
    for line in lines:
        measured = re.search(r"ModelsPipelinePerfTests (\w+)\]' measured \[Time, seconds\] average: (\d+(?:\.\d+)?)(?:,|$)", line)
        if measured and measured[1] in required:
            required[measured[1]].append(Decimal(measured[2]) * 1000)
        hard = re.search(r"\[PerfTests\] full pipeline worst-case: (\d+(?:\.\d+)?)ms \(budget: 400(?:\.0+)?ms\)", line)
        if hard:
            worst.append(Decimal(hard[1]))
        passed = re.search(r"ScopeCountsCachingTests (\w+)\]' passed", line)
        if passed:
            cache_cases.discard(passed[1])

    problems = []
    for name, samples in {**required, "full pipeline worst-case": worst}.items():
        budget = budgets_ms.get(name, 400)
        if len(samples) != 1:
            problems.append(f"{name}: expected one measurement, found {len(samples)}")
        elif samples[0] > budget:
            problems.append(f"{name}: {samples[0]}ms exceeds {budget}ms")
        else:
            print(f"{name}: {samples[0]}ms (budget {budget}ms)")
    for case in sorted(cache_cases):
        problems.append(f"{case}: missing passing XCTest result")
    return problems


if __name__ == "__main__":
    with Path(sys.argv[1]).open(encoding="utf-8", errors="replace") as log:
        errors = check(log)
    for error in errors:
        print(error, file=sys.stderr)
    sys.exit(bool(errors))
