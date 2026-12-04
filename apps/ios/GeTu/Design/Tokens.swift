import SwiftUI
import UIKit

/// Ported from apps/web/src/tokens.css; TokensTests fails when a value drifts. Keys are the CSS names without `--`.
enum Tok {
    static let hex: [String: UInt32] = [
        "surface": 0xf6f4ef, "surface-raised": 0xffffff, "line": 0xd9d5cb, "ink": 0x1c2422, "ink-muted": 0x5b6663,
        "petrol": 0x0f6466, "petrol-soft": 0xd9ecea, "amber": 0xa8500a, "present": 0x2b7348, "absent": 0xb3261e,
        "slate": 0x3d4a5c, "slate-soft": 0xe3e7ec, "plum": 0x7a3b69, "plum-soft": 0xf1e1ec,
        "add-soft": 0xe3f1e7, "absent-soft": 0xfbe9e7, "petrol-light": 0x8fd3cf, "petrol-line": 0x1b7a7c,
        "training-slate": 0x3d4a5c, "training-slate-soft": 0xe3e7ec, "training-plum": 0x7a3b69, "training-plum-soft": 0xf1e1ec,
    ]
    static let lengths: [String: CGFloat] = ["space-1": 4, "space-2": 8, "space-4": 16, "space-6": 24, "radius-sm": 4, "radius-md": 8, "radius-lg": 16]
    /// size / line height / weight, from the text-styles comment.
    static let text: [String: (size: CGFloat, line: CGFloat, weight: Int)] = [
        "display": (32, 36, 700), "title": (22, 28, 600), "heading": (17, 24, 600), "body": (16, 24, 400), "label": (14, 20, 500), "caption": (12, 16, 500),
    ]

    static func color(_ name: String) -> Color { Color(hex: hex[name]!) }
    static let surface = color("surface"), surfaceRaised = color("surface-raised"), line = color("line"), ink = color("ink"), inkMuted = color("ink-muted")
    static let petrol = color("petrol"), petrolSoft = color("petrol-soft"), amber = color("amber"), present = color("present"), absent = color("absent")
    static let space1: CGFloat = 4, space2: CGFloat = 8, space4: CGFloat = 16, space6: CGFloat = 24
    static let radiusSm: CGFloat = 4, radiusMd: CGFloat = 8, radiusLg: CGFloat = 16

    /// Token text style on the system font, scaled with Dynamic Type.
    static func font(_ style: String) -> Font {
        let t = text[style]!
        let w: UIFont.Weight = t.weight >= 700 ? .bold : t.weight >= 600 ? .semibold : t.weight >= 500 ? .medium : .regular
        return Font(UIFontMetrics.default.scaledFont(for: .systemFont(ofSize: t.size, weight: w)))
    }
}

extension Color {
    init(hex: UInt32) { self.init(red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255) }
}

private struct TokText: ViewModifier {
    let weight: Font.Weight
    @ScaledMetric private var size: CGFloat
    init(_ style: String) {
        let t = Tok.text[style]!
        weight = t.weight >= 700 ? .bold : t.weight >= 600 ? .semibold : t.weight >= 500 ? .medium : .regular
        _size = ScaledMetric(wrappedValue: t.size, relativeTo: style == "display" ? .largeTitle : style == "title" ? .title2 : style == "heading" ? .headline : style == "body" ? .body : style == "label" ? .subheadline : .caption)
    }
    func body(content: Content) -> some View { content.font(.system(size: size, weight: weight)) }
}

extension View {
    /// Token text style that follows the Dynamic Type of the environment (also an overridden one, as in snapshots).
    func tok(_ style: String) -> some View { modifier(TokText(style)) }
}
