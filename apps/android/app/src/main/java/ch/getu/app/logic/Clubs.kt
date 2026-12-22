package ch.getu.app.logic

// Port of apps/web/src/club.ts.
private val ROLE_LABEL: List<Pair<String, String>> = listOf(Role.coach to "Leitung", Role.head_coach to "Hauptleitung", Role.club_admin to "Vereinsadmin", Role.js_coach to "J+S-Coach", Role.participant to "Turner:in")

fun roleLabels(roles: List<String>) = ROLE_LABEL.filter { it.first in roles }.joinToString(", ") { it.second }

/** Up to two capitals for the logo-less card tile: «TV Musterdorf» gives TM. */
fun clubInitials(name: String) = name.split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }

/** The roles one may act as (ADR 0022), highest first: those ranked below the highest held role. Port of `lowerRoles` in `apps/web/src/club.ts`. */
fun lowerRoles(roles: List<String>): List<String> {
    val rank = listOf(Role.coach, Role.head_coach, Role.club_admin)
    val top = roles.maxOfOrNull { rank.indexOf(it) } ?: -1
    return rank.take(maxOf(top, 0)).reversed()
}
