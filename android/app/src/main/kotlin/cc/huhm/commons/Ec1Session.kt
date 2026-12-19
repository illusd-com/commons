package cc.huhm.commons

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKeys
import org.json.JSONObject

object Ec1Session {
    fun ensureIdentity(context: Context, userId: String): Ec1Identity {
        val alias = MasterKeys.getOrCreate(MasterKeys.AES256_GCM_SPEC)
        val prefs = EncryptedSharedPreferences.create(
            "commons_ec1",
            alias,
            context,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM,
        )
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
        val root = Ec1.unwrap(wrapper, wrap, "$roomId|$epoch|${ident.deviceId}")
        val peers = members.associate { it.deviceId to it.ed25519 }
        Ec1.openRoom(roomId, epoch, root, peers)
        return true to epoch
    }

    fun reveal(messages: List<JSONObject>, roomId: String, epoch: Int, enabled: Boolean): List<JSONObject> {
        if (!enabled) return messages
        return messages.map { msg ->
            if (msg.optString("kind") != "ec1" || msg.optString("state") == "recalled") return@map msg
            val body = msg.optString("body")
            val packet = if (body.startsWith("ec1b:")) body.removePrefix("ec1b:") else return@map JSONObject(msg.toString()).put("body", "")
            val copy = JSONObject(msg.toString())
            val plain = runCatching { Ec1.decrypt(roomId, msg.optJSONObject("meta")?.optInt("epoch") ?: epoch, packet) }.getOrNull()
            copy.put("body", plain ?: "")
            copy.put("locked", plain == null)
            copy
        }
    }

    fun sendText(context: Context, roomId: String, userId: String, epoch: Int, body: String, seq: Int, replyTo: String?) {
        val packet = Ec1.encrypt(roomId, userId, epoch, JSONObject().put("t", "text").put("body", body).toString().toByteArray())
        val payload = JSONObject()
            .put("kind", "ec1")
            .put("body", "ec1b:$packet")
            .put("seq", seq)
            .put("epoch", epoch)
            .put("clientMsgId", java.util.UUID.randomUUID().toString())
        if (replyTo != null) payload.put("replyTo", replyTo)
        context.commonsApp.api.post("/api/v1/rooms/$roomId/messages", payload)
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
