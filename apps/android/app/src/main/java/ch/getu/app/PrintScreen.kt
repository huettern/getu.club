package ch.getu.app

import android.content.Context
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
import ch.getu.api.models.Me
import ch.getu.app.logic.formatDate
import ch.getu.app.logic.today
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import okio.ByteString.Companion.toByteString
import java.io.IOException
import java.util.UUID

/** The pictograms as `data:` URIs, fetched with the app's client (they need the login); one the server does not give leaves its box empty. */
private suspend fun dataUris(api: Api, ids: List<String>) = withContext(Dispatchers.IO) {
    ids.distinct().mapNotNull { sha ->
        api.http.newCall(Request.Builder().url(api.pictogram(sha)).build()).execute().use { r ->
            if (!r.isSuccessful) null else sha to "data:${r.body.contentType() ?: "image/png"};base64,${r.body.bytes().toByteString().base64()}"
        }
    }.toMap()
}

/** The handout ([handoutHtml]) of the opened list in a WebView without JavaScript, network or cookies, then the Android print dialog: print or save as PDF. */
@Composable
fun PrintScreen(id: String, me: Me, onBack: () -> Unit) {
    val ctx = LocalContext.current
    var name by remember { mutableStateOf("") }
    var ready by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val web = remember {
        CookieManager.getInstance().removeAllCookies(null) // Earlier builds left the session cookie here.
        WebView(ctx).apply {
            settings.javaScriptEnabled = false
            settings.blockNetworkLoads = true
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView, url: String?) { ready = name.isNotEmpty() }
            }
        }
    }
    LaunchedEffect(Unit) {
        val api = GetuApp.api
        try {
            val l = api.call { api.elements.getElementList(UUID.fromString(id)) }.let { GetuApp.keys.shown(it, owners(api, GetuApp.keys)) }
            val pictograms = dataUris(api, l.items.mapNotNull { it.element.pictogram })
            name = l.name
            web.loadDataWithBaseURL(null, handoutHtml(l, me.name, me.club?.name.orEmpty(), formatDate(today()), pictograms), "text/html", "utf-8", null)
        } catch (e: ApiError) { failed = true } catch (e: IOException) { failed = true }
    }
    Column(Modifier.fillMaxSize()) {
        AppBar("Drucken", onBack)
        Box(Modifier.weight(1f)) { AndroidView({ web }, Modifier.fillMaxSize(), onRelease = { it.destroy() }) }
        Column(Modifier.padding(Tok.space4), verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(Tok.space2)) {
            if (failed) ErrorText("Die Seite konnte nicht geladen werden. Versuche es nochmals.")
            GButton(if (ready) "Drucken oder als PDF speichern" else "Lädt …", {
                val pm = ctx.getSystemService(Context.PRINT_SERVICE) as PrintManager
                pm.print(name, web.createPrintDocumentAdapter(name), PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build())
            }, primary = true, enabled = ready)
        }
    }
}
