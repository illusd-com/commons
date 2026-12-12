package cc.huhm.commons

import android.app.Application
import android.content.Context
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.decode.SvgDecoder
import okhttp3.OkHttpClient

class CommonsApp : Application(), ImageLoaderFactory {
    lateinit var api: Api
        private set

    override fun onCreate() {
        super.onCreate()
        api = Api(this)
        // The periodic sync does not need to initialize during process start.
        android.os.Handler(mainLooper).postDelayed({ scheduleChatSync(this) }, 8_000)
    }

    override fun newImageLoader(): ImageLoader {
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val token = api.token
            val req = if (token.isNullOrBlank()) chain.request()
            else chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            chain.proceed(req)
        }.build()
        return ImageLoader.Builder(this)
            .okHttpClient(client)
            .components { add(SvgDecoder.Factory()) }
            // Software bitmaps so stickers and photos composite on software GL (emulator screenshots).
            .allowHardware(false)
            .crossfade(true)
            .build()
    }
}

fun Context.tr(key: String, vararg args: Any): String {
    val name = key.replace('.', '_')
    val id = resources.getIdentifier(name, "string", packageName)
    if (id == 0) return key
    return if (args.isEmpty()) getString(id) else getString(id, *args)
}

val Context.commonsApp: CommonsApp get() = applicationContext as CommonsApp
