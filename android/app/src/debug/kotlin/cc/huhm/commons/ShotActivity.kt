package cc.huhm.commons

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

/** Debug-only gallery so the chat and community screens can be captured without a signed-in session. */
class ShotActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val photo = warmPhoto(this)
        val screen = intent?.getStringExtra("screen") ?: "chat"
        setContent {
            CommonsTheme {
                if (screen == "community") CommunityShot() else ChatShot(Uri.fromFile(photo).toString())
            }
        }
    }
}

private fun warmPhoto(activity: ComponentActivity): File {
    val file = File(activity.cacheDir, "shot-photo.jpg")
    val bmp = Bitmap.createBitmap(960, 640, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)
    val paint = Paint()
    paint.shader = LinearGradient(0f, 0f, 0f, 640f, 0xFFE7D7C3.toInt(), 0xFF8C6A4A.toInt(), Shader.TileMode.CLAMP)
    canvas.drawRect(0f, 0f, 960f, 640f, paint)
    paint.shader = null
    paint.color = 0xFFF4EFE6.toInt()
    canvas.drawCircle(700f, 150f, 70f, paint)
    paint.color = 0xFF5C6B52.toInt()
    canvas.drawOval(80f, 380f, 880f, 700f, paint)
    FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) }
    return file
}

private fun message(id: String, kind: String, sticker: String? = null, media: String? = null, wave: Boolean = false): JSONObject {
    val msg = JSONObject().put("id", id).put("kind", kind).put("state", "ok").put("body", "").put("senderId", if (id == "voice") "me" else "them")
    val meta = JSONObject()
    if (sticker != null) meta.put("stickerId", sticker)
    if (wave) meta.put("waveform", JSONArray(listOf(0.2, 0.45, 0.8, 0.55, 0.9, 0.4, 0.7, 0.35, 0.6, 0.85, 0.5, 0.3, 0.75, 0.42, 0.66, 0.28, 0.58, 0.9, 0.48, 0.33, 0.7, 0.4, 0.62, 0.25, 0.5, 0.78, 0.36, 0.44)))
    msg.put("meta", meta)
    if (media != null) msg.put("attachments", JSONArray().put(JSONObject().put("mediaId", media)))
    return msg
}

@Composable
private fun ChatShot(photo: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val messages = listOf(
        message("photo", "image", media = "photo"),
        message("voice", "voice", media = "voice", wave = true),
        message("wave", "sticker", sticker = "wave"),
        message("sun", "sticker", sticker = "sun"),
    )
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Glyph(R.drawable.ic_chevron_left, context.tr("common.back")) {}
            Box(Modifier.size(36.dp).clip(CircleShape).background(avatarTone("市")), contentAlignment = Alignment.Center) {
                Text("市", color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            }
            Column(Modifier.weight(1f)) {
                Text("週末市集", fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                Text(context.tr("communities.rooms"), color = LocalPalette.current.mute, fontSize = 12.sp)
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(commonsInk().copy(alpha = 0.08f)))
        Column(Modifier.weight(1f).padding(horizontal = 14.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            messages.forEach { msg ->
                val mine = msg.optString("id") == "voice"
                val sticker = msg.optJSONObject("meta")?.optString("stickerId").orEmpty().isNotBlank()
                val shape = if (mine) RoundedCornerShape(20.dp, 20.dp, 6.dp, 20.dp) else RoundedCornerShape(20.dp, 20.dp, 20.dp, 6.dp)
                Column(Modifier.fillMaxWidth(), horizontalAlignment = if (mine) Alignment.End else Alignment.Start) {
                    MessageBubble(
                        msg,
                        mine,
                        1.5f,
                        stickerSrc = { id ->
                            val file = when (id) {
                                "sun" -> "pebbles-sun.svg"
                                "tea" -> "ink-tea.svg"
                                else -> "pebbles-wave.svg"
                            }
                            "file:///android_asset/$file"
                        },
                        mediaUrl = { if (it == "photo") photo else null },
                        onOpen = {},
                        onSpeed = {},
                        modifier = Modifier.fillMaxWidth(0.78f).background(if (sticker) commonsSurface() else if (mine) commonsInk() else commonsSurface(), shape).padding(horizontal = 14.dp, vertical = 10.dp),
                    )
                }
            }
        }
        Row(Modifier.padding(12.dp).clip(RoundedCornerShape(28.dp)).background(commonsSurface()).padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
            Glyph(R.drawable.ic_plus, context.tr("chat.attach")) {}
            Text(context.tr("chat.holdToRecord"), modifier = Modifier.weight(1f).padding(horizontal = 8.dp), color = LocalPalette.current.mute, fontFamily = commonsSans())
            Box(Modifier.size(40.dp).clip(CircleShape), contentAlignment = Alignment.Center) {
                Glyph(R.drawable.ic_mic, context.tr("chat.holdToRecord")) {}
            }
        }
    }
}

@Composable
private fun CommunityShot() {
    val context = androidx.compose.ui.platform.LocalContext.current
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Glyph(R.drawable.ic_chevron_left, context.tr("common.back")) {}
        Text("週末市集", fontSize = 28.sp, fontFamily = commonsSans())
        Text("每週六，把想一起做的事約在這裡。", fontFamily = commonsSans(), color = LocalPalette.current.mute)
        Text(context.tr("communities.rules"), fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 18.sp, modifier = Modifier.padding(top = 10.dp))
        Text("互相尊重。不轉發私人對話。活動前一天可以改 RSVP。", fontFamily = commonsSans(), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(14.dp))
        Text(context.tr("communities.announcements"), fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 18.sp, modifier = Modifier.padding(top = 10.dp))
        Text("這週改在河岸集合，十點開始。", fontFamily = commonsSans(), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(18.dp)).padding(12.dp))
        Text(context.tr("communities.members"), fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 18.sp, modifier = Modifier.padding(top = 10.dp))
        Text("林可 · " + context.tr("communities.owner"), fontFamily = commonsSans())
        Text("阿澤 · " + context.tr("communities.mod"), fontFamily = commonsSans())
        Column {
            Text("小滿 · " + context.tr("communities.member"), fontFamily = commonsSans())
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.padding(top = 4.dp)) {
                Text(context.tr("communities.muteUser"), fontFamily = commonsSans())
                Text(context.tr("communities.kick"), fontFamily = commonsSans())
                Text(context.tr("communities.ban"), fontFamily = commonsSans())
            }
        }
        Text(context.tr("admin.reports"), fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 18.sp, modifier = Modifier.padding(top = 10.dp))
        Column(Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(18.dp)).padding(12.dp)) {
            Text("這則訊息需要看一下。", fontFamily = commonsSans())
            Text(context.tr("admin.restore"), fontFamily = commonsSans(), modifier = Modifier.padding(top = 6.dp))
        }
    }
}
