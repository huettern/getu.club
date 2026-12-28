@file:OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)

package ch.getu.app

import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.VerticalDivider
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.Canvas
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import ch.getu.api.models.Me
import ch.getu.app.logic.GRADE_UNREADABLE
import ch.getu.app.logic.GradeState
import ch.getu.app.logic.CContest
import ch.getu.app.logic.CEntry
import ch.getu.app.logic.ContestStatus
import ch.getu.app.logic.apparatusName
import ch.getu.app.logic.categoryOrder
import ch.getu.app.logic.contestLists
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.formatGrade
import ch.getu.app.logic.gymnastView
import ch.getu.app.logic.inPresetOrder
import ch.getu.app.logic.parseGrade
import ch.getu.app.logic.progress
import ch.getu.app.logic.seasonOptions
import ch.getu.app.logic.seasonView
import ch.getu.app.logic.today
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

// Wettkämpfe on the phone (ADR 0019 decision 8): list, rankings, grades by apparatus, Jahresrangliste, gymnast view. Creating and closing a contest is web only.

private val BLUE = Tok.sportGetu
private val ON_BLUE = Color(0x66FFFFFF)

/** A coach enters grades while a contest is live; a head coach in any state (ADR 0019 decision 4). */
fun canEnter(me: Me, c: CContest) = c.status == ContestStatus.live || me.roles.any { it == ch.getu.app.logic.Role.head_coach || it == ch.getu.app.logic.Role.club_admin }

private fun shortDate(iso: String) = "${iso.substring(8, 10)}.${iso.substring(5, 7)}."
private fun contests(n: Int) = if (n == 1) "1 Wettkampf" else "$n Wettkämpfe"
private fun listTitle(category: String, count: Int) = "$category, $count Geräte"

@Composable
private fun LivePill() = Row(Modifier.background(Tok.ink, RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 4.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) {
    Box(Modifier.size(8.dp).background(Color.White, CircleShape))
    Text("Live", color = Color.White, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold))
}

@Composable
private fun TileButton(text: String, filled: Boolean, onClick: () -> Unit) = Button(
    onClick, Modifier.fillMaxWidth().heightIn(min = 48.dp), shape = RoundedCornerShape(24.dp),
    colors = ButtonDefaults.buttonColors(containerColor = if (filled) Color.White else Color.Transparent, contentColor = if (filled) BLUE else Color.White),
    border = androidx.compose.foundation.BorderStroke(1.dp, Color.White),
) { Text(text, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }

/** The live contest as a tile (Start and the list): progress, and the two ways in. [open] gets a route. */
@Composable
fun LiveTile(c: CContest, canEnter: Boolean, onStart: Boolean = false, open: (String) -> Unit) {
    val (done, all) = progress(c)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(Tok.radiusTile)).background(BLUE).padding(horizontal = 20.dp, vertical = 18.dp), Arrangement.spacedBy(12.dp)) {
        Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
            Text(if (c.date != today()) formatDate(c.date) else if (onStart) "Heute" else "Heute, ${formatDate(c.date)}", color = Color.White, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
            LivePill()
        }
        Text(c.name, color = Color.White, style = MaterialTheme.typography.headlineMedium.copy(fontSize = 28.sp, lineHeight = 32.sp, fontWeight = FontWeight.Bold))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).height(8.dp).clip(RoundedCornerShape(4.dp)).background(ON_BLUE)) {
                Box(Modifier.fillMaxHeight().fillMaxWidth(if (all == 0) 0f else done.toFloat() / all).background(Color.White))
            }
            Text("$done von $all Noten", color = Color.White, style = MaterialTheme.typography.labelLarge)
        }
        if (canEnter) TileButton("Noten erfassen", true) { open("wettkampf/${c.id}?tab=noten") }
        TileButton("Rangliste ansehen", false) { open("wettkampf/${c.id}?tab=rangliste") }
    }
}

@Composable
private fun Chips(options: List<String>, selected: String, label: (String) -> String = { it }, onPick: (String) -> Unit) =
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), Arrangement.spacedBy(Tok.space2)) {
        options.forEach { o ->
            val on = o == selected
            Box(
                Modifier.heightIn(min = 48.dp).defaultMinSize(minWidth = 48.dp).clip(MaterialTheme.shapes.medium).background(if (on) Tok.petrolSoft else Tok.surfaceRaised)
                    .border(1.dp, if (on) Tok.petrolSoft else Tok.inkMuted, MaterialTheme.shapes.medium).selectable(on, role = Role.Button) { onPick(o) }.padding(horizontal = Tok.space4),
                Alignment.Center,
            ) { Text(label(o), style = MaterialTheme.typography.labelLarge.copy(fontWeight = if (on) FontWeight.Bold else FontWeight.Medium)) }
        }
    }

/** The grades of an entry in a row of cells, apparatus in preset order; the highest grade of an apparatus among [top] is filled. */
@Composable
private fun Cells(disciplines: List<String>, scores: Map<String, Int>, top: Map<String, Int>) =
    Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).clip(MaterialTheme.shapes.medium).border(1.dp, Color(0xFFB9C8D8), MaterialTheme.shapes.medium)) {
        disciplines.inPresetOrder().forEachIndexed { i, d ->
            if (i > 0) VerticalDivider(color = Color(0xFFB9C8D8))
            val v = scores[d]
            val hi = v != null && v == top[d]
            Column(Modifier.weight(1f).fillMaxHeight().background(if (hi) BLUE else Color.White).padding(vertical = 4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(d, color = if (hi) Color.White else Tok.ink, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold, fontSize = 11.sp))
                Text(v?.let(::formatGrade) ?: "–", color = if (hi) Color.White else Tok.ink, style = MaterialTheme.typography.labelLarge.copy(fontWeight = if (hi) FontWeight.Bold else FontWeight.Normal))
            }
        }
    }

private fun topGrades(entries: List<CEntry>): Map<String, Int> =
    if (entries.size < 2) emptyMap() else entries.flatMap { e -> e.scores.filterKeys { it in e.disciplines }.entries }.groupBy({ it.key }, { it.value }).mapValues { it.value.max() }

/** One row of a ranking: rank, name with a muted line, the big number, then the cells. */
@Composable
private fun RankItem(first: Boolean, rank: String, name: String, sub: String, score: String, cells: (@Composable () -> Unit)?, onClick: () -> Unit) =
    Column(Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(horizontal = Tok.space4, vertical = 12.dp), Arrangement.spacedBy(Tok.space2)) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(36.dp).background(if (first) BLUE else Tok.surfaceRaised, RoundedCornerShape(10.dp)).border(1.5.dp, if (first) BLUE else Tok.line, RoundedCornerShape(10.dp)), Alignment.Center) {
                Text(rank, color = if (first) Color.White else Tok.ink, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.ExtraBold))
            }
            Column(Modifier.weight(1f)) {
                Text(name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                Muted(sub)
            }
            Text(score, style = MaterialTheme.typography.headlineMedium.copy(fontSize = 26.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold))
        }
        cells?.invoke()
    }

@Composable
private fun Section(title: String, sub: String? = null, content: @Composable () -> Unit) = Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
    Column { Text(title, style = MaterialTheme.typography.titleMedium); if (sub != null) Muted(sub) }
    GCard { content() }
}

/** The rows of a card with a hairline between them. */
@Composable
private fun <T> Rows(items: List<T>, row: @Composable (T) -> Unit) = items.forEachIndexed { i, x -> if (i > 0) HorizontalDivider(color = Tok.line); row(x) }

@Composable
fun ContestsScreen(me: Me, onBack: () -> Unit, onOpen: (String) -> Unit, onGymnast: (UUID) -> Unit, vm: ContestsViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(Unit) { vm.load(null) }
    val scope = rememberCoroutineScope()
    var area by rememberSaveable { mutableStateOf(0) }
    var view by rememberSaveable { mutableStateOf(0) }
    var chip by rememberSaveable { mutableStateOf("") }
    var picking by rememberSaveable { mutableStateOf(false) }
    val cs = st.contests
    val span = st.span

    Column(Modifier.fillMaxSize()) {
        AppBar("Wettkämpfe", onBack)
        PullToRefreshBox(st.refreshing, { scope.launch { vm.load() } }, Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
                GSegmented(listOf("Wettkämpfe", "Jahresrangliste"), area, { area = it })
                ErrorText(st.notice)
                if (cs != null && span != null) {
                    if (area == 0) {
                        cs.filter { it.status == ContestStatus.live }.forEach { LiveTile(it, canEnter(me, it), open = onOpen) }
                        val planned = cs.filter { it.status == ContestStatus.planned }.sortedBy { it.date }
                        val closed = cs.filter { it.status == ContestStatus.closed }.sortedByDescending { it.date }
                        if (cs.isEmpty()) Muted("In dieser Saison gibt es noch keinen Wettkampf.")
                        if (planned.isNotEmpty()) Section("Geplant") { Rows(planned) { ContestRow(it, onOpen) } }
                        if (closed.isNotEmpty()) Section("Abgeschlossen, Saison ${span.label}") { Rows(closed) { ContestRow(it, onOpen) } }
                        Muted("Anlegen und Turner:innen einteilen geht im Web am Computer.")
                    } else {
                        PickerField("Saison", "Saison ${span.label}") { picking = true }
                        GSegmented(listOf("Nach Kategorie", "Ganzer Verein"), view, { view = it })
                        val sv = remember(cs, span) { seasonView(cs, span.from, span.to) }
                        val byId = cs.associateBy { it.id }
                        val who = st.who
                        if (sv.lists.isEmpty()) {
                            Text("Noch kein abgeschlossener Wettkampf in dieser Saison", style = MaterialTheme.typography.titleMedium)
                            Muted("Sobald ein Wettkampf abgeschlossen ist, stehen seine Resultate hier.")
                        } else if (view == 0) {
                            val cats = sv.lists.map { it.category }.distinct()
                            val cat = chip.takeIf { it in cats } ?: cats.first()
                            Chips(cats, cat) { chip = it }
                            sv.lists.filter { it.category == cat }.forEach { l ->
                                val entries = l.rows.map { r -> byId.getValue(r.contestId).entries.first { it.personId == r.personId } }
                                val top = topGrades(entries)
                                Section(listTitle(l.category, l.count), "Bestes Total der Saison") {
                                    Rows(l.rows.zip(entries)) { (r, e) ->
                                        val c = byId.getValue(r.contestId)
                                        RankItem(r.rank == 1, r.rank.toString(), who[UUID.fromString(r.personId)]?.name ?: "?", "${c.name}, ${shortDate(c.date)}", formatGrade(r.total),
                                            { Cells(e.disciplines, e.scores, top) }) { onGymnast(UUID.fromString(r.personId)) }
                                    }
                                }
                            }
                        } else Section("Ganzer Verein", "Bester Durchschnitt pro Gerät. So zählen 4 und 5 Geräte gleich viel.") {
                            Rows(sv.club) { r ->
                                val w = who[UUID.fromString(r.personId)]
                                RankItem(r.rank == 1, r.rank.toString(), w?.name ?: "?", listOfNotNull("${r.category}${w?.group?.let { ", $it" }.orEmpty()}", contests(r.starts)).joinToString(" · "), formatGrade(r.average), null) { onGymnast(UUID.fromString(r.personId)) }
                            }
                        }
                    }
                }
            }
        }
    }
    if (picking) PickerSheet("Saison", seasonOptions(st.season, today()).map { Opt(it.first, "Saison ${it.second}") }, span?.year.toString(), { picking = false; chip = ""; scope.launch { vm.load(it.toInt()) } }, { picking = false })
}

@Composable
private fun ContestRow(c: CContest, onOpen: (String) -> Unit) = Row(
    Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(role = Role.Button) { onOpen("wettkampf/${c.id}") }.padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f)) {
        Text(c.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
        Muted("${formatDate(c.date)}, " + if (c.entries.isEmpty()) "noch keine Turner:innen" else "${c.entries.size} Turner:innen")
    }
    Icon(Icons.chevron, null, Modifier.size(20.dp), tint = Tok.inkMuted)
}

/** One contest: «Noten» (by apparatus) and «Rangliste». Grades are typed in; a refresh of a live contest never replaces what is typed or not saved. */
@Composable
fun ContestScreen(me: Me, id: UUID, tab: String?, onBack: () -> Unit, onGymnast: (UUID) -> Unit, vm: ContestViewModel = viewModel(key = id.toString())) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(id) { vm.load(id) }
    DisposableEffect(vm) {
        vm.adopt(id)
        openGrades += vm
        // A grade that did not save stays known after the screen is left, so that it cannot be dropped unsaid.
        onDispose { vm.commitAll(); if (vm.drafts.isEmpty()) openGrades -= vm }
    }
    val c = st.contest
    val live = c?.status == ContestStatus.live
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(live) { if (live) lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) { while (true) { delay(contestRefreshMs); vm.load(id, silent = true) } } }
    val scope = rememberCoroutineScope()
    var chosen by rememberSaveable { mutableStateOf(tab) }
    val enter = c != null && canEnter(me, c)
    val grades = enter && (chosen ?: if (live) "noten" else "rangliste") == "noten"

    // A grade that does not save would be gone with this screen: send first, ask when something is left.
    val leave = leaveGuard(
        vm.drafts.isNotEmpty(), onBack, "Nicht gespeicherte Noten", "Noch nicht jede Note ist gespeichert.", "Nochmals senden",
        onSave = { vm.drafts.keys.toList().forEach(vm::retry); sendGrades() }, onDiscard = vm::dropAll, send = ::sendGrades,
    )
    Column(Modifier.fillMaxSize()) {
        AppBar(c?.name ?: "Wettkampf", leave)
        PullToRefreshBox(st.refreshing, { scope.launch { vm.load(id) } }, Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
                ErrorText(st.notice)
                if (c == null && st.notice.isEmpty()) Muted("Lädt …")
                if (c != null) {
                    val (done, all) = progress(c)
                    Row(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalAlignment = Alignment.CenterVertically) {
                        when (c.status) {
                            ContestStatus.live -> { LivePill(); Muted("${formatDate(c.date)}, $done von $all Noten") }
                            ContestStatus.closed -> Column {
                                Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.check, null, Modifier.size(16.dp), tint = Tok.present); Text("In der Jahresrangliste", Modifier.padding(start = 4.dp), color = Tok.present, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
                                Muted("${formatDate(c.date)}, ${c.entries.size} Turner:innen")
                            }
                            else -> Muted("Geplant, ${formatDate(c.date)}, $done von $all Noten")
                        }
                    }
                    if (enter) GSegmented(listOf("Noten", "Rangliste"), if (grades) 0 else 1, { chosen = if (it == 0) "noten" else "rangliste" })
                    if (c.entries.isEmpty()) Muted("Noch keine Turner:innen. Das richtest du im Web ein.")
                    else if (grades) GradesView(c, st.who, vm)
                    else RankingView(c, st.who, st.atMs, onGymnast)
                }
            }
        }
    }
}

@Composable
private fun RankingView(c: CContest, who: Map<UUID, Who>, atMs: Long, onGymnast: (UUID) -> Unit) {
    var chip by rememberSaveable { mutableStateOf("") }
    val live = c.status == ContestStatus.live
    val lists = remember(c) { contestLists(c) }
    val cats = lists.map { it.category }.distinct()
    val cat = chip.takeIf { it in cats } ?: ""
    if (cats.size > 1) Chips(listOf("") + cats, cat, { it.ifEmpty { "Alle" } }) { chip = it }
    if (live) LiveAge(atMs)
    val byPerson = c.entries.associateBy { it.personId }
    lists.filter { cat.isEmpty() || it.category == cat }.forEach { l ->
        val top = topGrades(l.rows.map { byPerson.getValue(it.personId) })
        Section(listTitle(l.category, l.count)) {
            Rows(l.rows) { r ->
                val e = byPerson.getValue(r.personId)
                val w = who[UUID.fromString(r.personId)]
                val sub = listOfNotNull(w?.group, if (live) "${e.graded} von ${e.count} Geräten" else null).joinToString(", ")
                RankItem(r.rank == 1, r.rank?.toString() ?: "–", w?.name ?: "?", sub, if (r.rank == null) "–" else formatGrade(r.total), { Cells(e.disciplines, e.scores, top) }) { onGymnast(UUID.fromString(r.personId)) }
            }
        }
    }
}

/** Its own composable, so that the tick each second does not recompose the ranking. */
@Composable
private fun LiveAge(atMs: Long) {
    var now by remember { mutableStateOf(contestClock()) }
    LaunchedEffect(atMs) { while (true) { now = contestClock(); delay(1000) } }
    Muted("Zwischenstand, aktualisiert vor ${maxOf(0, (now - atMs) / 1000)} Sekunden")
}

@Composable
private fun GradesView(c: CContest, who: Map<UUID, Who>, vm: ContestViewModel) {
    val codes = c.entries.flatMap { it.disciplines }.distinct().inPresetOrder()
    var picked by rememberSaveable { mutableStateOf("") }
    val ap = picked.takeIf { it in codes } ?: codes.first()
    fun at(d: String) = c.entries.filter { d in it.disciplines }
    fun done(d: String) = at(d).count { d in it.scores }
    Row(Modifier.fillMaxWidth().clip(MaterialTheme.shapes.medium).border(1.dp, Color(0xFFB9C8D8), MaterialTheme.shapes.medium).semantics { contentDescription = "Gerät" }) {
        codes.forEach { d ->
            val on = d == ap
            Column(
                Modifier.weight(1f).heightIn(min = 56.dp).background(if (on) BLUE else Color.White).selectable(on, role = Role.Button) { picked = d }
                    .semantics { contentDescription = "${apparatusName(d) ?: d}, ${done(d)} von ${at(d).size} Noten" }, Arrangement.Center, Alignment.CenterHorizontally,
            ) {
                Text(d, color = if (on) Color.White else Tok.ink, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold))
                Text("${done(d)}/${at(d).size}", color = if (on) Color.White else Tok.ink, style = MaterialTheme.typography.labelSmall)
            }
        }
    }
    FlowRow(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Arrangement.Bottom) {
        Text(apparatusName(ap) ?: ap, style = MaterialTheme.typography.headlineMedium)
        Muted("${done(ap)} von ${at(ap).size} Noten")
    }
    Muted("935 tippen ergibt 9.35. Jede Note wird sofort gespeichert.")
    val rows = at(ap).sortedWith(compareBy({ who[UUID.fromString(it.personId)]?.group.orEmpty() }, { who[UUID.fromString(it.personId)]?.name.orEmpty() }))
    val next = rows.firstOrNull { ap !in it.scores && vm.saver("${it.personId}|$ap")?.dirty != true }
    rows.groupBy { who[UUID.fromString(it.personId)]?.group ?: "Ohne Gruppe" }.forEach { (group, es) ->
        Section(group) {
            Rows(es) { e ->
                val name = who[UUID.fromString(e.personId)]?.name ?: "?"
                GradeRow(name, e, ap, e == next, vm)
            }
        }
    }
}

@Composable
private fun GradeRow(name: String, e: CEntry, ap: String, next: Boolean, vm: ContestViewModel) {
    val key = "${e.personId}|$ap"
    val d = vm.saver(key)?.takeIf { it.text != null }
    val saved = e.scores[ap]
    val text = d?.text ?: saved?.let(::formatGrade).orEmpty()
    val focus = LocalFocusManager.current
    val bad = d?.state == GradeState.Invalid
    val failed = d?.state == GradeState.Failed
    val theirs = d?.theirs
    val note = d?.note.orEmpty().ifEmpty { if (saved == null && e.rows[ap] != null) GRADE_UNREADABLE else "" }
    Row(Modifier.fillMaxWidth().heightIn(min = 72.dp).padding(horizontal = Tok.space4, vertical = Tok.space2), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(buildAnnotatedString {
                withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(name) }
                withStyle(SpanStyle(color = Tok.inkMuted, fontSize = 14.sp)) { append("  ${e.category}") }
            }, style = MaterialTheme.typography.bodyLarge)
            when {
                theirs != null -> {
                    Text(theirs.row?.value?.let { "Jemand anderes hat inzwischen ${formatGrade(it)} eingetragen." } ?: "Jemand anderes hat die Note inzwischen gelöscht.", color = Tok.absent, style = MaterialTheme.typography.labelLarge)
                    GTextButton("Meine Eingabe speichern", { vm.keepMine(key) })
                    GTextButton("So lassen", { vm.keepTheirs(key) })
                }
                note.isNotEmpty() -> Text(note, color = Tok.absent, style = MaterialTheme.typography.labelLarge)
                failed -> Text("Nicht gespeichert, nochmals senden", Modifier.heightIn(min = 44.dp).clickable(role = Role.Button) { vm.retry(key) }.padding(vertical = Tok.space2), color = Tok.absent, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold, textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline))
                bad -> Text("0.00 bis 10.00", color = Tok.absent, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                d?.state == GradeState.Saving -> Muted("Speichert …")
                d?.dirty == true -> Muted(" ")
                saved != null -> Row(verticalAlignment = Alignment.CenterVertically) { Icon(Icons.check, null, Modifier.size(14.dp), tint = Tok.present); Text("Gespeichert", Modifier.padding(start = 4.dp), color = Tok.present, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold)) }
                next -> Text("Als Nächstes", color = Tok.petrol, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                else -> Muted("Note fehlt")
            }
        }
        OutlinedTextField(
            text, { vm.edit(key, it) },
            Modifier.width(92.dp * (1 + (LocalDensity.current.fontScale - 1) * 0.4f)).onFocusChanged { if (it.isFocused) vm.focus(key) else vm.commit(key) }.semantics { contentDescription = "$name, ${apparatusName(ap) ?: ap}" },
            textStyle = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center), singleLine = true,
            placeholder = { Text("–", Modifier.fillMaxWidth(), textAlign = TextAlign.Center) }, isError = bad || failed, shape = MaterialTheme.shapes.medium,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { vm.commit(key); focus.clearFocus() }),
            colors = OutlinedTextFieldDefaults.colors(unfocusedBorderColor = Tok.inkMuted, focusedBorderColor = Tok.petrol, errorBorderColor = Tok.absent, unfocusedContainerColor = Tok.surfaceRaised, focusedContainerColor = Tok.surfaceRaised),
        )
    }
}

class DevPoint(val category: String, val total: Int, val month: String)

/** «Entwicklung»: the total of each contest (one apparatus count), a line per category, a dashed rule where the category changes. Drawn like the board's 362 x 190 box, scaled to the width. */
@Composable
private fun Development(points: List<DevPoint>) {
    val measurer = rememberTextMeasurer()
    val segs = points.fold(listOf<List<DevPoint>>()) { a, p -> if (a.isNotEmpty() && a.last().first().category == p.category) a.dropLast(1) + listOf(a.last() + p) else a + listOf(listOf(p)) }
    val desc = "Total pro Wettkampf: " + segs.joinToString(", danach ") { s -> s.first().category + " " + s.joinToString(", ") { formatGrade(it.total) } }
    val lo = points.minOf { it.total } / 100
    val hi = (points.maxOf { it.total } + 99) / 100
    val labelled = (listOf(0, points.size - 1) + segs.runningFold(0) { i, s -> i + s.size }.zip(segs).map { (i, s) -> i + s.indices.maxBy { s[it].total } }).toSet()
    val ink = Tok.ink; val muted = Tok.inkMuted; val line = Tok.line
    Canvas(Modifier.fillMaxWidth().height(190.dp).semantics { contentDescription = desc }) {
        val k = size.width / 362f
        val ky = size.height / 190f
        fun y(v: Float) = (160f - (v - (lo - 0.5f)) / (hi - lo + 1f) * 132f) * ky
        fun x(i: Int) = (64f + i * (254f / maxOf(1, points.size - 1))) * k
        fun text(t: String, px: Float, py: Float, color: Color, bold: Boolean, align: Int) {
            val r = measurer.measure(t, TextStyle(fontSize = 12.sp, color = color, fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal))
            drawText(r, topLeft = Offset(px - align * r.size.width / 2f, py - r.size.height / 2f))
        }
        for (g in lo..hi) { drawLine(line, Offset(44f * k, y(g.toFloat())), Offset(338f * k, y(g.toFloat()))); text(g.toString(), 30f * k, y(g.toFloat()), muted, false, 1) }
        var from = 0
        segs.forEachIndexed { si, s ->
            val path = Path()
            s.forEachIndexed { j, p -> val o = Offset(x(from + j), y(p.total / 100f)); if (j == 0) path.moveTo(o.x, o.y) else path.lineTo(o.x, o.y) }
            drawPath(path, Tok.sportGetu, style = Stroke(2.dp.toPx(), join = StrokeJoin.Round))
            if (si > 0) {
                val mid = (x(from - 1) + x(from)) / 2
                drawLine(muted, Offset(mid, 8f * ky), Offset(mid, 160f * ky), pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 4.dp.toPx())))
                text(segs[si - 1].first().category, mid - 10f * k, 18f * ky, ink, true, 2)
                text(s.first().category, mid + 10f * k, 18f * ky, ink, true, 0)
            }
            from += s.size
        }
        points.forEachIndexed { i, p ->
            val o = Offset(x(i), y(p.total / 100f))
            drawCircle(Color.White, 7.dp.toPx(), o); drawCircle(Tok.sportGetu, 5.dp.toPx(), o)
            if (i in labelled) text(formatGrade(p.total), o.x, o.y - 12f * ky, ink, true, 1)
            text(p.month, o.x, 180f * ky, muted, false, 1)
        }
    }
}

/** The gymnast view: best total per category and count, best grades per apparatus, every closed contest. A coach shows it to the gymnast (no login). */
@Composable
fun GymnastScreen(personId: UUID, onBack: () -> Unit, vm: GymnastViewModel = viewModel()) {
    val st by vm.state.collectAsStateWithLifecycle()
    LaunchedEffect(personId) { vm.load(personId) }
    val scope = rememberCoroutineScope()
    var pick by rememberSaveable { mutableStateOf("") }
    val cs = st.contests
    val span = st.span

    Column(Modifier.fillMaxSize()) {
        AppBar(st.who?.name ?: "Turner:in", onBack)
        PullToRefreshBox(st.refreshing, { scope.launch { vm.load(personId) } }, Modifier.fillMaxSize()) {
            Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(Tok.space4), Arrangement.spacedBy(Tok.space4)) {
                ErrorText(st.notice)
                if (cs != null && span != null) {
                    val pid = personId.toString()
                    val v = remember(cs, span) { gymnastView(cs, span.from, span.to, pid) }
                    val closed = cs.filter { it.status == ContestStatus.closed }.sortedWith(compareByDescending<CContest> { it.date }.thenByDescending { it.id })
                    val mine = closed.mapNotNull { c -> c.entries.firstOrNull { it.personId == pid && it.started }?.let { c to it } }
                    val latest = mine.firstOrNull()?.second
                    fun key(category: String, count: Int) = if (v.bests.count { it.category == category } > 1) "$category, $count Geräte" else category
                    val keys = v.bests.map { key(it.category, it.count) }.sortedBy { k -> mine.indexOfFirst { (_, e) -> key(e.category, e.count) == k }.let { if (it < 0) Int.MAX_VALUE else it } }
                    val sel = pick.takeIf { it in keys } ?: latest?.let { key(it.category, it.count) } ?: keys.firstOrNull().orEmpty()
                    val best = v.bests.firstOrNull { key(it.category, it.count) == sel }
                    val byId = cs.associateBy { it.id }
                    val line = listOfNotNull(st.who?.group?.let { if (it.startsWith("Gruppe ")) it else "Gruppe $it" }, latest?.let { "startet in ${it.category}" }).joinToString(", ")
                    if (line.isNotEmpty()) Muted(line)
                    if (best == null) {
                        Text("Noch kein abgeschlossener Wettkampf", style = MaterialTheme.typography.titleMedium)
                        Muted("Sobald ein Wettkampf mit ihren Noten abgeschlossen ist, steht er hier.")
                    } else {
                        if (keys.size in 2..3) GSegmented(keys, keys.indexOf(sel), { pick = keys[it] }) else if (keys.size > 3) Chips(keys, sel) { pick = it }
                        // The season column wraps below the best total when large text leaves no room beside it.
                        FlowRow(Modifier.fillMaxWidth().clip(RoundedCornerShape(Tok.radiusTile)).background(BLUE).padding(horizontal = 20.dp, vertical = 16.dp), Arrangement.SpaceBetween, Arrangement.spacedBy(Tok.space2)) {
                            Column {
                                Text("Bestleistung $sel", color = Color.White, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                                Text(formatGrade(best.personal.total), color = Color.White, style = MaterialTheme.typography.displayLarge.copy(fontSize = 48.sp, lineHeight = 52.sp, fontWeight = FontWeight.ExtraBold))
                                byId[best.personal.contestId]?.let { Text("${it.name}\n${formatDate(it.date)}", color = Color.White, style = MaterialTheme.typography.labelLarge) }
                            }
                            Column(horizontalAlignment = Alignment.End) {
                                Text("Saisonbest", color = Color.White, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
                                Text(best.season?.let { formatGrade(it.total) } ?: "–", color = Color.White, style = MaterialTheme.typography.headlineMedium.copy(fontSize = 28.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold))
                                best.season?.let { s -> byId[s.contestId]?.let { Text(formatDate(it.date), color = Color.White, style = MaterialTheme.typography.labelLarge) } }
                            }
                        }
                        val category = best.category
                        val grades = v.disciplines.filter { it.category == category }
                        if (grades.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                            Text("Bestnoten pro Gerät", style = MaterialTheme.typography.titleMedium)
                            GCard {
                                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
                                    grades.forEachIndexed { i, g ->
                                        if (i > 0) VerticalDivider(color = Color(0xFFB9C8D8))
                                        Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                                            Column(Modifier.padding(vertical = 10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                                                Text(g.discipline, style = MaterialTheme.typography.labelSmall.copy(fontWeight = FontWeight.Bold))
                                                Text(formatGrade(g.personal.value), style = MaterialTheme.typography.titleMedium.copy(fontSize = 20.sp, fontWeight = FontWeight.Bold))
                                            }
                                            HorizontalDivider(color = Color(0xFFB9C8D8))
                                            Text(g.season?.let { formatGrade(it.value) } ?: "–", Modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.labelLarge)
                                        }
                                    }
                                }
                            }
                            Muted("Gross die Bestnote in $category, darunter das Saisonbest.")
                        }
                        val dev = mine.filter { it.second.count == latest?.count }.reversed().map { (c, e) -> DevPoint(e.category, e.total, c.date.substring(5, 7) + "." + c.date.substring(2, 4)) }
                        if (dev.size > 1) Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                            Text("Entwicklung", style = MaterialTheme.typography.titleMedium)
                            GCard { Development(dev) }
                        }
                        Column(verticalArrangement = Arrangement.spacedBy(Tok.space2)) {
                            Text("Alle Wettkämpfe", style = MaterialTheme.typography.titleMedium)
                            GCard {
                                Rows(mine) { (c, e) ->
                                    val b = v.bests.first { it.category == e.category && it.count == e.count }
                                    val tags = listOfNotNull(if (b.season?.contestId == c.id) "Saisonbest" else null, if (b.personal.contestId == c.id) "Bestleistung ${key(e.category, e.count)}" else null)
                                    Column(Modifier.fillMaxWidth().padding(horizontal = Tok.space4, vertical = 12.dp), Arrangement.spacedBy(Tok.space2)) {
                                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                                            Column(Modifier.weight(1f)) { Text(c.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold)); Muted("${formatDate(c.date)}, ${e.category}") }
                                            Text(formatGrade(e.total), style = MaterialTheme.typography.headlineMedium.copy(fontSize = 24.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold))
                                        }
                                        if (tags.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy(Tok.space1)) { tags.forEach { Pill(it, bg = Tok.sportGetuSoft) } }
                                        Cells(e.disciplines, e.scores, emptyMap())
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
