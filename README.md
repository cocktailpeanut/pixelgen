# Pixelgen

[![Install with Pinokio](https://badges.pinokio.co/install.svg)](https://pinokio.co/resolve?url=https://github.com/cocktailpeanut/pixelgen)

Pixelgen is a local infinite canvas for transparent pixel art powered by Retro Diffusion’s [RD Flow 64](https://github.com/Retro-Diffusion/rd-flow-64).

https://github.com/user-attachments/assets/3eb19587-442f-4a57-a2bc-3fcd4e92ced7

Place a prompt on the board, draw one native 64 × 64 sprite, and drag it into your arrangement. Each variation appears selected on top of its source, offset by 24 canvas pixels. Repeated copies step diagonally through four overlapping positions. Exported PNGs retain the model’s alpha channel.

## 1-Click Launch (Recommended)

1. [Install using Pinokio](https://pinokio.co/apps/github-com-cocktailpeanut-pixelgen). Setup creates a Python environment and downloads the inference engine and about 6.8 GB of model files. Allow extra disk space for PyTorch, especially on NVIDIA systems.
2. Click **Start**, then **Open Web UI**. RD Flow 64 loads in the background when Pixelgen starts. You can open the canvas and queue prompts while it loads. The model and recent captions stay in memory while the server runs. Generation works offline after installation.
3. Use **Update** to refresh the launcher, engine and dependencies. **Reset runtime** removes the installed environment, engine and model cache. Click **Install** again to restore them. The board is kept separately in `app/data/canvas.sqlite3`. To back it up, stop the app and copy the entire `app/data` folder.

The launcher targets Apple Silicon Macs on macOS 14 or later, Windows and Linux. RD Flow selects CUDA or Apple’s GPU where available and otherwise uses the CPU. The launcher installs CPU PyTorch on Windows and Linux machines without NVIDIA hardware.

## Run Manually

Install Git and uv, then open a terminal at the root of this repository. uv can download Python 3.11 when it creates the environment. The first setup needs an internet connection and about 6.8 GB for the model files, plus space for Python packages. [Get Git](https://git-scm.com/downloads) · [Install uv](https://docs.astral.sh/uv/getting-started/installation/)

### Set up the environment

From a fresh checkout, clone the RD Flow 64 inference engine and create the Python environment inside `app`.

```sh
cd app
git clone https://github.com/Retro-Diffusion/rd-flow-64 engine
uv venv --python 3.11 env
```

### Install PyTorch and the app dependencies

On Apple Silicon Macs with macOS 14 or later, run the following command.

```sh
uv pip install --python env torch==2.15.0
```

On Windows and Linux with an NVIDIA GPU, install the CUDA build of PyTorch.

```sh
uv pip install --python env torch==2.7.1 --index-url https://download.pytorch.org/whl/cu128
```

Use `cu126` at the end of the index URL for GTX 10-series, Quadro P, and Tesla P GPUs. The `cpu` index is a fallback for machines without a supported GPU.

Then install the remaining dependencies on any platform.

```sh
uv pip install --python env -r requirements.txt -r engine/requirements.txt
```

### Download the model and start Pixelgen

On macOS and Linux, run these commands from `app`.

```sh
./env/bin/python prepare.py
./env/bin/python server.py
```

On Windows, run these commands from `app` in PowerShell.

```powershell
.\env\Scripts\python.exe prepare.py
.\env\Scripts\python.exe server.py
```

Open the `http://127.0.0.1:…` address printed in the terminal. Press **Ctrl+C** to stop the server. On later launches, just run the `server.py` command from `app`.

## Use the canvas

- Open the canvas name beside **Pixelgen** to switch collections, create a **New canvas…**, or **Rename current canvas…**. Your original board starts as **Canvas**. Each canvas autosaves its sprites, positions, pan and zoom. The theme applies across canvases.
- Select a sprite and choose **Move to canvas…** to move it into an existing or new collection. It keeps its PNG, prompt, seed and canvas coordinates. Press **F** in the destination to fit its sprites into view.
- Click empty space, describe a sprite and press **Enter**. **Shift+Enter** adds a line. Include the subject, pose, colors and silhouette for a more specific result.
- Drag a sprite to move it. Select a sprite to read its prompt, make a variation, download its PNG or delete it.
- Open **Palette…** to edit the sprite’s own colors. Click a swatch to change it and see the result immediately. For a new palette, choose **One color**, pick a color, then click **Make 5 shades**. You can also add or remove swatches, choose Charcoal or Sepia, or paste hex codes.
- **Save recolor** places the exact preview on the canvas as a separate sprite, keeping its shape and transparency. For a new drawing, expand **Model variation**, edit the prompt and click **Generate variation**. RD Flow uses the selected palette and the original seed. **Make variation** on the canvas uses a fresh seed and retains the selected sprite’s palette.
- Drag empty space to pan. Scroll or pinch to zoom around the pointer. **F** fits all sprites. **N** opens a prompt at the center, **V** selects the pointer and **H** selects the hand.
- Click the moon or sun in the header to switch themes. The board, viewport and theme are saved on this computer and reopen across server restarts.
- Drawings run one at a time. A failed tile can be retried, and unfinished work resumes when you restart.

## Local API

Use the address shown by Start as the base URL. Positions are the sprite centers in canvas coordinates. Every sprite has a unique ID, seed and status. Poll the board until the sprite is ready, then fetch its image. All mutation requests accept JSON.

| Method | Path | Operation |
| --- | --- | --- |
| GET | `/api/canvases` | List canvas IDs and names. |
| POST | `/api/canvases` | Create a canvas with a unique `name` (1–80 characters). Optionally include `sprite_id` and `from_canvas_id` to move a sprite into it in the same transaction. |
| PATCH | `/api/canvases/{id}` | Rename a canvas with `name`. |
| GET | `/api/canvases/{id}` | Read that canvas’s viewport, the shared theme and its sprites. `GET /api/board` opens the original canvas (ID 1). |
| POST | `/api/sprites` | Queue one sprite with `prompt` and either an `x`, `y` position or a ready sprite’s `source_id` for stacked placement. Optional `palette` accepts 1–256 `#RRGGBB` strings. Optional `seed` accepts 0–2147483647. Omit them for automatic colors and a random seed. Returns the sprite and HTTP 202. |
| POST | `/api/sprites/{id}/recolor` | Save a recolored copy of a ready sprite. Send a `palette` of 1–256 hex colors and `indices` as base64 encoding of 4,096 bytes, one zero-based palette index per pixel in row-major order. The source supplies the alpha channel, prompt and seed. Returns the ready copy and HTTP 201. |
| PATCH | `/api/sprites/{id}` | Move a sprite with `x` and `y`. |
| GET | `/api/sprites/{id}/image.png` | Download the ready sprite’s original PNG. |
| POST | `/api/sprites/{id}/retry` | Requeue a failed sprite with the same seed. Send `{}`. |
| DELETE | `/api/sprites/{id}` | Remove a sprite. Send `{}`. |
| POST | `/api/sprites/{id}/move` | Move a sprite from `from_canvas_id` into `canvas_id`, preserving its coordinates and generation state. |
| PATCH | `/api/canvases/{id}/view` | Save the camera center `x`, `y` and `zoom` (0.25–8), or the shared `theme` (light or dark). `PATCH /api/view` remains available for the original canvas. |

To generate at a point on a named canvas, include its numeric `canvas_id` in `POST /api/sprites`. It defaults to 1. Variations and recolors inherit their source’s canvas.

**JavaScript** from the canvas page

```js
const sprite = await fetch("/api/sprites", {
  method: "POST", headers: {"Content-Type": "application/json"},
  body: JSON.stringify({prompt: "A blue moth with golden eyespots", x: 0, y: 0})
}).then(r => r.json());
console.log(sprite.id);
```

**Python** with the server address in the PIXELGEN_URL environment variable

```python
import json, os, urllib.request
base = os.environ["PIXELGEN_URL"]
payload = json.dumps({"prompt": "A blue moth with golden eyespots", "x": 0, "y": 0}).encode()
req = urllib.request.Request(base + "/api/sprites", data=payload, headers={"Content-Type": "application/json"})
with urllib.request.urlopen(req) as response:
    print(json.load(response)["id"])
```

**curl** with the same server address and a ready sprite ID

```sh
curl "$PIXELGEN_URL/api/board"
curl -H 'Content-Type: application/json' -d '{"prompt":"A blue moth with golden eyespots","x":0,"y":0}' "$PIXELGEN_URL/api/sprites"
curl -f "$PIXELGEN_URL/api/sprites/$SPRITE_ID/image.png" -o sprite.png
```

## Model

Pixelgen uses the upstream inference engine and downloads the model weights during setup. RD Flow 64 is licensed for non-commercial use. See the upstream license for the terms on using the model and its outputs. [RD Flow 64](https://github.com/Retro-Diffusion/rd-flow-64) · [Model license](https://github.com/Retro-Diffusion/rd-flow-64/blob/main/MODEL_LICENSE.md)

## License

Pixelgen’s app and launcher code are released under the MIT License. [LICENSE](LICENSE)
