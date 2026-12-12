package cc.huhm.commons

import android.content.Context
import android.content.res.Configuration
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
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
        if (getSharedPreferences("commons", MODE_PRIVATE).getBoolean("flag_secure", false)) {
            window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        }
        val link = intent?.data?.path
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        window.decorView.setBackgroundColor(if (night) 0xFF171715.toInt() else 0xFFF2F0EB.toInt())
        setContent { CommonsTheme { CommonsNav(link) } }
    }
}
