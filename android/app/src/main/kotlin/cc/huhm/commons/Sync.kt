package cc.huhm.commons

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import org.json.JSONObject
import java.util.concurrent.TimeUnit

private const val CHANNEL = "commons"

fun scheduleChatSync(context: Context) {
    val periodic = PeriodicWorkRequestBuilder<ChatSyncWorker>(15, TimeUnit.MINUTES)
        .setConstraints(androidx.work.Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .build()
    WorkManager.getInstance(context).enqueueUniquePeriodicWork("commons-chat-sync", ExistingPeriodicWorkPolicy.UPDATE, periodic)
}

fun scheduleEventReminder(context: Context, eventId: String, title: String, startsAt: Long) {
    val lead = startsAt - 60 * 60 * 1000
    val delay = (lead - System.currentTimeMillis()).coerceAtLeast(0L)
    val request = OneTimeWorkRequestBuilder<EventReminderWorker>()
        .setInitialDelay(delay, TimeUnit.MILLISECONDS)
        .setInputData(workDataOf("title" to title, "eventId" to eventId))
        .build()
    WorkManager.getInstance(context).enqueueUniqueWork("event-$eventId", ExistingWorkPolicy.REPLACE, request)
}

class ChatSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val plain = applicationContext.getSharedPreferences("commons", Context.MODE_PRIVATE)
        if (plain.getBoolean("fcm_configured", false)) return Result.success()
        if (!plain.getBoolean("notif_push", true)) return Result.success()
        val api = Api(applicationContext)
        if (api.token.isNullOrBlank()) return Result.success()
        val chats = runCatching { api.get("/api/v1/chats").arr("chats") }.getOrElse { return Result.retry() }
        val seen = plain.getStringSet("seen_seqs", emptySet())!!.toMutableSet()
        var posted = false
        for (chat in chats) {
            if (!chat.optBoolean("notify", true)) continue
            val unread = chat.optInt("unread")
            val seq = chat.optJSONObject("lastMessage")?.optLong("seq") ?: continue
            val key = chat.optString("id") + ":" + seq
            if (unread <= 0 || seen.contains(key)) continue
            val preview = if (plain.getBoolean("notif_preview", true)) {
                chat.optJSONObject("lastMessage")?.optString("body").orEmpty().ifBlank { chat.optString("title") }
            } else chat.optString("title")
            notify(applicationContext, chat.optString("title"), preview, key.hashCode())
            seen.add(key)
            posted = true
        }
        if (posted || seen.size > 200) {
            plain.edit().putStringSet("seen_seqs", seen.take(200).toSet()).apply()
        }
        return Result.success()
    }
}

class EventReminderWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result {
        val title = inputData.getString("title").orEmpty().ifBlank { applicationContext.tr("communities.events") }
        notify(applicationContext, title, applicationContext.tr("communities.reminder"), inputData.getString("eventId").orEmpty().hashCode())
        return Result.success()
    }
}

private fun notify(context: Context, title: String, body: String, id: Int) {
    val manager = context.getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26 && manager.getNotificationChannel(CHANNEL) == null) {
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Commons", NotificationManager.IMPORTANCE_DEFAULT))
    }
    val note = NotificationCompat.Builder(context, CHANNEL)
        .setSmallIcon(R.drawable.ic_launcher_foreground)
        .setContentTitle(title)
        .setContentText(body)
        .setAutoCancel(true)
        .build()
    manager.notify(id, note)
}

fun JSONObject.mediaIds(): List<String> {
    val array = optJSONArray("attachments") ?: return emptyList()
    return List(array.length()) { array.getJSONObject(it).optString("mediaId") }.filter { it.isNotBlank() }
}
