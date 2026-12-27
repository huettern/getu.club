package ch.getu.app.logic

// Port of apps/web/src/club.ts.
private val ROLE_LABEL: List<Pair<String, String>> = listOf(Role.coach to "Leitung", Role.head_coach to "Hauptleitung", Role.club_admin to "Vereinsadmin", Role.js_coach to "J+S-Coach", Role.participant to "Turner:in")

fun roleLabels(roles: List<String>) = ROLE_LABEL.filter { it.first in roles }.joinToString(", ") { it.second }

/** Up to two capitals for the logo-less card tile: «TV Musterdorf» gives TM. */
fun clubInitials(name: String) = name.split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }
