module.exports = {
  run: ["app/env", "app/engine", "app/models"].map(path => ({
    when: "{{exists('" + path + "')}}",
    method: "fs.rm",
    params: { path }
  }))
}
