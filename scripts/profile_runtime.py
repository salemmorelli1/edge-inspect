"""Run a single graph in an isolated Python process for memory and latency sampling."""

import json
import sys
from pathlib import Path
from time import perf_counter_ns

import numpy as np
import psutil

from edge_inspect.inference import predict, session
from edge_inspect.proofs import proof, tensor

engine = session(Path(sys.argv[1]).read_bytes())
inputs = [tensor([proof(i % 4, i)]) for i in range(64)]
process = psutil.Process()
rss = [process.memory_info().rss]
times = []
for i in range(1100):
    x = inputs[i % len(inputs)]
    start = perf_counter_ns()
    predict(engine, x)
    elapsed = (perf_counter_ns() - start) / 1000
    if i >= 100:
        times.append(elapsed)
    if i % 10 == 0:
        rss.append(process.memory_info().rss)
print(
    json.dumps(
        {
            "optimization": str(engine.get_session_options().graph_optimization_level),
            "p50_us": round(float(np.median(times)), 2),
            "p95_us": round(float(np.percentile(times, 95)), 2),
            "rss_mb": round(max(rss) / 1e6, 2),
        }
    )
)
