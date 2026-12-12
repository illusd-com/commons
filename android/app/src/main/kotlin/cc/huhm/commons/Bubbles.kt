package cc.huhm.commons

import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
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
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import org.json.JSONObject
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
                AsyncImage(src, contentDescription = context.tr("chats.sticker"), modifier = Modifier.size(96.dp))
            }
            return@Column
        }
        if (kind == "image") {
            msg.mediaIds().forEach { id ->
                val url = mediaUrl(id) ?: return@forEach
                AsyncImage(
                    url,
                    contentDescription = context.tr("chats.photo"),
                    modifier = Modifier.fillMaxWidth().height(180.dp).clip(RoundedCornerShape(16.dp)).clickable { onOpen(url) },
                    contentScale = ContentScale.Crop,
                )
            }
            return@Column
        }
        if (kind == "voice") {
            val url = msg.mediaIds().firstOrNull()?.let(mediaUrl)
            VoiceBubble(url, msg, ink, speed, onSpeed)
            return@Column
        }
        if (msg.optString("body").isNotBlank()) {
            Text(msg.optString("body"), color = ink, fontFamily = commonsSans(), fontSize = 15.sp)
        }
    }
}

@Composable
private fun VoiceBubble(url: String?, msg: JSONObject, ink: Color, speed: Float, onSpeed: (Float) -> Unit) {
    val context = LocalContext.current
    var playing by remember(url) { mutableStateOf(false) }
    var position by remember(url) { mutableIntStateOf(0) }
    var duration by remember(url) { mutableIntStateOf(1) }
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
            duration = player.duration.coerceAtLeast(1)
            delay(80)
        }
    }
    val bars = waveform(msg)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(
                if (playing) "II" else "▶",
                color = ink,
                fontFamily = commonsSans(),
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.clickable {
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
                val progress = position.toFloat() / duration
                bars.forEachIndexed { index, height ->
                    val on = index.toFloat() / bars.size <= progress
                    Box(
                        Modifier.width(3.dp).height((8 + height * 18).dp).clip(RoundedCornerShape(2.dp)).background(ink.copy(alpha = if (on) 1f else 0.35f)),
                    )
                }
            }
            Text(speedLabel(speed), color = ink, fontSize = 12.sp, fontFamily = commonsSans(), modifier = Modifier.clickable {
                val next = when (speed) {
                    1f -> 1.5f
                    1.5f -> 2f
                    else -> 1f
                }
                onSpeed(next)
                if (playing) applySpeed(player, next)
            })
        }
        Text("${fmt(position)} / ${fmt(duration)} · ${context.tr("chat.speed")}", color = ink.copy(alpha = 0.7f), fontSize = 11.sp, fontFamily = commonsSans())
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
