package cc.huhm.commons

import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import kotlin.math.abs

@Composable
fun MessageBubble(
    msg: JSONObject,
    mine: Boolean,
    speed: Float,
    stickerSrc: (String) -> String?,
    mediaUrl: (String) -> String?,
    onOpen: (String) -> Unit,
    onSpeed: (Float) -> Unit,
    shape: Shape = RoundedCornerShape(20.dp),
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val ink = if (mine) LocalPalette.current.onInk else commonsInk()
    val kind = msg.optString("kind")
    val sticker = msg.optJSONObject("meta")?.optString("stickerId").orEmpty()
    Column(modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (msg.optString("state") == "recalled") {
            Text(context.tr("chats.recalled"), color = ink, fontFamily = commonsSans(), fontSize = 15.sp)
            return@Column
        }
        if (sticker.isNotBlank()) {
            val src = stickerSrc(sticker)
            if (src != null) {
                AsyncImage(src, contentDescription = context.tr("chats.sticker"), modifier = Modifier.size(128.dp))
            }
            return@Column
        }
        if (kind == "image") {
            val urls = msg.mediaIds().mapNotNull { id -> mediaUrl(id) }
            Box(Modifier.fillMaxWidth().clip(shape)) {
                Column {
                    urls.forEach { url ->
                        AsyncImage(
                            url,
                            contentDescription = context.tr("chats.photo"),
                            modifier = Modifier.fillMaxWidth().height(200.dp).clip(shape).clickable { onOpen(url) },
                            contentScale = ContentScale.Crop,
                        )
                    }
                }
                if (urls.isNotEmpty()) {
                    Box(
                        Modifier.align(Alignment.BottomEnd).padding(8.dp).size(28.dp).clip(CircleShape).background(Color.Black.copy(alpha = 0.38f)).clickable { onOpen(urls.first()) },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(painterResource(R.drawable.ic_search), contentDescription = context.tr("chat.zoom"), tint = Color.White, modifier = Modifier.size(14.dp))
                    }
                }
            }
            return@Column
        }
        if (kind == "voice") {
            val url = msg.mediaIds().firstOrNull()?.let(mediaUrl)
            VoiceBubble(url, msg, ink, speed, onSpeed)
            return@Column
        }
        if (msg.optBoolean("locked")) {
            Text(context.tr("chats.encrypted"), color = ink, fontFamily = commonsSans(), fontSize = 15.sp)
        } else if (msg.optString("body").isNotBlank()) {
            Text(msg.optString("body"), color = ink, fontFamily = commonsSans(), fontSize = 15.sp)
        }
    }
}

@Composable
private fun VoiceBubble(url: String?, msg: JSONObject, ink: Color, speed: Float, onSpeed: (Float) -> Unit) {
    val context = LocalContext.current
    var playing by remember(url) { mutableStateOf(false) }
    var position by remember(url) { mutableIntStateOf(0) }
    val metaMs = msg.optJSONObject("meta")?.optInt("durationMs") ?: 0
    var duration by remember(url) { mutableIntStateOf(metaMs) }
    val player = remember(url) { MediaPlayer() }
    DisposableEffect(url) {
        onDispose {
            runCatching { player.stop() }
            player.release()
        }
    }
    LaunchedEffect(playing, url) {
        while (playing) {
            position = player.currentPosition
            val length = player.duration
            if (length > 0) duration = length
            delay(80)
        }
    }
    val bars = waveform(msg)
    val speedName = context.tr("chat.speed")
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                if (playing) "❚❚" else "▶",
                color = ink,
                fontFamily = commonsSans(),
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.semantics { contentDescription = context.tr("chats.voice") }.clickable {
                    if (url.isNullOrBlank()) return@clickable
                    if (playing) {
                        player.pause()
                        playing = false
                    } else if (player.duration > 0) {
                        applySpeed(player, speed)
                        player.start()
                        playing = true
                    } else {
                        player.reset()
                        player.setDataSource(url)
                        player.setOnPreparedListener {
                            duration = it.duration.coerceAtLeast(0)
                            applySpeed(player, speed)
                            player.start()
                            playing = true
                        }
                        player.setOnCompletionListener { playing = false }
                        player.prepareAsync()
                    }
                },
            )
            Row(Modifier.weight(1f).height(28.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                val progress = if (duration > 0) position.toFloat() / duration else 0f
                bars.forEachIndexed { index, height ->
                    val on = index.toFloat() / bars.size <= progress
                    Box(
                        Modifier.width(3.dp).height((8 + height * 18).dp).clip(RoundedCornerShape(2.dp)).background(ink.copy(alpha = if (on) 1f else 0.28f)),
                    )
                }
            }
            val shown = if (playing && position > 0) position else duration
            if (shown > 0) {
                Text(fmt(shown), color = ink, fontSize = 12.sp, fontFamily = commonsSans())
            }
            Text(
                speedLabel(speed),
                color = ink,
                fontSize = 11.sp,
                fontFamily = commonsSans(),
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(ink.copy(alpha = 0.14f))
                    .semantics { contentDescription = speedName }
                    .clickable {
                        val next = when (speed) {
                            1f -> 1.5f
                            1.5f -> 2f
                            else -> 1f
                        }
                        onSpeed(next)
                        if (playing) applySpeed(player, next)
                    }
                    .padding(horizontal = 8.dp, vertical = 3.dp),
            )
    }
}

private fun applySpeed(player: MediaPlayer, speed: Float) {
    if (Build.VERSION.SDK_INT >= 23 && player.duration > 0) {
        player.playbackParams = PlaybackParams().setSpeed(speed)
    }
}

private fun waveform(msg: JSONObject): List<Float> {
    val stored = msg.optJSONObject("meta")?.optJSONArray("waveform")
    if (stored != null && stored.length() > 0) {
        return List(stored.length()) { stored.optDouble(it).toFloat().coerceIn(0.15f, 1f) }
    }
    val seed = msg.optString("id").hashCode()
    return List(28) { i -> 0.25f + ((seed ushr (i % 16)) and 7) / 10f }
}

private fun fmt(ms: Int): String {
    val total = (ms / 1000).coerceAtLeast(0)
    return "%d:%02d".format(total / 60, total % 60)
}

private fun speedLabel(speed: Float) = when (speed) {
    1.5f -> "1.5x"
    2f -> "2x"
    else -> "1x"
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun ChatEntry(
    msg: JSONObject,
    mine: Boolean,
    start: Boolean,
    end: Boolean,
    speed: Float,
    stickerSrc: (String) -> String?,
    mediaUrl: (String) -> String?,
    onOpen: (String) -> Unit,
    onSpeed: (Float) -> Unit,
    onLongClick: () -> Unit,
) {
    val sender = msg.optJSONObject("sender")?.optString("displayName").orEmpty()
    val sticker = msg.optJSONObject("meta")?.optString("stickerId").orEmpty().isNotBlank() || msg.optString("kind") == "sticker"
    val image = !sticker && msg.optString("kind") == "image" && msg.optString("state") != "recalled"
    val voice = !sticker && msg.optString("kind") == "voice" && msg.optString("state") != "recalled"
    val shape = if (mine) {
        RoundedCornerShape(topStart = 20.dp, topEnd = if (start) 20.dp else 8.dp, bottomEnd = if (end) 6.dp else 8.dp, bottomStart = 20.dp)
    } else {
        RoundedCornerShape(topStart = if (start) 20.dp else 8.dp, topEnd = 20.dp, bottomEnd = 20.dp, bottomStart = if (end) 6.dp else 8.dp)
    }
    Column(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = if (start) 10.dp else 2.dp),
        horizontalAlignment = if (mine) Alignment.End else Alignment.Start,
    ) {
        if (!mine && start && sender.isNotBlank()) {
            Text(sender, color = LocalPalette.current.mute, fontSize = 12.sp, fontFamily = commonsSans(), modifier = Modifier.padding(start = 36.dp, bottom = 4.dp))
        }
        Row(
            Modifier.then(if (sticker) Modifier else Modifier.fillMaxWidth(0.78f)),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (!mine) {
                if (end && sender.isNotBlank()) {
                    Box(Modifier.size(28.dp).clip(CircleShape).background(avatarTone(sender)), contentAlignment = Alignment.Center) {
                        Text(sender.take(1), color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 12.sp)
                    }
                } else {
                    Spacer(Modifier.size(28.dp))
                }
            }
            val chrome = when {
                sticker -> Modifier.combinedClickable(onClick = {}, onLongClick = onLongClick)
                image -> Modifier.weight(1f).clip(shape).combinedClickable(onClick = {}, onLongClick = onLongClick)
                voice -> Modifier.weight(1f).clip(RoundedCornerShape(999.dp)).background(if (mine) commonsInk() else commonsSurface()).combinedClickable(onClick = {}, onLongClick = onLongClick).padding(horizontal = 12.dp, vertical = 8.dp)
                else -> Modifier.weight(1f).background(if (mine) commonsInk() else commonsSurface(), shape).combinedClickable(onClick = {}, onLongClick = onLongClick).padding(horizontal = 14.dp, vertical = 10.dp)
            }
            MessageBubble(
                msg,
                mine,
                speed,
                stickerSrc,
                mediaUrl,
                onOpen,
                onSpeed,
                shape,
                chrome,
            )
        }
        val created = msg.optLong("createdAt")
        if (end && created > 0) {
            Text(
                DateFormat.getTimeInstance(DateFormat.SHORT).format(Date(created)),
                color = LocalPalette.current.mute,
                fontSize = 11.sp,
                fontFamily = commonsSans(),
                modifier = Modifier.padding(start = if (mine) 8.dp else 36.dp, end = 8.dp, top = 3.dp, bottom = 3.dp),
            )
        }
    }
}

@Composable
fun PhotoViewer(url: String, onDismiss: () -> Unit) {
    var scale by remember { mutableFloatStateOf(1f) }
    var offset by remember { mutableStateOf(Offset.Zero) }
    var dragY by remember { mutableFloatStateOf(0f) }
    Box(
        Modifier.fillMaxSize().background(Color.Black.copy(alpha = (1f - abs(dragY) / 700f).coerceIn(0.35f, 1f))).pointerInput(Unit) {
            detectTransformGestures { _, pan, zoom, _ ->
                scale = (scale * zoom).coerceIn(1f, 4f)
                offset += pan
            }
        }.pointerInput(Unit) {
            detectVerticalDragGestures(
                onVerticalDrag = { _, dy -> if (scale <= 1.05f) dragY += dy },
                onDragEnd = {
                    if (abs(dragY) > 160f) onDismiss() else dragY = 0f
                },
            )
        },
        contentAlignment = Alignment.Center,
    ) {
        AsyncImage(
            url,
            contentDescription = null,
            modifier = Modifier.fillMaxWidth().graphicsLayer {
                scaleX = scale
                scaleY = scale
                translationX = offset.x
                translationY = offset.y + dragY
            },
            contentScale = ContentScale.Fit,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StickerSheet(stickers: List<JSONObject>, onPick: (JSONObject) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = commonsPaper()) {
        Text(context.tr("chats.sticker"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, modifier = Modifier.padding(horizontal = 20.dp, vertical = 8.dp))
        LazyVerticalGrid(
            columns = GridCells.Adaptive(72.dp),
            modifier = Modifier.fillMaxWidth().height(320.dp).padding(horizontal = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(stickers, key = { it.optString("id") }) { sticker ->
                val src = sticker.optString("src")
                AsyncImage(
                    if (src.startsWith("http")) src else context.commonsApp.api.base + src,
                    contentDescription = sticker.optString("id"),
                    modifier = Modifier.size(72.dp).clip(RoundedCornerShape(18.dp)).clickable { onPick(sticker) },
                )
            }
        }
    }
}
