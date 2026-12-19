package cc.huhm.commons

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

@Composable
fun Community(nav: NavHostController, id: String) {
    val context = androidx.compose.ui.platform.LocalContext.current
    var info by remember { mutableStateOf<JSONObject?>(null) }
    var polls by remember { mutableStateOf(listOf<JSONObject>()) }
    var events by remember { mutableStateOf(listOf<JSONObject>()) }
    var members by remember { mutableStateOf(listOf<JSONObject>()) }
    var announcements by remember { mutableStateOf(listOf<JSONObject>()) }
    var reports by remember { mutableStateOf(listOf<JSONObject>()) }
    var announce by remember { mutableStateOf(TextFieldValue("")) }
    val scope = rememberCoroutineScope()
    suspend fun reload() {
        val api = context.commonsApp.api
        info = withContext(Dispatchers.IO) { api.get("/api/v1/communities/$id") }
        val joined = info?.optJSONObject("membership")?.optString("status") == "active"
        if (!joined) return
        polls = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/communities/$id/polls").arr("polls") }.getOrDefault(emptyList()) }
        events = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/communities/$id/events").arr("events") }.getOrDefault(emptyList()) }
        members = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/communities/$id/members").arr("members") }.getOrDefault(emptyList()) }
        reports = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/communities/$id/reports").arr("reports") }.getOrDefault(emptyList()) }
        val rooms = info?.optJSONArray("rooms")
        val pinned = mutableListOf<JSONObject>()
        if (rooms != null) {
            for (i in 0 until rooms.length()) {
                val roomId = rooms.getJSONObject(i).optString("id")
                val room = withContext(Dispatchers.IO) { runCatching { api.get("/api/v1/rooms/$roomId") }.getOrNull() } ?: continue
                val ids = room.optJSONArray("pinned") ?: continue
                val messages = room.arr("messages")
                for (p in 0 until ids.length()) {
                    messages.find { it.optString("id") == ids.optString(p) }?.let { pinned.add(it) }
                }
            }
        }
        announcements = pinned
    }
    LaunchedEffect(id) { reload() }
    val community = info?.optJSONObject("community")
    val role = info?.optJSONObject("membership")?.optString("role").orEmpty()
    val staff = role == "owner" || role == "admin" || role == "mod"
    val joined = info?.optJSONObject("membership")?.optString("status") == "active"
    val rooms = info?.optJSONArray("rooms")
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(community?.optString("name").orEmpty().ifBlank { context.tr("tabs.communities") }, { nav.popBackStack() })
        LazyColumn(Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item(key = "community-name") {
                Text(community?.optString("name").orEmpty(), fontSize = 28.sp, fontFamily = commonsSans())
            }
            item(key = "community-description") {
                Text(community?.optString("description").orEmpty(), fontFamily = commonsSans(), color = LocalPalette.current.mute)
            }
            val rules = community?.optString("rules").orEmpty()
            if (rules.isNotBlank()) {
                item(key = "community-rules-label") { Section(context.tr("communities.rules")) }
                item(key = "community-rules") {
                    Text(rules, fontFamily = commonsSans(), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(14.dp))
                }
            }
            if (!joined) {
                item(key = "community-join") {
                    InkButton(onClick = { scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/communities/$id/join", JSONObject().put("acceptRules", true)) }; reload() } }) {
                        Text(if (rules.isNotBlank()) context.tr("communities.acceptRules") else context.tr("communities.join"))
                    }
                }
            } else {
                item(key = "community-rooms-label") { Section(context.tr("communities.rooms")) }
                if (rooms != null) {
                    items(rooms.length(), key = { i -> rooms.getJSONObject(i).optString("id").ifBlank { "room-$i" } }) { i ->
                        val room = rooms.getJSONObject(i)
                        Text(room.optString("name"), modifier = Modifier.clickable {
                            val roomId = room.optString("id")
                            if (roomId.isNotBlank()) nav.navigate("chat/$roomId")
                        }.padding(vertical = 6.dp), fontFamily = commonsSans())
                    }
                }
                item(key = "community-announcements-label") { Section(context.tr("communities.announcements")) }
                if (announcements.isEmpty()) {
                    item(key = "community-announcements-empty") {
                        Text(context.tr("discover.empty"), color = LocalPalette.current.mute, fontFamily = commonsSans())
                    }
                }
                itemsIndexed(announcements, key = { i, note -> note.optString("id").ifBlank { "announce-$i" } }) { _, note ->
                    Text(note.optString("body"), fontFamily = commonsSans(), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(18.dp)).padding(12.dp))
                }
                if (staff) {
                    item(key = "community-announce-compose") {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            BasicTextField(
                                announce,
                                { announce = it },
                                textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()),
                                modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp),
                            )
                            InkButton(onClick = {
                                val body = announce.text.trim()
                                val roomId = info?.optJSONArray("rooms")?.optJSONObject(0)?.optString("id").orEmpty()
                                if (body.isBlank() || roomId.isBlank()) return@InkButton
                                scope.launch {
                                    withContext(Dispatchers.IO) {
                                        val posted = context.commonsApp.api.post(
                                            "/api/v1/rooms/$roomId/messages",
                                            JSONObject().put("kind", "text").put("body", body).put("clientMsgId", java.util.UUID.randomUUID().toString()),
                                        )
                                        context.commonsApp.api.post("/api/v1/messages/${posted.getString("id")}", JSONObject().put("action", "pin"))
                                    }
                                    announce = TextFieldValue("")
                                    reload()
                                }
                            }) { Text(context.tr("communities.postAnnounce")) }
                        }
                    }
                }
                item(key = "community-polls-label") { Section(context.tr("communities.polls")) }
                itemsIndexed(polls, key = { i, poll -> poll.optString("id").ifBlank { "poll-$i" } }) { _, poll ->
                    Column {
                        Text(poll.optString("question"), fontFamily = commonsSans(), fontWeight = FontWeight.Medium)
                        val options = poll.optJSONArray("options")
                        if (options != null) for (i in 0 until options.length()) {
                            Text(options.getString(i), modifier = Modifier.clickable {
                                scope.launch {
                                    withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/polls/${poll.getString("id")}/votes", JSONObject().put("optionIndex", i)) }
                                    reload()
                                }
                            }.padding(vertical = 4.dp), fontFamily = commonsSans())
                        }
                    }
                }
                item(key = "community-events-label") { Section(context.tr("communities.events")) }
                itemsIndexed(events, key = { i, event -> event.optString("id").ifBlank { "event-$i" } }) { _, event ->
                    Column {
                        Text(event.optString("title") + " · " + DateFormat.getDateTimeInstance().format(Date(event.optLong("startsAt"))), fontFamily = commonsSans())
                        Row {
                            listOf("going" to "communities.rsvpGoing", "maybe" to "communities.rsvpMaybe", "no" to "communities.rsvpNo").forEach { (status, key) ->
                                Text(context.tr(key), modifier = Modifier.clickable {
                                    scope.launch {
                                        withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/events/${event.getString("id")}/rsvp", JSONObject().put("status", status)) }
                                        if (status != "no") scheduleEventReminder(context, event.getString("id"), event.optString("title"), event.optLong("startsAt"))
                                        reload()
                                    }
                                }.padding(8.dp), color = commonsInk(), fontFamily = commonsSans())
                            }
                        }
                    }
                }
                item(key = "community-members-label") { Section(context.tr("communities.members")) }
                itemsIndexed(members, key = { i, member ->
                    member.optString("id").ifBlank { member.optString("identityId") }.ifBlank { "member-$i" }
                }) { _, member ->
                    val memberRole = member.optString("role").ifBlank { "member" }
                    Column(Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                        Text((member.optString("nickname").ifBlank { member.optString("displayName") }) + " · " + context.tr("communities.$memberRole"), fontFamily = commonsSans())
                        if (staff && memberRole == "member") {
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                listOf("mute" to "communities.muteUser", "kick" to "communities.kick", "ban" to "communities.ban").forEach { (action, key) ->
                                    Text(context.tr(key), color = commonsInk(), fontFamily = commonsSans(), modifier = Modifier.clickable {
                                        scope.launch {
                                            withContext(Dispatchers.IO) {
                                                context.commonsApp.api.post(
                                                    "/api/v1/moderation",
                                                    JSONObject().put("action", action).put("identityId", member.getString("identityId")).put("communityId", id).put("scope", id),
                                                )
                                            }
                                            reload()
                                        }
                                    }.padding(vertical = 4.dp))
                                }
                            }
                        }
                    }
                }
                if (staff) {
                    item(key = "community-reports-label") { Section(context.tr("admin.reports")) }
                    if (reports.isEmpty()) {
                        item(key = "community-reports-empty") {
                            Text(context.tr("notifications.empty"), color = LocalPalette.current.mute, fontFamily = commonsSans())
                        }
                    }
                    itemsIndexed(reports, key = { i, report -> report.optString("id").ifBlank { report.optString("messageId") }.ifBlank { "report-$i" } }) { _, report ->
                        Column(Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(18.dp)).padding(12.dp)) {
                            Text(report.optString("body").ifBlank { report.optString("reason") }, fontFamily = commonsSans())
                            Text(context.tr("admin.restore"), modifier = Modifier.clickable {
                                scope.launch {
                                    withContext(Dispatchers.IO) {
                                        context.commonsApp.api.post("/api/v1/messages/${report.getString("messageId")}", JSONObject().put("action", "restore"))
                                    }
                                    reload()
                                }
                            }.padding(top = 6.dp), fontFamily = commonsSans())
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Section(title: String) {
    Text(title, fontWeight = FontWeight.SemiBold, fontFamily = commonsSans(), fontSize = 18.sp, modifier = Modifier.padding(top = 10.dp))
}
