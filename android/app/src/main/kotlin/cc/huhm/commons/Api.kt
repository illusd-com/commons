package cc.huhm.commons

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKeys
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.TimeUnit

class ApiException(val status: Int, val code: String, message: String) : Exception(message)

class Api(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = securePrefs(appContext)
    private val plain = appContext.getSharedPreferences("commons", Context.MODE_PRIVATE)
    private val http = OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build()
    private val json = "application/json".toMediaType()
    val base = BuildConfig.API_BASE_URL.trimEnd('/')

    @Volatile private var tokenCache: String? = null
    @Volatile private var tokenLoaded = false
    @Volatile private var refreshCache: String? = null
    @Volatile private var refreshLoaded = false
    @Volatile private var expiresCache = 0L
    @Volatile private var expiresLoaded = false

    var token: String?
        get() {
            if (!tokenLoaded) {
                tokenCache = prefs.getString("token", null)
                tokenLoaded = true
            }
            return tokenCache
        }
        set(value) {
            tokenCache = value
            tokenLoaded = true
            prefs.edit().putString("token", value).apply()
        }

    var refreshToken: String?
        get() {
            if (!refreshLoaded) {
                refreshCache = prefs.getString("refresh", null)
                refreshLoaded = true
            }
            return refreshCache
        }
        set(value) {
            refreshCache = value
            refreshLoaded = true
            prefs.edit().putString("refresh", value).apply()
        }

    var accessExpiresAt: Long
        get() {
            if (!expiresLoaded) {
                expiresCache = prefs.getLong("access_expires", 0L)
                expiresLoaded = true
            }
            return expiresCache
        }
        set(value) {
            expiresCache = value
            expiresLoaded = true
            prefs.edit().putLong("access_expires", value).apply()
        }

    var locale: String
        get() = plain.getString("locale", "") ?: ""
        set(value) { plain.edit().putString("locale", value).apply() }

    var flagSecure: Boolean
        get() = plain.getBoolean("flag_secure", false)
        set(value) { plain.edit().putBoolean("flag_secure", value).apply() }

    fun get(path: String) = call("GET", path, null)
    fun post(path: String, body: JSONObject = JSONObject()) = call("POST", path, body)
    fun patch(path: String, body: JSONObject) = call("PATCH", path, body)
    fun put(path: String, body: JSONObject) = call("PUT", path, body)
    fun delete(path: String, body: JSONObject? = null) = call("DELETE", path, body)

    fun saveLogin(res: JSONObject) {
        token = res.optString("accessToken", res.optString("token"))
        if (res.has("refreshToken")) refreshToken = res.getString("refreshToken")
        val seconds = res.optLong("expiresIn", 900)
        accessExpiresAt = System.currentTimeMillis() + seconds * 1000
    }

    fun clearSession() {
        token = null
        refreshToken = null
        accessExpiresAt = 0L
    }

    fun upload(url: String, bytes: ByteArray, mime: String) {
        val req = Request.Builder().url(if (url.startsWith("http")) url else base + url)
            .header("Authorization", "Bearer ${token.orEmpty()}")
            .put(bytes.toRequestBody(mime.toMediaType()))
            .build()
        http.newCall(req).execute().use { if (!it.isSuccessful) error("upload ${it.code}") }
    }

    private fun call(method: String, path: String, body: JSONObject?, retry: Boolean = true): JSONObject {
        if (retry && path != "/api/v1/auth/refresh" && token != null && accessExpiresAt > 0 && System.currentTimeMillis() > accessExpiresAt - 30_000) {
            refresh()
        }
        val builder = Request.Builder().url(base + path).header("Accept-Language", language())
        token?.let { builder.header("Authorization", "Bearer $it") }
        val reqBody = body?.toString()?.toRequestBody(json)
        builder.method(method, if (method == "GET") null else reqBody ?: "{}".toRequestBody(json))
        http.newCall(builder.build()).execute().use { res ->
            val text = res.body?.string().orEmpty()
            if (res.code == 401 && retry && path != "/api/v1/auth/refresh" && !refreshToken.isNullOrBlank()) {
                refresh()
                return call(method, path, body, retry = false)
            }
            val obj = if (text.startsWith("{")) JSONObject(text) else JSONObject()
            if (!res.isSuccessful) {
                throw ApiException(res.code, obj.optString("code"), obj.optString("error").ifBlank { "http ${res.code}" })
            }
            return obj
        }
    }

    private fun language(): String {
        val chosen = locale.trim()
        if (chosen.isNotEmpty()) return chosen
        return Locale.getDefault().toLanguageTag()
    }

    private fun refresh() {
        val current = refreshToken ?: return
        val res = call("POST", "/api/v1/auth/refresh", JSONObject().put("refreshToken", current), retry = false)
        saveLogin(res)
    }

    private fun securePrefs(context: Context): SharedPreferences {
        val alias = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC)
        val secure = EncryptedSharedPreferences.create(
            "commons_secure",
            alias,
            context,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
        val legacy = context.getSharedPreferences("commons", Context.MODE_PRIVATE)
        val old = legacy.getString("token", null)
        if (!old.isNullOrBlank() && secure.getString("token", null).isNullOrBlank()) {
            secure.edit().putString("token", old).apply()
            legacy.edit().remove("token").apply()
        }
        return secure
    }
}

fun JSONObject.arr(name: String): List<JSONObject> {
    val array = optJSONArray(name) ?: JSONArray()
    return List(array.length()) { array.getJSONObject(it) }
}
