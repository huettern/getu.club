/// Client-made row ids, kept until the request succeeds: sent again after a lost answer it creates nothing twice (`once` in apps/web/src/api.ts).
/// `key` names the request, so another list or other elements get other ids.
@MainActor enum Unsent {
    private static var ids: [String: [String]] = [:]

    static func once<T>(_ key: String, _ n: Int, _ send: @MainActor ([String]) async throws -> T) async throws -> T {
        let made = ids[key] ?? (0..<n).map { _ in newId() }
        ids[key] = made
        do {
            let r = try await send(made)
            ids[key] = nil
            return r
        } catch {
            if Api.apiError(error).code == "id_taken" { ids[key] = nil }
            throw error
        }
    }
}
