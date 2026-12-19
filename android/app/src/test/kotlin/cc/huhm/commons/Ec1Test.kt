package cc.huhm.commons

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class Ec1Test {
    @Test
    fun wrapsAndOpensAMessage() {
        val alice = Ec1.createIdentity("alice")
        val bob = Ec1.createIdentity("bob")
        assertTrue(Ec1.verifyBundle(alice.bundle()))
        Ec1.restoreIdentity(alice)
        val root = ByteArray(32) { 7 }
        val peers = mapOf(alice.deviceId to alice.bundle().ed25519, bob.deviceId to bob.bundle().ed25519)
        val members = peers.keys.toList()
        val wrap = Ec1.wrap(bob.bundle(), root, Ec1.wrapAad("room-1", 1, members, bob.deviceId))
        Ec1.openRoom("room-1", 1, root, peers, members)
        val packet = Ec1.encrypt("room-1", "alice", 1, """{"t":"text","body":"hello commons"}""".toByteArray())
        Ec1.restoreIdentity(bob)
        Ec1.forgetRoom("room-1")
        val openedRoot = Ec1.unwrap(alice.bundle(), wrap, Ec1.wrapAad("room-1", 1, members, bob.deviceId))
        Ec1.openRoom("room-1", 1, openedRoot, peers, members)
        assertEquals("hello commons", Ec1.decrypt("room-1", 1, packet))
        val again = Ec1.sendSeq("room-1")
        Ec1.openRoom("room-1", 1, openedRoot, peers, members)
        assertEquals(again, Ec1.sendSeq("room-1"))
    }

    @Test
    fun rejectsUnsignedPacket() {
        val alice = Ec1.createIdentity("alice")
        Ec1.restoreIdentity(alice)
        val root = ByteArray(32) { 7 }
        val peers = mapOf(alice.deviceId to alice.bundle().ed25519)
        Ec1.openRoom("room-sig", 1, root, peers)
        val packet = Ec1.encrypt("room-sig", "alice", 1, """{"t":"text","body":"signed"}""".toByteArray())
        val raw = Ec1.unb64(packet)
        val stripped = raw.copyOf(raw.size - 64)
        try {
            Ec1.decrypt("room-sig", 1, Ec1.b64(stripped))
            throw AssertionError("unsigned")
        } catch (err: Ec1Exception) {
            assertTrue(err.code == "version" || err.code == "auth" || err.code == "length")
        }
    }
}
