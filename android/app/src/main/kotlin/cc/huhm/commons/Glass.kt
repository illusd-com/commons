package cc.huhm.commons

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

/**
 * Frosted pill backdrop: translucent vertical fill, a light top inner highlight,
 * and a crisp hairline edge. Pure Compose so redraws never compile a shader
 * or allocate a RenderEffect.
 */
@Composable
fun commonsGlassFill(): Brush {
    val dark = LocalPalette.current.dark
    return if (dark) {
        Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.16f), Color.White.copy(alpha = 0.07f)))
    } else {
        Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.62f), Color.White.copy(alpha = 0.40f)))
    }
}

@Composable
fun commonsGlassEdge(): Color = if (LocalPalette.current.dark) Color.White.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.85f)

@Composable
fun LiquidGlass(modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val shape = RoundedCornerShape(999.dp)
    val dark = LocalPalette.current.dark
    val fill = if (dark) {
        Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.16f), Color.White.copy(alpha = 0.07f)))
    } else {
        Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.62f), Color.White.copy(alpha = 0.40f)))
    }
    val highlight = if (dark) {
        Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.18f), Color.Transparent))
    } else {
        Brush.verticalGradient(listOf(Color.White.copy(alpha = 0.55f), Color.Transparent))
    }
    val edge = if (dark) Color.White.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.85f)
    Box(modifier.clip(shape)) {
        Box(
            Modifier
                .fillMaxSize()
                .background(fill)
                .background(highlight)
                .border(1.dp, edge, shape),
        )
        content()
    }
}
