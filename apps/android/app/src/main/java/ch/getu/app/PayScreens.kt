package ch.getu.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import ch.getu.api.models.Einsatz
import ch.getu.api.models.MyEinsaetze
import ch.getu.api.models.PayOverview
import ch.getu.api.models.PayPerson
import ch.getu.api.models.PayRates
import ch.getu.api.models.PersonRef
import ch.getu.api.models.Season
import ch.getu.app.logic.DEFAULT_SEASON
import ch.getu.app.logic.MAX_DAYS
import ch.getu.app.logic.PayPeriod
import ch.getu.app.logic.PeriodKind
import ch.getu.app.logic.byMonth
import ch.getu.app.logic.chf
import ch.getu.app.logic.einsatzDay
import ch.getu.app.logic.einsatzWhen
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.formatShort
import ch.getu.app.logic.formula
import ch.getu.app.logic.functionLabel
import ch.getu.app.logic.groupNames
import ch.getu.app.logic.initialPeriod
import ch.getu.app.logic.parseRate
import ch.getu.app.logic.resolve
import ch.getu.app.logic.seasonOptions
import ch.getu.app.logic.today
import ch.getu.app.logic.validRange
import ch.getu.app.logic.withKind
import ch.getu.app.logic.yearOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.IOException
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

/** One Einsatz line of the boards: day, then «Tätigkeit · Gruppen · Zeit · Als» (the function only when it is not Leitung, or `always`). */
@Composable
private fun EinsatzRow(e: Einsatz, year: Boolean = false) {
    val date = e.date.toString()
    Row(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(if (year) einsatzDay(date) else formatDay(date), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
            Muted("${e.kind.value} · ${groupNames(e)} · ${einsatzWhen(e)} · ${functionLabel(e.function)}")
        }
        if (e.drove) Pill("Fahrt")
    }
}

/** Own Einsätze for a period: counts and days, never money (web `MeineEinsaetze`). */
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
        if (validRange(r.from, r.to)) try { data = api.call { api.pay.getMyEinsaetze(LocalDate.parse(r.from), LocalDate.parse(r.to)) } } catch (_: ApiError) { error = true }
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

/** Mehr › Admin › Entschädigung: Ansätze, Saison, the table of a period with a person's Einsätze and the CSV (web `AdminPay`). */
@Composable
fun AdminPayScreen(snack: SnackbarHostState, onBack: () -> Unit) {
    val api = GetuApp.api
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var season by remember { mutableStateOf<Season?>(null) }
    var rates by remember { mutableStateOf<PayRates?>(null) }
    var period by rememberSaveable(stateSaver = periodSaver) { mutableStateOf<PayPeriod?>(null) }
    var data by remember { mutableStateOf<PayOverview?>(null) }
    var person by remember { mutableStateOf<PersonRef?>(null) }
    var edit by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var reload by remember { mutableStateOf(0) }

    LaunchedEffect(Unit) { season = try { api.call { api.system.getSeason() } } catch (_: ApiError) { DEFAULT_SEASON } }
    LaunchedEffect(reload) { try { rates = api.call { api.pay.getPayRates() } } catch (e: ApiError) { error = errText(e) } }
    val s = season
    val p = s?.let { period ?: initialPeriod(it, today()) }
    val r = if (s != null && p != null) resolve(p, s) else null
    LaunchedEffect(p, s, reload) {
        data = null
        if (r != null && validRange(r.from, r.to)) try { data = api.call { api.pay.getPay(LocalDate.parse(r.from), LocalDate.parse(r.to)) }; error = "" } catch (e: ApiError) { error = errText(e) }
    }

    Column(Modifier.fillMaxSize()) {
        AppBar("Entschädigung", onBack)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
            Muted("Nur für Admins. Leiterinnen und Leiter sehen unter «Meine Einsätze» ihre eigenen Tage und Fahrten, aber keine Beträge.")
            ErrorText(error)
            rates?.let { x ->
                GCard {
                    Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space2)) {
                        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                            Text("Ansätze", style = MaterialTheme.typography.titleMedium)
                            GTextButton("Ändern", { edit = true })
                        }
                        Text("Leitung: CHF ${chf(x.leiter)} pro Einsatz")
                        Text("Hilfsleitung: CHF ${chf(x.hilfsleiter)} pro Einsatz")
                        Text("Fahrt: CHF ${chf(x.fahrt)} pro Fahrt")
                    }
                }
            }
            SeasonCard(snack, "J+S") { season = it; period = null; reload++ }
            if (s != null && p != null && r != null) {
                Text("Abrechnung", style = MaterialTheme.typography.titleMedium)
                PeriodControl(s, p, { period = it })
                Muted("Stand: Anwesenheit bis ${einsatzDay(today())}. Gezählt werden nur gespeicherte Tage.")
                data?.let { d ->
                    GCard {
                        if (d.rows.isEmpty()) Muted("Keine Einsätze in diesem Zeitraum.", Modifier.padding(Tok.space4))
                        d.rows.forEach { x ->
                            ListRow(x.person.name, "${x.leiter} Leitung · ${x.hilfsleiter} Hilfsleitung · ${x.fahrten} ${if (x.fahrten == 1) "Fahrt" else "Fahrten"}", { person = x.person },
                                trail = { Text(chf(x.total), Modifier.padding(end = Tok.space4), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)) })
                            HorizontalDivider(color = Tok.line)
                        }
                        if (d.rows.isNotEmpty()) Column(Modifier.padding(Tok.space4)) {
                            Text("Total CHF ${chf(d.sum.total)}", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold))
                            Muted("${d.sum.leiter} Leitung · ${d.sum.hilfsleiter} Hilfsleitung · ${d.sum.fahrten} Fahrten · ${d.rows.size} ${if (d.rows.size == 1) "Person" else "Personen"}")
                        }
                    }
                    GButton("CSV herunterladen", {
                        scope.launch {
                            try {
                                val body = api.call { api.raw.payCsv(d.from.toString(), d.to.toString()) }
                                withContext(Dispatchers.IO) { shareFile(ctx, "abrechnung-${d.from}-${d.to}.csv", "text/csv", body) }
                            } catch (e: ApiError) { error = errText(e) } catch (e: IOException) { error = "Speichern hat nicht geklappt." }
                        }
                    })
                    Muted("Die CSV enthält diese Tabelle und pro Person die Einsätze mit Datum (Trennzeichen Semikolon, für Excel).")
                }
            }
        }
    }
    if (edit) rates?.let { x -> RatesDialog(x, { edit = false }) { n -> scope.launch { act(snack, { reload++ }) { api.call { api.pay.setPayRates(n) }; edit = false; "Gespeichert." } } } }
    person?.let { who -> if (r != null) PersonDialog(who, r.from, r.to, r.label, { person = null }) }
}

@Composable
private fun RatesDialog(x: PayRates, onClose: () -> Unit, onSave: (PayRates) -> Unit) {
    var l by remember { mutableStateOf("%.2f".format(java.util.Locale.ROOT, x.leiter)) }
    var h by remember { mutableStateOf("%.2f".format(java.util.Locale.ROOT, x.hilfsleiter)) }
    var f by remember { mutableStateOf("%.2f".format(java.util.Locale.ROOT, x.fahrt)) }
    val ok = listOf(l, h, f).all { parseRate(it) != null }
    FullDialog("Ansätze", "Speichern", ok, { onSave(PayRates(parseRate(l)!!, parseRate(h)!!, parseRate(f)!!)) }, onClose) {
        GField("Leitung, pro Einsatz, CHF", l, { l = it }, number = true)
        GField("Hilfsleitung, pro Einsatz, CHF", h, { h = it }, number = true)
        GField("Fahrt, pro Fahrt, CHF", f, { f = it }, number = true)
        Muted("Ein Einsatz ist eine Trainingszeit mit Leitung (zwei Gruppen zur selben Zeit zählen einmal); Wettkampf, Trainingstag und Lagertag einmal pro Tag. Die Funktion steht bei der Person.")
    }
}

@Composable
private fun PersonDialog(who: PersonRef, from: String, to: String, label: String, onClose: () -> Unit) {
    val api = GetuApp.api
    var d by remember { mutableStateOf<PayPerson?>(null) }
    var error by remember { mutableStateOf("") }
    LaunchedEffect(who.id) { try { d = api.call { api.pay.getPayPerson(who.id, LocalDate.parse(from), LocalDate.parse(to)) } } catch (e: ApiError) { error = errText(e) } }
    FullDialog(who.name, "Fertig", true, onClose, onClose) {
        Muted("Entschädigung · $label")
        ErrorText(error)
        d?.let { p ->
            GCard {
                Column(Modifier.padding(Tok.space4), Arrangement.spacedBy(Tok.space1)) {
                    Text(formula(p.counts.leiter, p.counts.hilfsleiter, p.counts.fahrten, p.rates.leiter, p.rates.hilfsleiter, p.rates.fahrt, p.total), style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                    Muted("${p.rows.size} Einsätze")
                }
            }
            GCard { p.rows.reversed().forEachIndexed { i, e -> if (i > 0) HorizontalDivider(color = Tok.line); EinsatzRow(e, year = true) } }
            Muted("Korrekturen in der Anwesenheit beim Tag; die Abrechnung rechnet neu.")
        }
    }
}
