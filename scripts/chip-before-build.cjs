// esbuild bundles the Electron main/preload code. Next's traced dependencies
// are already prepared in extraResources/standalone. Tell electron-builder
// that dependencies are handled here so it does not duplicate the web app's
// production dependencies in app.asar.
module.exports = async () => false
