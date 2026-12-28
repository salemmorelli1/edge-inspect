"use strict";

const $ = (id) => document.getElementById(id);
const local = document.documentElement.dataset.mode === "local";
const fmt = (n) => n.toLocaleString("en-US");
const percent = (n) => (n * 100).toFixed(2) + "%";
const code = (n) => "P-" + String(n).padStart(3, "0");
const colors = {
  Pass: "green",
  Review: "amber",
  Reprint: "red",
  Online: "green",
  Limited: "amber",
  Offline: "red",
};
const text = (key, value) => {
  $(key).textContent = value;
};
const pageSize = 6;
let run,
  report,
  current,
  clock,
  page = 0,
  active = 0,
  view = [],
  received = new Set(),
  request = 0;

function badge(node, value) {
  node.textContent = value;
  node.dataset.tone = colors[value] || "gray";
}
function addRow(body, data) {
  const row = body.insertRow();
  for (const value of data) row.insertCell().textContent = value;
  return row;
}
function save(name, content, type) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}
async function getJSON(path, method = "GET") {
  const response = await fetch(path, { method });
  if (!response.ok)
    throw new Error("Could not load " + path + " (" + response.status + ").");
  return response.json();
}

function chart(frame) {
  const x = (m) => 34 + ((m - 1) * 608) / 17;
  const y = (v) => 146 - v * 2.16;
  const path = (frames) =>
    frames.map((f) => x(f.minute) + "," + y(f.queued)).join(" ");
  const line = path(run.frames.slice(0, frame.minute));
  const cursor = x(frame.minute);
  const yGrid = [0, 20, 40, 60]
    .map(
      (n) =>
        `<line x1="34" y1="${y(n)}" x2="642" y2="${y(n)}" stroke="#dfe7e9" stroke-dasharray="4 4"/><text x="21" y="${y(n) + 4}" text-anchor="end">${n}</text>`,
    )
    .join("");
  const labels = [1, 4, 7, 10, 13, 16, 18]
    .map((m) => `<text x="${x(m)}" y="168" text-anchor="middle">${m}</text>`)
    .join("");
  $("chart").innerHTML = `
  <defs><linearGradient id="ink" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#f3ad40" stop-opacity=".32"/><stop offset="1" stop-color="#f3ad40" stop-opacity=".04"/></linearGradient></defs>
  ${yGrid}${labels}
  <polyline points="${path(run.frames)}" stroke="#bccbd2" stroke-width="2" stroke-dasharray="5 5" fill="none"/>
  <polygon points="34,146 ${line} ${cursor},146" fill="url(#ink)"/>
  <polyline points="${line}" stroke="#c07817" stroke-width="3" stroke-linejoin="round" fill="none"/>
  <line x1="${cursor}" x2="${cursor}" y1="10" y2="146" stroke="#536874" stroke-dasharray="3 3"/>
  <circle cx="${cursor}" cy="${y(frame.queued)}" r="6.4" fill="#ba6809" stroke="white" stroke-width="2"/>
  `;
  $("chart").setAttribute(
    "aria-label",
    `Minute ${frame.minute}, ${frame.queued} proofs queued. Peak for the shift is ${Math.max(...run.frames.map((f) => f.queued))}. Dashed line shows remaining minutes.`,
  );
}

function showEvent(f) {
  let headline = f.outcome,
    note = "";
  const previous = run.frames[f.minute - 2];
  const repeated = f.sent.filter((n) => previous?.sent.includes(n)).length;
  if (f.minute === 18 && run.reconciled) {
    headline = "All 60 receipts verified";
    note =
      "The archive and station contain the same 60 IDs. No tickets are missing or duplicated.";
  } else if (f.outcome === "Receipt lost") {
    headline = "Receipt lost";
    note = `The archive saved ${f.sent.length} proofs. The station keeps them queued until it gets confirmation.`;
  } else if (f.outcome === "Request lost") {
    note = `The batch of ${f.sent.length} proofs never reached the archive. All remain in the local queue.`;
  } else if (f.status === "Offline") {
    headline = "Inspection continues offline";
    note = `The station stored four more proofs locally. ${f.queued} now await confirmation.`;
  } else if (repeated) {
    headline = "Retry confirmed";
    note = `The station resent ${repeated} proofs using their original IDs. The archive recorded each proof only once.`;
  } else if (f.status === "Limited") {
    headline = "Limited connection";
    note = `${f.ack.length} exceptions confirmed. Only review and reprint tickets can use this limited connection.`;
  } else if (f.queued) {
    headline = "Clearing the queue";
    note = `The archive confirmed ${f.ack.length} proofs, with oldest tickets sent first. ${f.queued} still await a receipt.`;
  } else {
    headline = "Queue clear";
    note = f.ack.length
      ? `The archive acknowledged ${f.ack.length} proofs this minute. All inspections so far are confirmed.`
      : "No tickets are waiting. The final ID check runs at minute 18.";
  }
  text("event", headline);
  text("note", note);
  text("usage", f.budget ? `${fmt(f.used)} / ${fmt(f.budget)} B` : "0 B sent");
}

function detail() {
  const ticket = run.tickets[active - 1];
  document.querySelector(".sample").classList.toggle("empty", !ticket);
  if (!ticket) {
    text("number", "—");
    text(
      "reason",
      "No matching proofs at this minute. Change the filter or advance the replay.",
    );
    return;
  }
  const v = ticket.finding;
  text("number", code(active));
  text("sampleId", "LINE 01  /  " + code(active));
  $("proof").src = "data:image/png;base64," + ticket.png;
  $("proof").alt = `Synthetic print ${code(active)}, classified as ${v.label}`;
  text("label", v.label === "Unknown" ? "Unfamiliar pattern" : v.label);
  badge($("decision"), v.decision);
  text(
    "confidence",
    v.label === "Unknown" ? "Withheld" : percent(v.confidence),
  );
  text(
    "delivery",
    received.has(active)
      ? "Confirmed"
      : current.sent.includes(active) && current.outcome === "Receipt lost"
        ? "Awaiting receipt"
        : "Queued",
  );
  text(
    "reason",
    {
      typical: "The print looks clean and meets the confidence threshold.",
      uncertain:
        "Confidence fell below the decision threshold. A person should check this proof.",
      unfamiliar:
        "The energy check flagged a pattern outside the four print classes. A person should inspect it.",
      defect:
        "The model detected a print defect above the confidence threshold. Reprint suggested.",
    }[v.reason],
  );
  document
    .querySelectorAll("#rows tr")
    .forEach((row) =>
      row.classList.toggle("selected", Number(row.dataset.id) === active),
    );
}

function table() {
  const filter = $("filter").value;
  view = run.tickets
    .slice(0, current.total)
    .reverse()
    .filter(
      (t) =>
        filter === "all" ||
        t.finding.decision === filter ||
        filter === (received.has(t.number) ? "Confirmed" : "Queued"),
    );
  page = Math.min(page, Math.max(0, Math.ceil(view.length / pageSize) - 1));
  const start = page * pageSize;
  $("rows").replaceChildren();
  for (const t of view.slice(start, start + pageSize)) {
    const f = t.finding;
    const row = addRow($("rows"), [
      "",
      Math.ceil(t.number / 4),
      f.label,
      f.label === "Unknown" ? "—" : percent(f.confidence),
      "",
      received.has(t.number) ? "Confirmed" : "Queued",
    ]);
    row.dataset.id = t.number;
    const button = document.createElement("button");
    const thumb = new Image(30, 30);
    thumb.src = "data:image/png;base64," + t.png;
    thumb.alt = "";
    button.append(thumb, code(t.number));
    button.setAttribute("aria-label", "Inspect " + code(t.number));
    row.cells[0].append(button);
    const pill = document.createElement("span");
    pill.className = "pill";
    badge(pill, f.decision);
    row.cells[4].append(pill);
    row.onclick = () => {
      pause();
      active = t.number;
      detail();
      if (document.querySelector(".sample").getBoundingClientRect().top < 0)
        document.querySelector(".sample").scrollIntoView({ block: "center" });
    };
    row.classList.toggle("selected", t.number === active);
  }
  text(
    "page",
    view.length
      ? `${start + 1}–${Math.min(view.length, start + pageSize)} of ${view.length}`
      : "No matching proofs",
  );
  text("count", `(${view.length})`);
  $("prev").disabled = !page;
  $("next").disabled = start + pageSize >= view.length;
  $("csv").disabled = !view.length;
}

function render(minute) {
  if (!run) return;
  current = run.frames[minute - 1];
  received = new Set(run.frames.slice(0, minute).flatMap((f) => f.ack));
  $("minute").value = minute;
  $("minute").setAttribute("aria-valuetext", `Minute ${minute} of 18`);
  text("time", `Min ${String(minute).padStart(2, "0")} / 18`);
  for (const key of ["total", "queued", "confirmed"]) text(key, current[key]);
  text(
    "reviews",
    run.tickets
      .slice(0, current.total)
      .filter((t) => t.finding.decision === "Review").length,
  );
  badge($("status"), current.status);
  showEvent(current);
  chart(current);
  active = current.sent.at(-1) || current.total;
  page = 0;
  table();
  if (!view.some((t) => t.number === active)) active = view[0]?.number || 0;
  detail();
  if (minute === 18) pause();
}

function pause() {
  $("play").classList.remove("playing");
  clearInterval(clock);
  clock = undefined;
  text("play", current?.minute === 18 ? "Replay" : "Play");
}
function modelReport() {
  const q = report.int8;
  $("metrics").replaceChildren();
  for (const [title, read] of [
    ["Graph size", (m) => fmt(m.bytes) + " B"],
    ["Accuracy", (m) => percent(m.test.accuracy)],
    ["Brier score", (m) => m.test.brier.toFixed(5)],
    ["Calibration error", (m) => percent(m.test.ece)],
    ["Median latency", (m) => m.p50_us + " µs"],
    ["95th percentile", (m) => m.p95_us + " µs"],
    ["Sampled memory", (m) => m.rss_mb + " MB"],
    ["Unfamiliar flagged", (m) => percent(m.rejected_unknown)],
  ])
    addRow($("metrics"), [title, read(report.fp32), read(q)]);
  text(
    "host",
    `${report.host}. One inference thread, 100 warmups and 1,000 timed single images. Memory includes the Python inference process. Results apply to these synthetic samples and this CPU.`,
  );
  const policy = [
    [
      "Check for unfamiliar patterns",
      `The energy gate caught ${Math.round(q.rejected_unknown * 400)} of 400 unfamiliar textures. It also flagged ${Math.round(q.rejected_known * 1200)} of 1,200 known proofs.`,
    ],
    [
      "Check confidence",
      `Below ${Math.round(q.confidence_floor * 100)}% confidence, the station requests a human review. Otherwise it recommends passing a clean proof or reprinting a defect.`,
    ],
    [
      "Audit automatic decisions",
      `Of ${fmt(q.auto_n)} automatic decisions on known proofs, ${q.auto_errors} were incorrect. These results do not establish real production performance.`,
    ],
  ];
  $("policy").replaceChildren();
  for (const [a, b] of policy) {
    const p = document.createElement("p"),
      strong = document.createElement("strong");
    strong.textContent = a;
    p.append(strong, b);
    $("policy").append(p);
  }
  $("selection").replaceChildren();
  for (const [key, scores] of Object.entries(q.selection)) {
    const winner = key === q.mapping.name;
    const name = {
      raw: "Uncalibrated",
      temperature: "Temperature",
      dirichlet: "Dirichlet",
    }[key];
    const row = addRow($("selection"), [
      name + (winner ? " (selected)" : ""),
      scores.brier.toFixed(5),
      percent(scores.ece),
    ]);
    row.classList.toggle("selected", winner);
  }
  $("download").onclick = () =>
    save(
      "edge-inspect-report.json",
      JSON.stringify(report, null, 2),
      "application/json",
    );
}
function switchTab(model) {
  pause();
  $("model").hidden = !model;
  $("replay").hidden = model;
  $("toReplay").setAttribute("aria-pressed", !model);
  $("toModel").setAttribute("aria-pressed", model);
}
async function load() {
  const id = ++request;
  pause();
  $("error").hidden = true;
  $("replay").setAttribute("aria-busy", "true");
  $("replay")
    .querySelectorAll("button, input[type=range]")
    .forEach((el) => (el.disabled = true));
  const profile = $("profile").value;
  const seed = local ? Number($("seed").value) : 27;
  try {
    const [next, measurement] = await Promise.all([
      local
        ? getJSON(`./api/shifts/${profile}?seed=${seed}`, "POST")
        : getJSON(`./data/${profile}.json`),
      report || getJSON(local ? "./api/report.json" : "./data/report.json"),
    ]);
    if (request !== id) return;
    if (!next.reconciled || next.frames.length !== 18)
      throw new Error("The archive audit is incomplete.");
    run = next;
    report = measurement;
    $("replay")
      .querySelectorAll("button, input[type=range]")
      .forEach((el) => (el.disabled = false));
    $("filter").value = "all";
    $("toModel").disabled = false;
    text(
      "mode",
      `${local ? "Local simulation" : "Recorded replay"}  /  Seed ${seed}  /  INT8 ONNX`,
    );
    modelReport();
    render(profile === "online" ? 15 : 13);
    pause();
  } catch (err) {
    if (id !== request) return;
    $("error").hidden = false;
    text("error", err.message + " Reload the page to retry.");
    $("replay")
      .querySelectorAll(".card")
      .forEach((el) => (el.hidden = true));
  } finally {
    if (id === request) $("replay").setAttribute("aria-busy", "false");
    if (id === request && $("error").hidden)
      $("replay")
        .querySelectorAll(".card")
        .forEach((el) => (el.hidden = false));
  }
}
$("seedBox").hidden = !local;
$("toModel").disabled = true;
$("profile").onchange = load;
$("seed").onchange = () => {
  if ($("seed").value === "" || !$("seed").checkValidity())
    $("seed").value = 27;
  load();
};
$("toReplay").onclick = () => switchTab(false);
$("toModel").onclick = () => switchTab(true);
$("play").onclick = () => {
  if (clock) return pause();
  if (current.minute === 18) render(1);
  $("play").classList.add("playing");
  text("play", "Pause");
  clock = setInterval(() => render(current.minute + 1), 1100);
};
$("minute").oninput = () => {
  render(Number($("minute").value));
  pause();
};
$("end").onclick = () => render(18);
$("chart").onclick = (e) => {
  if (!run) return;
  const rect = $("chart").getBoundingClientRect();
  render(
    Math.min(
      18,
      Math.max(
        1,
        Math.round(
          ((((e.clientX - rect.left) * 660) / rect.width - 34) / 608) * 17,
        ) + 1,
      ),
    ),
  );
  pause();
};
$("prev").onclick = () => {
  pause();
  page--;
  table();
};
$("next").onclick = () => {
  pause();
  page++;
  table();
};
$("filter").onchange = () => {
  if (!run) return;
  pause();
  page = 0;
  table();
  active = view[0]?.number || 0;
  detail();
};
$("csv").onclick = () => {
  const lines = [
    "proof,minute,prediction,confidence,decision,delivery,event_id",
  ];
  for (const t of view) {
    const f = t.finding;
    lines.push(
      [
        code(t.number),
        Math.ceil(t.number / 4),
        f.label,
        f.label === "Unknown" ? "" : f.confidence,
        f.decision,
        received.has(t.number) ? "Confirmed" : "Queued",
        t.id,
      ].join(","),
    );
  }
  save(
    `proofs-${run.profile}-${run.seed}-m${current.minute}.csv`,
    lines.join("\r\n") + "\r\n",
    "text/csv",
  );
};
load();

function cycleSelect(el, delta) {
  el.selectedIndex =
    (el.selectedIndex + delta + el.options.length) % el.options.length;
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function browseProof(delta, byPage) {
  pause();
  if (!view.length) return;
  // Keep the selected proof, highlighted row and displayed page in sync.
  const currentIndex = view.findIndex((t) => t.number === active);
  const start = page * pageSize;
  const index =
    Math.floor(currentIndex / pageSize) === page ? currentIndex : start;
  const lastPage = Math.floor((view.length - 1) / pageSize);
  const next = byPage
    ? Math.max(0, Math.min(lastPage, page + delta)) * pageSize
    : Math.max(0, Math.min(view.length - 1, index + delta));
  page = Math.floor(next / pageSize);
  active = view[next].number;
  table();
  detail();
  document.querySelector(".sample").scrollIntoView({ block: "nearest" });
}
window.dashboardPad({
  key: "edge-inspect",
  title: "Edge Inspect",
  pause,
  tip: "Use Y to cycle proof filters. Press the left stick to bring the proof into view.",
  axes: {
    horizontal: "Left → scrub",
    vertical: "Left ↓ next proof",
    turn: "Right → scroll table",
    scroll: "Right ↓ scroll page",
  },
  actions: {
    ok: "Play / pause",
    back: "Pause / return",
    top: "Model report / replay",
    left: "Next proof filter",
    prev: "Previous link profile",
    next: "Next link profile",
    before: "Previous minute",
    after: "Next minute",
    up: "Previous proof",
    down: "Next proof",
    west: "Previous page",
    east: "Next page",
    l3: "Show proof",
    r3: "End of shift",
  },
  legend: [
    ["ok", "Play / pause"],
    ["up down", "Proof"],
    ["left", "Filter"],
    ["prev next", "Profile"],
    ["before after", "Minute"],
    ["top", "Report"],
    ["settings", "Controls"],
  ],
  frame({ tap, down, dir, rx, ry, dt, repeat }) {
    if (ry) window.scrollBy({ top: ry * dt * 720, behavior: "instant" });
    if (tap("back")) {
      if ($("model").hidden) return pause();
      switchTab(false);
      window.scrollTo(0, 0);
      return;
    }
    if (
      !run ||
      $("replay").getAttribute("aria-busy") === "true" ||
      !$("error").hidden
    )
      return;
    if (tap("top")) {
      switchTab($("model").hidden);
      window.scrollTo(0, 0);
      return;
    }
    if (!$("model").hidden) return;
    if (rx)
      $("rows").closest("table").parentElement.scrollLeft += rx * dt * 460;
    if (tap("prev") || tap("next")) {
      cycleSelect($("profile"), tap("prev") ? -1 : 1);
      window.scrollTo(0, 0);
      return;
    }
    if (tap("ok")) $("play").click();
    if (tap("left")) {
      cycleSelect($("filter"), 1);
      $("filter").scrollIntoView({ block: "nearest" });
    }
    if (tap("l3"))
      document.querySelector(".sample").scrollIntoView({ block: "center" });
    if (tap("r3")) $("end").click();
    const paging = down("west") || down("east");
    if (!repeat(paging ? "page-" + dir : dir, 175)) return;
    if (dir === "up" || dir === "down")
      browseProof(dir === "up" ? -1 : 1, false);
    else if (paging) browseProof(dir === "west" ? -1 : 1, true);
    else {
      pause();
      const delta = dir === "before" || dir === "west" ? -1 : 1;
      render(Math.max(1, Math.min(run.frames.length, current.minute + delta)));
    }
  },
});
