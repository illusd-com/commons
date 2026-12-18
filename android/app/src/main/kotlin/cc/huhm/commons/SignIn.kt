package cc.huhm.commons

import android.content.Context
import java.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialException
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.IOException
import java.security.SecureRandom

/**
 * Sign-in state lives in a ViewModel so a Credential Manager dialog that recreates
 * the activity cannot drop the result. The composable coroutine scope is cancelled
 * in that case, which used to leave the login screen unchanged.
 */
class SignModel : ViewModel() {
    var error by mutableStateOf("")
        private set
    var busy by mutableStateOf(false)
        private set
    var signedIn by mutableStateOf(false)
        private set

    fun signIn(context: Context) {
        if (busy || signedIn) return
        val api = context.commonsApp.api
        busy = true
        error = ""
        viewModelScope.launch {
            try {
                when (val attempt = requestGoogleToken(context)) {
                    GoogleAttempt.Dismissed -> Unit
                    is GoogleAttempt.Ready -> {
                        withContext(Dispatchers.IO) {
                            val res = api.post(
                                "/api/v1/auth/google",
                                JSONObject().put("idToken", attempt.idToken).put("nonce", attempt.nonce),
                            )
                            api.saveLogin(res)
                        }
                        signedIn = true
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = signInMessage(context, e)
            } finally {
                busy = false
            }
        }
    }
}

internal sealed class GoogleAttempt {
    data class Ready(val idToken: String, val nonce: String) : GoogleAttempt()
    data object Dismissed : GoogleAttempt()
}

internal class GoogleSignInException(val key: String) : Exception(key)

internal const val USER_CANCELED = "android.credentials.GetCredentialException.TYPE_USER_CANCELED"
internal const val NO_CREDENTIAL = "android.credentials.GetCredentialException.TYPE_NO_CREDENTIAL"

/**
 * Maps a Credential Manager failure to a string key.
 * A plain dismissal returns null. "Account reauth failed" is reported as a user
 * cancel by Play Services, and must not be treated as one.
 */
internal fun signInFailureKey(type: String?, message: String?): String? {
    val msg = message.orEmpty()
    val reauth = msg.contains("reauth", ignoreCase = true)
    val setup = msg.contains("Developer console", ignoreCase = true) ||
        msg.contains("DEVELOPER_ERROR", ignoreCase = true) ||
        msg.contains("[284")
    if (type == USER_CANCELED) {
        if (reauth) return "intro.reauth"
        if (setup) return "intro.config"
        if (msg.contains("failed", ignoreCase = true)) return "intro.failed"
        return null
    }
    if (type == NO_CREDENTIAL) return "intro.missingGoogle"
    if (setup) return "intro.config"
    return "intro.failed"
}

internal fun signInMessage(context: Context, error: Throwable): String {
    return when (error) {
        is GoogleSignInException -> context.tr(error.key)
        is ApiException -> {
            val msg = error.message.orEmpty()
            if (msg.isBlank() || msg.startsWith("http ")) context.tr("intro.failed") else msg
        }
        is IOException -> context.tr("intro.offline")
        else -> context.tr("intro.failed")
    }
}

internal fun resolveNotice(context: Context, notice: String): String {
    if (notice.startsWith("intro.") || notice.startsWith("error.") || notice.startsWith("common.")) {
        return context.tr(notice)
    }
    return notice
}

internal fun newNonce(): String {
    val bytes = ByteArray(16)
    SecureRandom().nextBytes(bytes)
    return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
}

/**
 * Button flow, not the one-tap bottom sheet. GetGoogleIdOption shows
 * "choose a saved sign-in" and then closes on accounts that still need
 * confirmation. GetSignInWithGoogleOption can finish that confirmation.
 */
internal suspend fun requestGoogleToken(context: Context): GoogleAttempt {
    val clientId = BuildConfig.GOOGLE_WEB_CLIENT_ID
    if (clientId.isBlank()) throw GoogleSignInException("intro.config")
    val nonce = newNonce()
    val option = GetSignInWithGoogleOption.Builder(clientId).setNonce(nonce).build()
    val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
    try {
        val result = CredentialManager.create(context).getCredential(context, request)
        val cred = result.credential as? CustomCredential ?: throw GoogleSignInException("intro.failed")
        if (cred.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            throw GoogleSignInException("intro.failed")
        }
        val idToken = GoogleIdTokenCredential.createFrom(cred.data).idToken
        if (idToken.isBlank()) throw GoogleSignInException("intro.failed")
        return GoogleAttempt.Ready(idToken, nonce)
    } catch (e: CancellationException) {
        throw e
    } catch (e: GoogleSignInException) {
        throw e
    } catch (e: GetCredentialException) {
        val key = signInFailureKey(e.type, e.message)
        if (key == null) return GoogleAttempt.Dismissed
        throw GoogleSignInException(key)
    }
}
