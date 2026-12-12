package cc.huhm.commons

import android.graphics.RuntimeShader
import android.os.Build
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asComposeRenderEffect
import androidx.compose.ui.graphics.graphicsLayer
import kotlin.math.PI
import kotlin.math.sin

/**
 * The distortion-wave field from WaveShaders.kt: a pill front (spine, squash, swell)
 * whose signed distance drives a coloured band. API 33+ samples the child through AGSL.
 * Below that, and with reduced motion, the caller should crossfade instead.
 */
private const val WAVE = """
uniform shader content;
uniform float2 origin;
uniform float spine;
uniform float radius;
uniform float squash;
uniform float time;
uniform float energy;
uniform float2 size;
const float PI = 3.14159265;
float field(float2 p) {
  float2 q = p - origin;
  float mx = q.x * squash;
  float2 v = float2(max(abs(mx) - spine, 0.0), q.y);
  float l = max(length(v), 1e-3);
  float2 grad = float2(v.x * sign(q.x) * squash, v.y) / l;
  float g = max(length(grad), 1e-3);
  float s = mx * 0.0058;
  float bend = 0.62 * sin(s + time * 1.1) + 0.38 * sin(s * 2.1 - time * 1.5 + 1.7);
  return (l - radius) / g + 22.0 * bend;
}
half4 main(float2 xy) {
  float d = field(xy);
  float lead = 130.0;
  float band = 0.0;
  if (d < lead && d > -300.0) {
    float k = d >= 0.0 ? pow(1.0 - d / lead, 3.0) : pow(1.0 - clamp(-d / 300.0, 0.0, 1.0), 2.3);
    band = k * energy;
  }
  float2 n = normalize(xy - origin + float2(0.01));
  half4 c = content.eval(xy - n * band * 28.0);
  half3 tint = half3(1.0, 0.78, 0.25);
  tint = mix(tint, half3(0.49, 0.77, 1.0), 0.5 + 0.5 * sin(time + xy.x * 0.01));
  c.rgb = mix(c.rgb, tint, band * 0.85);
  return c;
}
"""

@Composable
fun DistortionWave(
    play: Boolean,
    reduced: Boolean,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit,
) {
    val anim = remember { Animatable(0f) }
    LaunchedEffect(play) {
        if (!play) return@LaunchedEffect
        if (reduced || Build.VERSION.SDK_INT < 33) anim.snapTo(1f) else anim.animateTo(1f, tween(1600))
    }
    val t = anim.value
    Box(
        modifier.graphicsLayer {
            if (!reduced && Build.VERSION.SDK_INT >= 33 && t < 1f) {
                val shader = RuntimeShader(WAVE)
                shader.setFloatUniform("origin", size.width / 2f, size.height - 80f)
                shader.setFloatUniform("spine", 80f * (1f - t))
                shader.setFloatUniform("radius", 24f + t * size.height)
                shader.setFloatUniform("squash", 1f + 0.4f * kotlin.math.min(1f, t * 2f))
                shader.setFloatUniform("time", t * 2f)
                shader.setFloatUniform("energy", sin(t * PI.toFloat()))
                shader.setFloatUniform("size", size.width, size.height)
                renderEffect = android.graphics.RenderEffect
                    .createRuntimeShaderEffect(shader, "content")
                    .asComposeRenderEffect()
            }
        },
    ) { content() }
}
