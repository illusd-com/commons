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
        val wrap = Ec1.wrap(bob.bundle(), root, "room-1|1|${bob.deviceId}")
        Ec1.openRoom("room-1", 1, root, peers)
        val packet = Ec1.encrypt("room-1", "alice", 1, """{"t":"text","body":"hello commons"}""".toByteArray())
        Ec1.restoreIdentity(bob)
        val openedRoot = Ec1.unwrap(alice.bundle(), wrap, "room-1|1|${bob.deviceId}")
        Ec1.openRoom("room-1", 1, openedRoot, peers)
        assertEquals("hello commons", Ec1.decrypt("room-1", 1, packet))
    }
}
