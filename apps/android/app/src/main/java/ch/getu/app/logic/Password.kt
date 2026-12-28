package ch.getu.app.logic

import java.text.Normalizer
import java.util.Locale

// Port of apps/web/src/password.ts, the reference of the password rule (ADR 0016 decision 2).

const val PASSWORD_MAX = 128
/** Only until the login page has answered with the platform setting `passwordMinLength`. */
const val PASSWORD_MIN = 10

fun passwordRule(min: Int = PASSWORD_MIN) = "Mindestens $min Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name."

/** Length in Unicode code points. */
private fun length(s: String) = s.codePointCount(0, s.length)

private fun nfkcLower(s: String) = Normalizer.normalize(s, Normalizer.Form.NFKC).lowercase(Locale.ROOT)

private val common by lazy {
    PasswordProblem::class.java.classLoader!!.getResource("common-passwords.txt")!!.readText().split('\n').filter { it.isNotEmpty() && !it.startsWith("#") }.toHashSet()
}

private val NOT_LETTERS = Regex("[^\\p{L}]+")

enum class PasswordProblem { too_short, common, personal }

fun weakText(p: PasswordProblem?) = when (p) {
    PasswordProblem.too_short -> "Das Passwort ist zu kurz."
    PasswordProblem.common -> "Dieses Passwort ist zu häufig. Wähle ein anderes."
    PasswordProblem.personal -> "Das Passwort enthält zu viel von deiner E-Mail-Adresse oder deinem Namen."
    null -> "Passwort zu schwach"
}

/** Null when the password is fine, else the first reason. `words` are the texts it must not be made of (e-mail local part, name); «getu» is added here. */
fun passwordProblem(pw: String, words: List<String>, minLength: Int = PASSWORD_MIN): PasswordProblem? {
    val n = nfkcLower(pw)
    if (length(Normalizer.normalize(pw, Normalizer.Form.NFKC)) < minLength) return PasswordProblem.too_short
    val cs = n.codePoints().toArray()
    var a = 0
    var b = cs.size
    while (a < b && !Character.isLetter(cs[a])) a++
    while (b > a && !Character.isLetter(cs[b - 1])) b--
    if (n in common || String(cs, a, b - a) in common || cs.all { it == cs[0] }) return PasswordProblem.common
    val tokens = (words + "getu").flatMap { nfkcLower(it).split(NOT_LETTERS) }.filter { length(it) >= 3 }.distinct().sortedByDescending { it.length }
    return if (length(tokens.fold(n) { t, k -> t.replace(k, "") }) < minLength) PasswordProblem.personal else null
}

/** The message for a password that fails the length rule; "" when it is fine. */
fun lengthProblem(pw: String, min: Int = PASSWORD_MIN): String {
    val n = length(pw)
    return if (n < min) "Das Passwort braucht mindestens $min Zeichen." else if (n > PASSWORD_MAX) "Das Passwort darf höchstens $PASSWORD_MAX Zeichen haben." else ""
}
