package ch.getu.app.screens

import ch.getu.app.crypto.Keys
import ch.getu.app.crypto.MIN_MEM
import ch.getu.app.crypto.Sodium
import ch.getu.app.crypto.b64
import ch.getu.app.crypto.unb64
import ch.getu.app.crypto.uuidBytes
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

private const val OLD = "altes pferd batterie"
private const val NEW = "lila wolken tanzen leise"

/** «Passwort ändern» (crypto spec §4.4). */
class ChangePasswordTest : ScreenTest() {
    private val salt = ByteArray(16) { it.toByte() }
    private val amk = ByteArray(32) { (it + 1).toByte() }
    private val id = uuidBytes("00000000-0000-4000-8000-0000000000a0")

    init { runBlocking { Sodium.init() } }

    override fun stubs() {
        server.on("POST", "/auth/prelogin", """{"salt":"${b64(salt)}","opsLimit":3,"memLimit":$MIN_MEM}""")
        val wrapped = b64(Keys.wrapAmk(Keys.derive(OLD, salt, 3, MIN_MEM).unlockKey, amk, id, "password"))
        server.on("GET", "/account/key", """{"suite":1,"xPk":"AA","sPk":"AA","sig":"AA","sealAmk":"AA","createdAt":"2026-01-01T00:00:00Z","unlocks":[{"id":"00000000-0000-4000-8000-0000000000e1","method":"password","methodId":"","wrapped":"$wrapped","createdAt":"2026-01-01T00:00:00Z"}]}""")
        server.on("PUT", "/account/password", "", 204)
        if (testName == "usesTheMinimumOfThePlatform") server.on("GET", "/public/login-page", raw("GET_public_login-page").replaceFirst("{", """{"passwordMinLength":30,"""))
    }

    private fun raw(name: String) = javaClass.classLoader!!.getResource("api/$name.json")!!.readText()

    private fun submit(old: String) {
        option("Passwort ändern")
        type("Altes Passwort", old)
        type("Neues Passwort", NEW)
        type("Neues Passwort wiederholen", NEW)
        tap("Passwort ändern")
    }

    @Test fun rewrapsTheAccountKeyAndSendsNoPassword() {
        submit(OLD)
        waitFor("Passwort geändert")
        val request = server.sent("PUT", "/account/password").single()
        val sent = request.body!!.utf8()
        assertFalse(sent.contains(OLD) || sent.contains(NEW))
        val body = bodyOf(request)
        fun str(o: kotlinx.serialization.json.JsonObject, k: String) = o.getValue(k).jsonPrimitive.content
        assertEquals(b64(Keys.derive(OLD, salt, 3, MIN_MEM).authKey), str(body, "currentAuthKey"))
        val verifier = body.getValue("password").jsonObject
        val d = Keys.derive(NEW, unb64(str(verifier, "salt")), 3, MIN_MEM)
        assertEquals(b64(d.authKey), str(verifier, "authKey"))
        assertArrayEquals(amk, Keys.unwrapAmk(d.unlockKey, unb64(str(body, "wrapped")), id, "password"))
        tap("Weiter")
        waitFor("Hoi Lea")
    }

    @Test fun usesTheMinimumOfThePlatform() {
        submit(OLD)
        waitFor("Das Passwort braucht mindestens 30 Zeichen.")
        assertEquals(0, server.sent("PUT", "/account/password").size)
    }

    @Test fun wrongOldPasswordSendsNothing() {
        submit("falsches pferd")
        waitFor("Das alte Passwort stimmt nicht.")
        assertEquals(0, server.sent("PUT", "/account/password").size)
    }
}
