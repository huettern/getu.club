package ch.getu.app

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import ch.getu.api.models.Day
import ch.getu.api.models.DayParticipantAbsencesInner
import ch.getu.api.models.GroupSession
import ch.getu.api.models.Me
import ch.getu.api.models.Participant
import ch.getu.api.models.Session
import ch.getu.api.models.SetParticipantAbsencesRequest
import ch.getu.app.logic.AbsenceKind
import ch.getu.app.logic.Role
import ch.getu.app.logic.byName
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.formatDay
import ch.getu.app.logic.hasEnded
import ch.getu.app.logic.rangeError
import java.time.LocalDate
import java.util.UUID

// Planned absences of the gymnasts of a group (ADR 0029): a hint for coaches, never attendance. Port of apps/web/src/ParticipantAbsences.tsx.

private val WORD = mapOf(AbsenceKind.A to "Abwesend", AbsenceKind.E to "Eventuell")

/** The answers of the sheet in the order of the control; "K" («Kommt») clears the range. */
private val ANSWERS = listOf(AbsenceKind.A, AbsenceKind.E, "K")

/** The planned absences of one group on a day, and the way to report one. `report` gets [date, group id, participant id or "", answer]. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun Absences(d: Day, s: Session, g: GroupSession, me: Me, modifier: Modifier, report: (ArrayList<String>) -> Unit) {
    // A kind this version does not know is left out.
    val list = d.participantAbsences.orEmpty().filter { it.groupId == g.group.id && it.kind in WORD }
    val may = !hasEnded(s.date.toString(), s.endTime) && me.roles.any { it == Role.coach || it == Role.head_coach || it == Role.club_admin }
    if (!may && list.isEmpty()) return
    fun open(person: String, kind: String) = report(arrayListOf(s.date.toString(), g.group.id.toString(), person, kind))
    Column(modifier) {
        if (list.isNotEmpty()) Text("Abmeldungen", style = MaterialTheme.typography.labelSmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(Tok.space2), verticalArrangement = Arrangement.spacedBy(Tok.space2), itemVerticalAlignment = Alignment.CenterVertically) {
            list.forEach { a ->
                val text = "${a.person.name} · ${WORD[a.kind]}"
                if (may) GButton(text, { open(a.person.id.toString(), a.kind) }, modifier = Modifier) else Pill(text)
            }
            if (may) GTextButton("Turner:in abmelden", { open("", AbsenceKind.A) }, Modifier.semantics { contentDescription = "Turner:in abmelden, ${g.group.name}, ${formatDay(s.date.toString())}" })
        }
    }
}

/** «Turner:in abmelden»: who (an active member of the group), the answer and the dates. `run` as in the head coach's edit sheet. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AbsenceSheet(
    date: String, groupId: UUID, groupName: String, first: String, answer: String, known: List<DayParticipantAbsencesInner>,
    onClose: () -> Unit, run: (SnackbarHostState, suspend () -> String, () -> Unit) -> Unit,
) {
    val api = GetuApp.api
    var personId by rememberSaveable { mutableStateOf(first) }
    var kind by rememberSaveable { mutableStateOf(answer) }
    var from by rememberSaveable { mutableStateOf(date) }
    var to by rememberSaveable { mutableStateOf(date) }
    var members by remember { mutableStateOf<List<Participant>>(emptyList()) }
    var error by remember { mutableStateOf("") }
    var picking by remember { mutableStateOf(false) }
    var day by remember { mutableStateOf<String?>(null) } // "Von" or "Bis" while its date picker is open
    var busy by remember { mutableStateOf(false) }
    val local = remember { SnackbarHostState() }
    LaunchedEffect(groupId) {
        try {
            val names = peopleNames(api, GetuApp.keys)
            members = api.call { api.participants.listParticipants(groupId) }.filter { !it.archived && groupId in it.groupIds }
                .map { it.copy(name = names[it.id] ?: it.name) }.let { l -> if (names.isEmpty()) l else l.sortedWith { a, b -> byName(a.name, b.name) } }
        } catch (e: ApiError) { error = errText(e) }
    }
    val name = members.find { it.id.toString() == personId }?.name ?: known.find { it.person.id.toString() == personId }?.person?.name
    val problem = rangeError(from, to)
    fun save() {
        busy = true
        var saved = false
        run(local, {
            val id = UUID.fromString(personId)
            if (kind == "K") api.call { api.participants.clearParticipantAbsences(id, LocalDate.parse(from), LocalDate.parse(to)) }
            else api.call { api.participants.setParticipantAbsences(id, SetParticipantAbsencesRequest(LocalDate.parse(from), LocalDate.parse(to), kind)) }
            saved = true
            ""
        }) { busy = false; if (saved) onClose() }
    }
    ModalBottomSheet(onClose, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) { Box {
        Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = Tok.space4).padding(bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text("Turner:in abmelden", style = MaterialTheme.typography.headlineMedium)
                    Muted(groupName)
                }
                IconButton(onClose) { Icon(Icons.close, "Schliessen") }
            }
            PickerField("Turner:in", name ?: "Wählen") { picking = true }
            GSegmented(listOf("Abwesend", "Eventuell", "Kommt"), ANSWERS.indexOf(kind), { kind = ANSWERS[it] })
            // Side by side, below each other with large text: a cut date cannot be read.
            val half = Modifier.widthIn(min = 140.dp * LocalDensity.current.fontScale)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(Tok.space4)) {
                Box(half.weight(1f)) { PickerField("Von", formatDate(from)) { day = "Von" } }
                Box(half.weight(1f)) { PickerField("Bis", formatDate(to)) { day = "Bis" } }
            }
            Muted(if (kind == "K") "Entfernt die Abmeldung in diesem Zeitraum." else "Nur ein Hinweis für die Leitung. Die Anwesenheit wird am Training erfasst.")
            ErrorText(problem ?: error)
            GButton("Speichern", ::save, primary = true, pill = true, enabled = !busy && personId.isNotEmpty() && problem == null)
        }
        GSnackbarHost(local, Modifier.align(Alignment.BottomCenter))
    } }
    if (picking) PickerSheet("Turner:in", members.map { Opt(it.id.toString(), it.name) }, personId, { personId = it; picking = false }, { picking = false }, search = true)
    day?.let { which -> GDatePicker(if (which == "Von") from else to, { if (which == "Von") from = it else to = it }) { day = null } }
}
