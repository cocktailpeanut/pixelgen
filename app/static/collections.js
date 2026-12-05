// Canvas links keep each tab tied to a single collection. The switcher also
// remembers the last canvas for visits to the app's root URL.
const $ = (id) => document.getElementById(id);
const picker = $("canvas-switch"), dialog = $("collection-dialog");
const nameInput = $("collection-name"), destination = $("canvas-destination");
const storageKey = "retrogen.lastCanvas";

export function setupCollections({ api, navigate, moved }) {
  let current, items = [], mode, spriteId, busy = false;

  function renderPicker() {
    $("canvas-options").replaceChildren(...items.map((item) => new Option(item.name, item.id)));
    picker.value = String(current.id);
    picker.title = current.name + " · Switch canvas";
    document.title = current.name + " · Pixelgen";
  }

  async function load() {
    items = await api("/api/canvases");
    let preferred = new URL(location.href).searchParams.get("canvas");
    if (!preferred) {
      try { preferred = localStorage.getItem(storageKey); } catch {}
    }
    current = items.find((item) => String(item.id) === preferred) || items[0];
    const url = new URL(location.href);
    url.searchParams.set("canvas", current.id);
    history.replaceState(null, "", url);
    try { localStorage.setItem(storageKey, String(current.id)); } catch {}
    renderPicker();
    return current.id;
  }

  function showFields() {
    const naming = mode !== "move" || destination.value === "new";
    $("name-field").hidden = !naming;
    nameInput.disabled = !naming || busy;
    destination.disabled = busy;
    $("collection-submit").textContent = mode === "rename" ? "Save name" :
      mode === "new" ? "Create canvas" : naming ? "Create and move" : "Move sprite";
    $("collection-submit").disabled = busy || (naming && !nameInput.value.trim());
    $("collection-cancel").disabled = busy;
  }
  function open(action, id = null) {
    mode = action;
    spriteId = id;
    $("collection-title").textContent = { new: "New canvas", rename: "Rename canvas", move: "Move to canvas" }[mode];
    $("collection-error").hidden = true;
    $("destination-field").hidden = mode !== "move";
    nameInput.value = mode === "rename" ? current.name : "";
    if (mode === "move") {
      const targets = items.filter((item) => item.id !== current.id);
      destination.replaceChildren(...targets.map((item) => new Option(item.name, item.id)), new Option("New canvas…", "new"));
    }
    showFields();
    dialog.showModal();
    if (mode === "move" && destination.value !== "new") destination.focus();
    else { nameInput.focus(); nameInput.select(); }
  }

  picker.onchange = () => {
    const value = picker.value;
    picker.value = String(current.id);
    if (value === "new" || value === "rename") open(value);
    else navigate(Number(value));
  };
  // Include collections added or renamed in another tab when the user returns.
  window.addEventListener("focus", async () => {
    if (!current || dialog.open || document.body.inert) return;
    const before = items;
    try {
      const latest = await api("/api/canvases");
      if (items !== before || dialog.open) return;
      items = latest;
      current = items.find((item) => item.id === current.id);
      renderPicker();
    } catch {}
  });
  nameInput.oninput = showFields;
  destination.onchange = () => {
    showFields();
    if (destination.value === "new") nameInput.focus();
  };
  $("collection-cancel").onclick = () => dialog.close();
  dialog.oncancel = (e) => { if (busy) e.preventDefault(); };
  $("collection-form").onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    showFields();
    $("collection-error").hidden = true;
    try {
      const name = nameInput.value.trim();
      if (mode === "rename") {
        const renamed = await api("/api/canvases/" + current.id, "PATCH", { name });
        items = items.map((item) => item.id === current.id ? renamed : item);
        current = renamed;
        renderPicker();
      } else if (mode === "new") {
        const created = await api("/api/canvases", "POST", { name });
        await navigate(created.id);
      } else {
        let target;
        if (destination.value === "new") {
          target = await api("/api/canvases", "POST", { name, sprite_id: spriteId, from_canvas_id: current.id });
          items = [...items, target];
          renderPicker();
        } else {
          target = items.find((item) => String(item.id) === destination.value);
          await api("/api/sprites/" + spriteId + "/move", "POST", { from_canvas_id: current.id, canvas_id: target.id });
        }
        moved(spriteId, target.name);
      }
      dialog.close();
    } catch (error) {
      $("collection-error").textContent = error.message;
      $("collection-error").hidden = false;
    } finally {
      busy = false;
      showFields();
    }
  };
  return { load, move: (id) => open("move", id) };
}
