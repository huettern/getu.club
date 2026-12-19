import SwiftUI
import UIKit

/// Pictograms of the catalogue (PNG, the thumbnail WebP) through the cookie session, kept in memory; the answer is content-addressed and immutable.
@MainActor
final class PictogramCache {
    static let shared = PictogramCache()
    private let cache = NSCache<NSString, UIImage>()

    func seed(_ sha: String, thumb: Bool, _ image: UIImage) { cache.setObject(image, forKey: key(sha, thumb)) }
    func cached(_ sha: String, thumb: Bool) -> UIImage? { cache.object(forKey: key(sha, thumb)) }
    private func key(_ sha: String, _ thumb: Bool) -> NSString { (sha + (thumb ? "-t" : "")) as NSString }

    func image(_ sha: String, thumb: Bool) async -> UIImage? {
        if let i = cached(sha, thumb: thumb) { return i }
        var c = URLComponents(url: Api.baseURL.appendingPathComponent("api/v2/packets/getu/elements/pictograms/\(sha)"), resolvingAgainstBaseURL: false)!
        if thumb { c.queryItems = [URLQueryItem(name: "size", value: "thumb")] }
        guard let (data, r) = try? await Api.session.data(from: c.url!), (r as? HTTPURLResponse)?.statusCode == 200, let i = UIImage(data: data) else { return nil }
        cache.setObject(i, forKey: key(sha, thumb))
        return i
    }
}

/// The drawing of an element; an empty box where there is none or while it loads.
struct PictogramView: View {
    let sha: String?
    var thumb = true
    @State private var image: UIImage?

    var body: some View {
        Group {
            if let image { Image(uiImage: image).resizable().scaledToFit() } else { Color.clear }
        }
        .background(Tok.surfaceRaised)
        .task(id: sha) {
            guard let sha else { image = nil; return }
            image = PictogramCache.shared.cached(sha, thumb: thumb)
            if image == nil { image = await PictogramCache.shared.image(sha, thumb: thumb) }
        }
        .accessibilityHidden(thumb)
    }
}
