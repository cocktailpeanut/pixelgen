module.exports = {
  daemon: true,
  run: [{
    method: "shell.run",
    params: {
      path: "app",
      venv: "env",
      env: { PORT: "{{port}}", HF_HUB_OFFLINE: "1", PYTHONUNBUFFERED: "1" },
      message: "python server.py",
      on: [{ event: "/(http:\\/\\/[0-9.:]+)/", done: true }]
    }
  }, {
    method: "local.set",
    params: { url: "{{input.event[1]}}" }
  }]
}
