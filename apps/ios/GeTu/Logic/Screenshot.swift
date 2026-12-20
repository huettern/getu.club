import Foundation

// Port of apps/android/app/src/main/java/ch/getu/app/logic/Screenshot.kt (the size helper in apps/web/src/screenshot.ts). Same test cases.

let SHOT_MAX_SIDE = 1600
let SHOT_MAX_BYTES = 1024 * 1024

/// Fit the longest side to `max`, never upscale.
func fitSize(_ w: Int, _ h: Int, max m: Int = SHOT_MAX_SIDE) -> (Int, Int) {
    let s = min(1.0, Double(m) / Double(max(w, h)))
    return (max(1, Int((Double(w) * s).rounded(.toNearestOrAwayFromZero))), max(1, Int((Double(h) * s).rounded(.toNearestOrAwayFromZero))))
}
