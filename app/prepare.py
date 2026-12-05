"""Fetch the files RD Flow uses into this installation's offline runtime cache."""
from pathlib import Path
from huggingface_hub import snapshot_download

if __name__ == "__main__":
    root = Path(__file__).resolve().parent
    snapshot_download(
        "Retro-Diffusion/rd-flow-64",
        cache_dir=root / "models",
        allow_patterns=["config.json", "rd-flow-64.safetensors", "text_encoder/*"],
    )
    # A partial install can be resumed with Install. Only show Start after setup.
    (root / "env" / "retrogen-ready").touch()
    print("Pixelgen model files are ready.", flush=True)
