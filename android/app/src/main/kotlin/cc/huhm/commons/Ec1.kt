package cc.huhm.commons

import org.bouncycastle.crypto.agreement.X25519Agreement
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.digests.SHA512Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.kems.MLKEMExtractor
import org.bouncycastle.crypto.kems.MLKEMGenerator
import org.bouncycastle.crypto.modes.ChaCha20Poly1305
import org.bouncycastle.crypto.modes.XChaCha20Poly1305
import org.bouncycastle.crypto.params.AEADParameters
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.KeyParameter
import org.bouncycastle.crypto.params.MLKEMParameters
import org.bouncycastle.crypto.params.MLKEMPrivateKeyParameters
import org.bouncycastle.crypto.params.MLKEMPublicKeyParameters
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PublicKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer
import org.json.JSONObject
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

class Ec1Exception(val code: String) : Exception(code)

data class Ec1Bundle(
    val deviceId: String,
    val ed25519: String,
    val x25519: String,
    val mlkem: String,
    val sig: String,
) {
    fun json(): JSONObject = JSONObject()
        .put("v", 2)
        .put("deviceId", deviceId)
        .put("ed25519", ed25519)
        .put("x25519", x25519)
        .put("mlkem", mlkem)
        .put("sig", sig)

    companion object {
        fun parse(obj: JSONObject): Ec1Bundle? {
            if (obj.optInt("v") != 2) return null
            val bundle = Ec1Bundle(
                obj.optString("deviceId"),
                obj.optString("ed25519"),
                obj.optString("x25519"),
                obj.optString("mlkem"),
                obj.optString("sig"),
            )
            return if (Ec1.verifyBundle(bundle)) bundle else null
        }
    }
}

data class Ec1Identity(
    val userId: String,
    val deviceId: String,
    val edSk: ByteArray,
    val edPk: ByteArray,
    val xSk: ByteArray,
    val xPk: ByteArray,
    val kemSk: ByteArray,
    val kemPk: ByteArray,
) {
    fun bundle(): Ec1Bundle {
        val unsigned = Ec1Bundle(deviceId, Ec1.b64(edPk), Ec1.b64(xPk), Ec1.b64(kemPk), "")
        val sig = Ec1.sign(edSk, Ec1.bundleBytes(unsigned))
        return unsigned.copy(sig = Ec1.b64(sig))
    }
}

private data class Chain(var next: Int, var key: ByteArray)
private data class RoomSession(
    val seed: ByteArray,
    val root: ByteArray,
    val epoch: Int,
    var sendSeq: Int,
    val peers: MutableMap<String, String>,
    val seen: MutableSet<String>,
    val memberDevices: List<String>,
    val chains: MutableMap<String, Chain>,
    val skipped: MutableMap<String, ByteArray>,
)

object Ec1 {
    private val random = SecureRandom()
    private val rooms = mutableMapOf<String, RoomSession>()
    var identity: Ec1Identity? = null
        private set

    fun b64(bytes: ByteArray): String = java.util.Base64.getEncoder().encodeToString(bytes)
    fun unb64(value: String): ByteArray = java.util.Base64.getDecoder().decode(value)

    fun createIdentity(userId: String): Ec1Identity {
        val edSk = ByteArray(32).also { random.nextBytes(it) }
        val x = X25519PrivateKeyParameters(random)
        val kem = org.bouncycastle.crypto.generators.MLKEMKeyPairGenerator()
        kem.init(org.bouncycastle.crypto.params.MLKEMKeyGenerationParameters(random, MLKEMParameters.ml_kem_768))
        val pair = kem.generateKeyPair()
        val kemPk = (pair.public as MLKEMPublicKeyParameters).encoded
        val kemSk = (pair.private as MLKEMPrivateKeyParameters).encoded
        val edPk = ByteArray(32)
        org.bouncycastle.math.ec.rfc8032.Ed25519.generatePublicKey(edSk, 0, edPk, 0)
        val ident = Ec1Identity(userId, java.util.UUID.randomUUID().toString(), edSk, edPk, x.encoded, x.generatePublicKey().encoded, kemSk, kemPk)
        identity = ident
        return ident
    }

    fun restoreIdentity(ident: Ec1Identity) {
        identity = ident
    }

    fun verifyBundle(bundle: Ec1Bundle): Boolean {
        return try {
            val ed = unb64(bundle.ed25519)
            val x = unb64(bundle.x25519)
            val kem = unb64(bundle.mlkem)
            val sig = unb64(bundle.sig)
            if (bundle.deviceId.isBlank() || ed.size != 32 || x.size != 32 || kem.size != 1184 || sig.size != 64) return false
            verify(ed, bundleBytes(bundle), sig)
        } catch (_: Exception) {
            false
        }
    }

    fun bundleBytes(bundle: Ec1Bundle): ByteArray =
        "commons-ec1-v2-id\u0000${bundle.deviceId}\u0000".toByteArray() + unb64(bundle.ed25519) + unb64(bundle.x25519) + unb64(bundle.mlkem)

    fun wrapAad(roomId: String, epoch: Int, memberDevices: Collection<String>, deviceId: String): String =
        "$roomId|$epoch|${memberDevices.sorted().joinToString(",")}|$deviceId"

    fun openRoom(roomId: String, epoch: Int, root: ByteArray, peers: Map<String, String>, memberDevices: Collection<String> = peers.keys, sendSeq: Int = 0) {
        val existing = rooms[roomId]
        if (existing != null && existing.epoch == epoch) {
            for ((device, ed) in peers) {
                val prev = existing.peers[device]
                if (prev != null && prev != ed) throw Ec1Exception("identity")
                existing.peers[device] = ed
            }
            return
        }
        val bound = memberDevices.sorted()
        val mixed = hkdf(root, bound.joinToString("|").toByteArray(), "commons-ec1-v2-treekem".toByteArray(), 32)
        rooms[roomId] = RoomSession(root.copyOf(), mixed, epoch, sendSeq, peers.toMutableMap(), mutableSetOf(), bound, mutableMapOf(), mutableMapOf())
    }

    fun forgetRoom(roomId: String) {
        rooms.remove(roomId)
    }

    fun sendSeq(roomId: String): Int = rooms[roomId]?.sendSeq ?: 0

    fun restoreSendSeq(roomId: String, seq: Int) {
        rooms[roomId]?.let { if (seq > it.sendSeq) it.sendSeq = seq }
    }

    fun wrap(peer: Ec1Bundle, root: ByteArray, aad: String): String {
        val me = identity ?: throw Ec1Exception("identity")
        if (!verifyBundle(peer)) throw Ec1Exception("identity")
        val eph = X25519PrivateKeyParameters(random)
        val ssX = x25519(eph.encoded, unb64(peer.x25519))
        val kemPub = MLKEMPublicKeyParameters(MLKEMParameters.ml_kem_768, unb64(peer.mlkem))
        val encapsulated = MLKEMGenerator(random).generateEncapsulated(kemPub)
        val salt = ByteArray(32).also { random.nextBytes(it) }
        val nonce = ByteArray(12).also { random.nextBytes(it) }
        val key = hkdf(ssX + encapsulated.secret, salt, "commons-ec1-v2-wrap\u0000$aad".toByteArray(), 32)
        val ct = aes(key, nonce, root, aad.toByteArray(), true)
        val body = "EC1W2".toByteArray() + eph.generatePublicKey().encoded + encapsulated.encapsulation + salt + nonce + ct
        val sig = sign(me.edSk, body + aad.toByteArray())
        return b64(body + sig)
    }

    fun unwrap(peer: Ec1Bundle, wrap: String, aad: String): ByteArray {
        val me = identity ?: throw Ec1Exception("identity")
        if (!verifyBundle(peer)) throw Ec1Exception("identity")
        val packed = unb64(wrap)
        if (packed.size < 5 + 32 + 1088 + 32 + 12 + 16 + 64) throw Ec1Exception("auth")
        if (!packed.copyOfRange(0, 5).contentEquals("EC1W2".toByteArray())) throw Ec1Exception("version")
        val eph = packed.copyOfRange(5, 37)
        val kemCt = packed.copyOfRange(37, 1125)
        val salt = packed.copyOfRange(1125, 1157)
        val nonce = packed.copyOfRange(1157, 1169)
        val sig = packed.copyOfRange(packed.size - 64, packed.size)
        val ct = packed.copyOfRange(1169, packed.size - 64)
        val body = packed.copyOfRange(0, packed.size - 64)
        if (!verify(unb64(peer.ed25519), body + aad.toByteArray(), sig)) throw Ec1Exception("auth")
        val ssX = x25519(me.xSk, eph)
        val ssK = MLKEMExtractor(MLKEMPrivateKeyParameters(MLKEMParameters.ml_kem_768, me.kemSk)).extractSecret(kemCt)
        val key = hkdf(ssX + ssK, salt, "commons-ec1-v2-wrap\u0000$aad".toByteArray(), 32)
        return aes(key, nonce, ct, aad.toByteArray(), false)
    }

    fun encrypt(roomId: String, userId: String, epoch: Int, plain: ByteArray): String {
        val me = identity ?: throw Ec1Exception("identity")
        val room = rooms[roomId] ?: throw Ec1Exception("session")
        if (room.epoch != epoch) throw Ec1Exception("epoch")
        room.sendSeq += 1
        val seq = room.sendSeq
        val msgKey = messageKey(room, roomId, me.deviceId, seq)
        val salt = ByteArray(32).also { random.nextBytes(it) }
        val material = derive(msgKey, salt, me.deviceId, roomId, epoch, seq)
        val header = header(material.recipe, me.deviceId, roomId, epoch, seq, salt)
        val innerHeader = innerHeader(userId, me.deviceId)
        val frame = pad(plain)
        val innerAes = material.recipe == 1 || material.recipe == 2
        val innerCt = aead(material.recipe, false, material.innerKey, material.innerIv, frame, domain(innerHeader, material.recipe, "inner"), true)
        val inner = innerHeader + nonceSlot(innerAes, if (innerAes) material.innerIv.copyOf(12) else material.innerIv) + innerCt
        val outerCt = aead(material.recipe, true, material.outerKey, material.outerIv, inner, domain(header, material.recipe, "outer"), true)
        val unsigned = header + nonceSlot(material.recipe == 0 || material.recipe == 3, if (material.recipe == 0 || material.recipe == 3) material.outerIv.copyOf(12) else material.outerIv) + outerCt
        val packet = unsigned + sign(me.edSk, "commons-ec1-v2-packet\u0000".toByteArray() + unsigned)
        return b64(packet)
    }

    fun decrypt(roomId: String, epoch: Int, packetB64: String): String = jsonBody(decryptRaw(roomId, epoch, packetB64))

    fun decryptRaw(roomId: String, epoch: Int, packetB64: String): String {
        val me = identity ?: throw Ec1Exception("identity")
        val room = rooms[roomId] ?: throw Ec1Exception("session")
        val packet = unb64(packetB64)
        if (packet.size < 196 || packet[0] != 0xe1.toByte() || packet[1] != 0xc1.toByte() || packet[2] != 0x02.toByte()) throw Ec1Exception("version")
        val recipe = packet[3].toInt() and 255
        if (recipe > 3) throw Ec1Exception("recipe")
        val packetEpoch = u64(packet, 52).toInt()
        val seq = u64(packet, 60).toInt()
        if (packetEpoch != epoch || seq < 1) throw Ec1Exception("epoch")
        if (!packet.copyOfRange(36, 52).contentEquals(channelHash(roomId))) throw Ec1Exception("auth")
        val route = packet.copyOfRange(4, 36)
        val sender = (room.peers.keys + me.deviceId).firstOrNull { route.contentEquals(routeHash(it)) } ?: throw Ec1Exception("identity")
        val signed = packet.copyOfRange(0, packet.size - 64)
        val signature = packet.copyOfRange(packet.size - 64, packet.size)
        val senderEd = if (sender == me.deviceId) me.edPk else room.peers[sender]?.let { unb64(it) } ?: throw Ec1Exception("identity")
        if (senderEd.size != 32 || !verify(senderEd, "commons-ec1-v2-packet\u0000".toByteArray() + signed, signature)) throw Ec1Exception("auth")
        val slot = "$sender:$seq"
        if (slot in room.seen) throw Ec1Exception("replay")
        val salt = packet.copyOfRange(68, 100)
        val msgKey = messageKey(room, roomId, sender, seq)
        val material = derive(msgKey, salt, sender, roomId, epoch, seq)
        if (material.recipe != recipe) throw Ec1Exception("recipe")
        val outerAes = recipe == 0 || recipe == 3
        val outerNonce = readNonce(packet.copyOfRange(108, 132), outerAes)
        val expectOuter = if (outerAes) material.outerIv.copyOf(12) else material.outerIv
        if (!outerNonce.contentEquals(expectOuter)) throw Ec1Exception("auth")
        val header = packet.copyOfRange(0, 108)
        val innerBuf = aead(recipe, true, material.outerKey, material.outerIv, packet.copyOfRange(132, packet.size - 64), domain(header, recipe, "outer"), false)
        val decoded = splitInner(innerBuf)
        if (decoded.deviceId != sender) throw Ec1Exception("auth")
        val innerAes = recipe == 1 || recipe == 2
        val innerNonce = readNonce(decoded.nonce, innerAes)
        val expectInner = if (innerAes) material.innerIv.copyOf(12) else material.innerIv
        if (!innerNonce.contentEquals(expectInner)) throw Ec1Exception("auth")
        val frame = aead(recipe, false, material.innerKey, material.innerIv, decoded.ciphertext, domain(decoded.header, recipe, "inner"), false)
        val plain = unpad(frame)
        room.seen.add(slot)
        return String(plain, Charsets.UTF_8)
    }

    private fun jsonBody(raw: String): String {
        val key = "\"body\""
        val at = raw.indexOf(key)
        if (at < 0) return ""
        val colon = raw.indexOf(':', at + key.length)
        val start = raw.indexOf('"', colon + 1)
        if (colon < 0 || start < 0) return ""
        val out = StringBuilder()
        var i = start + 1
        while (i < raw.length) {
            val ch = raw[i]
            if (ch == '"') return out.toString()
            if (ch == '\\' && i + 1 < raw.length) {
                val next = raw[i + 1]
                out.append(
                    when (next) {
                        'n' -> '\n'
                        'r' -> '\r'
                        't' -> '\t'
                        '"' -> '"'
                        '\\' -> '\\'
                        '/' -> '/'
                        'u' -> {
                            val hex = raw.substring(i + 2, (i + 6).coerceAtMost(raw.length))
                            i += 4
                            hex.toIntOrNull(16)?.toChar() ?: next
                        }
                        else -> next
                    },
                )
                i += 2
            } else {
                out.append(ch)
                i += 1
            }
        }
        return ""
    }

    private data class Material(val recipe: Int, val innerKey: ByteArray, val innerIv: ByteArray, val outerKey: ByteArray, val outerIv: ByteArray)
    private data class Inner(val header: ByteArray, val nonce: ByteArray, val ciphertext: ByteArray, val deviceId: String)

    private fun derive(msgKey: ByteArray, salt: ByteArray, deviceId: String, roomId: String, epoch: Int, seq: Int): Material {
        val info = "commons-ec1-v2-recipe".toByteArray() + deviceId.toByteArray() + roomId.toByteArray() + u64bytes(epoch) + u64bytes(seq)
        val out = hkdf(msgKey, salt, info, 160)
        return Material(out[0].toInt() and 3, out.copyOfRange(1, 33), out.copyOfRange(33, 57), out.copyOfRange(57, 89), out.copyOfRange(89, 113))
    }

    private fun messageKey(room: RoomSession, roomId: String, deviceId: String, seq: Int): ByteArray {
        room.skipped.remove("$deviceId:$seq")?.let { return it }
        val chain = room.chains.getOrPut(deviceId) {
            Chain(1, hkdf(room.root, "chain\u0000$roomId\u0000$deviceId".toByteArray(), "commons-ec1-v2-chain".toByteArray(), 32))
        }
        if (seq < chain.next || seq - chain.next > 200) throw Ec1Exception("seq")
        var msg = ByteArray(32)
        while (chain.next <= seq) {
            val i = chain.next
            msg = hkdf(chain.key, i.toString().toByteArray(), "commons-ec1-v2-msg".toByteArray(), 32)
            chain.key = hkdf(chain.key, i.toString().toByteArray(), "commons-ec1-v2-next".toByteArray(), 32)
            if (i < seq) room.skipped["$deviceId:$i"] = msg
            chain.next = i + 1
        }
        return msg
    }

    private fun header(recipe: Int, deviceId: String, roomId: String, epoch: Int, seq: Int, salt: ByteArray): ByteArray {
        val out = ByteArray(108)
        out[0] = 0xe1.toByte()
        out[1] = 0xc1.toByte()
        out[2] = 0x02
        out[3] = recipe.toByte()
        routeHash(deviceId).copyInto(out, 4)
        channelHash(roomId).copyInto(out, 36)
        u64bytes(epoch).copyInto(out, 52)
        u64bytes(seq).copyInto(out, 60)
        salt.copyInto(out, 68)
        u64bytes((System.currentTimeMillis() / 60000L).toInt()).copyInto(out, 100)
        return out
    }

    private fun innerHeader(userId: String, deviceId: String): ByteArray {
        val user = userId.toByteArray()
        val device = deviceId.toByteArray()
        val out = ByteArray(2 + user.size + 2 + device.size + 8 + 1)
        out[0] = (user.size shr 8).toByte()
        out[1] = user.size.toByte()
        user.copyInto(out, 2)
        val at = 2 + user.size
        out[at] = (device.size shr 8).toByte()
        out[at + 1] = device.size.toByte()
        device.copyInto(out, at + 2)
        ByteBuffer.wrap(out, out.size - 9, 8).order(ByteOrder.BIG_ENDIAN).putLong(System.currentTimeMillis())
        out[out.size - 1] = 1
        return out
    }

    private fun splitInner(buf: ByteArray): Inner {
        if (buf.size < 2 + 1 + 2 + 1 + 8 + 1 + 24 + 16) throw Ec1Exception("length")
        val userLen = ((buf[0].toInt() and 255) shl 8) or (buf[1].toInt() and 255)
        if (userLen < 1 || userLen > 80 || 2 + userLen + 2 > buf.size) throw Ec1Exception("length")
        val deviceAt = 2 + userLen
        val deviceLen = ((buf[deviceAt].toInt() and 255) shl 8) or (buf[deviceAt + 1].toInt() and 255)
        val headLen = 2 + userLen + 2 + deviceLen + 8 + 1
        if (deviceLen < 1 || deviceLen > 80 || headLen + 24 + 16 > buf.size) throw Ec1Exception("length")
        val deviceId = String(buf, deviceAt + 2, deviceLen, Charsets.UTF_8)
        return Inner(buf.copyOfRange(0, headLen), buf.copyOfRange(headLen, headLen + 24), buf.copyOfRange(headLen + 24, buf.size), deviceId)
    }

    fun sealFile(bytes: ByteArray, mime: String, aad: String): Pair<ByteArray, String> {
        val raw = ByteArray(32).also { random.nextBytes(it) }
        val nonce = ByteArray(12).also { random.nextBytes(it) }
        val key = hkdf(raw, nonce, "commons-ec1-v2-file\u0000$aad".toByteArray(), 32)
        val ct = aes(key, nonce, bytes, "$aad\u0000$mime".toByteArray(), true)
        return (nonce + ct) to b64(raw)
    }

    fun openFile(packed: ByteArray, keyB64: String, mime: String, aad: String): ByteArray {
        if (packed.size < 12 + 16) throw Ec1Exception("auth")
        val nonce = packed.copyOfRange(0, 12)
        val key = hkdf(unb64(keyB64), nonce, "commons-ec1-v2-file\u0000$aad".toByteArray(), 32)
        return aes(key, nonce, packed.copyOfRange(12, packed.size), "$aad\u0000$mime".toByteArray(), false)
    }

    private fun pad(plain: ByteArray): ByteArray {
        if (plain.isEmpty()) throw Ec1Exception("length")
        val buckets = intArrayOf(128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 196608, 262144)
        val need = 4 + plain.size
        val size = buckets.firstOrNull { need <= it } ?: throw Ec1Exception("length")
        val frame = ByteArray(size).also { random.nextBytes(it) }
        frame[0] = (plain.size ushr 24).toByte()
        frame[1] = (plain.size ushr 16).toByte()
        frame[2] = (plain.size ushr 8).toByte()
        frame[3] = plain.size.toByte()
        plain.copyInto(frame, 4)
        return frame
    }

    private fun unpad(frame: ByteArray): ByteArray {
        if (frame.size < 4) throw Ec1Exception("pad")
        val n = ((frame[0].toInt() and 255) shl 24) or ((frame[1].toInt() and 255) shl 16) or ((frame[2].toInt() and 255) shl 8) or (frame[3].toInt() and 255)
        if (n < 1 || n > frame.size - 4) throw Ec1Exception("pad")
        return frame.copyOfRange(4, 4 + n)
    }

    private fun nonceSlot(aes: Boolean, nonce: ByteArray): ByteArray {
        val slot = ByteArray(24)
        nonce.copyInto(slot)
        if (aes && nonce.size != 12) throw Ec1Exception("auth")
        return slot
    }

    private fun readNonce(slot: ByteArray, aes: Boolean): ByteArray {
        if (aes) {
            for (i in 12 until 24) if (slot[i] != 0.toByte()) throw Ec1Exception("auth")
            return slot.copyOf(12)
        }
        return slot
    }

    private fun domain(base: ByteArray, recipe: Int, layer: String) = base + "\u0000commons-ec1-v2-$layer-r$recipe".toByteArray()

    private fun aead(recipe: Int, outer: Boolean, key: ByteArray, iv: ByteArray, data: ByteArray, aad: ByteArray, encrypt: Boolean): ByteArray {
        val aes = if (outer) recipe == 0 || recipe == 3 else recipe == 1
        val xchacha = if (outer) !(recipe == 0 || recipe == 3) else recipe == 0 || recipe == 3
        return when {
            aes -> aes(key, iv.copyOf(12), data, aad, encrypt)
            xchacha -> stream(XChaCha20Poly1305(), key, iv.copyOf(24), data, aad, encrypt)
            else -> stream(ChaCha20Poly1305(), key, iv.copyOf(12), data, aad, encrypt)
        }
    }

    private fun stream(cipher: org.bouncycastle.crypto.modes.AEADCipher, key: ByteArray, nonce: ByteArray, data: ByteArray, aad: ByteArray, encrypt: Boolean): ByteArray {
        cipher.init(encrypt, AEADParameters(KeyParameter(key), 128, nonce, aad))
        val out = ByteArray(cipher.getOutputSize(data.size))
        val n = cipher.processBytes(data, 0, data.size, out, 0)
        val m = cipher.doFinal(out, n)
        return out.copyOf(n + m)
    }

    private fun aes(key: ByteArray, nonce: ByteArray, data: ByteArray, aad: ByteArray, encrypt: Boolean): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(if (encrypt) Cipher.ENCRYPT_MODE else Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, nonce))
        cipher.updateAAD(aad)
        return cipher.doFinal(data)
    }

    private fun hkdf(ikm: ByteArray, salt: ByteArray, info: ByteArray, length: Int): ByteArray {
        val hkdf = HKDFBytesGenerator(SHA512Digest())
        hkdf.init(HKDFParameters(ikm, salt, info))
        val out = ByteArray(length)
        hkdf.generateBytes(out, 0, length)
        return out
    }

    private fun x25519(secret: ByteArray, peer: ByteArray): ByteArray {
        val agreement = X25519Agreement()
        agreement.init(X25519PrivateKeyParameters(secret, 0))
        val out = ByteArray(32)
        agreement.calculateAgreement(X25519PublicKeyParameters(peer, 0), out, 0)
        return out
    }

    fun sign(secret: ByteArray, data: ByteArray): ByteArray {
        val signer = Ed25519Signer()
        signer.init(true, org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters(secret, 0))
        signer.update(data, 0, data.size)
        return signer.generateSignature()
    }

    private fun verify(publicKey: ByteArray, data: ByteArray, sig: ByteArray): Boolean {
        val signer = Ed25519Signer()
        signer.init(false, org.bouncycastle.crypto.params.Ed25519PublicKeyParameters(publicKey, 0))
        signer.update(data, 0, data.size)
        return signer.verifySignature(sig)
    }

    private fun routeHash(deviceId: String) = MessageDigest.getInstance("SHA-256").digest("device\u0000$deviceId".toByteArray())
    private fun channelHash(roomId: String) = MessageDigest.getInstance("SHA-256").digest("channel\u0000$roomId".toByteArray()).copyOf(16)

    private fun u64(buf: ByteArray, offset: Int): Long = ByteBuffer.wrap(buf, offset, 8).order(ByteOrder.BIG_ENDIAN).long
    private fun u64bytes(value: Int): ByteArray = ByteBuffer.allocate(8).order(ByteOrder.BIG_ENDIAN).putLong(value.toLong()).array()
}
