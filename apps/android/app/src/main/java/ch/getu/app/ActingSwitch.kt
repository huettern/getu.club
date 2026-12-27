package ch.getu.app

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import ch.getu.api.models.ActingOptions
import ch.getu.api.models.Me
import ch.getu.api.models.SetActingPersonRequest
import ch.getu.api.models.SetActingRoleRequest
import ch.getu.app.logic.Item
import ch.getu.app.logic.roleLabels
import ch.getu.app.logic.search
import retrofit2.Response
import java.util.UUID

/** Above 130 % text size the controls of this file stack, so that names and labels are not cut off. */
@Composable
private fun largeText() = LocalDensity.current.fontScale > 1.3f

private fun initials(name: String) = name.split(' ').filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1) }

@Composable
private fun Avatar(name: String, color: Color) = Box(Modifier.size(36.dp).background(color, CircleShape).clearAndSetSemantics { }, Alignment.Center) {
    // The circle does not grow with the text size, so neither do the letters.
    Text(initials(name), color = Tok.ink, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Bold, fontSize = with(LocalDensity.current) { 14.dp.toSp() }))
}

/** Shown above every screen while acting with a role or as a person (ADR 0025). */
@Composable
fun ActingBar(me: Me, enabled: Boolean, onSwitch: () -> Unit, onEnd: () -> Unit) {
    val large = largeText()
    val name = if (me.actingBy != null) me.name else roleLabels(listOfNotNull(me.actingRole))
    val who = @Composable { modifier: Modifier ->
        Row(modifier, Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) {
            Avatar(me.name, Tok.sand)
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite }) {
                Text("Du handelst als", color = Color.White, style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.Normal))
                Text(name, color = Color.White, maxLines = if (large) 3 else 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold))
            }
        }
    }
    val buttons = @Composable {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onSwitch, enabled = enabled) { Icon(Icons.swap, "Ansicht wechseln", tint = Color.White) }
            Button(onEnd, Modifier.heightIn(min = 48.dp), enabled, colors = ButtonDefaults.buttonColors(containerColor = Color.White, contentColor = Tok.petrol)) {
                Text("Beenden", style = MaterialTheme.typography.labelLarge.copy(fontWeight = FontWeight.SemiBold))
            }
        }
    }
    val frame = Modifier.fillMaxWidth().background(Tok.petrol).padding(start = Tok.space4, end = Tok.space2, top = Tok.space2, bottom = Tok.space2)
    if (large) Column(frame, horizontalAlignment = Alignment.End) { who(Modifier.fillMaxWidth()); buttons() }
    else Row(frame, Arrangement.spacedBy(Tok.space2), Alignment.CenterVertically) { who(Modifier.weight(1f)); buttons() }
}

/** The server ended acting as a person (409 `acting_ended`); `me` is one's own name. */
@Composable
fun EndedNotice(ended: Ended, me: String, onClose: () -> Unit) =
    Column(Modifier.fillMaxWidth().background(Tok.surfaceRaised).padding(Tok.space4).semantics { liveRegion = LiveRegionMode.Assertive }, Arrangement.spacedBy(Tok.space2)) {
        Text("Die Ansicht als ${ended.name ?: "andere Person"} ist beendet.", style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.Bold))
        Muted((if (ended.lost) "Deine letzte Änderung wurde nicht gespeichert. " else "") + "Du bist wieder $me.")
        GButton("Verstanden", onClose)
    }

private class Choice(val personId: UUID, name: String, group: String, val line: String) : Item(personId.toString(), name, group)

/** «Ansicht wechseln»: the roles one may take, and for club admins the persons one may act as. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ViewSheet(me: Me, busy: Boolean, onPick: (suspend () -> Response<Me>) -> Unit, onDismiss: () -> Unit) {
    val api = GetuApp.api
    var options by remember { mutableStateOf<ActingOptions?>(null) }
    var people by remember { mutableStateOf(emptyList<Choice>()) }
    var failed by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    // The persons chosen last on this device, newest first.
    val key = "getu.recent.acting.${me.club?.id}.${me.accountId}"
    val recent = remember { GetuApp.prefs.getString(key, "").orEmpty().split(',').filter { it.isNotEmpty() } }
    LaunchedEffect(Unit) {
        try {
            val o = api.call { api.auth.getActingOptions() }
            if (o.people.isNotEmpty()) {
                val names = peopleNames(api, GetuApp.keys)
                val groups = try { api.call { api.schedule.listGroups() }.associate { it.id to GetuApp.keys.shown(it).name } } catch (e: ApiError) { emptyMap() }
                people = o.people.map { p ->
                    val group = p.groupIds.mapNotNull(groups::get).joinToString(", ")
                    Choice(p.id, names[p.id] ?: p.name, group, listOf(roleLabels(p.roles), group).filter { it.isNotEmpty() }.joinToString(", "))
                }
            }
            options = o
        } catch (e: ApiError) { failed = true }
    }
    ModalBottomSheet(onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true), containerColor = Tok.surfaceRaised) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = Tok.space4, end = Tok.space4, bottom = Tok.space6), Arrangement.spacedBy(Tok.space4)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Ansicht wechseln", Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                IconButton(onDismiss) { Icon(Icons.close, "Schliessen") }
            }
            val o = options
            if (failed) ErrorText("Die Auswahl konnte nicht geladen werden.")
            else if (o == null) Muted("Lädt …")
            else {
                val labels = o.roles.map { roleLabels(listOf(it)) }
                val pick = { i: Int -> onPick { api.auth.setActingRole(SetActingRoleRequest(o.roles[i])) } }
                // Three segments cut «Hauptleitung» off at large text.
                if (largeText()) labels.forEachIndexed { i, l -> GButton(l, { pick(i) }, primary = o.roles[i] == me.actingRole, enabled = !busy) }
                else GSegmented(labels, o.roles.indexOf(me.actingRole), pick, enabled = !busy)
                if (people.isNotEmpty()) {
                    GField("Person suchen", query, { query = it }, floating = true)
                    val searching = query.isNotBlank()
                    val hits = if (searching) search(people, query) else recent.mapNotNull { id -> people.firstOrNull { it.id == id } }
                    Column {
                        if (searching) Muted(if (hits.isEmpty()) "Keine Treffer. Andere Admins sind nicht wählbar." else "${hits.size} Treffer")
                        else if (hits.isNotEmpty()) Muted("Zuletzt gewählt")
                        hits.forEach { p ->
                            val here = me.actingBy != null && p.personId == me.id
                            Row(
                                Modifier.fillMaxWidth().heightIn(min = 56.dp).background(if (here) Tok.petrolSoft else Tok.surfaceRaised, MaterialTheme.shapes.medium)
                                    .selectable(here, enabled = !busy, role = Role.Button) {
                                        GetuApp.prefs.edit().putString(key, (listOf(p.id) + (recent - p.id)).take(3).joinToString(",")).apply()
                                        onPick { api.auth.setActingPerson(SetActingPersonRequest(p.personId)) }
                                    }.padding(horizontal = Tok.space2, vertical = Tok.space1),
                                Arrangement.spacedBy(12.dp), Alignment.CenterVertically,
                            ) {
                                Avatar(p.name, Tok.petrolSoft)
                                Column(Modifier.weight(1f)) {
                                    Text(p.name, style = MaterialTheme.typography.bodyLarge.copy(fontWeight = FontWeight.SemiBold))
                                    Muted(p.line)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
