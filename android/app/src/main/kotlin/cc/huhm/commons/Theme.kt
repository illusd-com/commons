package cc.huhm.commons

import android.graphics.Typeface
import android.os.Build
import android.view.HapticFeedbackConstants
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.flow.collectLatest
import kotlin.math.abs
import kotlin.math.roundToInt
import java.util.Locale
import kotlin.math.PI
import kotlin.math.sin

data class CommonsPalette(
    val ink: Color,
    val paper: Color,
    val mute: Color,
    val surface: Color,
    val onInk: Color,
    val dark: Boolean,
)

private val LightPalette = CommonsPalette(
    ink = Color(0xFF171715),
    paper = Color(0xFFF2F0EB),
    mute = Color(0xFF77746E),
    surface = Color(0xFFF7F6F3),
    onInk = Color(0xFFF2F0EB),
    dark = false,
)

private val DarkPalette = CommonsPalette(
    ink = Color(0xFFF2F0EB),
    paper = Color(0xFF171715),
    mute = Color(0xFF8D8981),
    surface = Color(0xFF242220),
    onInk = Color(0xFF171715),
    dark = true,
)

val LocalPalette = staticCompositionLocalOf { LightPalette }
val LocalSans = staticCompositionLocalOf<FontFamily> { FontFamily.SansSerif }
val LocalAccent = staticCompositionLocalOf<FontFamily> { FontFamily.Serif }

@Composable
fun commonsInk() = LocalPalette.current.ink

@Composable
fun commonsPaper() = LocalPalette.current.paper

@Composable
fun commonsSurface() = LocalPalette.current.surface

@Composable
fun commonsSans() = LocalSans.current

@Composable
fun commonsAccent() = LocalAccent.current

@Composable
fun CommonsTheme(content: @Composable () -> Unit) {
    val context = LocalContext.current
    val choice = context.getSharedPreferences("commons", android.content.Context.MODE_PRIVATE).getString("theme", "system")
    val systemNight = (context.resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) ==
        android.content.res.Configuration.UI_MODE_NIGHT_YES
    val night = when (choice) {
        "light" -> false
        "dark" -> true
        else -> systemNight
    }
    val palette = if (night) DarkPalette else LightPalette
    val sans = rememberSans()
    val accent = remember { FontFamily(Font(R.font.instrument_serif_italic, FontWeight.Normal, FontStyle.Italic)) }
    val scheme = if (night) {
        darkColorScheme(
            primary = palette.ink,
            onPrimary = palette.onInk,
            background = palette.paper,
            surface = palette.surface,
            onBackground = palette.ink,
            onSurface = palette.ink,
        )
    } else {
        lightColorScheme(
            primary = palette.ink,
            onPrimary = palette.onInk,
            background = palette.paper,
            surface = palette.surface,
            onBackground = palette.ink,
            onSurface = palette.ink,
        )
    }
    val type = Typography(
        bodyLarge = TextStyle(fontFamily = sans, fontFeatureSettings = "ss01, cv11", fontSize = 16.sp, lineHeight = 22.sp, color = palette.ink),
        bodyMedium = TextStyle(fontFamily = sans, fontFeatureSettings = "ss01, cv11", fontSize = 14.sp, lineHeight = 20.sp, color = palette.ink),
        bodySmall = TextStyle(fontFamily = sans, fontFeatureSettings = "ss01, cv11", fontSize = 13.sp, lineHeight = 19.sp, color = palette.mute),
        titleLarge = TextStyle(fontFamily = sans, fontFeatureSettings = "ss01, cv11", fontWeight = FontWeight.SemiBold, fontSize = 34.sp, letterSpacing = (-0.8).sp, color = palette.ink),
    )
    MaterialTheme(colorScheme = scheme, typography = type) {
        CompositionLocalProvider(
            LocalPalette provides palette,
            LocalSans provides sans,
            LocalAccent provides accent,
            LocalContentColor provides palette.ink,
        ) { content() }
    }
}

@Composable
private fun rememberSans(): FontFamily {
    val context = LocalContext.current
    val locale = Locale.getDefault()
    return remember(locale.toLanguageTag()) {
        val cjk = when {
            locale.language == "ja" -> R.font.noto_sans_jp
            locale.language == "ko" -> R.font.noto_sans_kr
            locale.language == "zh" && locale.country == "CN" -> R.font.noto_sans_sc
            else -> R.font.noto_sans_tc
        }
        if (Build.VERSION.SDK_INT >= 29) {
            runCatching {
                val base = android.graphics.fonts.FontFamily.Builder(
                    android.graphics.fonts.Font.Builder(context.resources, R.font.inter_tight).build(),
                ).build()
                val fall = android.graphics.fonts.FontFamily.Builder(
                    android.graphics.fonts.Font.Builder(context.resources, cjk).build(),
                ).build()
                FontFamily(Typeface.CustomFallbackBuilder(base).addCustomFallback(fall).build())
            }.getOrElse { FontFamily(Font(R.font.inter_tight)) }
        } else {
            FontFamily(Font(R.font.inter_tight))
        }
    }
}

@Composable
fun InkButton(onClick: () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val palette = LocalPalette.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(if (pressed) 0.97f else 1f, tween(80), label = "inkPress")
    Row(
        modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
                alpha = if (pressed) 0.92f else 1f
            }
            .clip(RoundedCornerShape(999.dp))
            .background(palette.ink)
            .clickable(interaction, ripple(), onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center,
    ) {
        CompositionLocalProvider(
            LocalContentColor provides palette.onInk,
            LocalTextStyle provides LocalTextStyle.current.copy(color = palette.onInk),
        ) { content() }
    }
}

@Composable
fun LineWaves(modifier: Modifier = Modifier, color: Color) {
    Canvas(modifier) {
        val count = 14
        for (i in 0 until count) {
            val path = Path()
            val base = size.height * (0.08f + i * 0.07f)
            path.moveTo(0f, base)
            var x = 0f
            while (x <= size.width) {
                val y = base + sin((x / size.width) * PI * 1.6 + i * 0.55).toFloat() * (10f + i * 1.4f)
                path.lineTo(x, y)
                x += 10f
            }
            drawPath(
                path,
                color.copy(alpha = 0.05f + (i % 5) * 0.025f),
                style = Stroke(width = if (i % 4 == 0) 2f else 1.2f, cap = StrokeCap.Round),
            )
        }
    }
}

private val TabIcons = listOf(
    R.drawable.ic_tab_chats,
    R.drawable.ic_tab_friends,
    R.drawable.ic_tab_communities,
    R.drawable.ic_tab_discover,
    R.drawable.ic_tab_me,
)

@Composable
fun GlassTabBar(
    labels: List<String>,
    index: Int,
    progressProvider: () -> Float,
    onSelect: (Int) -> Unit,
    onProgress: (Float) -> Unit,
    modifier: Modifier = Modifier,
) {
    val palette = LocalPalette.current
    val view = LocalView.current
    val last = (labels.size - 1).coerceAtLeast(0)
    var dragging by remember { mutableStateOf(false) }
    var dragProgress by remember { mutableFloatStateOf(index.toFloat()) }
    var lastCross by remember { mutableIntStateOf(index) }
    val progressRef = rememberUpdatedState(progressProvider)
    val highlight by remember(last) {
        derivedStateOf {
            val live = if (dragging) dragProgress else progressRef.value()
            live.roundToInt().coerceIn(0, last)
        }
    }
    val pill = remember { Animatable(index.toFloat()) }
    LaunchedEffect(last) {
        snapshotFlow {
            val live = if (dragging) dragProgress else progressRef.value()
            live.coerceIn(-0.35f, last + 0.35f) to dragging
        }.collectLatest { (target, isDragging) ->
            val following = isDragging || abs(target - target.roundToInt()) > 0.001f
            if (following) pill.snapTo(target)
            else pill.animateTo(target, spring(dampingRatio = 0.85f, stiffness = 900f))
        }
    }
    LaunchedEffect(highlight) {
        if (highlight != lastCross) {
            lastCross = highlight
            view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
        }
    }
    LiquidGlass(
        modifier
            .height(64.dp)
            .pointerInput(labels.size) {
                awaitEachGesture {
                    val down = awaitFirstDown()
                    val slot = size.width / labels.size.toFloat()
                    val startX = down.position.x
                    var dragged = false
                    var x = startX
                    while (true) {
                        val event = awaitPointerEvent()
                        val change = event.changes.firstOrNull() ?: break
                        x = change.position.x
                        if (!change.pressed) {
                            if (dragged) {
                                val next = (x / slot - 0.5f).roundToInt().coerceIn(0, last)
                                dragging = false
                                onSelect(next)
                            } else {
                                onSelect((startX / slot).toInt().coerceIn(0, last))
                            }
                            break
                        }
                        if (!dragged && abs(x - startX) > viewConfiguration.touchSlop) {
                            dragged = true
                            dragging = true
                        }
                        if (dragged && change.positionChanged()) {
                            change.consume()
                            val raw = x / slot - 0.5f
                            val rubber = when {
                                raw < 0f -> -0.55f * (1f - 1f / (1f + -raw))
                                raw > last -> last + 0.55f * (1f - 1f / (1f + (raw - last)))
                                else -> raw
                            }
                            dragProgress = rubber
                            onProgress(rubber.coerceIn(0f, last.toFloat()))
                        }
                    }
                    dragging = false
                }
            },
    ) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val slot = maxWidth / labels.size
            val slotPx = with(LocalDensity.current) { slot.toPx() }
            val pillShape = RoundedCornerShape(999.dp)
            val pillFill = if (palette.dark) Color.White.copy(alpha = 0.18f) else Color.White.copy(alpha = 0.88f)
            val pillBorder = if (palette.dark) Color.White.copy(alpha = 0.30f) else Color.White.copy(alpha = 0.95f)
            Box(
                Modifier
                    .padding(4.dp)
                    .graphicsLayer { translationX = slotPx * pill.value }
                    .width((slot - 8.dp).coerceAtLeast(40.dp))
                    .fillMaxHeight()
                    .clip(pillShape)
                    .background(pillFill)
                    .border(1.dp, pillBorder, pillShape),
            )
            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                labels.forEachIndexed { i, label ->
                    val selected = i == highlight
                    Column(
                        Modifier.weight(1f).fillMaxHeight(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        TabIcons.getOrNull(i)?.let { icon ->
                            Icon(
                                painterResource(icon),
                                contentDescription = label,
                                tint = if (selected) palette.ink else palette.mute,
                                modifier = Modifier.size(22.dp),
                            )
                        }
                        Text(
                            label,
                            fontSize = 11.sp,
                            fontFamily = LocalSans.current,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (selected) palette.ink else palette.mute,
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun EntryMark(modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val context = LocalContext.current
    Text(
        context.tr("splash.word"),
        modifier = modifier,
        fontFamily = LocalSans.current,
        fontWeight = FontWeight.SemiBold,
        fontSize = 42.sp,
        letterSpacing = (-1.2).sp,
        color = palette.ink,
    )
}
