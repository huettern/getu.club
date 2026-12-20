package ch.getu.app

import android.content.Context
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.CookieManager
import android.webkit.WebView
import android.webkit.WebViewClient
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
import kotlinx.coroutines.delay
import okhttp3.HttpUrl.Companion.toHttpUrl

/** The print page `apps/web/src/ElementPrint.tsx` in a WebView (same layout, no second renderer), then the Android print dialog: print or save as PDF. */
@Composable
fun PrintScreen(id: String, name: String, onBack: () -> Unit) {
    val ctx = LocalContext.current
    var ready by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val web = remember {
        // The page needs the login: hand the app's session cookie to the WebView.
        val base = BuildConfig.API_URL
        CookieManager.getInstance().apply {
            GetuApp.api.http.cookieJar.loadForRequest(base.toHttpUrl()).forEach { setCookie(base, it.toString()) }
            flush()
        }
        WebView(ctx).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            webViewClient = object : WebViewClient() {
                override fun onReceivedError(view: WebView, request: android.webkit.WebResourceRequest, error: android.webkit.WebResourceError) { if (request.isForMainFrame) failed = true }
            }
            loadUrl("$base/elemente/uebungen/$id/drucken")
        }
    }
    // The page loads the list over the API after it has started: wait for the rows, hide the page's own bar.
    LaunchedEffect(Unit) {
        repeat(40) {
            web.evaluateJavascript("(function(){var r=document.querySelector('.ph-rows');var b=document.querySelector('.ph-bar');if(b)b.style.display='none';return !!r})()") { if (it == "true") ready = true }
            if (ready || failed) return@LaunchedEffect
            delay(500)
        }
        failed = true
    }
    Column(Modifier.fillMaxSize()) {
        AppBar("Drucken", onBack)
        Box(Modifier.weight(1f)) { AndroidView({ web }, Modifier.fillMaxSize()) }
        Column(Modifier.padding(Tok.space4), verticalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(Tok.space2)) {
            if (failed) ErrorText("Die Seite konnte nicht geladen werden. Versuche es nochmals.")
            GButton(if (ready) "Drucken oder als PDF speichern" else "Lädt …", {
                val pm = ctx.getSystemService(Context.PRINT_SERVICE) as PrintManager
                pm.print(name, web.createPrintDocumentAdapter(name), PrintAttributes.Builder().setMediaSize(PrintAttributes.MediaSize.ISO_A4).build())
            }, primary = true, enabled = ready)
        }
    }
}
