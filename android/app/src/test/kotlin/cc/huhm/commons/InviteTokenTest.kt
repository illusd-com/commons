package cc.huhm.commons

import org.junit.Assert.assertEquals
import org.junit.Test

class InviteTokenTest {
    @Test
    fun readsAddLink() {
        assertEquals("abc", inviteToken("https://commons.huhm.cc/add/abc"))
        assertEquals("", inviteToken("https://example.com/nope"))
    }
}
