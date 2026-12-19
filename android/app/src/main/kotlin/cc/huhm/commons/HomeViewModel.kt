package cc.huhm.commons

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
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

    private var started = false

    fun load(api: Api) {
        if (started && me != null) {
            refreshMe(api)
            return
        }
        started = true
        viewModelScope.launch { refresh(api) }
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
        viewModelScope.launch {
            val path = "/api/v1/discover?q=${java.net.URLEncoder.encode(query.trim(), "UTF-8")}"
            val next = withContext(Dispatchers.IO) { runCatching { api.get(path) }.getOrNull() } ?: return@launch
            discover = next.arr("communities")
            people = next.arr("people")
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
    }

    private suspend fun refresh(api: Api) {
        loading = me == null
        val result = withContext(Dispatchers.IO) {
            coroutineScope {
                val meJob = async { runCatching { api.get("/api/v1/me") } }
                val chatsJob = async { runCatching { api.get("/api/v1/chats") } }
                val friendsJob = async { runCatching { api.get("/api/v1/friends") } }
                val communitiesJob = async { runCatching { api.get("/api/v1/communities") } }
                val discoverJob = async { runCatching { api.get("/api/v1/discover") } }
                HomeLoad(
                    meJob.await().getOrNull(),
                    chatsJob.await().getOrNull(),
                    friendsJob.await().getOrNull(),
                    communitiesJob.await().getOrNull(),
                    discoverJob.await().getOrNull(),
                )
            }
        }
        result.me?.let { me = it }
        result.chats?.let { chats = it.arr("chats") }
        result.friends?.let {
            friends = it.arr("friends")
            requests = it.arr("requests")
        }
        result.communities?.let { communities = it.arr("mine") }
        result.discover?.let {
            discover = it.arr("communities")
            people = it.arr("people")
        }
        loading = false
    }
}

private data class HomeLoad(
    val me: JSONObject?,
    val chats: JSONObject?,
    val friends: JSONObject?,
    val communities: JSONObject?,
    val discover: JSONObject?,
)
