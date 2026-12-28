package ch.getu.app.logic

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

// Same cases as apps/web/src/password.test.ts.
class PasswordTest {
    @Test fun lengthCountsCodePoints() {
        assertEquals("", lengthProblem("😀".repeat(5), 5))
        assertEquals("Das Passwort braucht mindestens 5 Zeichen.", lengthProblem("😀".repeat(4), 5))
        assertEquals("", lengthProblem("a".repeat(128), 10))
        assertEquals("Das Passwort darf höchstens 128 Zeichen haben.", lengthProblem("😀".repeat(129), 10))
    }

    @Test fun oneMessagePerReason() {
        assertEquals(3, PasswordProblem.entries.map { weakText(it) }.toSet().size)
        assertEquals("Passwort zu schwach", weakText(null))
        assertEquals("Mindestens 10 Zeichen. Keine häufigen Passwörter, nicht deine E-Mail-Adresse oder dein Name.", passwordRule(10))
    }

    @Test fun namesEachReason() {
        val words = listOf("lea.zimmermann1", "Lea Zimmermann")
        for ((pw, reason) in listOf(
            "short" to PasswordProblem.too_short, "schatz2024!!" to PasswordProblem.common, "Password1!" to PasswordProblem.common, "ＳＣＨＡＴＺ2024!!" to PasswordProblem.common,
            "aaaaaaaaaaaa" to PasswordProblem.common, "Lea.Zimmermann2024" to PasswordProblem.personal, "zimmermannLEA!getu" to PasswordProblem.personal,
        )) assertEquals(pw, reason, passwordProblem(pw, words))
        assertNull(passwordProblem("lea likes purple horses", words)) // a passphrase that contains a name
    }

    @Test fun minimumTokensAndNfkcLength() {
        val words = listOf("a.b+c(d@x", "Lea", "Zi", ".*")
        assertEquals(PasswordProblem.common, passwordProblem("0123456789", words))
        assertNull(passwordProblem("lea.*(.*)xyz!!", words))
        assertNull(passwordProblem("qpzxmvbn", emptyList(), 8))
        assertEquals(PasswordProblem.too_short, passwordProblem("qpzxmvbn", emptyList(), 9))
        assertNull(passwordProblem("ﬁﬁﬁﬁﬁ", emptyList()))
    }
}
