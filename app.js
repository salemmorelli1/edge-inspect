// Gamepad input, calibration and remapping. The dashboard owns all actions.
"use strict";
window.dashboardPad = function dashboardPad(cfg) {
  const $ = (id) => document.getElementById(id);
  const opener = $("padOpen");
  const icon =
    '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M8 6h8c3 0 4 1 5 5l1 6c.3 3-2.5 3.8-4 2l-3-3H9l-3 3c-1.5 1.8-4.3 1-4-2l1-6c1-4 2-5 5-5Z"/><path d="M6 11h4M8 9v4m7-1h.1m2-2h.1"/></svg>';
  if (opener) opener.innerHTML = icon + '<span id="padLabel">Controller</span>';
  const panel = document.createElement("dialog");
  panel.id = "padPanel";
  panel.setAttribute("aria-labelledby", "padTitle");
  panel.innerHTML = `
  <div class="padHead"><div><div class="padEyebrow">${cfg.title}</div><h2 id="padTitle">Controller</h2></div>
  <button id="padDone" type="button" aria-label="Close controller settings">Done</button></div>
  <div class="padBody">
    <div class="padMonitor">
      <div class="padStick" aria-hidden="true"><i id="padLeft"></i></div>
      <div><strong id="padName" role="status"></strong><div id="padReading">Press any button</div></div>
      <div class="padStick" aria-hidden="true"><i id="padRight"></i></div>
    </div>
    <p id="padTip"></p>
    <div class="padOptions">
      <label>Button layout<select id="padLayout"><option value="auto">Automatic</option><option value="switch">Nintendo Switch Pro</option><option value="standard">Standard</option></select></label>
      <label>Dead zone <output id="padPercent"></output><input id="padDead" type="range" min="5" max="45" step="1" value="15"></label>
    </div>
    <div class="padTools"><button id="padCenter">Center sticks</button><button id="padReset">Restore defaults</button></div>
    <h3>Controls and bindings</h3>
    <p>Choose a control below to reassign it. Move with the left stick or D-pad. Use ZL / ZR to step through each control.</p>
    <div id="padMap"></div>
    <p>${cfg.tip} Controller preferences stay in this browser.</p>
  </div>
  <div id="padCapture" hidden><span id="padPrompt" role="status"></span><button id="padCancel">Cancel</button></div>`;
  document.body.append(panel);
  const legend = document.createElement("div");
  legend.id = "padKeys";
  legend.setAttribute("aria-label", "Controller shortcuts");
  if (cfg.legend) document.querySelector("header").after(legend);

  const axes = cfg.axes;
  const defaultButtons = () =>
    isNintendo ? { ...base, ok: 1, back: 0 } : base;
  const actions = {
    ...cfg.actions,
    settings: "Controller settings",
    help: cfg.dialog ? "Controls" : "Control guide",
  };
  const base = {
    ok: 0,
    back: 1,
    top: 3,
    left: 2,
    prev: 4,
    next: 5,
    before: 6,
    after: 7,
    settings: 8,
    help: 9,
    l3: 10,
    r3: 11,
    up: 12,
    down: 13,
    west: 14,
    east: 15,
  };
  const keys = Object.keys(base);
  const axisKeys = Object.keys(axes);
  const defaultAxes = { horizontal: 1, vertical: 2, turn: 3, scroll: 4 }; // Signed, one-based indices
  const cap = (x, l, h) => Math.max(l, Math.min(x, h));
  const pressed = (b) => Boolean(b?.pressed || b?.value > 0.55);
  const options = ["auto", "switch", "standard"];
  let device = null,
    profile = "",
    isNintendo = false,
    config,
    bindings,
    names;
  let prev = [],
    hold = "",
    repeatAt = 0,
    locked = true,
    visibleFocus = null;
  let capturing = null,
    connected = false,
    frameTime = 0;
  const raw = (pad, i) =>
    Number.isFinite(pad.axes[i]) ? cap(pad.axes[i], -1, 1) : 0;
  const standard = () => device?.mapping === "standard";
  const recognized = (pad = device) =>
    /nintendo|switch|pro controller|057e/i.test(pad?.id || "");
  const fresh = () => ({
    layout: "auto",
    dead: 15,
    buttons: {},
    axes: { ...defaultAxes },
    rest: [],
  });
  const storeKey = () => cfg.key + ".controls.v1." + profile;
  const nintendo = () =>
    config.layout === "switch" || (config.layout === "auto" && recognized());
  function layout() {
    isNintendo = !device || nintendo();
    names = {
      ok: isNintendo ? "A" : "A / ×",
      back: isNintendo ? "B" : "B / ○",
      top: isNintendo ? "X" : "Y / △",
      left: isNintendo ? "Y" : "X / □",
      prev: isNintendo ? "L" : "LB",
      next: isNintendo ? "R" : "RB",
      before: isNintendo ? "ZL" : "LT",
      after: isNintendo ? "ZR" : "RT",
      settings: "−",
      help: "+",
      l3: "L3",
      r3: "R3",
      up: "↑",
      down: "↓",
      west: "←",
      east: "→",
    };
    bindings = {
      ...defaultButtons(),
      ...config.buttons,
    };
  }
  function load() {
    profile = [
      recognized() ? "switch" : "other",
      standard() ? "std" : "raw",
      device?.axes.length,
      device?.buttons.length,
    ].join(".");
    config = fresh();
    if (device)
      try {
        const s = JSON.parse(localStorage.getItem(storeKey()));
        if (s && options.includes(s.layout)) {
          config.layout = s.layout;
          if (Number.isInteger(s.dead)) config.dead = cap(s.dead, 5, 45);
          const buttons = keys.map((k) => s.buttons?.[k]);
          if (
            buttons.every((n) => Number.isInteger(n) && n >= 0 && n < 128) &&
            new Set(buttons).size === keys.length
          )
            config.buttons = Object.fromEntries(
              keys.map((k, i) => [k, buttons[i]]),
            );
          const mapped = axisKeys.map((k) => s.axes?.[k]);
          if (
            mapped.every(
              (n) => Number.isInteger(n) && n !== 0 && Math.abs(n) <= 64,
            ) &&
            new Set(mapped.map(Math.abs)).size === axisKeys.length
          )
            config.axes = Object.fromEntries(
              axisKeys.map((k, i) => [k, mapped[i]]),
            );
          if (Array.isArray(s.rest))
            config.rest = s.rest
              .slice(0, device.axes.length)
              .map((v) => (Number.isFinite(v) && Math.abs(v) < 0.4 ? v : 0));
        }
      } catch {}
    layout();
  }
  function save() {
    if (!device) return;
    try {
      localStorage.setItem(
        storeKey(),
        JSON.stringify({ ...config, buttons: bindings }),
      );
    } catch {
      $("padTip").textContent =
        "Settings work in this tab. Browser storage is unavailable.";
    }
  }
  function value(index) {
    const i = Math.abs(index) - 1;
    if (!device || device.axes[i] === undefined) return 0;
    const v = cap(
      (raw(device, i) - (config.rest[i] || 0)) * Math.sign(index),
      -1,
      1,
    );
    const d = config.dead / 100;
    return Math.sign(v) * Math.max(0, (Math.abs(v) - d) / (1 - d));
  }
  function render() {
    const label = isNintendo ? "Switch Pro" : "Gamepad";
    if (opener) {
      opener.classList.toggle("padOnline", connected);
      $("padLabel").textContent = connected ? label : "Controller";
      opener.title = connected
        ? label + " connected · Controller settings (−)"
        : "Controller settings";
    }
    $("padName").textContent = connected
      ? label + " connected"
      : "No controller connected";
    $("padReading").textContent = connected
      ? "Move a stick or press a button"
      : "Waiting for input";
    $("padTip").textContent = connected
      ? (standard()
          ? "Check the live sticks and buttons."
          : "Raw input detected. Check the bindings below.") +
        " If A and B are reversed, change the button layout."
      : "Connect a Switch Pro via Bluetooth or a USB data cable. Press a button with this tab active. If needed, open the HTTPS site in a desktop browser.";
    $("padLayout").value = config.layout;
    $("padDead").value = config.dead;
    $("padPercent").textContent = config.dead + "%";
    for (const id of ["padLayout", "padDead", "padCenter", "padReset"])
      $(id).disabled = !device;
    $("padMap").innerHTML = [...keys, ...axisKeys]
      .map((k) => {
        const a = k in axes,
          n = a ? config.axes[k] : bindings[k];
        return (
          '<button type="button" data-bind="' +
          k +
          '" ' +
          (!device ? "disabled" : "") +
          "><kbd>" +
          (a ? "↔" : names[k]) +
          "</kbd><span>" +
          (a ? axes[k] : actions[k]) +
          "</span><small>" +
          (a ? "Axis " + (Math.abs(n) - 1) + (n < 0 ? " −" : "") : "#" + n) +
          "</small></button>"
        );
      })
      .join("");

    legend.hidden = !connected;
    const keyName = (k) =>
      bindings[k] === defaultButtons()[k] ? names[k] : "#" + bindings[k];
    if (cfg.legend) {
      legend.innerHTML = cfg.legend
        .map(
          ([keys, label]) =>
            "<span><kbd>" +
            keys.split(" ").map(keyName).join(" / ") +
            "</kbd>" +
            label +
            "</span>",
        )
        .join("");
    }
    cfg.status?.(connected, isNintendo, standard());
    monitor([]);
  }
  function monitor(held) {
    const point = (id, x, y) =>
      ($(id).style.transform = "translate(" + x * 14 + "px," + y * 14 + "px)");
    point(
      "padLeft",
      value(config.axes.horizontal),
      value(config.axes.vertical),
    );
    point("padRight", value(config.axes.turn), value(config.axes.scroll));
    if (!device) return;
    const active = keys.filter((k) => held[bindings[k]]);
    const index = held.findIndex(Boolean);
    const reading =
      active.map((k) => names[k] + " · " + actions[k]).join("  ") ||
      (index >= 0 ? "Button #" + index : "Move a stick or press a button");
    if ($("padReading").textContent !== reading)
      $("padReading").textContent = reading;
    for (const b of $("padMap").children)
      b.classList.toggle("padHeld", active.includes(b.dataset.bind));
  }

  const visible = (el) =>
    !!el &&
    !el.disabled &&
    el.getClientRects().length > 0 &&
    panel.contains(el);
  function choices() {
    return [
      ...panel.querySelectorAll(
        "button:enabled,select:enabled,input:enabled,summary",
      ),
    ].filter(visible);
  }
  function clear() {
    visibleFocus?.classList.remove("padfocus");
    visibleFocus = null;
  }
  function focus(el) {
    clear();
    if (!visible(el)) return;
    el.classList.add("padfocus");
    visibleFocus = el;
    el.focus({ preventScroll: true });
    el.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant",
    });
  }

  function current() {
    return visible(document.activeElement)
      ? document.activeElement
      : $("padDone");
  }
  function lock() {
    locked = true;
    hold = "";
    prev = [];
  }
  function open() {
    if (panel.open) return;
    cfg.pause();
    if (cfg.dialog?.open) cfg.dialog.close();
    panel.showModal();
    render();
    focus($("padDone"));
    panel.scrollTop = 0;
    lock();
  }
  function done() {
    if (capturing) return cancel();
    clear();
    panel.close();
    lock();
  }
  if (opener) opener.onclick = open;
  $("padDone").onclick = done;
  panel.oncancel = (e) => {
    e.preventDefault();
    done();
  };
  panel.addEventListener("click", (e) => {
    if (e.target !== panel) return;
    const r = panel.getBoundingClientRect();
    if (
      e.clientX < r.left ||
      e.clientX > r.right ||
      e.clientY < r.top ||
      e.clientY > r.bottom
    )
      done();
  });
  $("padLayout").onchange = () => {
    config.layout = $("padLayout").value;
    config.buttons = {};
    layout();
    render();
    save();
    locked = true;
  };
  $("padDead").oninput = () => {
    config.dead = Number($("padDead").value);
    $("padPercent").textContent = config.dead + "%";
    save();
  };
  $("padCenter").onclick = () => {
    if (!device) return;
    config.rest = Array.from(device.axes, (n) => (Math.abs(n) < 0.4 ? n : 0));
    $("padTip").textContent =
      "Stick centers saved. Release both sticks and check the dots.";
    save();
  };
  $("padReset").onclick = () => {
    config = fresh();
    layout();
    render();
    save();
    locked = true;
    $("padTip").textContent = "Default bindings and stick settings restored.";
  };
  function cancel() {
    if (!capturing) return;
    const key = capturing.key;
    capturing = null;
    $("padCapture").hidden = true;
    panel.querySelector(".padBody").inert = false;
    locked = true;
    focus(panel.querySelector('[data-bind="' + key + '"]'));
  }
  $("padCancel").onclick = cancel;
  $("padMap").onclick = (e) => {
    const key = e.target.closest("[data-bind]")?.dataset.bind;
    if (!device || !key || capturing) return;
    capturing = {
      key,
      baseline: Array.from(device.axes),
      end: performance.now() + 12000,
      ready: !device.buttons.some(pressed),
    };
    $("padPrompt").textContent =
      key in axes
        ? "Release buttons, then move " + axes[key] + "."
        : "Press the button for " + actions[key] + ".";
    $("padCapture").hidden = false;
    panel.querySelector(".padBody").inert = true;
    focus($("padCancel"));
  };
  function capture(held, t) {
    const { key, baseline, end, ready } = capturing;
    if (t > end) {
      cancel();
      return;
    }
    if (!ready) {
      capturing.ready = !held.some(Boolean);
      return;
    }
    const axis = key in axes;
    const index = axis
      ? device.axes.findIndex((v, i) => Math.abs(v - baseline[i]) > 0.65)
      : held.findIndex(Boolean);
    if (index < 0) return;
    const map = axis ? config.axes : bindings;
    const next = axis
      ? (index + 1) * Math.sign(device.axes[index] - baseline[index])
      : index;
    const other = Object.keys(map).find(
      (k) => Math.abs(map[k]) === Math.abs(next),
    );
    if (other && other !== key) map[other] = map[key];
    map[key] = next;
    config.buttons = { ...bindings };
    render();
    save();
    cancel();
    $("padTip").textContent =
      (axes[key] || actions[key]) +
      " reassigned." +
      (other && other !== key
        ? " Swapped with " + (axes[other] || actions[other]) + "."
        : "");
  }
  // Never use held buttons as clicks. Only navigation and scrolling repeat.
  function adjust(el, d) {
    if (el.matches("select")) {
      const list = Array.from(el.options).filter((o) => !o.disabled);
      if (!list.length) return;
      el.value =
        list[
          (list.indexOf(el.selectedOptions[0]) + d + list.length) % list.length
        ].value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      focus(el.isConnected ? el : current());
    } else {
      el.value = cap(
        (Number(el.value) || 0) + d,
        Number(el.min || 0),
        Number(el.max || 999999999),
      );
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  function step(k) {
    const from = current(),
      items = choices();
    if (!from || !items.length) return;
    const dir = ["up", "west", "before"].includes(k) ? -1 : 1;
    const linear = () =>
      focus(items[(items.indexOf(from) + dir + items.length) % items.length]);
    if (k === "before" || k === "after") return linear();
    const horizontal = k === "west" || k === "east";
    if (horizontal && from.matches("select,input")) return adjust(from, dir);
    // Prefer neighbors in the same row or column, with a linear escape route.
    const midpoint = (el) => {
      const r = el.getBoundingClientRect(),
        x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      return horizontal ? [x, y] : [y, x];
    };
    const [x, y] = midpoint(from);
    let best = null,
      score = Infinity;
    for (const el of items) {
      const [a, b] = midpoint(el);
      const along = (a - x) * dir;
      const cost = along + Math.abs(b - y) * 2.6;
      if (along > 3 && cost < score) {
        best = el;
        score = cost;
      }
    }
    if (best) focus(best);
    else linear();
  }
  const direction = (h, x, y) => {
    if (h[bindings.up]) return "up";
    if (h[bindings.down]) return "down";
    if (h[bindings.west]) return "west";
    if (h[bindings.east]) return "east";
    if (h[bindings.before]) return "before";
    if (h[bindings.after]) return "after";
    if (Math.max(Math.abs(x), Math.abs(y)) < 0.42) return "";
    if (Math.abs(x) > Math.abs(y)) return x > 0 ? "east" : "west";
    return y > 0 ? "down" : "up";
  };

  // The first direction fires immediately. Repeat only timeline and list navigation.
  function repeat(key, now, period = 140) {
    if (!key) {
      hold = "";
      return false;
    }
    if (hold === key && now < repeatAt) return false;
    repeatAt = now + (hold === key ? period : 350);
    hold = key;
    return true;
  }
  function choosePad() {
    try {
      const pads = Array.from(navigator.getGamepads?.() || []).filter(
        (p) => p?.connected && p.buttons?.length && p.axes,
      );
      return (
        pads.find(recognized) ||
        pads.find((p) => p.mapping === "standard") ||
        pads[0] ||
        null
      );
    } catch {
      return null;
    }
  }
  let signature = "";
  function poll(now) {
    requestAnimationFrame(poll);
    const dt = cap((now - frameTime) / 1000, 0, 0.05);
    frameTime = now;
    if (document.hidden) return;
    const pad = choosePad();
    const id = pad
      ? [
          pad.index,
          pad.id,
          pad.mapping,
          pad.axes.length,
          pad.buttons.length,
        ].join("/")
      : "";
    device = pad;
    if (id !== signature) {
      if (connected) cfg.pause();
      cancel();
      lock();
      signature = id;
      connected = !!pad;
      load();
      render();
    }
    if (!pad) return;
    const held = Array.from(pad.buttons, pressed);
    if (panel.open) monitor(held);
    if (capturing) {
      capture(held, now);
      return;
    }
    const { horizontal, vertical, turn, scroll } = config.axes;
    const x = value(horizontal),
      y = value(vertical),
      rx = value(turn),
      ry = value(scroll);
    if (locked) {
      // Wake, resume and close inputs must return to rest before they can act.
      if (
        !held.some(Boolean) &&
        Math.max(...[x, y, rx, ry].map(Math.abs)) < 0.3
      ) {
        locked = false;
        hold = "";
      }
      prev = held;
      return;
    }
    const down = (k) => !!held[bindings[k]],
      tap = (k) => down(k) && !prev[bindings[k]];
    const dir = direction(held, x, y);
    if (panel.open) {
      if (tap("back") || tap("settings") || tap("help")) done();
      else if (tap("ok")) {
        const el = current();
        if (el.matches("select")) adjust(el, 1);
        else el.click();
      } else if (repeat(dir, now)) step(dir);
      if (ry && panel.open) panel.scrollTop += ry * dt * 520;
    } else if (tap("settings") || (!cfg.dialog && tap("help"))) open();
    else if (cfg.dialog?.open) {
      if (tap("back") || tap("help")) {
        cfg.dialog.close();
        lock();
      } else if (
        tap("ok") &&
        $("padConfigure")?.isConnected &&
        cfg.dialog.contains($("padConfigure"))
      )
        open();
      else cfg.dialog.scrollTop += ry * dt * 540;
    } else {
      cfg.frame({
        x,
        y,
        rx,
        ry,
        dt,
        down,
        tap,
        dir,
        repeat: (key, ms) => repeat(key, now, ms),
      });
    }
    prev = held;
  }
  document.addEventListener("visibilitychange", () => {
    lock();
    if (document.hidden) {
      cancel();
      cfg.pause();
    }
  });
  load();
  render();
  requestAnimationFrame(poll);
  return { open };
};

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
