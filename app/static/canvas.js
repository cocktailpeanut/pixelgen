import { setupPaletteEditor } from "./palette.js";
import { setupCollections } from "./collections.js";

const $ = (id) => document.getElementById(id);
const canvas = $("canvas"),
  world = $("world"),
  composer = $("composer"),
  details = $("details");
const icons = {
  select: '<path d="m5 3 13 9-6 .8L9 19z"/>',
  pan: '<path d="M8 12V6a1.4 1.4 0 0 1 2.8 0v5-7a1.4 1.4 0 0 1 2.8 0v7-5a1.4 1.4 0 0 1 2.8 0v6-3a1.4 1.4 0 0 1 2.8 0v6c0 4-2.1 6-6 6-2.5 0-4.2-1.4-5.6-3.1L4.1 13a1.6 1.6 0 0 1 2.3-2z"/>',
  moon: '<path d="M19.6 14.2A8 8 0 0 1 9.8 4.4a8 8 0 1 0 9.8 9.8Z"/>',
  sun: '<circle cx="12" cy="12" r="3.5"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  out: '<path d="M5 12h14"/>',
  in: '<path d="M5 12h14m-7-7v14"/>',
  fit: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  remove: '<path d="M4 6h16m-13 0 .8 14h8.4L17 6M9 6V3h6v3m-5 4v6m4-6v6"/>',
};
function icon(button, name) {
  $(button).innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24">' + icons[name] + "</svg>";
}
for (const id of ["select", "pan", "out", "in", "fit", "remove", "download"])
  icon(id, id);
for (const id of ["close", "dismiss"]) icon(id, "cross");

let view = { x: 0, y: 0, zoom: 1, theme: "light" };
let canvasId;
const boardPath = () => "/api/canvases/" + canvasId;
const sprites = new Map(),
  nodes = new Map(),
  pointers = new Map();
const statuses = {
  queued: "Queued",
  loading: "Loading model…",
  drawing: "Drawing…",
  failed: "Drawing failed",
};
let selected = null,
  draft = null,
  tool = "select",
  gesture = null,
  polling = false,
  initialized = false;
let saveTimer,
  requestChain = Promise.resolve(),
  labelTimer,
  savingDraft = false;

async function request(path, method, data) {
  const options = { method };
  if (data !== undefined) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }
  const response = await fetch(path, options);
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    throw new Error(detail?.error || "Request failed (" + response.status + ")");
  }
  return response.headers.get("content-type")?.includes("application/json")
    ? response.json()
    : null;
}
function api(path, method = "GET", data) {
  if (method === "GET") return request(path, method, data);
  const write = requestChain.then(() => request(path, method, data));
  requestChain = write.catch(() => {});
  return write;
}
function notice(message) {
  clearTimeout(labelTimer);
  $("notice").textContent = message;
  labelTimer = setTimeout(() => {
    $("notice").textContent = "";
  }, 7000);
}
function save(path, method, data) {
  return api(path, method, data).catch(() => notice("Couldn’t save. Check the local server."));
}
function flushCamera() {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  return save(boardPath() + "/view", "PATCH", { x: view.x, y: view.y, zoom: view.zoom });
}
function saveCamera() {
  if (!initialized) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushCamera, 170);
}
window.addEventListener("pagehide", () => {
  if (saveTimer) {
    clearTimeout(saveTimer);
    fetch(boardPath() + "/view", {
      method: "PATCH",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ x: view.x, y: view.y, zoom: view.zoom }),
    }).catch(() => {});
  }
});
function applyTheme() {
  document.documentElement.dataset.theme = view.theme;
  const light = view.theme === "light";
  icon("theme", light ? "moon" : "sun");
  const label = "Switch to " + (light ? "dark" : "light") + " mode";
  $("theme").title = label;
  $("theme").setAttribute("aria-label", label);
}
$("theme").onclick = () => {
  if (!initialized) return;
  view.theme = view.theme === "light" ? "dark" : "light";
  applyTheme();
  save("/api/view", "PATCH", { theme: view.theme });
};
function localPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}
function center() {
  return { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
}
function toWorld(p) {
  const c = center();
  return {
    x: view.x + (p.x - c.x) / view.zoom,
    y: view.y + (p.y - c.y) / view.zoom,
  };
}
function toScreen(p) {
  const c = center();
  return {
    x: c.x + (p.x - view.x) * view.zoom,
    y: c.y + (p.y - view.y) * view.zoom,
  };
}
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
function place(node, p) {
  node.style.left = p.x + "px";
  node.style.top = p.y + "px";
}
function renderCamera() {
  const origin = toScreen({ x: 0, y: 0 });
  world.style.transform =
    "translate(" + origin.x + "px," + origin.y + "px) scale(" + view.zoom + ")";
  let spacing = 24 * view.zoom;
  while (spacing < 16) spacing *= 2;
  while (spacing > 36) spacing /= 2;
  canvas.style.backgroundSize = spacing + "px " + spacing + "px";
  canvas.style.backgroundPosition =
    origin.x - spacing / 2 + "px " + (origin.y - spacing / 2) + "px";
  $("scale").textContent = Math.round(100 * view.zoom) + "%";
  if (draft) {
    const p = toScreen(draft);
    place(composer, {
      x: clamp(p.x + 12, 8, canvas.clientWidth - composer.offsetWidth - 8),
      y: clamp(p.y + 12, 8, canvas.clientHeight - composer.offsetHeight - 8),
    });
  }
}
function zoomAt(target, screen = center(), anchor = toWorld(screen)) {
  view.zoom = clamp(target, 0.25, 8);
  const c = center();
  view.x = anchor.x - (screen.x - c.x) / view.zoom;
  view.y = anchor.y - (screen.y - c.y) / view.zoom;
  renderCamera();
  saveCamera();
}
function fit() {
  const items = [...sprites.values()];
  if (items.length) {
    let l = Infinity,
      r = -Infinity,
      t = Infinity,
      b = -Infinity;
    for (const p of items) {
      l = Math.min(l, p.x - 64);
      r = Math.max(r, p.x + 64);
      t = Math.min(t, p.y - 64);
      b = Math.max(b, p.y + 64);
    }
    view.x = (l + r) / 2;
    view.y = (t + b) / 2;
    view.zoom = clamp(
      Math.min(
        (canvas.clientWidth - 72) / (r - l),
        (canvas.clientHeight - 72) / (b - t),
      ),
      0.25,
      2,
    );
  } else Object.assign(view, { x: 0, y: 0, zoom: 1 });
  renderCamera();
  saveCamera();
}
$("out").onclick = () => zoomAt(view.zoom / 1.25);
$("in").onclick = () => zoomAt(view.zoom * 1.25);
$("scale").onclick = () => zoomAt(1);
$("fit").onclick = fit;
function setTool(value) {
  tool = value;
  canvas.dataset.tool = value;
  for (const id of ["select", "pan"])
    $(id).setAttribute("aria-pressed", String(id === value));
}
$("select").onclick = () => setTool("select");
$("pan").onclick = () => {
  closeDraft();
  setTool("pan");
};
function updateChrome() {
  $("empty").hidden = !initialized || sprites.size > 0 || !!draft;
  $("count").textContent =
    sprites.size + (sprites.size === 1 ? " sprite" : " sprites");
  details.hidden = !selected;
  if (!selected) return;
  const s = sprites.get(selected);
  $("caption").textContent = s.prompt;
  $("issue").hidden = s.status !== "failed";
  $("issue").textContent = s.error || "";
  $("detail-title").textContent =
    s.status === "ready" ? "Sprite" : statuses[s.status];
  for (const id of ["variation", "palette", "download"])
    $(id).hidden = s.status !== "ready";
  $("retry").hidden = s.status !== "failed";
  $("download").href = imagePath(s);
  $("download").download =
    (s.prompt.slice(0, 40).replace(/[^a-z0-9-]+/gi, "-") || "sprite") +
    "-" +
    s.seed +
    ".png";
}
const imagePath = (s) => "/api/sprites/" + s.id + "/image.png";
function select(id) {
  if (selected) nodes.get(selected)?.setAttribute("aria-pressed", "false");
  selected = id;
  if (id) nodes.get(id)?.setAttribute("aria-pressed", "true");
  updateChrome();
}
function drawSprite(s) {
  let node = nodes.get(s.id);
  if (!node) {
    node = document.createElement("button");
    node.className = "sprite";
    node.dataset.id = s.id;
    node.setAttribute("aria-label", s.prompt);
    node.setAttribute("aria-pressed", "false");
    node.onclick = (e) => {
      if (e.detail === 0) {
        closeDraft();
        select(s.id);
      }
    };
    nodes.set(s.id, node);
    world.append(node);
  }
  place(node, s);
  if (node.dataset.status === s.status) return;
  node.dataset.status = s.status;
  if (s.status === "ready") {
    delete node.dataset.phase;
    const img = new Image();
    img.src = imagePath(s);
    img.alt = "";
    img.draggable = false;
    node.replaceChildren(img);
  } else {
    node.dataset.phase = s.status;
    node.textContent = statuses[s.status];
  }
}
async function refreshSprites() {
  const writes = requestChain;
  await writes;
  const data = await api(boardPath());
  // A newer local write or a drag takes precedence over an older board snapshot.
  if (writes !== requestChain || pointers.size) return;
  const ids = new Set(data.sprites.map((s) => s.id));
  for (const id of sprites.keys()) if (!ids.has(id)) forgetSprite(id);
  for (const row of data.sprites) {
    sprites.set(row.id, row);
    drawSprite(row);
  }
  updateChrome();
}
async function poll() {
  if (polling) return;
  polling = true;
  try {
    while (
      [...sprites.values()].some((s) => !["ready", "failed"].includes(s.status))
    ) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      try {
        await refreshSprites();
      } catch {
        notice("Waiting for the local server…");
      }
    }
  } finally {
    polling = false;
  }
}
function closeDraft() {
  draft = null;
  composer.hidden = true;
  $("target")?.remove();
  updateChrome();
}
function openDraft(position) {
  if (!initialized || savingDraft) return;
  closeDraft();
  select(null);
  setTool("select");
  draft = position;
  const target = document.createElement("div");
  target.className = "target";
  target.id = "target";
  world.append(target);
  place(target, draft);
  $("prompt").value = "";
  composer.hidden = false;
  updateChrome();
  renderCamera();
  $("prompt").focus({ preventScroll: true });
}
$("first").onclick = () => openDraft(toWorld(center()));
$("close").onclick = () => {
  closeDraft();
  canvas.focus();
};
$("dismiss").onclick = () => {
  select(null);
  canvas.focus();
};
async function createSprite(path, data) {
  const s = await api(path, "POST", { ...data, canvas_id: canvasId });
  sprites.set(s.id, s);
  drawSprite(s);
  return s;
}
composer.onsubmit = async (e) => {
  e.preventDefault();
  const text = $("prompt").value.trim();
  if (!draft || !text || savingDraft) return;
  savingDraft = true;
  $("draw").disabled = true;
  try {
    await createSprite("/api/sprites", { prompt: text, ...draft });
    closeDraft();
    canvas.focus();
    poll();
  } catch {
    notice("Couldn’t add this sprite. Try again.");
  } finally {
    savingDraft = false;
    $("draw").disabled = false;
  }
};
$("prompt").onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    composer.requestSubmit();
  }
};
async function addCopy(path, data) {
  // Finish any drag save before placing a copy relative to its source.
  await requestChain;
  const next = await createSprite(path, data);
  const p = toScreen(next);
  const marginX = Math.min(64 * view.zoom, canvas.clientWidth / 2);
  const marginY = Math.min(64 * view.zoom, canvas.clientHeight / 2);
  const dx = p.x - clamp(p.x, marginX, canvas.clientWidth - marginX);
  const dy = p.y - clamp(p.y, marginY, canvas.clientHeight - marginY);
  if (dx || dy) {
    view.x += dx / view.zoom;
    view.y += dy / view.zoom;
    renderCamera();
    saveCamera();
  }
  select(next.id);
  poll();
}
$("variation").onclick = async () => {
  const s = sprites.get(selected);
  if (!s) return;
  $("variation").disabled = true;
  try {
    await addCopy("/api/sprites", { prompt: s.prompt, source_id: s.id, palette: s.palette });
  } catch {
    notice("Couldn’t create a variation.");
  } finally {
    $("variation").disabled = false;
  }
};

const openPalette = setupPaletteEditor(addCopy);
$("palette").onclick = () => {
  const source = sprites.get(selected);
  if (source?.status === "ready") openPalette(source, imagePath(source));
};
$("retry").onclick = async () => {
  const s = sprites.get(selected);
  if (!s) return;
  try {
    await api("/api/sprites/" + s.id + "/retry", "POST", { canvas_id: canvasId });
    s.status = "queued";
    s.error = null;
    drawSprite(s);
    updateChrome();
    poll();
  } catch {
    notice("Couldn’t retry the sprite.");
  }
};
function forgetSprite(id) {
  if (selected === id) select(null);
  nodes.get(id)?.remove();
  nodes.delete(id);
  sprites.delete(id);
  updateChrome();
}
const collections = setupCollections({
  api,
  async navigate(id) {
    document.body.inert = true;
    await requestChain;
    await flushCamera();
    const url = new URL(location.href);
    url.searchParams.set("canvas", id);
    location.assign(url);
  },
  moved(id, name) {
    forgetSprite(id);
    notice("Moved to " + name + ".");
  },
});
$("move-canvas").onclick = () => { if (selected) collections.move(selected); };
let deleteId = null;
$("remove").onclick = () => {
  deleteId = selected;
  $("delete-dialog").returnValue = "";
  $("delete-dialog").showModal();
};
$("delete-dialog").onclose = async () => {
  if ($("delete-dialog").returnValue !== "delete" || !deleteId) return;
  const id = deleteId;
  try {
    await api("/api/sprites/" + id, "DELETE", { canvas_id: canvasId });
    forgetSprite(id);
    canvas.focus();
  } catch {
    notice("Couldn’t delete the sprite.");
  }
};
function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
function storeMove(g) {
  if (g?.id && g.moved) {
    const s = sprites.get(g.id);
    if (s) save("/api/sprites/" + g.id, "PATCH", { x: s.x, y: s.y, canvas_id: canvasId });
  }
}
canvas.onpointerdown = (e) => {
  if (
    !initialized ||
    pointers.size >= 2 ||
    e.button > 1 ||
    e.target.closest(".panel,#first")
  )
    return;
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  canvas.setPointerCapture(e.pointerId);
  if (pointers.size === 2) {
    storeMove(gesture);
    const [a, b] = [...pointers.values()];
    gesture = {
      pinch: true,
      startZoom: view.zoom,
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      anchor: toWorld(midpoint(a, b)),
    };
    return;
  }
  if (pointers.size !== 1) return;
  const hit = e.target.closest(".sprite");
  const id =
    tool === "select" && e.button === 0 && !spaceHeld ? hit?.dataset.id : null;
  const item = sprites.get(id);
  gesture = {
    id,
    panOnly: tool === "pan" || spaceHeld || e.button === 1,
    start: p,
    item: item ? { x: item.x, y: item.y } : null,
    cx: view.x,
    cy: view.y,
    moved: false,
    hadDraft: !!draft,
  };
  canvas.focus({ preventScroll: true });
};
canvas.onpointermove = (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  const p = localPoint(e);
  pointers.set(e.pointerId, p);
  if (gesture.pinch && pointers.size >= 2) {
    const [a, b] = [...pointers.values()];
    zoomAt(
      (gesture.startZoom * Math.hypot(a.x - b.x, a.y - b.y)) / gesture.distance,
      midpoint(a, b),
      gesture.anchor,
    );
    return;
  }
  const dx = p.x - gesture.start.x,
    dy = p.y - gesture.start.y;
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
  gesture.moved = true;
  canvas.classList.add("dragging");
  if (gesture.id) {
    const s = sprites.get(gesture.id);
    s.x = gesture.item.x + dx / view.zoom;
    s.y = gesture.item.y + dy / view.zoom;
    place(nodes.get(s.id), s);
  } else {
    view.x = gesture.cx - dx / view.zoom;
    view.y = gesture.cy - dy / view.zoom;
    renderCamera();
    saveCamera();
  }
};
function endPointer(e) {
  if (!pointers.has(e.pointerId)) return;
  pointers.delete(e.pointerId);
  const g = gesture;
  if (!g) return;
  if (g.pinch && pointers.size) {
    gesture = {
      panOnly: true,
      start: [...pointers.values()][0],
      cx: view.x,
      cy: view.y,
      moved: true,
    };
    return;
  }
  gesture = null;
  canvas.classList.remove("dragging");
  if (g.moved) {
    storeMove(g);
    return;
  }
  if (g.pinch || g.panOnly || e.type === "pointercancel") return;
  if (g.id) {
    closeDraft();
    select(g.id);
  } else if (g.hadDraft && $("prompt").value.trim()) {
    $("prompt").focus();
  } else openDraft(toWorld(localPoint(e)));
}
canvas.onpointerup = endPointer;
canvas.onpointercancel = endPointer;
canvas.addEventListener(
  "wheel",
  (e) => {
    if (e.target.closest(".panel") || !initialized) return;
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    zoomAt(
      view.zoom *
        Math.exp(-clamp(delta, -200, 200) * (e.ctrlKey ? 0.009 : 0.0025)),
      localPoint(e),
    );
  },
  { passive: false },
);
let spaceHeld = false;
window.addEventListener("keydown", (e) => {
  if (
    !initialized ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    document.querySelector("dialog[open]") ||
    e.target.closest("select")
  )
    return;
  if (e.key === "Escape") {
    closeDraft();
    select(null);
    canvas.focus();
    return;
  }
  if (e.target.closest("textarea,input") || e.repeat) return;
  switch (e.key.toLowerCase()) {
    case "n":
      e.preventDefault();
      openDraft(toWorld(center()));
      break;
    case "h":
      $("pan").click();
      break;
    case "v":
      $("select").click();
      break;
    case "f":
      fit();
      break;
    case " ":
      if (e.target === canvas || e.target === document.body) {
        e.preventDefault();
        spaceHeld = true;
        canvas.dataset.tool = "pan";
      }
      break;
    case "delete":
      if (selected) $("remove").click();
      break;
  }
});
function releaseSpace() {
  spaceHeld = false;
  canvas.dataset.tool = tool;
}
window.addEventListener("keyup", (e) => {
  if (e.key === " ") releaseSpace();
});
window.addEventListener("blur", releaseSpace);
new ResizeObserver(renderCamera).observe(canvas);
async function load() {
  try {
    canvasId = await collections.load();
    const data = await api(boardPath());
    view = data.view;
    for (const s of data.sprites) {
      sprites.set(s.id, s);
      drawSprite(s);
    }
    initialized = true;
    $("canvas-switch").disabled = false;
    applyTheme();
    renderCamera();
    updateChrome();
    poll();
  } catch {
    notice("Waiting for the local server…");
    setTimeout(load, 2200);
  }
}
window.addEventListener("pageshow", (event) => {
  if (event.persisted) location.reload();
});
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || !initialized || document.body.inert || polling) return;
  try {
    await refreshSprites();
    poll();
  } catch { notice("Couldn’t refresh this canvas. Check the local server."); }
});
applyTheme();
load();
