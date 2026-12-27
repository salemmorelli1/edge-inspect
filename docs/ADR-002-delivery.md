# ADR 002 · Durable receipts across an outage

**Status** Accepted for a single inspection station

## Problem

The archive can save a batch and lose its reply. Deleting local work when the request is sent would then make delivery impossible to audit. Blocking the printer while waiting for the archive would stop the shift.

## Decision

Each shift is keyed by protocol version, connection profile, synthetic seed and model-bundle revision. A ticket ID is a UUID derived from this shift and the proof number. A ticket carries the full thumbnail, finding and a hybrid clock pair. The model is called before staging. A SQLite WAL transaction commits each minute’s new tickets before any delivery attempt. Acknowledgments and the frame recording them commit together.

The physical clock uses simulated elapsed milliseconds. A logical counter orders multiple proofs in a minute and handles clock rollback. The last persisted clock initializes new arrivals after restart. The archive merges each new sender clock into its own clock for that shift. Clocks help order work. They never authorize overwriting a record.

| Window | Application policy |
|---|---|
| Offline | Keep all tickets in the local database. |
| Limited | Run a 0–1 knapsack over review and reprint tickets with values 3 and 2. Break equal utility ties by oldest sequence positions. |
| Online | Send a prefix in clock order, including previously deferred passes. |

The scheduler counts the UTF-8 bytes in the exact JSON array, including PNG base64, punctuation and record metadata. The cap excludes headers, receipts and transport overhead. These are simulation parameters. A sparse dynamic program trades CPU and space for an exact solution at this small queue size. Larger workloads need bounds on candidate count and queue age.

## Reconciliation

The archive validates ticket identity and writes a whole batch in one transaction. Repeated IDs with identical content yield the same receipt. Changed content under the same ID rejects the batch with HTTP 409. The station verifies the full expected receipt multiset before marking work complete. At minute 18 it compares the two ID sets and requires an empty pending queue.

A lost reply leaves the original records pending. The next retry uses the same IDs. A crash after the remote commit but before local confirmation follows this same path. Actual HTTP failure returns a retryable service error. Repeat the same shift request to continue. There is no autonomous background daemon. Already confirmed history is retained. A missing archive database triggers an audit failure and requires recovery of the archive.

## Reproduce

In the outage profile, four proofs arrive per minute through minute 15. Minutes 2 through 11 have zero connectivity. Minutes 12 through 14 allow 8,200 body bytes each. The simulated receipt is discarded at minute 13. Online windows allow 32,000 bytes. At seed 27 the retry confirms the previously sent batch. The intermittent profile uses a seeded two-state loss process with a 0.32 chance of entering the bad state and 0.64 chance of staying there. It restores the link after minute 15.

The test suite covers clock rollback, byte ceilings, brute-force scheduler comparison, lost requests, lost replies, process restart, invalid receipts, reordered records, duplicate deliveries and atomic conflicts. Compose exercises separate processes and persistent volumes. The delivery guarantee here is at-least-once attempts with idempotent storage under the tested failure model. A finite simulation cannot guarantee eventual delivery under permanent outages or disk failures.
