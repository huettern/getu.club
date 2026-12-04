package ch.getu.app.logic

import ch.getu.api.models.Role

// Port of apps/web/src/club.ts.
private val ROLE_LABEL = listOf(Role.coach to "Leitung", Role.head_coach to "Hauptleitung", Role.club_admin to "Vereinsadmin", Role.js_coach to "J+S-Coach", Role.gymnast to "Turner:in")

fun roleLabels(roles: List<Role>) = ROLE_LABEL.filter { it.first in roles }.joinToString(", ") { it.second }

/** Up to two capitals for the logo-less card tile: «TV Musterdorf» gives TM. */
fun clubInitials(name: String) = name.split(Regex("\\s+")).filter { it.isNotEmpty() }.take(2).joinToString("") { it.take(1).uppercase() }

const val MAX_LOGO = 1024 * 1024
val LOGO_TYPES = listOf("image/png", "image/svg+xml")

/** Empty string = fine, else the German reason. */
fun logoProblem(type: String?, size: Int) =
    if (type !in LOGO_TYPES) "Das Logo muss eine PNG- oder SVG-Datei sein." else if (size > MAX_LOGO) "Das Logo ist grösser als 1 MB." else ""
