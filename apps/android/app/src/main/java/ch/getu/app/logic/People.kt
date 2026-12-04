package ch.getu.app.logic

import ch.getu.api.models.CoachFunction
import ch.getu.api.models.Person
import ch.getu.api.models.Role

// Port of apps/web/src/people.ts.
enum class UiRole(val label: String, val roles: List<Role>) {
    coach("Leitung", listOf(Role.coach)),
    head_coach("Hauptleitung", listOf(Role.coach, Role.head_coach)),
    club_admin("Admin", listOf(Role.coach, Role.head_coach, Role.club_admin)),
}

/** The highest role wins; anything without head_coach/admin is a plain Leiter. */
fun uiRole(roles: List<Role>) = if (Role.club_admin in roles) UiRole.club_admin else if (Role.head_coach in roles) UiRole.head_coach else UiRole.coach

/** The roles to save for a UiRole: PATCH replaces them all, so the flags next to it (Turner:in, J+S-Coach) are kept or set explicitly. */
fun rolesFor(r: UiRole, gymnast: Boolean, js: Boolean): List<Role> = r.roles + listOfNotNull(Role.gymnast.takeIf { gymnast }, Role.js_coach.takeIf { js })

val FUNCTION_LABEL = mapOf(CoachFunction.leiter to "Leitung", CoachFunction.hilfsleiter to "Hilfsleitung")

val LOGIN_LABEL = mapOf(Person.LoginState.active to "Aktiv", Person.LoginState.invited to "Eingeladen", Person.LoginState.none to "Kein Login", Person.LoginState.locked to "Gesperrt")

fun loginState(p: Person) = p.loginState ?: if (p.hasLogin) Person.LoginState.active else Person.LoginState.none

/** Status line of the invite block; only the parts that are known. `sent` exists only right after a send in this view. */
fun inviteLine(sent: Pair<String, String>?, expiry: String?, fmt: (String) -> String) =
    listOfNotNull(sent?.let { "Gesendet an ${it.first} am ${fmt(it.second)}" }, expiry?.let { "Link gültig bis ${fmt(it)}" }).joinToString(" · ")
