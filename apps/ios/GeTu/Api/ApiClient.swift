import Foundation
import HTTPTypes
import OpenAPIRuntime
import OpenAPIURLSession

/// An API answer that is not a success, or `network` (status 0) when there was no usable answer; `code` is the contract's Problem code.
struct ApiError: Error, Equatable, Sendable {
    var status: Int
    var code: String
    var retryAfter: Int? = nil
}

extension Notification.Name {
    /// 401 `unauthenticated` from any call: the app goes back to login.
    static let apiUnauthorized = Notification.Name("getu.unauthorized")
    /// 409 `club_required` or `club_suspended`: the session lost its club.
    static let apiClubRequired = Notification.Name("getu.clubRequired")
    /// 403 `feature_off`: a stale screen of a feature the club switched off.
    static let apiFeatureOff = Notification.Name("getu.featureOff")
}

/// The API's timestamps come from JS `toISOString()` (with milliseconds), but some date-times arrive without a fraction; reads both, writes milliseconds.
struct ApiDateTranscoder: DateTranscoder {
    func encode(_ date: Date) throws -> String { date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true)) }
    func decode(_ s: String) throws -> Date {
        if let d = try? Date(s, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true)) { return d }
        return try Date(s, strategy: .iso8601)
    }
}

extension JSONDecoder {
    /// For the hand-written reads of `getJSON`/`putJSON`/`postJSON`: the same date rule as the generated client.
    static var api: JSONDecoder {
        let d = JSONDecoder()
        d.dateDecodingStrategy = .custom { try ApiDateTranscoder().decode($0.singleValueContainer().decode(String.self)) }
        return d
    }
}

typealias LoginPage = Operations.getLoginPage.Output.Ok.Body.jsonPayload

/// Turns every non-2xx answer of the generated client into an `ApiError` (and the 401/409/403 notifications), the one place for it.
struct ProblemMiddleware: ClientMiddleware {
    func intercept(
        _ request: HTTPRequest, body: HTTPBody?, baseURL: URL, operationID: String,
        next: @Sendable (HTTPRequest, HTTPBody?, URL) async throws -> (HTTPResponse, HTTPBody?)
    ) async throws -> (HTTPResponse, HTTPBody?) {
        let (response, responseBody) = try await next(request, body, baseURL)
        guard response.status.code >= 400 else { return (response, responseBody) }
        var data = Data()
        if let responseBody { data = try await Data(collecting: responseBody, upTo: 1 << 20) }
        throw Api.problem(status: response.status.code, data)
    }
}

/// The one API client. The session cookie lives in `HTTPCookieStorage.shared`, so it survives restarts without code here.
enum Api {
    static let prodKey = "getu.prodServer"
    private static func info(_ key: String) -> String { Bundle.main.object(forInfoDictionaryKey: key) as? String ?? "" }
    /// The test app (Staging) carries PROD_API_URL and can switch to the production server; Debug cannot.
    static var canSwitchServer: Bool { !info("PROD_API_URL").isEmpty }
    static func pick(api: String, prod: String, useProd: Bool) -> URL { URL(string: !prod.isEmpty && useProd ? prod : api)! }
    static var baseURL: URL { pick(api: info("API_URL"), prod: info("PROD_API_URL"), useProd: UserDefaults.standard.bool(forKey: prodKey)) }
    static let session: URLSession = {
        let c = URLSessionConfiguration.default
        c.httpCookieStorage = .shared
        c.httpCookieAcceptPolicy = .always
        return URLSession(configuration: c)
    }()
    static var client: Client { Client(
        serverURL: baseURL.appendingPathComponent("api/v1"),
        configuration: .init(dateTranscoder: ApiDateTranscoder()),
        transport: URLSessionTransport(configuration: .init(session: session)),
        middlewares: [ProblemMiddleware()]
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

    static func problem(status: Int, _ data: Data) -> ApiError {
        let p = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let code = p?["code"] as? String ?? "unknown"
        if status == 401 && code == "unauthenticated" { NotificationCenter.default.post(name: .apiUnauthorized, object: nil) }
        // A suspended club is handled like a lost club: back to the selection, which shows it as «Gesperrt».
        if status == 409 && (code == "club_required" || code == "club_suspended") { NotificationCenter.default.post(name: .apiClubRequired, object: nil) }
        if status == 403 && code == "feature_off" { NotificationCenter.default.post(name: .apiFeatureOff, object: nil) }
        return ApiError(status: status, code: code, retryAfter: p?["retryAfter"] as? Int)
    }

    static func me() async throws -> Components.Schemas.Me { try await call { try await client.getMe().ok.body.json } }
    static func login(_ login: String, _ password: String) async throws -> Components.Schemas.Me {
        try await call { try await client.login(body: .json(.init(login: login, password: password))).ok.body.json }
    }
    static func chooseClub(_ id: String) async throws -> Components.Schemas.Me {
        try await call { try await client.chooseClub(body: .json(.init(clubId: id))).ok.body.json }
    }

    /// PUT `{key: value}` with an explicit JSON null for a nil `value`.
    /// shortcut: the generated client leaves a nil optional out of the body, but `until` and `personId` are required and null clears them (same gap as Android's raw call); upgrade when the generator keeps explicit nulls.
    static func putNullable(_ path: String, _ key: String, _ value: String?) async throws {
        _ = try await putJSON(path, JSONSerialization.data(withJSONObject: [key: value.map { $0 as Any } ?? NSNull()]))
    }

    /// PUT a JSON body built by hand; the answer's bytes. Same gap as `putNullable`: the attendance save needs `durationMin: null`, which the generated client would leave out.
    static func putJSON(_ path: String, _ body: Data) async throws -> Data { try await sendJSON("PUT", path, body) }

    /// POST a JSON body built by hand; the answer's bytes. Same gap: a new element list needs `apparatus`, `category` and `note` as explicit nulls.
    static func postJSON(_ path: String, _ body: Data) async throws -> Data { try await sendJSON("POST", path, body) }

    /// PATCH a JSON body built by hand; the answer's bytes. Same gap: a calendar entry needs `trainingId`/`hallId` and a gymnast `groupId` as explicit nulls (Android deletes and recreates the entry; here the PATCH just states the null).
    static func patchJSON(_ path: String, _ body: Data) async throws -> Data { try await sendJSON("PATCH", path, body) }

    /// GET answered as bytes, for what the generated models cannot decode.
    static func getJSON(_ path: String) async throws -> Data { try await sendJSON("GET", path, nil) }

    private static func sendJSON(_ method: String, _ path: String, _ body: Data?) async throws -> Data {
        try await sendRaw(method, path, body: body, type: body == nil ? nil : "application/json").0
    }

    /// A request with any body type (and query), for what the generated client cannot carry: the club logo, the catalogue file, CSV downloads. The answer's bytes and content type.
    static func sendRaw(_ method: String, _ path: String, query: [String: String] = [:], body: Data? = nil, type: String? = nil) async throws -> (Data, String) {
        var c = URLComponents(url: baseURL.appendingPathComponent("api/v1/" + path), resolvingAgainstBaseURL: false)!
        if !query.isEmpty { c.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var r = URLRequest(url: c.url!)
        r.httpMethod = method
        if let body { r.setValue(type, forHTTPHeaderField: "Content-Type"); r.httpBody = body }
        let (data, response): (Data, URLResponse)
        do { (data, response) = try await session.data(for: r) } catch { throw ApiError(status: 0, code: "network") }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        if status >= 400 || status == 0 { throw problem(status: status, data) }
        return (data, (response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? "")
    }

    /// Drops the session cookie (logout).
    static func forgetSession() {
        for c in HTTPCookieStorage.shared.cookies(for: baseURL) ?? [] { HTTPCookieStorage.shared.deleteCookie(c) }
    }
}
