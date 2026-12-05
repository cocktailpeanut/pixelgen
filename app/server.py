"""Pixelgen's local board, durable generation queue and RD Flow worker."""
import base64
import binascii
import io
import json
import os
import re
import secrets
import sqlite3
import sys
import threading
import time
import traceback
from collections import Counter
from contextlib import contextmanager
from pathlib import Path
from uuid import uuid4

from flask import Flask, Response, abort, jsonify, request
from PIL import Image
from waitress import create_server
from werkzeug.exceptions import HTTPException

ROOT = Path(__file__).resolve().parent
DATA = Path(os.environ.get("RETROGEN_DATA", ROOT / "data"))
sys.path.insert(0, str(ROOT / "engine"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 32 * 1024
wake_worker = threading.Event()
FIELDS = "id,prompt,x,y,status,error,seed,palette,source_id,canvas_id"


@contextmanager
def database():
    connection = sqlite3.connect(DATA / "canvas.sqlite3", timeout=10)
    connection.row_factory = sqlite3.Row
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize():
    DATA.mkdir(parents=True, exist_ok=True)
    with database() as db:
        db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS sprites (
                id TEXT PRIMARY KEY, prompt TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
                status TEXT NOT NULL, seed INTEGER NOT NULL, image BLOB, error TEXT
            );
            CREATE TABLE IF NOT EXISTS view (
                id INTEGER PRIMARY KEY, x REAL, y REAL, zoom REAL, theme TEXT
            );
            INSERT OR IGNORE INTO view (id,x,y,zoom,theme) VALUES (1,0,0,1,'light');
            UPDATE sprites SET status='queued' WHERE status IN ('loading','drawing');
        """)
        db.execute("BEGIN IMMEDIATE")
        columns = {row["name"] for row in db.execute("PRAGMA table_info(sprites)")}
        if "palette" not in columns:
            db.execute("ALTER TABLE sprites ADD COLUMN palette TEXT")
        if "source_id" not in columns:
            db.execute("ALTER TABLE sprites ADD COLUMN source_id TEXT")
        if "canvas_id" not in columns:
            db.execute("ALTER TABLE sprites ADD COLUMN canvas_id INTEGER NOT NULL DEFAULT 1")
        if "name" not in {row["name"] for row in db.execute("PRAGMA table_info(view)")}:
            db.execute("ALTER TABLE view ADD COLUMN name TEXT NOT NULL DEFAULT 'Canvas'")
        db.execute("CREATE UNIQUE INDEX IF NOT EXISTS canvas_names ON view(name COLLATE NOCASE)")
        db.execute("CREATE INDEX IF NOT EXISTS sprites_canvas ON sprites(canvas_id)")


def load_pipeline():
    started = time.monotonic()
    done = threading.Event()

    def report_progress():
        while not done.wait(5):
            print(f"Still loading RD Flow 64 ({time.monotonic() - started:.0f}s elapsed)…", flush=True)

    print("Loading the RD Flow 64 runtime…", flush=True)
    progress = threading.Thread(target=report_progress, daemon=True, name="rdflow-load-progress")
    progress.start()
    try:
        from rdflow import Pipeline

        print("Loading the prompt reader and drawing model weights…", flush=True)
        pipe = Pipeline.load(cache_dir=str(ROOT / "models"))
    finally:
        done.set()
        progress.join()
    print(f"RD Flow 64 ready: {pipe.placement} ({time.monotonic() - started:.1f}s)", flush=True)
    return pipe


def generate(pipe):
    while True:
        wake_worker.clear()
        with database() as db:
            job = db.execute("SELECT * FROM sprites WHERE status='queued' ORDER BY rowid LIMIT 1").fetchone()
            if job and not db.execute("UPDATE sprites SET status='drawing' WHERE id=?", (job["id"],)).rowcount:
                continue
        if not job:
            wake_worker.wait()
            continue
        try:
            palette = json.loads(job["palette"]) if job["palette"] else None
            image = pipe(job["prompt"], n=1, seed=job["seed"], transparent=True, palette=palette)[0]
            encoded = io.BytesIO()
            image.save(encoded, format="PNG")
            with database() as db:
                db.execute("UPDATE sprites SET status='ready', image=? WHERE id=?", (encoded.getvalue(), job["id"]))
        except Exception as exc:
            traceback.print_exc()
            with database() as db:
                db.execute("UPDATE sprites SET status='failed', error=? WHERE id=?", (str(exc)[:500], job["id"]))


def body():
    payload = request.get_json()
    if not isinstance(payload, dict):
        abort(400, "Expected a JSON object.")
    return payload


def number(payload, field, low=-1e9, high=1e9):
    value = payload.get(field)
    if type(value) not in (int, float) or not low <= value <= high:
        abort(400, f"Invalid {field}.")
    return value


@app.errorhandler(HTTPException)
def http_error(error):
    if request.path.startswith("/api/"):
        response = error.get_response()
        response.set_data(json.dumps({"error": error.description}))
        response.content_type = "application/json"
        return response
    return error


@app.get("/")
def index():
    return app.send_static_file("index.html")


def canvas_row(db, canvas_id):
    if type(canvas_id) is not int or not 1 <= canvas_id <= 2**63 - 1:
        abort(400, "Invalid canvas ID.")
    row = db.execute("SELECT id,name,x,y,zoom FROM view WHERE id=?", (canvas_id,)).fetchone()
    if row is None:
        abort(404, "Canvas not found.")
    return row


@app.get("/api/canvases")
def list_canvases():
    with database() as db:
        return jsonify([dict(row) for row in db.execute("SELECT id,name FROM view ORDER BY id")])


@app.post("/api/canvases")
@app.patch("/api/canvases/<int:canvas_id>")
def name_canvas(canvas_id=None):
    data = body()
    name = data.get("name")
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
        abort(400, "Use a canvas name of 1 to 80 characters.")
    name = name.strip()
    with database() as db:
        try:
            if canvas_id is None:
                canvas_id = db.execute("INSERT INTO view (name,x,y,zoom) VALUES (?,0,0,1)", (name,)).lastrowid
                if "sprite_id" in data:
                    move_sprite_to(db, data["sprite_id"], canvas_id, data.get("from_canvas_id"))
                    db.execute("UPDATE view SET (x,y)=(SELECT x,y FROM sprites WHERE id=?) WHERE id=?",
                               (data["sprite_id"], canvas_id))
            elif not db.execute("UPDATE view SET name=? WHERE id=?", (name, canvas_id)).rowcount:
                abort(404, "Canvas not found.")
        except sqlite3.IntegrityError:
            abort(409, "That canvas name is already in use.")
    return jsonify(id=canvas_id, name=name), 201 if request.method == "POST" else 200


@app.get("/api/board")
@app.get("/api/canvases/<int:canvas_id>")
def board(canvas_id=1):
    with database() as db:
        db.execute("BEGIN")
        canvas = canvas_row(db, canvas_id)
        view = {key: canvas[key] for key in ("x", "y", "zoom")}
        view["theme"] = db.execute("SELECT theme FROM view WHERE id=1").fetchone()[0]
        sprites = [dict(row) for row in db.execute(
            f"SELECT {FIELDS} FROM sprites WHERE canvas_id=? ORDER BY rowid", (canvas_id,))]
        for sprite in sprites:
            if sprite["palette"]:
                sprite["palette"] = json.loads(sprite["palette"])
    return jsonify(canvas={"id": canvas_id, "name": canvas["name"]}, view=view, sprites=sprites)


@app.patch("/api/view")
@app.patch("/api/canvases/<int:canvas_id>/view")
def update_view(canvas_id=1):
    data = body()
    with database() as db:
        canvas_row(db, canvas_id)
        if "theme" in data:
            if data["theme"] not in ("light", "dark"):
                abort(400, "Unknown theme.")
            db.execute("UPDATE view SET theme=? WHERE id=1", (data["theme"],))
        if any(key in data for key in ("x", "y", "zoom")):
            db.execute("UPDATE view SET x=?,y=?,zoom=? WHERE id=?", (
                number(data, "x"), number(data, "y"), number(data, "zoom", .25, 8), canvas_id))
    return "", 204


def variation_position(db, source_id, expected_canvas=None):
    if not isinstance(source_id, str):
        abort(400, "Invalid source sprite.")
    # Reserve the next position and insert the copy in the same transaction.
    db.execute("BEGIN IMMEDIATE")
    source = db.execute("SELECT x,y,status,canvas_id FROM sprites WHERE id=?", (source_id,)).fetchone()
    if source is None:
        abort(404, "Source sprite not found.")
    if source["status"] != "ready":
        abort(409, "The source sprite is still unavailable.")
    if expected_canvas is not None and expected_canvas != source["canvas_id"]:
        abort(409, "The source sprite has moved to another canvas.")
    siblings = db.execute("SELECT x,y FROM sprites WHERE source_id=? AND canvas_id=?", (source_id, source["canvas_id"]))
    occupancy = Counter(tuple(row) for row in siblings)
    # Every offset overlaps a 128px tile. At the coordinate limit, stack inward.
    dx = 1 if source["x"] <= 1e9 - 96 else -1
    dy = 1 if source["y"] <= 1e9 - 96 else -1
    slots = [(source["x"] + dx * step, source["y"] + dy * step) for step in (24, 48, 72, 96)]
    x, y = min(slots, key=occupancy.__getitem__)
    return x, y, source["canvas_id"]


def palette_colors(value):
    if (not isinstance(value, list) or not 1 <= len(value) <= 256 or
            not all(isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c) for c in value)):
        abort(400, "Choose 1 to 256 colors in #RRGGBB format.")
    return [color.lower() for color in value]


def insert_sprite(db, sprite, image=None):
    db.execute("""INSERT INTO sprites (id,prompt,x,y,status,seed,palette,source_id,image,canvas_id)
                  VALUES (:id,:prompt,:x,:y,:status,:seed,:palette,:source_id,:image,:canvas_id)""",
               {"canvas_id": 1, **sprite, "palette": json.dumps(sprite["palette"]) if sprite["palette"] else None,
                "image": image})


@app.post("/api/sprites")
def create_sprite():
    data = body()
    prompt = data.get("prompt")
    if not isinstance(prompt, str) or not 0 < len(prompt.strip()) <= 2400:
        abort(400, "Write a prompt of 1 to 2400 characters.")
    seed = data.get("seed")
    if seed is None:
        seed = secrets.randbelow(2**31)
    if type(seed) is not int or not 0 <= seed < 2**31:
        abort(400, "Seed must be an integer between 0 and 2147483647.")
    palette = data.get("palette")
    if palette is not None:
        palette = list(dict.fromkeys(palette_colors(palette)))
    with database() as db:
        source_id = data.get("source_id")
        if source_id is None:
            canvas_id = canvas_row(db, data.get("canvas_id", 1))["id"]
            x, y = number(data, "x"), number(data, "y")
        else:
            x, y, canvas_id = variation_position(db, source_id, data.get("canvas_id"))
        sprite = dict(id=uuid4().hex, prompt=prompt.strip(), x=x, y=y, status="queued",
                      seed=seed, error=None, palette=palette, source_id=source_id, canvas_id=canvas_id)
        insert_sprite(db, sprite)
    wake_worker.set()
    return jsonify(sprite), 202


@app.post("/api/sprites/<sprite_id>/recolor")
def recolor_sprite(sprite_id):
    data = body()
    colors = palette_colors(data.get("palette"))
    try:
        indices = base64.b64decode(data.get("indices"), validate=True)
    except (TypeError, ValueError, binascii.Error):
        abort(400, "Expected base64 palette indices.")
    if len(indices) != 64 * 64 or max(indices) >= len(colors):
        abort(400, "Expected a valid palette index for every pixel in the 64 × 64 sprite.")
    with database() as db:
        x, y, canvas_id = variation_position(db, sprite_id, data.get("canvas_id"))
        source = db.execute("SELECT image,prompt,seed FROM sprites WHERE id=?", (sprite_id,)).fetchone()
        image = Image.open(io.BytesIO(source["image"])).convert("RGBA")
        alpha = image.getchannel("A")
        indexed = Image.frombytes("P", image.size, indices)
        indexed.putpalette(bytes.fromhex("".join(color[1:] for color in colors)))
        image.paste(indexed.convert("RGB"), mask=alpha.point(lambda a: 255 if a else 0))
        image.putalpha(alpha)
        png = io.BytesIO()
        image.save(png, format="PNG")
        sprite = dict(id=uuid4().hex, prompt=source["prompt"], x=x, y=y, status="ready",
                      seed=source["seed"], error=None, palette=list(dict.fromkeys(colors)), source_id=sprite_id,
                      canvas_id=canvas_id)
        insert_sprite(db, sprite, png.getvalue())
    return jsonify(sprite), 201


def move_sprite_to(db, sprite_id, destination, origin):
    if not isinstance(sprite_id, str):
        abort(400, "Invalid sprite ID.")
    canvas_row(db, origin)
    moved = db.execute("UPDATE sprites SET canvas_id=? WHERE id=? AND canvas_id=?", (destination, sprite_id, origin))
    if not moved.rowcount:
        abort(409, "The sprite is no longer on that canvas.")


@app.post("/api/sprites/<sprite_id>/move")
def move_sprite(sprite_id):
    data = body()
    with database() as db:
        destination = canvas_row(db, data.get("canvas_id"))
        move_sprite_to(db, sprite_id, destination["id"], data.get("from_canvas_id"))
    return "", 204


def check_sprite_canvas(db, sprite_id, data):
    if "canvas_id" in data:
        db.execute("BEGIN IMMEDIATE")
        owner = db.execute("SELECT canvas_id FROM sprites WHERE id=?", (sprite_id,)).fetchone()
        if owner is None:
            abort(404, "Sprite not found.")
        if owner["canvas_id"] != data["canvas_id"]:
            abort(409, "The sprite has moved to another canvas.")


@app.route("/api/sprites/<sprite_id>", methods=["PATCH", "DELETE"])
def edit_sprite(sprite_id):
    data = body()
    with database() as db:
        check_sprite_canvas(db, sprite_id, data)
        if request.method == "DELETE":
            result = db.execute("DELETE FROM sprites WHERE id=?", (sprite_id,))
        else:
            result = db.execute("UPDATE sprites SET x=?,y=? WHERE id=?", (number(data, "x"), number(data, "y"), sprite_id))
        if not result.rowcount:
            abort(404)
    return "", 204


@app.post("/api/sprites/<sprite_id>/retry")
def retry(sprite_id):
    data = body()
    with database() as db:
        check_sprite_canvas(db, sprite_id, data)
        result = db.execute("UPDATE sprites SET status='queued',error=NULL WHERE id=? AND status='failed'", (sprite_id,))
        if not result.rowcount:
            abort(409, "Only failed sprites can be retried.")
    wake_worker.set()
    return "", 202


@app.get("/api/sprites/<sprite_id>/image.png")
def sprite_image(sprite_id):
    with database() as db:
        row = db.execute("SELECT image FROM sprites WHERE id=? AND status='ready'", (sprite_id,)).fetchone()
    if row is None:
        abort(404)
    return Response(row[0], mimetype="image/png")


if __name__ == "__main__":
    initialize()
    pipeline = load_pipeline()
    server = create_server(app, host="127.0.0.1", port=int(os.environ.get("PORT", "0")))
    threading.Thread(target=generate, args=(pipeline,), daemon=True, name="rdflow").start()
    print(f"http://127.0.0.1:{server.effective_port}", flush=True)
    server.run()
