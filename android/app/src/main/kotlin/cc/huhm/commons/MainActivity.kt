package cc.huhm.commons

import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import java.util.Locale

class MainActivity : ComponentActivity() {
    override fun attachBaseContext(newBase: Context) {
        val prefs = newBase.getSharedPreferences("commons", MODE_PRIVATE)
        val tag = prefs.getString("locale", null)
        if (tag.isNullOrBlank()) {
            super.attachBaseContext(newBase)
            return
        }
        val locale = when (tag) {
            "zh-Hant" -> Locale.TRADITIONAL_CHINESE
            "zh-Hans" -> Locale.SIMPLIFIED_CHINESE
            "ja" -> Locale.JAPANESE
            "ko" -> Locale.KOREAN
            else -> Locale.ENGLISH
        }
        val config = Configuration(newBase.resources.configuration)
        config.setLocale(locale)
        super.attachBaseContext(newBase.createConfigurationContext(config))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val link = intent?.data?.path
        setContent { CommonsTheme { CommonsNav(link) } }
    }
}

@Composable
fun CommonsTheme(content: @Composable () -> Unit) {
    content()
}
