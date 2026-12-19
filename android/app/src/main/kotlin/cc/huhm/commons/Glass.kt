package cc.huhm.commons

import android.graphics.RuntimeShader
import android.os.Build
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
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp

/**
 * Native stand-in for the liquid-glass WebGL shader: rounded-rect SDF, an inward bend
 * that strengthens at the rim, and a fresnel edge light. API 33+ uses AGSL. API 31–32
 * blurs. Older devices keep a translucent fill.
 *
 * The shader and blur run only on the backdrop layer so foreground children (the
 * sliding pill, icons, and labels) stay sharp.
 */
private const val GLASS = """
uniform shader content;
uniform float2 size;
uniform float radius;
half4 main(float2 xy) {
  float2 p = xy - size * 0.5;
  float2 b = max(size * 0.5 - radius, float2(1.0));
  float2 q = abs(p) - b;
  float dist = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
  float edge = pow(clamp(1.0 - smoothstep(0.0, 22.0, -dist), 0.0, 1.0), 1.6);
  float2 dir = p / max(length(p), 1.0);
  half4 c = content.eval(xy - dir * edge * 10.0);
  float fres = pow(clamp(edge, 0.0, 1.0), 2.2);
  c.rgb = mix(c.rgb, half3(1.0), fres * 0.45);
  c.rgb += half3(1.0, 0.92, 0.86) * smoothstep(0.65, 1.0, edge) * 0.18;
  float mask = 1.0 - smoothstep(-0.8, 0.8, dist);
  return half4(mix(c.rgb, half3(1.0), 0.18), mask);
}
"""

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
    val edge = if (dark) Color.White.copy(alpha = 0.28f) else Color.White.copy(alpha = 0.85f)
    Box(modifier.clip(shape)) {
        Box(
            Modifier
                .fillMaxSize()
                .background(fill)
                .border(1.dp, edge, shape)
                .graphicsLayer {
                    if (Build.VERSION.SDK_INT >= 33) {
                        val shader = RuntimeShader(GLASS)
                        shader.setFloatUniform("size", size.width, size.height)
                        shader.setFloatUniform("radius", size.height / 2f)
                        renderEffect = android.graphics.RenderEffect
                            .createRuntimeShaderEffect(shader, "content")
                            .asComposeRenderEffect()
                    } else if (Build.VERSION.SDK_INT >= 31) {
                        renderEffect = android.graphics.RenderEffect
                            .createBlurEffect(18f, 18f, android.graphics.Shader.TileMode.CLAMP)
                            .asComposeRenderEffect()
                    }
                },
        )
        content()
    }
}
