package cc.huhm.commons

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

class Ec1InteropTest {
    @Test
    fun opensAWebPacketAndWritesAnAndroidPacket() {
        val webFile = File(System.getenv("EC1_WEB_FIXTURE") ?: "/tmp/ec1-web.json")
        assumeTrue(webFile.exists())
        val web = JSONObject(webFile.readText())
        val bob = ident(web.getJSONObject("bob"))
        val aliceBundle = Ec1Bundle.parse(web.getJSONObject("alice").getJSONObject("bundle"))!!
        Ec1.restoreIdentity(bob)
        val memberArr = web.getJSONArray("members")
        val members = List(memberArr.length()) { memberArr.getString(it) }
        val peers = mapOf(
            web.getJSONObject("alice").getString("deviceId") to web.getJSONObject("alice").getJSONObject("bundle").getString("ed25519"),
            bob.deviceId to bob.bundle().ed25519,
        )
        val root = Ec1.unwrap(aliceBundle, web.getString("wrap"), Ec1.wrapAad(web.getString("roomId"), web.getInt("epoch"), members, bob.deviceId))
        Ec1.openRoom(web.getString("roomId"), web.getInt("epoch"), root, peers, members)
        assertEquals("from-web", Ec1.decrypt(web.getString("roomId"), web.getInt("epoch"), web.getString("packet")))

        val alice = ident(web.getJSONObject("alice"))
        Ec1.restoreIdentity(alice)
        Ec1.openRoom("android-interop", 1, root, peers, members)
        val packet = Ec1.encrypt("android-interop", "interop-alice", 1, """{"t":"text","body":"from-android"}""".toByteArray())
        val bobWrap = Ec1.wrap(bob.bundle(), root, Ec1.wrapAad("android-interop", 1, members, bob.deviceId))
        val out = JSONObject()
            .put("roomId", "android-interop")
            .put("epoch", 1)
            .put("packet", packet)
            .put("wrap", bobWrap)
            .put("alice", web.getJSONObject("alice"))
            .put("bob", web.getJSONObject("bob"))
            .put("members", web.getJSONArray("members"))
        File(System.getenv("EC1_ANDROID_FIXTURE") ?: "/tmp/ec1-android.json").writeText(out.toString())
    }

    private fun ident(obj: JSONObject) = Ec1Identity(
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
