module.exports = {
  run: [{
    method: "shell.run",
    params: {
      // A locally created launcher can be updated before it has a Git remote.
      message: "python -c \"import subprocess as s; s.run(['git','pull','--ff-only'],check=True) if s.check_output(['git','remote']).strip() else print('Local launcher has no remote yet')\""
    }
  }, {
    when: "{{exists('app/engine/.git')}}",
    method: "shell.run",
    params: { path: "app/engine", message: "git pull --ff-only" }
  }, {
    method: "script.start",
    params: { uri: "install.js" }
  }]
}
