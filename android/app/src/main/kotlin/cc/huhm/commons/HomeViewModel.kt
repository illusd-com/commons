package cc.huhm.commons

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Home lists live here so navigating to Settings and back cannot drop [me]
 * back to null. The five boot calls run together, and a single failure leaves
 * the other lists intact.
 */
class HomeViewModel : ViewModel() {
    var me by mutableStateOf<JSONObject?>(null)
        private set
    var chats by mutableStateOf(listOf<JSONObject>())
        private set
    var friends by mutableStateOf(listOf<JSONObject>())
        private set
    var requests by mutableStateOf(listOf<JSONObject>())
        private set
    var communities by mutableStateOf(listOf<JSONObject>())
        private set
    var discover by mutableStateOf(listOf<JSONObject>())
        private set
    var people by mutableStateOf(listOf<JSONObject>())
        private set
    var loading by mutableStateOf(true)
        private set
    var discovering by mutableStateOf(false)
        private set

    private var started = false
    private var discoverSeq = 0

    fun seedMe(next: JSONObject) {
        me = next
        loading = false
    }

    fun load(api: Api) {
        if (started && me != null) {
            refreshMe(api)
            return
        }
        started = true
        refresh(api)
    }

    fun refreshMe(api: Api) {
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/me") }.getOrNull() }
            if (next != null) me = next
        }
    }

    fun refreshChats(api: Api) {
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/chats").arr("chats") }.getOrNull() }
            if (next != null) chats = next
        }
    }

    fun refreshFriends(api: Api) {
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/friends") }.getOrNull() } ?: return@launch
            friends = next.arr("friends")
            requests = next.arr("requests")
        }
    }

    fun refreshCommunities(api: Api) {
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/communities").arr("mine") }.getOrNull() }
            if (next != null) communities = next
        }
    }

    fun searchDiscover(api: Api, query: String) {
        val seq = ++discoverSeq
        discovering = true
        viewModelScope.launch {
            try {
                val path = "/api/v1/discover?q=${java.net.URLEncoder.encode(query.trim(), "UTF-8")}"
                val next = withContext(Dispatchers.IO) { runCatching { api.get(path) }.getOrNull() } ?: return@launch
                if (seq != discoverSeq) return@launch
                discover = next.arr("communities")
                people = next.arr("people")
            } finally {
                if (seq == discoverSeq) discovering = false
            }
        }
    }

    fun clear() {
        started = false
        me = null
        chats = emptyList()
        friends = emptyList()
        requests = emptyList()
        communities = emptyList()
        discover = emptyList()
        people = emptyList()
        loading = true
        discovering = false
    }

    private fun refresh(api: Api) {
        if (me == null) loading = true
        var pendingCore = 2
        fun coreDone() {
            pendingCore -= 1
            if (pendingCore <= 0) loading = false
        }
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/me") }.getOrNull() }
            if (next != null) {
                me = next
                loading = false
            }
            coreDone()
        }
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/chats") }.getOrNull() }
            if (next != null) {
                chats = next.arr("chats")
                loading = false
            }
            coreDone()
        }
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/friends") }.getOrNull() } ?: return@launch
            friends = next.arr("friends")
            requests = next.arr("requests")
        }
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/communities").arr("mine") }.getOrNull() }
            if (next != null) communities = next
        }
        viewModelScope.launch {
            val next = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/discover") }.getOrNull() } ?: return@launch
            discover = next.arr("communities")
            people = next.arr("people")
        }
    }
}
