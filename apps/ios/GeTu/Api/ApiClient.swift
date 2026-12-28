import Foundation
import HTTPTypes
import OpenAPIRuntime
import OpenAPIURLSession

/// An API answer that is not a success, or `network` (status 0) when there was no usable answer; `code` is the contract's Problem code.
struct ApiError: Error, Equatable, Sendable {
    var status: Int
    var code: String
    var retryAfter: Int? = nil
    /// Only with `last_admin` of `deleteAccount`: the clubs whose only admin the account is.
    var clubs: [ProblemClub] = []
    /// Only with `list_stale` of a grade saved with its expected envelope: what is stored instead.
    var stored: StoredGrade? = nil
    /// No answer, or one that says to come back later: the same call may work next time.
    var unreachable: Bool { status == 0 || status == 429 || status >= 500 }
}

struct ProblemClub: Equatable, Sendable { var id: String; var name: String }
/// `current` of a grade conflict; `row` nil: the grade was removed.
struct StoredGrade: Equatable, Sendable {
    struct Row: Equatable, Sendable { var id: String; var valueCt: String }
    var row: Row?
}

extension Notification.Name {
    /// 401 `unauthenticated` from any call: the app goes back to login.
    static let apiUnauthorized = Notification.Name("getu.unauthorized")
    /// 409 `club_required` or `club_suspended`: the session lost its club.
    static let apiClubRequired = Notification.Name("getu.clubRequired")
    /// 403 `feature_off`: a stale screen of a feature the club switched off.
    static let apiFeatureOff = Notification.Name("getu.featureOff")
    /// 426 `client_outdated`: this build is below the server's minimum version.
    static let apiOutdated = Notification.Name("getu.outdated")
    /// 409 `key_epoch_stale`: the club keys rotated; the keys are loaded again before the next try.
    static let apiKeyEpochStale = Notification.Name("getu.keyEpochStale")
    /// 409 `acting_ended`: the session can no longer act as the other person (ADR 0025). The object is true when the failed call was not a GET.
    static let apiActingEnded = Notification.Name("getu.actingEnded")
    /// 403 `privacy_acceptance_required`: the agreement screen takes over.
    static let apiPrivacyRequired = Notification.Name("getu.privacyRequired")
}

/// The API's timestamps come from JS `toISOString()` (with milliseconds), but some date-times arrive without a fraction; reads both, writes milliseconds.
struct ApiDateTranscoder: DateTranscoder {
    // Whole milliseconds by hand: the server compares `updatedAt` as a millisecond string and the formatter truncates the fraction (`.123` came back as `.122`).
    func encode(_ date: Date) throws -> String {
        let ms = Int((date.timeIntervalSince1970 * 1000).rounded())
        let whole = Date(timeIntervalSince1970: Double(ms.floorDiv(1000))).formatted(.iso8601)
        return String(whole.dropLast()) + String(format: ".%03dZ", ((ms % 1000) + 1000) % 1000)
    }
    func decode(_ s: String) throws -> Date {
        if let d = try? Date(s, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return d }
        return try Date(s, strategy: .iso8601)
    }
}

extension JSONDecoder {
    /// For hand-written decodes (the logo and screenshot paths): the same date rule as `ApiDateTranscoder`.
    static var api: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { try ApiDateTranscoder().decode($0.singleValueContainer().decode(String.self)) }
        return d
    }
}

typealias LoginPage = Operations.getLoginPage.Output.Ok.Body.jsonPayload

/// Every request names the app and its version (`X-Client`); the server refuses a build below its minimum with 426.
struct ClientHeaderMiddleware: ClientMiddleware {
    func intercept(
        _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        var request = request
        request.headerFields[.xClient] = Api.clientHeader
        return try await next(request, body, baseURL)
    }
}

extension HTTPField.Name { static let xClient = Self("X-Client")! }

/// Turns every non-2xx answer of the generated client into an `ApiError` (and the 401/409/403 notifications), the one place for it.
struct ProblemMiddleware: ClientMiddleware {
    func intercept(
        _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let (response, responseBody) = try await next(request, body, baseURL)
        Api.saveSession()
        guard response.status.code >= 400 else { return (response, responseBody) }
        var data = Data()
        if let responseBody { data = try await Data(collecting: responseBody, upTo: 1 << 20) }
        throw Api.problem(status: response.status.code, data, write: request.method != .get)
    }
}

/// The one API client. The session cookie survives restarts through `SessionStore`.
enum Api {
    static let prodKey = "getu.prodServer"
    private static func info(_ key: String) -> String { Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }
    /// The test app (Staging) carries PROD_API_URL and can switch to the production server; Debug cannot.
    static var canSwitchServer: Bool { !info("PROD_API_URL").isEmpty }
    static func isProd(prod: String, useProd: Bool) -> Bool { !prod.isEmpty && useProd }
    static func pick(api: String, prod: String, useProd: Bool) -> URL { URL(string: isProd(prod: prod, useProd: useProd) ? prod : api)! }
    /// The test app is switched to production. That server's Apple push topic is the release app's bundle id, so it can never push to the test app.
    static var onProd: Bool { isProd(prod: info("PROD_API_URL"), useProd: UserDefaults.standard.bool(forKey: prodKey)) }
    /// The feedback public key of the server in use; "" sends feedback unsealed.
    static var feedbackPk: String { info(onProd ? "PROD_FEEDBACK_PK" : "FEEDBACK_PK") }
    static var baseURL: URL { pick(api: info("API_URL"), prod: info("PROD_API_URL"), useProd: UserDefaults.standard.bool(forKey: prodKey)) }
    static let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
    static let clientHeader = "ios/" + appVersion
    /// A `var` so tests can put a stubbed `URLSession` in its place.
    nonisolated(unsafe) static var session: URLSession = {
        let c = URLSessionConfiguration.ephemeral // Its own cookie storage, in memory only.
        SessionStore.load(into: c.httpCookieStorage!)
        c.httpCookieAcceptPolicy = .always
        c.urlCache = nil // Names and attendance must not stay on disk after logout.
        return URLSession(configuration: c)
    }()
    static var client: Client { Client(
        serverURL: baseURL.appendingPathComponent("api/v2"),
        configuration: .init(dateTranscoder: ApiDateTranscoder()),
        transport: URLSessionTransport(configuration: .init(session: session)),
        middlewares: [ClientHeaderMiddleware(), ProblemMiddleware()]
    ) }

    /// Runs a generated-client call; whatever fails comes out as an `ApiError`.
    nonisolated(nonsending) static func call<T>(_ block: () async throws -> T) async throws -> T {
        do { return try await block() } catch { throw apiError(error) }
    }

    static func apiError(_ e: Error) -> ApiError {
        var e: Error = e
        while let c = e as? ClientError { e = c.underlyingError }
        return e as? ApiError ?? ApiError(status: 0, code: "network")
    }

    static func problem(status: Int, _ data: Data, write: Bool = false) -> ApiError {
        let p = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let code = p?["code"] as? String ?? "unknown"
        if status == 401 && code == "unauthenticated" { NotificationCenter.default.post(name: .apiUnauthorized, object: nil) }
        // A suspended club is handled like a lost club: back to the selection, which shows it as «Gesperrt».
        if status == 409 && (code == "club_required" || code == "club_suspended") { NotificationCenter.default.post(name: .apiClubRequired, object: nil) }
        if status == 409 && code == "acting_ended" { NotificationCenter.default.post(name: .apiActingEnded, object: write) }
        if status == 426 && code == "client_outdated" { NotificationCenter.default.post(name: .apiOutdated, object: nil) }
        if status == 409 && code == "key_epoch_stale" { NotificationCenter.default.post(name: .apiKeyEpochStale, object: nil) }
        if status == 403 && code == "feature_off" { NotificationCenter.default.post(name: .apiFeatureOff, object: nil) }
        if status == 403 && code == "privacy_acceptance_required" { NotificationCenter.default.post(name: .apiPrivacyRequired, object: nil) }
        let clubs = (p?["clubs"] as? [[String: Any]] ?? []).compactMap { c in (c["id"] as? String).map { ProblemClub(id: $0, name: c["name"] as? String ?? "") } }
        let stored = p?["current"].map { c in
            StoredGrade(row: (c as? [String: Any]).flatMap { o in (o["id"] as? String).flatMap { id in (o["valueCt"] as? String).map { StoredGrade.Row(id: id, valueCt: $0) } } })
        }
        return ApiError(status: status, code: code, retryAfter: p?["retryAfter"] as? Int, clubs: clubs, stored: stored)
    }

    static func me() async throws -> Components.Schemas.Me { try await call { try await client.getMe().ok.body.json } }
    /// The key login of ADR 0020 decision 2: `authKey` replaces the password.
    static func loginKeyed(_ login: String, _ authKey: [UInt8]) async throws -> Components.Schemas.Me {
        let body = try JSONSerialization.data(withJSONObject: ["login": login, "authKey": authKey.b64u])
        return try JSONDecoder.api.decode(Components.Schemas.Me.self, from: try await sendRaw("POST", "auth/session", body: body, type: "application/json").0)
    }
    static func chooseClub(_ id: String) async throws -> Components.Schemas.Me {
        try await call { try await client.chooseClub(body: .json(.init(clubId: id))).ok.body.json }
    }

    /// A request with any body type (and query), for what the generated client cannot carry: the club logo (`ClubMark`). The answer's bytes and content type.
    static func sendRaw(_ method: String, _ path: String, query: [String: String] = [:], body: Data? = nil, type: String? = nil) async throws -> (Data, String) {
        var c = URLComponents(url: baseURL.appendingPathComponent("api/v2/" + path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var r = URLRequest(url: c.url!)
        r.httpMethod = method
        r.setValue(clientHeader, forHTTPHeaderField: "X-Client")
        if let body { r.setValue(type, forHTTPHeaderField: "Content-Type"); r.httpBody = body }
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await session.data(for: r) } catch { throw ApiError(status: 0, code: "network") }
        saveSession()
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status >= 400 || status == 0 { throw problem(status: status, data, write: method != "GET") }
        return (data, (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? "")
    }

    static var cookies: HTTPCookieStorage { session.configuration.httpCookieStorage! }
    static func saveSession() { SessionStore.save(cookies) }

    /// Drops the session cookie of the server in use (logout); the other server's stays.
    static func forgetSession() {
        // The shared storage holds it only where the move to the Keychain failed.
        for jar in [cookies, .shared] { for c in jar.cookies(for: baseURL) ?? [] { jar.deleteCookie(c) } }
        SessionStore.clear()
        saveSession()
    }
}


private extension Int { func floorDiv(_ d: Int) -> Int { (self - (((self % d) + d) % d)) / d } }
