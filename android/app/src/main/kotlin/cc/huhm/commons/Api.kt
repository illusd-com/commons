package cc.huhm.commons

import android.content.Context
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class Api(context: Context) {
    private val prefs = context.getSharedPreferences("commons", Context.MODE_PRIVATE)
    private val http = OkHttpClient.Builder().callTimeout(30, TimeUnit.SECONDS).build()
    private val json = "application/json".toMediaType()
    val base = BuildConfig.API_BASE_URL.trimEnd('/')

    var token: String?
        get() = prefs.getString("token", null)
        set(value) { prefs.edit().putString("token", value).apply() }

    var locale: String
        get() = prefs.getString("locale", "") ?: ""
        set(value) { prefs.edit().putString("locale", value).apply() }

    fun get(path: String) = call("GET", path, null)
    fun post(path: String, body: JSONObject = JSONObject()) = call("POST", path, body)
    fun patch(path: String, body: JSONObject) = call("PATCH", path, body)
    fun put(path: String, body: JSONObject) = call("PUT", path, body)
    fun delete(path: String, body: JSONObject? = null) = call("DELETE", path, body)

    fun upload(url: String, bytes: ByteArray, mime: String) {
        val req = Request.Builder().url(if (url.startsWith("http")) url else base + url)
            .header("Authorization", "Bearer ${token.orEmpty()}")
            .put(bytes.toRequestBody(mime.toMediaType()))
            .build()
        http.newCall(req).execute().use { if (!it.isSuccessful) error("upload ${it.code}") }
    }

    private fun call(method: String, path: String, body: JSONObject?): JSONObject {
        val builder = Request.Builder().url(base + path)
        token?.let { builder.header("Authorization", "Bearer $it") }
        val reqBody = body?.toString()?.toRequestBody(json)
        builder.method(method, if (method == "GET") null else reqBody ?: "{}".toRequestBody(json))
        http.newCall(builder.build()).execute().use { res ->
            val text = res.body?.string().orEmpty()
            val obj = if (text.startsWith("{")) JSONObject(text) else JSONObject()
            if (!res.isSuccessful) error(obj.optString("error", "http ${res.code}"))
            return obj
        }
    }
}

fun JSONObject.arr(name: String): List<JSONObject> {
    val array = optJSONArray(name) ?: JSONArray()
    return List(array.length()) { array.getJSONObject(it) }
}
