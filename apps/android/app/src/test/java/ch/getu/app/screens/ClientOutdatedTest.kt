package ch.getu.app.screens

import org.junit.Test

class ClientOutdatedTest : ScreenTest() {
    // Every operation of a too old build answers 426 `client_outdated`.
    override fun stubs() {
        for (p in listOf("/me", "/healthz", "/public/login-page")) server.problem("GET", p, 426, "client_outdated")
    }

    @Test fun aBuildTheServerRefusesShowsTheUpdateNoticeInsteadOfCrashing() {
        waitFor("Bitte aktualisiere die App.")
        waitFor("Zum Play Store")
        assert(server.requests.first().headers["X-Client"]!!.startsWith("android/"))
    }
}
