package cc.huhm.commons

import android.graphics.Typeface
import android.os.Build
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.LocalRippleConfiguration
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

@OptIn(ExperimentalMaterial3Api::class)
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
        bodyLarge = TextStyle(fontFamily = sans, fontFeatureSettings = "ss01, cv11", fontSize = 16.sp, color = palette.ink),
        titleLarge = TextStyle(fontFamily = sans, fontFeatureSettings = "ss01, cv11", fontWeight = FontWeight.SemiBold, fontSize = 28.sp, letterSpacing = (-0.5).sp, color = palette.ink),
    )
    MaterialTheme(colorScheme = scheme, typography = type) {
        CompositionLocalProvider(
            LocalPalette provides palette,
            LocalSans provides sans,
            LocalAccent provides accent,
            LocalContentColor provides palette.ink,
            LocalRippleConfiguration provides null,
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
    Row(
        modifier
            .clip(RoundedCornerShape(999.dp))
            .background(palette.ink)
            .clickable(MutableInteractionSource(), null, onClick = onClick)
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

@Composable
fun GlassTabBar(labels: List<String>, index: Int, onSelect: (Int) -> Unit, modifier: Modifier = Modifier) {
    val palette = LocalPalette.current
    val slide = animateFloatAsState(index.toFloat(), spring(dampingRatio = 0.75f, stiffness = 320f), label = "pill")
    LiquidGlass(modifier.height(72.dp)) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val slot = maxWidth / labels.size
            Box(
                Modifier
                    .padding(vertical = 6.dp)
                    .offset(x = slot * slide.value + 6.dp)
                    .width(slot - 12.dp)
                    .fillMaxHeight()
                    .clip(RoundedCornerShape(999.dp))
                    .background(Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.88f), Color.White.copy(alpha = 0.55f))))
                    .border(1.dp, Color.White.copy(alpha = 0.95f), RoundedCornerShape(999.dp)),
            )
            Row(Modifier.fillMaxSize(), verticalAlignment = Alignment.CenterVertically) {
                labels.forEachIndexed { i, label ->
                    Column(
                        Modifier
                            .weight(1f)
                            .fillMaxHeight()
                            .clickable(MutableInteractionSource(), null) { onSelect(i) },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        Text(
                            label,
                            fontSize = 11.sp,
                            fontFamily = LocalSans.current,
                            fontWeight = if (i == index) FontWeight.SemiBold else FontWeight.Medium,
                            color = if (i == index) palette.ink else palette.mute,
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
