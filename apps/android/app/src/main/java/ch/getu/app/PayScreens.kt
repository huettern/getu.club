package ch.getu.app

import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import ch.getu.api.models.Einsatz
import ch.getu.api.models.MyEinsaetze
import ch.getu.api.models.Season
import ch.getu.app.logic.DEFAULT_SEASON
import ch.getu.app.logic.MAX_DAYS
import ch.getu.app.logic.PayPeriod
import ch.getu.app.logic.PeriodKind
import ch.getu.app.logic.byMonth
import ch.getu.app.logic.einsatzDay
import ch.getu.app.logic.einsatzWhen
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.functionLabel
import ch.getu.app.logic.groupNames
import ch.getu.app.logic.initialPeriod
import ch.getu.app.logic.resolve
import ch.getu.app.logic.seasonOptions
import ch.getu.app.logic.today
import ch.getu.app.logic.validRange
import ch.getu.app.logic.withKind
import ch.getu.app.logic.yearOptions
import java.time.LocalDate

/** The period of Entschädigung and Meine Einsätze: segment, season/year picker or two dates. `season` is the club's. */
@Composable
fun PeriodControl(season: Season, p: PayPeriod, onChange: (PayPeriod) -> Unit) {
    val now = today()
    val r = resolve(p, season)
    var pick by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
        Text("Zeitraum", color = Tok.inkMuted, style = MaterialTheme.typography.labelSmall)
        GSegmented(listOf("Saison", "Jahr", "Eigener"), p.kind.ordinal, { onChange(withKind(p, PeriodKind.entries[it], season, now)) })
        if (p.kind != PeriodKind.custom) {
            val options = if (p.kind == PeriodKind.season) seasonOptions(season, now) else yearOptions(now)
            PickerField(if (p.kind == PeriodKind.season) "Saison" else "Jahr", options.find { it.first == p.year.toString() }?.second ?: p.year.toString()) { pick = "year" }
            Muted(r.range)
            if (pick == "year") PickerSheet(if (p.kind == PeriodKind.season) "Saison" else "Jahr", options.map { Opt(it.first, it.second) }, p.year.toString(), { onChange(p.copy(year = it.toInt())); pick = "" }, { pick = "" })
        } else {
            PickerField("Von", ch.getu.app.logic.formatDate(p.from)) { pick = "from" }
            PickerField("Bis", ch.getu.app.logic.formatDate(p.to)) { pick = "to" }
            if (pick == "from") GDatePicker(p.from, { onChange(p.copy(from = it)) }, { pick = "" })
            if (pick == "to") GDatePicker(p.to, { onChange(p.copy(to = it)) }, { pick = "" })
            if (!validRange(p.from, p.to)) ErrorText("Von darf nicht nach Bis liegen, und der Zeitraum umfasst höchstens $MAX_DAYS Tage.")
        }
    }
}

/** One Einsatz (assignment) line: day, then «Tätigkeit · Gruppen · Zeit · Als» (the role, shown only when it is not Leitung, or with `always`). */
@Composable
private fun EinsatzRow(e: Einsatz, year: Boolean = false) {
    val date = e.date.toString()
    Row(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(if (year) einsatzDay(date) else formatDay(date), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            Muted("${e.kind} · ${groupNames(e)} · ${einsatzWhen(e)} · ${functionLabel(e.function)}")
        }
        if (e.drove) Pill("Fahrt")
    }
}

/** Own Einsätze for a period: counts and days, never money (`apps/web/src/MeineEinsaetze.tsx`). */
@Composable
fun MeineEinsaetzeSection() {
    val api = GetuApp.api
    var season by remember { mutableStateOf<Season?>(null) }
    var period by rememberSaveable(stateSaver = periodSaver) { mutableStateOf<PayPeriod?>(null) }
    var data by remember { mutableStateOf<MyEinsaetze?>(null) }
    var error by remember { mutableStateOf(false) }
    var all by remember { mutableStateOf(false) }
    var help by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { season = try { api.call { api.system.getSeason() } } catch (_: ApiError) { DEFAULT_SEASON } }
    val s = season ?: return
    val p = period ?: initialPeriod(s, today())
    val r = resolve(p, s)
    LaunchedEffect(p, s) {
        data = null; error = false
        if (validRange(r.from, r.to)) try { data = api.call { api.pay.getMyEinsaetze(LocalDate.parse(r.from), LocalDate.parse(r.to)) }.let { d -> val o = owners(api, GetuApp.keys); GetuApp.keys.shown(d).let { x -> x.copy(rows = x.rows.map { e -> e.copy(groups = e.groups.map(o::groupRef)) }) } } } catch (_: ApiError) { error = true }
    }
    Column(verticalArrangement = Arrangement.spacedBy(Tok.space4)) {
        Text("Statistik und Verlauf", style = MaterialTheme.typography.titleMedium)
        PeriodControl(s, p, { period = it })
        ErrorText(if (error) "Die Einsätze konnten nicht geladen werden." else "")
        data?.let { d ->
            Row(Modifier.fillMaxWidth(), Arrangement.spacedBy(Tok.space2)) {
                listOf(d.counts.leiter + d.counts.hilfsleiter to "Einsätze", d.counts.leiter to "als Leitung", d.counts.hilfsleiter to "als Hilfsleitung", d.counts.fahrten to "Fahrten").forEach { (n, l) ->
                    GCard(Modifier.weight(1f)) { Column(Modifier.padding(Tok.space2)) { Text("$n", style = MaterialTheme.typography.titleMedium); Muted(l) } }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                GTextButton("Wie wird gezählt?", { help = !help })
                if (help) Muted("Tage, an denen du als Leitung erfasst bist, aus der Anwesenheit. Zwei Gruppen zur selben Zeit zählen einmal.")
            }
            val shown = if (all) d.rows else d.rows.sortedByDescending { it.date.toString() }.take(12)
            byMonth(shown).forEach { (month, rows) ->
                Column {
                    Text(month, Modifier.padding(bottom = Tok.space2), style = MaterialTheme.typography.titleMedium)
                    GCard { rows.forEachIndexed { i, e -> if (i > 0) HorizontalDivider(color = Tok.line); EinsatzRow(e) } }
                }
            }
            if (d.rows.isEmpty()) Muted("In diesem Zeitraum bist du bei keiner Gruppe als Leitung erfasst.")
            if (d.rows.size > 12 && !all) GButton("Ältere Einsätze zeigen", { all = true })
            Muted("Fehlt ein Tag? Er zählt erst, wenn du in der Anwesenheit bei einer Gruppe als Leitung erfasst bist. Ergänze dich dort beim richtigen Tag; hier erscheint er nach dem Speichern.")
        }
    }
}

private val periodSaver = androidx.compose.runtime.saveable.Saver<PayPeriod?, List<String>>(
    save = { p -> p?.let { listOf(it.kind.name, it.year.toString(), it.from, it.to) } ?: emptyList() },
    restore = { l -> if (l.isEmpty()) null else PayPeriod(PeriodKind.valueOf(l[0]), l[1].toInt(), l[2], l[3]) },
)
