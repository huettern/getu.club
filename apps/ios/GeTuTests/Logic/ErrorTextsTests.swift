import XCTest
@testable import GeTu

// Cases of apps/android/app/src/test/java/ch/getu/app/screens/LoginScreenTest.kt (texts) and `mailError` in apps/web/src/email.tsx.
final class ErrorTextsTests: XCTestCase {
    func testWrongPasswordShowsGermanText() {
        XCTAssertEqual("Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht.", loginError(ApiError(status: 401, code: "invalid_credentials")))
        XCTAssertEqual("Anmelden hat nicht geklappt. Versuche es nochmals.", loginError(ApiError(status: 0, code: "network")))
    }

    func testKeyLoginNamesTheMailForTheOldPassword() {
        XCTAssertTrue(loginError(ApiError(status: 401, code: "invalid_credentials"), keyed: true).hasSuffix("Link zum Setzen eines neuen Passworts per E-Mail geschickt."))
        XCTAssertEqual("Der Server verlangt schwächere Schutzeinstellungen, als die App zulässt.", loginError(KeyFailure.weakParams))
        XCTAssertEqual(GENERIC_ERROR, keyError(ApiError(status: 500, code: "internal")))
    }

    func testRateLimitShowsMinutes() {
        XCTAssertEqual("Zu viele Fehlversuche. Versuche es in 10 Minuten wieder.", loginError(ApiError(status: 429, code: "login_locked", retryAfter: 600)))
        XCTAssertEqual("Zu viele Anfragen. Versuche es in 1 Minuten wieder.", tooMany(ApiError(status: 429, code: "rate_limited", retryAfter: 5)))
        XCTAssertEqual("", tooMany(ApiError(status: 500, code: "internal")))
    }

    func testMailErrors() {
        XCTAssertEqual("Diese E-Mail-Adresse gehört schon jemand anderem.", mailError(ApiError(status: 409, code: "email_taken")))
        XCTAssertTrue(mailError(ApiError(status: 429, code: "rate_limited", retryAfter: 30)).contains("30 Sekunden"))
        XCTAssertEqual("Das sieht nicht wie eine E-Mail-Adresse aus.", mailError(ApiError(status: 400, code: "validation")))
        XCTAssertEqual(GENERIC_ERROR, mailError(ApiError(status: 500, code: "internal")))
    }

    // Texts of apps/android/app/src/main/java/ch/getu/app/Act.kt: the API's code picks the German text.
    func testActTexts() {
        XCTAssertEqual("Schon vergeben", errText(ApiError(status: 409, code: "slot_taken")))
        XCTAssertEqual("Du leitest an diesem Tag schon eine Gruppe", errText(ApiError(status: 409, code: "already_coaching")))
        XCTAssertEqual(GENERIC_ERROR, errText(ApiError(status: 0, code: "network")))
    }
}
