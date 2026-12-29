package ch.getu.app.screens

import ch.getu.app.BuildConfig
import org.junit.Test

/** «Optionen» ends with one muted line: app build, server version from `/healthz`, API major. */
class VersionLineTest : ScreenTest() {
    override fun stubs() {
        if (testName == "dashWhenHealthzFails") server.problem("GET", "/healthz", 500, "internal")
        else server.on("GET", "/healthz", """{"status":"ok","env":"test","version":"1.2.3"}""")
    }

    @Test fun showsAppServerAndApiVersion() {
        more("Optionen")
        waitFor("App ${BuildConfig.VERSION_NAME} · Server 1.2.3 · API v2")
    }

    @Test fun dashWhenHealthzFails() {
        more("Optionen")
        waitFor("App ${BuildConfig.VERSION_NAME} · Server – · API v2")
    }
}
