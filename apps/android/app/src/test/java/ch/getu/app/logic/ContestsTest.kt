package ch.getu.app.logic

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Test

/** Runs every case of `packets/getu/golden/contest.json` (shared with web and iOS) through the pure ranking functions, and the grade input rules. */
class ContestsTest {
    private val golden = Json.parseToJsonElement(ContestsTest::class.java.getResource("/contest.json")!!.readText()).jsonObject

    private fun contest(j: JsonElement) = j.jsonObject.let { c ->
        CContest(c.getValue("id").jsonPrimitive.content, c.getValue("date").jsonPrimitive.content, c.getValue("status").jsonPrimitive.content, c.getValue("disciplines").jsonArray.map { it.jsonPrimitive.content },
            c.getValue("entries").jsonArray.map { e -> e.jsonObject.let { o ->
                CEntry(o.getValue("personId").jsonPrimitive.content, o.getValue("category").jsonPrimitive.content, o.getValue("disciplines").jsonArray.map { it.jsonPrimitive.content },
                    o.getValue("scores").jsonArray.associate { s -> s.jsonObject.getValue("discipline").jsonPrimitive.content to s.jsonObject.getValue("value").jsonPrimitive.int })
            } })
    }

    private fun cases(k: String) = golden.getValue(k).jsonArray.map { it.jsonObject }
    private fun JsonObject.season() = getValue("season").jsonObject.let { it.getValue("from").jsonPrimitive.content to it.getValue("to").jsonPrimitive.content }
    private fun contests(i: JsonObject) = i.getValue("contests").jsonArray.map(::contest)
    private fun int(v: Int?): JsonElement = if (v == null) JsonNull else JsonPrimitive(v)

    @Test fun contestRankings() {
        for (c in cases("contest")) {
            val out = buildJsonObject { put("lists", buildJsonArray { contestLists(contest(c.getValue("input").jsonObject.getValue("contest"))).forEach { l -> add(buildJsonObject {
                put("category", l.category); put("count", l.count)
                put("rows", buildJsonArray { l.rows.forEach { r -> add(buildJsonObject { put("rank", int(r.rank)); put("personId", r.personId); put("total", r.total); put("graded", r.graded) }) } })
            }) } }) }
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("output"), out)
        }
    }

    @Test fun seasonLists() {
        for (c in cases("season")) {
            val i = c.getValue("input").jsonObject
            val (from, to) = i.season()
            val v = seasonView(contests(i), from, to)
            val out = buildJsonObject {
                put("lists", buildJsonArray { v.lists.forEach { l -> add(buildJsonObject {
                    put("category", l.category); put("count", l.count)
                    put("rows", buildJsonArray { l.rows.forEach { r -> add(buildJsonObject { put("rank", r.rank); put("personId", r.personId); put("total", r.total); put("contestId", r.contestId); put("starts", r.starts) }) } })
                }) } })
                put("club", buildJsonArray { v.club.forEach { r -> add(buildJsonObject { put("rank", r.rank); put("personId", r.personId); put("average", r.average); put("category", r.category); put("contestId", r.contestId); put("starts", r.starts) }) } })
            }
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("output"), out)
        }
    }

    @Test fun gymnastBests() {
        for (c in cases("gymnast")) {
            val i = c.getValue("input").jsonObject
            val (from, to) = i.season()
            val v = gymnastView(contests(i), from, to, i.getValue("personId").jsonPrimitive.content)
            fun total(b: BestTotal?): JsonElement = if (b == null) JsonNull else buildJsonObject { put("total", b.total); put("contestId", b.contestId) }
            fun grade(b: BestGrade?): JsonElement = if (b == null) JsonNull else buildJsonObject { put("value", b.value); put("contestId", b.contestId) }
            val out = buildJsonObject {
                put("bests", buildJsonArray { v.bests.forEach { b -> add(buildJsonObject { put("category", b.category); put("count", b.count); put("personal", total(b.personal)); put("season", total(b.season)) }) } })
                put("disciplines", buildJsonArray { v.disciplines.forEach { b -> add(buildJsonObject { put("category", b.category); put("discipline", b.discipline); put("personal", grade(b.personal)); put("season", grade(b.season)) }) } })
            }
            assertEquals(c.getValue("name").jsonPrimitive.content, c.getValue("output"), out)
        }
    }

    @Test fun averageRoundsHalfUp() {
        fun avg(vararg g: Int) = CEntry("p", "K1", g.indices.map { "D$it" }, g.indices.associate { "D$it" to g[it] }).average
        assertEquals(936, avg(935, 936, 935, 936)) // 3742 / 4 = 935.5
        assertEquals(935, avg(935, 935, 934, 936)) // 3740 / 4 = 935
    }

    @Test fun gradeInput() {
        for (s in listOf("935", "9.35", "9,35", " 9,35 ")) assertEquals(s, 935, parseGrade(s))
        assertEquals(900, parseGrade("9")); assertEquals(950, parseGrade("9.5")); assertEquals(1000, parseGrade("10")); assertEquals(1000, parseGrade("1000")); assertEquals(5, parseGrade("0.05")); assertEquals(0, parseGrade("0"))
        for (s in listOf("1001", "10.01", "11", "50", "abc", "9.355", "-1", "12345", "9..3", ".5", "1e2", "")) assertEquals(s, null, parseGrade(s))
        assertEquals("9.35", formatGrade(935)); assertEquals("0.05", formatGrade(5)); assertEquals("10.00", formatGrade(1000))
        assertEquals(935, gradeOfSealed("935")); assertEquals(0, gradeOfSealed("0"))
        for (s in listOf("0935", "-5", "1001", "9.35", "")) assertEquals(s, null, gradeOfSealed(s))
    }

    @Test fun progressCountsEachEntrysOwnApparatus() {
        val c = contest(golden.getValue("contest").jsonArray[0].jsonObject.getValue("input").jsonObject.getValue("contest"))
        assertEquals(c.entries.sumOf { it.graded } to c.entries.sumOf { it.disciplines.size }, progress(c))
    }
}
