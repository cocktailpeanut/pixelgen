const runtime = { path: "app", venv: "env", venv_python: "3.11" }

module.exports = {
  requires: { bundle: "ai" },
  run: [
    {
      when: "{{exists('app/env/retrogen-ready')}}",
      method: "fs.rm",
      params: { path: "app/env/retrogen-ready" }
    },
    {
      when: "{{!exists('app/engine/.git')}}",
      method: "shell.run",
      params: { path: "app", message: "git clone https://github.com/Retro-Diffusion/rd-flow-64 engine" }
    },
    {
      when: "{{platform === 'darwin'}}",
      method: "shell.run",
      params: { ...runtime, message: "uv pip install torch==2.15.0" }
    },
    {
      when: "{{platform !== 'darwin'}}",
      method: "shell.run",
      params: {
        ...runtime,
        // Upstream uses CUDA 12.6 for Pascal GPUs and 12.8 for current NVIDIA cards.
        message: "uv pip install torch==2.7.1 --index-url https://download.pytorch.org/whl/{{gpu === 'nvidia' ? (/GTX 10|Quadro P|Tesla P/i.test(kernel.gpu_model || '') ? 'cu126' : 'cu128') : 'cpu'}}"
      }
    },
    {
      method: "shell.run",
      params: { ...runtime, message: "uv pip install -r requirements.txt -r engine/requirements.txt" }
    },
    {
      method: "shell.run",
      params: {
        ...runtime,
        message: "python prepare.py",
        // A late download progress update can obscure the shell prompt.
        on: [{ event: "/^Pixelgen model files are ready\\.$/m", kill: true }]
      }
    }
  ]
}
