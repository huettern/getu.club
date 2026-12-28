package ch.getu.app.logic

/** The server the app talks to; same rule as `apps/ios/GeTu/Api/ApiClient.swift`. */
fun pickServer(api: String, prod: String, useProd: Boolean) = if (onProd(prod, useProd)) prod else api

/** True only in a build that has a production URL and is switched to it. */
fun onProd(prod: String, useProd: Boolean) = useProd && prod.isNotEmpty()

/** Not [pickServer]: an empty production key must never fall back to the test server's key. */
fun pickFeedbackKey(key: String, prodKey: String, prodUrl: String, useProd: Boolean) = if (onProd(prodUrl, useProd)) prodKey else key
