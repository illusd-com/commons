package cc.huhm.commons

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SignInFailureTest {
    @Test
    fun reauthReportedAsCancelIsStillAnError() {
        assertEquals("intro.reauth", signInFailureKey(USER_CANCELED, "[16] Account reauth failed."))
    }

    @Test
    fun closingTheSheetIsNotAnError() {
        assertNull(signInFailureKey(USER_CANCELED, "[16] Cancelled by user."))
        assertNull(signInFailureKey(USER_CANCELED, "User cancelled the selector"))
        assertNull(signInFailureKey(USER_CANCELED, null))
    }

    @Test
    fun missingSetupAndMissingAccountAreDistinct() {
        assertEquals("intro.config", signInFailureKey("android.credentials.GetCredentialException.TYPE_UNKNOWN", "[28444] Developer console is not set up correctly."))
        assertEquals("intro.missingGoogle", signInFailureKey(NO_CREDENTIAL, "No credentials available"))
        assertEquals("intro.failed", signInFailureKey("android.credentials.GetCredentialException.TYPE_INTERRUPTED", "interrupted"))
    }

    @Test
    fun nonceIsUrlSafe() {
        val nonce = newNonce()
        assertTrue(nonce.length >= 8)
        assertTrue(nonce.none { it == '+' || it == '/' || it == '=' || it.isWhitespace() })
    }
}
