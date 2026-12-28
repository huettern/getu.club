package ch.getu.app

import ch.getu.api.models.Preferences
import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import ch.getu.api.models.RegisterMyDeviceRequest
import ch.getu.app.logic.onProd
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/** The app path a tapped notification asks for (`anwesend?date=...`); the shell consumes it once someone is logged in. */
object DeepLink {
    val pending = MutableStateFlow<String?>(null)

    /** The club the pending notification is about. */
    var clubId: String? = null

    /** FCM puts the message's data on the launcher intent of a tapped notification; our own foreground notification does the same. */
    fun from(extras: Bundle?) {
        clubId = extras?.getString("clubId")
        if (extras?.getString("kind") == "open_slots") { pending.value = "leitung"; return }
        if (extras?.getString("kind") != "attendance_gap") return
        val date = extras.getString("date")?.takeIf { Regex("\\d{4}-\\d{2}-\\d{2}").matches(it) } ?: return
        pending.value = "anwesend?date=$date"
    }
}

/**
 * Push registration. Everything is a no-op when the build has no google-services.json (the Firebase config file; a release for Play without it, or a fresh checkout):
 * Firebase is then not initialised and the app works as before, only without reminders.
 */
object Push {
    const val CHANNEL = "attendance"
    const val TOKEN = "pushToken"
    const val ASKED = "pushAsked"

    /** A setting that sends this person notifications is on; the attendance reminder only goes to a manager. */
    fun wanted(p: Preferences, manager: Boolean) = p.notifyOpenSlots == true || (manager && p.notifyAttendance)

    fun createChannel(ctx: Context) {
        ctx.getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, "Anwesenheit", NotificationManager.IMPORTANCE_DEFAULT))
    }

    fun available(ctx: Context) = FirebaseApp.getApps(ctx).isNotEmpty()

    /** This device's token, or null without Firebase; a test replaces it. */
    var token: suspend (Context) -> String? = { ctx ->
        if (!available(ctx)) null
        else suspendCancellableCoroutine { c -> FirebaseMessaging.getInstance().token.addOnCompleteListener { c.resume(if (it.isSuccessful) it.result else null) } }
    }

    /** Android 13 and later needs the user's yes; before that, notifications are on. */
    fun granted(ctx: Context) = Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    /** Registers this device's token with the server (idempotent). Quietly does nothing without Firebase or without the permission. */
    suspend fun register(ctx: Context) {
        if (granted(ctx)) send(token(ctx) ?: return)
    }

    suspend fun send(token: String) {
        // The test app's Firebase project cannot reach the production server's pushes, which would then fail there on every retry.
        if (onProd(GetuApp.prodUrl, GetuApp.prodServer)) return
        runCatching { GetuApp.api.call { GetuApp.api.attendance.registerMyDevice(RegisterMyDeviceRequest(token, "android")) } }
            .onSuccess { GetuApp.prefs.edit().putString(TOKEN, token).apply() }
    }

    /** Logout: the server stops sending to this phone. Must run while the session is still valid. */
    suspend fun unregister() {
        val token = GetuApp.prefs.getString(TOKEN, null) ?: return
        runCatching { GetuApp.api.call { GetuApp.api.attendance.removeMyDevice(token) } }
        drop()
    }

    /** The session is over: the token itself goes too, so no club of the account can reach this phone, also when the server could not be told. */
    fun drop() {
        if (!GetuApp.prefs.contains(TOKEN)) return
        GetuApp.prefs.edit().remove(TOKEN).apply()
        runCatching { FirebaseMessaging.getInstance().deleteToken() }
    }
}

class GetuMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        // Only for someone logged in before; the next login registers the token anyway.
        if (GetuApp.prefs.contains("pushToken")) CoroutineScope(SupervisorJob() + Dispatchers.IO).launch { Push.send(token) }
    }

    /** In the foreground FCM hands the notification message to the app instead of showing it. */
    override fun onMessageReceived(message: RemoteMessage) {
        val n = message.notification ?: return
        val tap = Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        message.data.forEach { (k, v) -> tap.putExtra(k, v) }
        val open = PendingIntent.getActivity(this, 0, tap, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val shown = NotificationCompat.Builder(this, Push.CHANNEL).setSmallIcon(R.drawable.ic_notification).setContentTitle(n.title).setContentText(n.body).setContentIntent(open).setAutoCancel(true).build()
        if (Push.granted(this)) getSystemService(NotificationManager::class.java).notify(1, shown)
    }
}
