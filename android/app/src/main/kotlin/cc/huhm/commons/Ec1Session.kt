package cc.huhm.commons

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKeys
import org.json.JSONArray
import org.json.JSONObject

object Ec1Session {
    private val plainCache = mutableMapOf<String, String>()

    private fun prefs(context: Context): SharedPreferences {
        val alias = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC)
        return EncryptedSharedPreferences.create(
            "commons_ec1",
            alias,
            context,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
    }

    fun ensureIdentity(context: Context, userId: String): Ec1Identity {
        val prefs = prefs(context)
        val saved = prefs.getString("identity.$userId", null)
        val ident = if (saved != null) decode(saved) else Ec1.createIdentity(userId).also {
            prefs.edit().putString("identity.$userId", encode(it)).apply()
        }
        Ec1.restoreIdentity(ident)
        val bundle = ident.bundle()
        context.commonsApp.api.put("/api/v1/ec1/keys", JSONObject().put("deviceId", ident.deviceId).put("publicJwk", bundle.json()))
        return ident
    }

    fun open(context: Context, roomId: String, userId: String): Pair<Boolean, Int> {
        val ident = ensureIdentity(context, userId)
        val state = context.commonsApp.api.get("/api/v1/rooms/$roomId/ec1?device=${ident.deviceId}")
        if (!state.optBoolean("enabled")) return false to 0
        val epoch = state.optInt("epoch")
        val wrap = state.optString("myWrap")
        val wrapperId = state.optString("wrapperId")
        val wrapperDevice = state.optString("wrapperDevice")
        val keys = state.arr("keys")
        val wrapper = keys.find { it.optString("identityId") == wrapperId && it.optString("deviceId") == wrapperDevice }
            ?.optJSONObject("publicJwk")
            ?.let { Ec1Bundle.parse(it) }
        if (wrap.isBlank() || wrapper == null) return true to epoch
        val members = keys.mapNotNull { it.optJSONObject("publicJwk")?.let(Ec1Bundle::parse) }
        val memberDevices = state.optJSONArray("memberDevices")?.let { arr ->
            List(arr.length()) { arr.optString(it) }.filter { it.isNotBlank() }
        }?.ifEmpty { null } ?: members.map { it.deviceId }
        val prefs = prefs(context)
        for (member in members) {
            val prev = prefs.getString("peer.$roomId.${member.deviceId}", null)
            if (prev != null && prev != member.ed25519) throw Ec1Exception("identity")
            prefs.edit().putString("peer.$roomId.${member.deviceId}", member.ed25519).apply()
        }
        val root = Ec1.unwrap(wrapper, wrap, Ec1.wrapAad(roomId, epoch, memberDevices, ident.deviceId))
        val peers = members.associate { it.deviceId to it.ed25519 }
        val savedSeq = prefs.getInt("sendSeq.$roomId.$epoch", 0)
        Ec1.openRoom(roomId, epoch, root, peers, memberDevices, savedSeq)
        Ec1.restoreSendSeq(roomId, savedSeq)
        return true to epoch
    }

    fun reveal(context: Context, messages: List<JSONObject>, roomId: String, epoch: Int, enabled: Boolean): List<JSONObject> {
        if (!enabled) return messages
        val prefs = prefs(context)
        return messages.map { msg ->
            if (msg.optString("kind") != "ec1" || msg.optString("state") == "recalled") return@map msg
            val id = msg.optString("id")
            val cached = plainCache[id] ?: prefs.getString("plain.$id", null)
            val body = msg.optString("body")
            val packet = if (body.startsWith("ec1b:")) body.removePrefix("ec1b:") else return@map JSONObject(msg.toString()).put("body", "")
            val copy = JSONObject(msg.toString())
            val raw = cached ?: runCatching { Ec1.decryptRaw(roomId, msg.optJSONObject("meta")?.optInt("epoch") ?: epoch, packet) }.getOrNull()
            if (raw != null) {
                plainCache[id] = raw
                prefs.edit().putString("plain.$id", raw).putInt("sendSeq.$roomId.$epoch", Ec1.sendSeq(roomId)).apply()
                applyPayload(copy, raw)
            } else {
                copy.put("body", "")
                copy.put("locked", true)
            }
            copy
        }
    }

    fun sendText(context: Context, roomId: String, userId: String, epoch: Int, body: String, seq: Int, replyTo: String?) {
        sendPayload(context, roomId, userId, epoch, JSONObject().put("t", "text").put("body", body), seq, replyTo, emptyList())
    }

    fun sendPayload(context: Context, roomId: String, userId: String, epoch: Int, payload: JSONObject, seq: Int, replyTo: String?, mediaIds: List<String>) {
        val packet = Ec1.encrypt(roomId, userId, epoch, payload.toString().toByteArray())
        prefs(context).edit().putInt("sendSeq.$roomId.$epoch", Ec1.sendSeq(roomId)).apply()
        val body = JSONObject()
            .put("kind", "ec1")
            .put("body", "ec1b:$packet")
            .put("seq", seq)
            .put("epoch", epoch)
            .put("clientMsgId", java.util.UUID.randomUUID().toString())
        if (mediaIds.isNotEmpty()) body.put("mediaIds", JSONArray(mediaIds))
        if (replyTo != null) body.put("replyTo", replyTo)
        context.commonsApp.api.post("/api/v1/rooms/$roomId/messages", body)
    }

    fun sealAndUpload(context: Context, bytes: ByteArray, mime: String, roomId: String, epoch: Int): JSONObject {
        val (packed, key) = Ec1.sealFile(bytes, mime, "$roomId|$epoch")
        val api = context.commonsApp.api
        val created = api.post("/api/v1/media/uploads", JSONObject().put("kind", "ec1").put("mime", "application/octet-stream").put("size", packed.size))
        api.upload(created.getString("uploadUrl"), packed, "application/octet-stream")
        api.post("/api/v1/media/${created.getString("mediaId")}/complete", JSONObject())
        return JSONObject().put("mediaId", created.getString("mediaId")).put("key", key).put("mime", mime)
    }

    private fun applyPayload(copy: JSONObject, raw: String) {
        val payload = runCatching { JSONObject(raw) }.getOrNull()
        if (payload == null) {
            copy.put("body", raw)
            copy.put("locked", false)
            return
        }
        val kind = payload.optString("t").ifBlank { "text" }
        copy.put("body", payload.optString("body"))
        copy.put("kind", if (kind == "image" || kind == "voice" || kind == "sticker") kind else "ec1")
        copy.put("locked", false)
        val meta = copy.optJSONObject("meta") ?: JSONObject()
        if (payload.optString("stickerId").isNotBlank()) meta.put("stickerId", payload.optString("stickerId"))
        if (payload.optInt("durationMs") > 0) meta.put("durationMs", payload.optInt("durationMs"))
        copy.put("meta", meta)
        val files = payload.optJSONArray("files")
        if (files != null) copy.put("ec1Files", files)
    }

    private fun encode(ident: Ec1Identity): String = JSONObject()
        .put("userId", ident.userId)
        .put("deviceId", ident.deviceId)
        .put("edSk", Ec1.b64(ident.edSk))
        .put("edPk", Ec1.b64(ident.edPk))
        .put("xSk", Ec1.b64(ident.xSk))
        .put("xPk", Ec1.b64(ident.xPk))
        .put("kemSk", Ec1.b64(ident.kemSk))
        .put("kemPk", Ec1.b64(ident.kemPk))
        .toString()

    private fun decode(raw: String): Ec1Identity {
        val obj = JSONObject(raw)
        return Ec1Identity(
            obj.getString("userId"),
            obj.getString("deviceId"),
            Ec1.unb64(obj.getString("edSk")),
            Ec1.unb64(obj.getString("edPk")),
            Ec1.unb64(obj.getString("xSk")),
            Ec1.unb64(obj.getString("xPk")),
            Ec1.unb64(obj.getString("kemSk")),
            Ec1.unb64(obj.getString("kemPk")),
        )
    }
}
