package cc.huhm.commons

import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color as AndroidColor
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.Locale

/** Debug-only gallery so chat, community, settings, and profile can be captured without a session. */
class ShotActivity : ComponentActivity() {
    override fun attachBaseContext(newBase: Context) {
        val config = Configuration(newBase.resources.configuration)
        config.setLocale(Locale.TAIWAN)
        super.attachBaseContext(newBase.createConfigurationContext(config))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val bars = SystemBarStyle.light(AndroidColor.TRANSPARENT, AndroidColor.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = bars, navigationBarStyle = bars)
        val photo = warmPhoto(this)
        val screen = intent?.getStringExtra("screen") ?: "chat"
        setContent {
            CommonsTheme {
                when (screen) {
                    "community" -> CommunityShot()
                    "settings" -> SettingsShot()
                    "profile" -> ProfileShot()
                    else -> ChatShot(Uri.fromFile(photo).toString())
                }
            }
        }
    }
}

private fun warmPhoto(activity: ComponentActivity): File {
    val file = File(activity.cacheDir, "shot-photo.jpg")
    val bmp = Bitmap.createBitmap(960, 640, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)
    val paint = Paint()
    paint.shader = LinearGradient(0f, 0f, 0f, 640f, 0xFF8ECAE6.toInt(), 0xFFD8E4EE.toInt(), Shader.TileMode.CLAMP)
    canvas.drawRect(0f, 0f, 960f, 640f, paint)
    paint.shader = null
    paint.color = 0xFFF6D56B.toInt()
    canvas.drawCircle(720f, 140f, 64f, paint)
    paint.color = 0xFF4F7D55.toInt()
    canvas.drawOval(0f, 360f, 960f, 760f, paint)
    paint.color = 0xFF2F4A38.toInt()
    canvas.drawOval(-40f, 460f, 520f, 820f, paint)
    FileOutputStream(file).use { bmp.compress(Bitmap.CompressFormat.JPEG, 90, it) }
    return file
}

private fun message(id: String, kind: String, sender: String, sticker: String? = null, media: String? = null, wave: Boolean = false): JSONObject {
    val msg = JSONObject().put("id", id).put("kind", kind).put("state", "ok").put("body", "").put("senderId", sender).put("createdAt", 1_700_000_000_000L)
    if (sender != "me") msg.put("sender", JSONObject().put("displayName", "林可"))
    val meta = JSONObject()
    if (sticker != null) meta.put("stickerId", sticker)
    if (wave) {
        meta.put("durationMs", 12_000)
        meta.put("waveform", JSONArray(listOf(0.2, 0.45, 0.8, 0.55, 0.9, 0.4, 0.7, 0.35, 0.6, 0.85, 0.5, 0.3, 0.75, 0.42, 0.66, 0.28, 0.58, 0.9, 0.48, 0.33, 0.7, 0.4, 0.62, 0.25, 0.5, 0.78, 0.36, 0.44)))
    }
    msg.put("meta", meta)
    if (media != null) msg.put("attachments", JSONArray().put(JSONObject().put("mediaId", media)))
    return msg
}

@Composable
private fun ChatShot(photo: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val messages = listOf(
        message("photo", "image", "lin", media = "photo"),
        message("voice", "voice", "me", media = "voice", wave = true),
        message("wave", "sticker", "lin", sticker = "wave"),
        message("sun", "sticker", "lin", sticker = "sun"),
    )
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Glyph(R.drawable.ic_chevron_left, context.tr("common.back")) {}
            Box(Modifier.size(36.dp).clip(CircleShape).background(avatarTone("市")), contentAlignment = Alignment.Center) {
                Text("市", color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
            }
            Column(Modifier.weight(1f)) {
                Text("週末市集", fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 16.sp)
                Text(context.tr("chat.memberCount", 18), color = LocalPalette.current.mute, fontSize = 12.sp)
            }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(commonsInk().copy(alpha = 0.08f)))
        Column(Modifier.weight(1f).padding(vertical = 8.dp)) {
            messages.forEachIndexed { index, msg ->
                val prev = messages.getOrNull(index - 1)
                val next = messages.getOrNull(index + 1)
                ChatEntry(
                    msg,
                    mine = msg.optString("senderId") == "me",
                    start = prev == null || prev.optString("senderId") != msg.optString("senderId"),
                    end = next == null || next.optString("senderId") != msg.optString("senderId"),
                    speed = 1f,
                    stickerSrc = { id ->
                        val file = when (id) {
                            "sun" -> "pebbles-sun.svg"
                            else -> "pebbles-wave.svg"
                        }
                        "file:///android_asset/$file"
                    },
                    mediaUrl = { if (it == "photo") photo else null },
                    onOpen = {},
                    onSpeed = {},
                    onLongClick = {},
                )
            }
        }
        val shape = RoundedCornerShape(28.dp)
        Row(
            Modifier.padding(horizontal = 12.dp).navigationBarsPadding().padding(bottom = 10.dp).clip(shape).background(commonsGlassFill()).border(1.dp, commonsGlassEdge(), shape).padding(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Glyph(R.drawable.ic_plus, context.tr("chat.attach")) {}
            Text(context.tr("chat.placeholder"), modifier = Modifier.weight(1f).padding(horizontal = 8.dp, vertical = 10.dp), color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 16.sp)
            Box(Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                Icon(painterResource(R.drawable.ic_mic), contentDescription = context.tr("chat.holdToRecord"), tint = commonsInk(), modifier = Modifier.size(20.dp))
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
        Section(context.tr("communities.rules"))
        Text("互相尊重。不轉發私人對話。活動前一天可以改 RSVP。", fontFamily = commonsSans(), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(14.dp))
        Section(context.tr("communities.announcements"))
        Text("這週改在河岸集合，十點開始。", fontFamily = commonsSans(), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(18.dp)).padding(12.dp))
        Section(context.tr("communities.members"))
        Text("林可 · " + context.tr("communities.owner"), fontFamily = commonsSans())
        Text("阿澤 · " + context.tr("communities.mod"), fontFamily = commonsSans())
        Text("小滿 · " + context.tr("communities.member"), fontFamily = commonsSans())
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(context.tr("communities.muteUser"), fontFamily = commonsSans())
            Text(context.tr("communities.kick"), fontFamily = commonsSans())
            Text(context.tr("communities.ban"), fontFamily = commonsSans())
        }
        Section(context.tr("admin.reports"))
        Column(Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(18.dp)).padding(12.dp)) {
            Text("這則訊息需要看一下。", fontFamily = commonsSans())
            Text(context.tr("admin.restore"), fontFamily = commonsSans(), modifier = Modifier.padding(top = 6.dp))
        }
    }
}

@Composable
private fun ProfileShot() {
    val context = androidx.compose.ui.platform.LocalContext.current
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(context.tr("common.back"), color = commonsInk())
        Text(context.tr("me.profile"), fontSize = 28.sp, fontFamily = commonsSans())
        Box(Modifier.size(72.dp).clip(CircleShape).background(avatarTone("林")), contentAlignment = Alignment.Center) {
            Text("林", color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 28.sp)
        }
        Text(context.tr("onboarding.avatar"), fontFamily = commonsSans())
        Field(context.tr("onboarding.title"), "林可")
        Field(context.tr("onboarding.bio"), "週末市集的人。")
        Field(context.tr("me.id"), "lin_ke")
        InkButton(onClick = {}) { Text(context.tr("common.save")) }
    }
}

@Composable
private fun SettingsShot() {
    val context = androidx.compose.ui.platform.LocalContext.current
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(context.tr("common.back"), color = commonsInk())
        Text(context.tr("me.settings"), fontSize = 28.sp, fontFamily = commonsSans())
        Text(context.tr("settings.theme"), fontWeight = FontWeight.Medium, fontFamily = commonsSans())
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text("✓ " + context.tr("settings.light"), fontFamily = commonsSans())
            Text(context.tr("settings.dark"), fontFamily = commonsSans())
            Text(context.tr("settings.system"), fontFamily = commonsSans())
        }
        Text(context.tr("settings.notifications"), fontWeight = FontWeight.Medium, fontFamily = commonsSans())
        Text("✓ " + context.tr("settings.notifications"), fontFamily = commonsSans())
        Text("✓ " + context.tr("settings.previews"), fontFamily = commonsSans())
        Text(context.tr("settings.privacy"), fontWeight = FontWeight.Medium, fontFamily = commonsSans())
        Text("✓ " + context.tr("settings.findById"), fontFamily = commonsSans())
        Text("✓ " + context.tr("settings.findByQr"), fontFamily = commonsSans())
        Text(context.tr("settings.language"), fontWeight = FontWeight.Medium, fontFamily = commonsSans())
        Text(context.tr("settings.langZhHant"), fontFamily = commonsSans())
    }
}

@Composable
private fun Field(label: String, value: String) {
    Text(label, fontFamily = commonsSans(), color = LocalPalette.current.mute)
    BasicTextField(value, {}, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
}

@Composable
private fun Section(title: String) {
    Text(title, fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 18.sp, modifier = Modifier.padding(top = 10.dp))
}
