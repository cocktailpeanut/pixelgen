module.exports = {
  version: "7.0",
  ...require("./pinokio.json"),
  menu: async (kernel, info) => {
    const action = (text, href, icon, current = false) => ({ text, href, icon: "fa-solid fa-" + icon, default: current })
    for (const [file, text] of [["update.js", "Updating"], ["install.js", "Installing"], ["reset.js", "Resetting"]]) {
      if (info.running(file)) return [action(text, file, "terminal", true)]
    }
    if (info.running("start.js")) {
      const url = info.local("start.js")?.url
      return [...(url ? [action("Open Web UI", url, "rocket", true)] : []), action("Terminal", "start.js", "terminal", !url)]
    }
    const ready = info.exists("app/env/retrogen-ready")
    return [
      ...(ready ? [action("Start", "start.js", "power-off", true)] : []),
      action("Install", "install.js", "plug", !ready),
      action("Update", "update.js", "arrows-rotate"),
      ...(info.exists("app/engine") ? [action("Reset runtime", "reset.js", "rotate-left")] : [])
    ]
  }
}
