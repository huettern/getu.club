package ch.getu.app.screens

import ch.getu.api.models.ElementListSummary
import ch.getu.api.models.PersonRef
import ch.getu.app.GetuApp
import ch.getu.app.crypto.Field
import ch.getu.app.crypto.Fields
import ch.getu.app.crypto.KeyFlow
import ch.getu.app.crypto.Sodium
import ch.getu.app.crypto.UNREADABLE
import ch.getu.app.crypto.b64
import ch.getu.app.crypto.uuidBytes
import ch.getu.app.owners
import ch.getu.app.peopleNames
import ch.getu.app.shown
import androidx.compose.ui.test.performClick
import ch.getu.app.crypto.AccountSecrets
import ch.getu.app.crypto.KeyPhase
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.OffsetDateTime
import java.util.UUID

private const val LEA = "00000000-0000-4000-8000-000000000001"
private const val MARCEL = "00000000-0000-4000-8000-000000000002"
private const val JASMIN = "00000000-0000-4000-8000-000000000003"
private const val TRAINING = "00000000-0000-4000-8000-000000000060"
private const val GROUP = "00000000-0000-4000-8000-000000000070"
private const val ENTRY = "00000000-0000-4000-8000-0000000000e1"
private const val LIST = "00000000-0000-4000-8000-000000000300"

/** Names open from the owning lists where an answer only carries a copy (ADR 0020, core «Sealed fields»). */
class SealedNamesTest : ScreenTest() {
    private val key = ByteArray(32) { 5 }
    private val club = ByteArray(16) { 6 }

    private fun ct(f: Field, id: String, value: String) = b64(Fields.seal(f, key, 1, club, uuidBytes(id), value))
    private fun person(id: String, first: String, last: String, extra: String = "") =
        """{"id":"$id","name":"server $first","roles":["coach"],"groupIds":[],"hasLogin":true,"jsNumber":null,"coachFunction":"leiter"$extra,"firstNameCt":"${ct(Fields.PERSON_FIRST_NAME, id, first)}","lastNameCt":"${ct(Fields.PERSON_LAST_NAME, id, last)}"}"""
    private fun raw(name: String) = dates(javaClass.classLoader!!.getResource("api/$name.json")!!.readText())

    /** The keys of a club with club and people scope, as `loadClub` leaves them. */
    private fun unlock() {
        fun set(name: String, v: Any) = KeyFlow::class.java.getDeclaredField(name).apply { isAccessible = true }.set(GetuApp.keys, v)
        set("club", club)
        set("clubKeys", mapOf((1 to 1) to key, (2 to 1) to key))
    }

    override fun stubs() {
        runBlocking { Sodium.init() }
        if (testName == "plainNamesStayAsTheServerSendsThem") return
        if (testName == "anElementWithoutTheListsFeatureAsksForNoList") {
            server.on("GET", "/me", GET_ME.replace("\"elements\",\"lists\"]", "\"elements\"]"))
            server.problem("GET", "/packets/getu/element-lists", 403, "feature_off")
            return
        }
        if (testName.startsWith("theClubKeys")) return
        unlock()
        // Marcel's last name is sealed for another row: it does not open.
        server.on("GET", "/people", "[" + person(LEA, "Lina", "Offen") + "," + person(MARCEL, "Moritz", "Fremd").replace(ct(Fields.PERSON_LAST_NAME, MARCEL, "Fremd").take(8), "AAAAAAAA") + "," + person(JASMIN, "Juna", "Siegel") + "]")
        server.on("GET", "/groups", raw("GET_groups").replace("\"name\": \"Gruppe A\",", "\"name\": \"Gruppe A\",\"nameCt\":\"${ct(Fields.GROUP_NAME, GROUP, "Adler")}\","))
        server.on("GET", "/trainings", """[{"id":"$TRAINING","name":"server","nameCt":"${ct(Fields.TRAINING_NAME, TRAINING, "Jugendriege")}","pos":1,"archived":false,"times":[],"groups":[]}]""")
        server.on("GET", "/coach-slots", raw("GET_coach-slots"))
        server.on("GET", "/plan", raw("GET_plan").replaceFirst("\"calendar\": []", """"calendar": [{"id":"$ENTRY","label":"server Ferien","noTraining":false}]"""))
        server.on("GET", "/calendar", """[{"id":"$ENTRY","from":"2026-01-05","to":"2026-01-05","label":"server","labelCt":"${ct(Fields.CALENDAR_LABEL, ENTRY, "Herbstferien")}","noTraining":false,"kind":"other"}]""")
    }

    @Test fun anElementWithoutTheListsFeatureAsksForNoList() {
        more("Elemente")
        waitFor("Kippe")
        text("Kippe").performClick()
        waitFor("Zuerst an der tiefen Stange üben.")
        assertEquals(0, server.sent("GET", "/packets/getu/element-lists").size)
    }

    @Test fun aPlainCoachKeepsTheServerCopiesWhereTheListsAreForbidden() {
        server.problem("GET", "/trainings", 403, "forbidden")
        server.problem("GET", "/calendar", 403, "forbidden")
        tab("Leitung")
        waitFor("Adler", substring = true)
        waitFor("Dienstag Gruppen", substring = true)
        tab("Start")
        more("Meine Einsätze")
        waitFor("server Ferien")
    }

    /** A key flow of its own, unlocked, so that only the test asks for the club keys. */
    private fun unlocked() = KeyFlow(GetuApp.api, GetuApp.prefs).also { k ->
        KeyFlow::class.java.getDeclaredField("secrets").apply { isAccessible = true }.set(k, AccountSecrets(ByteArray(32), ByteArray(32)))
        k.phase.value = KeyPhase.Ready
        server.on("GET", "/club/keys", """{"keyedAdmins":0,"scopes":[],"wraps":[]}""")
    }
    private fun asked() = server.sent("GET", "/club/keys").size

    @Test fun theClubKeysLoadForTheFirstAskerAndAgainAfterAClubSwitch() = runBlocking {
        val k = unlocked()
        k.chosenClub = "00000000-0000-4000-8000-0000000000c1"
        listOf(async { k.clubLoaded() }, async { k.clubLoaded() }).awaitAll() // right after the unlock: nobody has started the load
        assertEquals(1, asked())
        k.chosenClub = "00000000-0000-4000-8000-0000000000c2"
        k.clubLoaded()
        assertEquals(2, asked())
    }

    @Test fun theClubKeysAreNotWaitedForWithoutAnUnlockedKeyOrAClub() = runBlocking {
        val k = unlocked()
        k.clubLoaded()
        k.chosenClub = "00000000-0000-4000-8000-0000000000c1"
        k.lock()
        k.clubLoaded()
        assertEquals(0, asked())
    }

    @Test fun theBoardShowsOpenedNames() {
        tab("Leitung")
        waitFor("Adler", substring = true)
        waitFor("Jugendriege", substring = true)
        waitFor(UNREADABLE, substring = true) // the co-leader, never the server's «Marcel Beispiel»
        compose.onAllNodes(androidx.compose.ui.test.hasText("Marcel", substring = true)).fetchSemanticsNodes().let { assertEquals(0, it.size) }
    }

    @Test fun theCalendarLabelOpensFromItsEntry() {
        more("Meine Einsätze")
        waitFor("Herbstferien")
    }

    @Test fun personAndParticipantNamesOpenAndAnUnreadableOneStaysSo() {
        val names = runBlocking { peopleNames(GetuApp.api, GetuApp.keys) }
        assertEquals(listOf("Lina", UNREADABLE, "Juna"), listOf(LEA, MARCEL, JASMIN).map { names[UUID.fromString(it)] })
        // An assignee list: the ids come from its envelope, the names from the owning lists; an id nobody names is unreadable.
        val gone = UUID.randomUUID()
        val l = ElementListSummary(UUID.fromString(LIST), "list", "Sprung", 0, listOf(PersonRef(UUID.fromString(JASMIN), "server")), emptyList(), OffsetDateTime.parse("2026-01-01T00:00:00Z"), PersonRef(UUID.fromString(LEA), "server"),
            assigneesCt = ct(Fields.ASSIGNEES, LIST, Fields.assignees(listOf(UUID.fromString(GROUP)), listOf(UUID.fromString(JASMIN), gone))))
        val s = GetuApp.keys.shown(l, runBlocking { owners(GetuApp.api, GetuApp.keys) })
        assertEquals(listOf("Juna", UNREADABLE), s.people.map { it.name })
        assertEquals(listOf("Adler"), s.groups.map { it.name })
        assertEquals("Lina", s.updatedBy.name)
    }

    @Test fun plainNamesStayAsTheServerSendsThem() {
        val o = runBlocking { owners(GetuApp.api, GetuApp.keys) }
        assertEquals(emptyMap<UUID, String>(), o.people + o.trainings + o.facilities)
        assertEquals(emptySet<UUID>(), o.groups.keys)
        tab("Leitung")
        waitFor("Mit Marcel Beispiel")
        waitFor("Dienstag Gruppen", substring = true)
    }
}
