package ch.getu.app.logic

// Port of the size helper in apps/web/src/screenshot.ts. Same test cases.

const val SHOT_MAX_SIDE = 1600
const val SHOT_MAX_BYTES = 1024 * 1024

/** Fit the longest side to [max], never upscale. */
fun fitSize(w: Int, h: Int, max: Int = SHOT_MAX_SIDE): Pair<Int, Int> {
    val s = minOf(1.0, max.toDouble() / maxOf(w, h))
    return maxOf(1, Math.round(w * s).toInt()) to maxOf(1, Math.round(h * s).toInt())
}
