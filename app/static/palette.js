const presets = {
  charcoal: ["#101117", "#24262c", "#353941", "#484d54", "#61676b", "#888989", "#bab9b2", "#e6e1d6"],
  sepia: ["#21180f", "#402c20", "#644532", "#8a6342", "#b58a5b", "#dec7a0"],
};

const rgb = (color) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
const hex = (channels) => "#" + channels.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const tone = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const mix = (a, b, amount) => a.map((v, i) => v + (b[i] - v) * amount);

function fiveShades(color) {
  const base = rgb(color);
  const middle = Math.round(tone(base) * 4 / 255);
  return Array.from({ length: 5 }, (_, i) => {
    if (i === middle) return color;
    if (i < middle) return hex(mix(base, [0, 0, 0], 0.82 * (middle - i) / middle));
    return hex(mix(base, [255, 255, 255], 0.85 * (i - middle) / (4 - middle)));
  });
}

function readPixels(image) {
  const used = new Map();
  const pixelSlots = new Int16Array(image.width * image.height).fill(-1);
  for (let i = 0; i < pixelSlots.length; i++) {
    const offset = i * 4;
    if (!image.data[offset + 3]) continue;
    const key = hex(Array.from(image.data.subarray(offset, offset + 3)));
    if (!used.has(key)) used.set(key, used.size);
    pixelSlots[i] = used.get(key);
  }
  return { image, pixelSlots, originals: [...used.keys()] };
}

// Keep exact color matches. Spread the other source tones across the new palette
// so a dark sprite still gets highlights when switching to a different hue.
function matchColors(originals, colors) {
  const targets = colors.map((color, slot) => ({ slot, tone: tone(rgb(color)) }));
  targets.sort((a, b) => a.tone - b.tone);
  const levels = originals.map((color) => tone(rgb(color)));
  const min = Math.min(...levels), max = Math.max(...levels);
  return originals.map((color, i) => {
    const exact = colors.indexOf(color);
    if (exact >= 0) return exact;
    const fraction = max === min ? 0.5 : (levels[i] - min) / (max - min);
    return targets[Math.round(fraction * (targets.length - 1))].slot;
  });
}

export function setupPaletteEditor(addCopy) {
  const $ = (id) => document.getElementById(id);
  const dialog = $("palette-dialog"), preset = $("palette-preset");
  const swatches = $("swatches"), add = $("palette-add");
  const preview = $("palette-preview").getContext("2d", { willReadFrequently: true });
  let source, loadingImage, pixels, colors, mapping, indices;
  let selected = 0, saving = false;

  function showError(message = "") {
    $("palette-error").textContent = message;
    $("palette-error").hidden = !message;
  }

  function controls() {
    const unavailable = saving || !pixels;
    $("palette-tools").disabled = unavailable;
    $("palette-save").disabled = unavailable || !pixels?.originals.length;
    $("palette-go").disabled = unavailable || !$("palette-prompt").value.trim();
    $("palette-prompt").disabled = saving;
    $("palette-cancel").disabled = saving;
  }

  function paint() {
    const shades = colors.map(rgb);
    const result = new ImageData(new Uint8ClampedArray(pixels.image.data), 64, 64);
    for (let i = 0; i < indices.length; i++) {
      const original = pixels.pixelSlots[i];
      if (original < 0) continue;
      const slot = mapping[original];
      indices[i] = slot;
      result.data.set(shades[slot], i * 4);
    }
    preview.putImageData(result, 0, 0);
  }

  function selectSlot(index) {
    selected = index;
    for (const chip of swatches.querySelectorAll("label")) {
      chip.classList.toggle("selected", Number(chip.dataset.slot) === index);
    }
  }

  function drawSwatches() {
    swatches.replaceChildren();
    for (const [index, color] of colors.entries()) {
      const chip = document.createElement("label");
      chip.className = "palette-chip";
      chip.dataset.slot = index;
      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = color;
      function describe() {
        chip.style.backgroundColor = picker.value;
        chip.title = picker.value;
        picker.setAttribute("aria-label", "Edit color " + (index + 1) + ", " + picker.value);
      }
      describe();
      picker.onfocus = picker.onclick = () => selectSlot(index);
      picker.oninput = () => {
        colors[index] = picker.value;
        preset.value = "custom";
        $("palette-hex").value = colors.join(" ");
        describe();
        paint();
      };
      chip.append(picker);
      swatches.append(chip);
    }
    swatches.append(add);
    selectSlot(selected);
    add.disabled = colors.length >= 256;
    $("palette-remove").disabled = colors.length === 1;
    $("palette-count").textContent = colors.length;
  }

  function setColors(next, mode, index = 0, matches = matchColors(pixels.originals, next)) {
    colors = [...next];
    $("palette-hex").value = colors.join(" ");
    selected = index;
    preset.value = mode;
    mapping = matches;
    drawSwatches();
    paint();
    showError();
  }

  preset.onchange = () => {
    const mode = preset.value;
    if (mode === "sprite") setColors(spriteColors(), mode);
    else if (mode === "previous") setColors(source.palette, mode);
    else if (mode === "one") setColors([colors[selected]], mode);
    else setColors(presets[mode], mode);
  };
  function spriteColors() {
    return pixels.originals.length
      ? [...pixels.originals].sort((a, b) => tone(rgb(a)) - tone(rgb(b)))
      : ["#808080"];
  }
  $("palette-shades").onclick = () => {
    const color = colors[selected], shades = fiveShades(color);
    setColors(shades, "custom", shades.indexOf(color));
  };
  add.onclick = () => {
    const base = rgb(colors[selected]);
    const color = hex(mix(base, tone(base) < 128 ? [255, 255, 255] : [0, 0, 0], 0.35));
    const next = [...colors, color], newSlot = colors.length;
    const matches = matchColors(pixels.originals, next);
    setColors(next, "custom", newSlot, mapping.map((slot, i) => matches[i] === newSlot ? newSlot : slot));
    const picker = swatches.querySelector(".selected input");
    picker.focus();
    picker.click();
  };
  $("palette-remove").onclick = () => {
    const next = colors.filter((_, i) => i !== selected);
    const matches = matchColors(pixels.originals, next);
    const remaining = mapping.map((slot, i) => {
      if (slot === selected) return matches[i];
      return slot > selected ? slot - 1 : slot;
    });
    setColors(next, "custom", Math.min(selected, next.length - 1), remaining);
  };
  $("palette-apply").onclick = () => {
    const entries = $("palette-hex").value.trim().toLowerCase().split(/[\s,]+/);
    if (entries.length > 256 || !entries.every((c) => /^#[\da-f]{6}$/.test(c))) {
      showError("Enter 1 to 256 hex colors, such as #19263e, separated by spaces or commas.");
      $("palette-hex").focus();
      return;
    }
    setColors([...new Set(entries)], "custom");
    $("palette-import").open = false;
  };
  $("palette-prompt").oninput = controls;

  async function submit(generate) {
    if (!pixels || saving) return;
    const prompt = $("palette-prompt").value.trim();
    if (generate && !prompt) return;
    saving = true;
    controls();
    showError();
    try {
      if (generate) {
        await addCopy("/api/sprites", { prompt, source_id: source.id, seed: source.seed, palette: colors });
      } else {
        await addCopy("/api/sprites/" + source.id + "/recolor", {
          palette: colors,
          indices: btoa(String.fromCharCode(...indices)),
        });
      }
      dialog.close();
    } catch {
      showError(generate ? "Couldn’t generate this variation. Try again." : "Couldn’t save this recolor. Try again.");
    } finally {
      saving = false;
      controls();
    }
  }
  $("palette-go").onclick = () => submit(true);
  $("palette-save").onclick = () => submit(false);
  $("palette-cancel").onclick = () => dialog.close();
  dialog.oncancel = (event) => { if (saving) event.preventDefault(); };

  return async function openPalette(sprite, url) {
    // The user can cancel while decoding and open another sprite.
    const image = new Image();
    loadingImage = image;
    source = sprite;
    pixels = null;
    colors = [];
    swatches.replaceChildren(add);
    $("palette-count").textContent = "";
    $("palette-generation").open = $("palette-import").open = false;
    preset.querySelector('[value="previous"]').hidden = !sprite.palette;
    preset.value = "sprite";
    $("palette-prompt").value = sprite.prompt;
    preview.clearRect(0, 0, 64, 64);
    showError();
    controls();
    dialog.showModal();
    image.src = url;
    try {
      await image.decode();
      if (!dialog.open || loadingImage !== image) return;
      preview.drawImage(image, 0, 0);
      pixels = readPixels(preview.getImageData(0, 0, 64, 64));
      indices = new Uint8Array(64 * 64);
      setColors(spriteColors(), "sprite");
      if (!pixels.originals.length) showError("This sprite is fully transparent. You can still generate a variation.");
    } catch {
      if (dialog.open && loadingImage === image) showError("Couldn’t load the sprite. Close the editor and try again.");
    } finally {
      controls();
    }
  };
}
