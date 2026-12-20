package ch.getu.app.logic

/** What a feature needs (same table as the server and `apps/web/src/features.ts`): `attendance` needs `trainingsplan`, `lists` needs `elements`. */
private val NEEDS = mapOf(Feature.attendance to Feature.trainingsplan, Feature.lists to Feature.elements)

/** Is [f] usable for the club: switched on and its prerequisite too (the server keeps both in step; the client does not trust a half state). */
fun isOn(features: Collection<String>, f: String): Boolean = f in features && NEEDS[f]?.let { it in features } != false
