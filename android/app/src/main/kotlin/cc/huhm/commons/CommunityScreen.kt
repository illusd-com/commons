package cc.huhm.commons

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

@Composable
fun Community(nav: NavHostController, id: String) {
    val context = LocalContext.current
    var info by remember { mutableStateOf<JSONObject?>(null) }
    var polls by remember { mutableStateOf(listOf<JSONObject>()) }
    var events by remember { mutableStateOf(listOf<JSONObject>()) }
    var members by remember { mutableStateOf(listOf<JSONObject>()) }
    var announcements by remember { mutableStateOf(listOf<JSONObject>()) }
    var reports by remember { mutableStateOf(listOf<JSONObject>()) }
    var announce by remember { mutableStateOf("") }
    var roomName by remember { mutableStateOf("") }
    var pollQuestion by remember { mutableStateOf("") }
    var pollOptions by remember { mutableStateOf("") }
    var eventTitle by remember { mutableStateOf("") }
    var eventPlace by remember { mutableStateOf("") }
    var creatingRoom by remember { mutableStateOf(false) }
    var creatingPoll by remember { mutableStateOf(false) }
    var creatingEvent by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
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
    val rules = community?.optString("rules").orEmpty()
    val owner = role == "owner"
    Column(Modifier.fillMaxSize().background(commonsPaper()).statusBarsPadding().navigationBarsPadding()) {
        TopBar(community?.optString("name").orEmpty().ifBlank { context.tr("tabs.communities") }, { nav.popBackStack() })
        LazyColumn(
            Modifier.fillMaxSize().clipToBounds().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            item(key = "community-hero") {
                SurfaceCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        AvatarFace(community?.optString("name").orEmpty(), community?.optString("avatarMediaId"), 64.dp)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text(community?.optString("name").orEmpty(), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 22.sp, letterSpacing = (-0.4).sp)
                            val meta = listOfNotNull(
                                community?.optString("category")?.takeIf { it.isNotBlank() },
                                members.size.takeIf { it > 0 }?.let { context.tr("chat.memberCount", it) },
                            ).joinToString(" · ")
                            if (meta.isNotBlank()) Text(meta, color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 13.sp, lineHeight = 19.sp)
                        }
                    }
                    val description = community?.optString("description").orEmpty()
                    if (description.isNotBlank()) {
                        Spacer(Modifier.height(12.dp))
                        Text(description, fontFamily = commonsSans(), color = LocalPalette.current.mute, fontSize = 15.sp, lineHeight = 22.sp)
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!joined) {
                            InkButton(onClick = {
                                scope.launch {
                                    withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/communities/$id/join", JSONObject().put("acceptRules", true)) }
                                    reload()
                                }
                            }) { Text(if (rules.isNotBlank()) context.tr("communities.acceptRules") else context.tr("communities.join")) }
                        } else if (!owner) {
                            Pill(context.tr("communities.leave"), {
                                scope.launch {
                                    withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.post("/api/v1/communities/$id/leave") } }
                                    nav.popBackStack()
                                }
                            })
                        }
                        if (joined) {
                            Pill(if (copied) context.tr("common.copied") else context.tr("communities.invite"), {
                                scope.launch {
                                    val invite = withContext(Dispatchers.IO) {
                                        runCatching { context.commonsApp.api.post("/api/v1/communities/$id/invites") }.getOrNull()
                                    } ?: return@launch
                                    val url = invite.optString("url").ifBlank { invite.optString("token") }
                                    if (url.isBlank()) return@launch
                                    val clipboard = context.getSystemService(ClipboardManager::class.java)
                                    clipboard?.setPrimaryClip(ClipData.newPlainText(context.tr("communities.invite"), url))
                                    copied = true
                                    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url)
                                    runCatching { context.startActivity(Intent.createChooser(send, context.tr("common.share"))) }
                                }
                            }, filled = true)
                        }
                    }
                }
            }
            if (rules.isNotBlank()) {
                item(key = "community-rules") {
                    SectionLabel(context.tr("communities.rules"))
                    Spacer(Modifier.height(8.dp))
                    SurfaceCard { Text(rules, fontFamily = commonsSans()) }
                }
            }
            if (joined) {
                item(key = "community-rooms") {
                    SectionLabel(context.tr("communities.rooms"))
                    Spacer(Modifier.height(8.dp))
                    SurfaceCard {
                        if (rooms == null || rooms.length() == 0) {
                            Text(context.tr("discover.empty"), color = LocalPalette.current.mute, fontFamily = commonsSans())
                        } else {
                            for (i in 0 until rooms.length()) {
                                if (i > 0) Hairline()
                                val room = rooms.getJSONObject(i)
                                Text(
                                    room.optString("name"),
                                    modifier = Modifier.fillMaxWidth().clickable {
                                        val roomId = room.optString("id")
                                        if (roomId.isNotBlank()) nav.navigate("chat/$roomId")
                                    }.padding(vertical = 10.dp),
                                    fontFamily = commonsSans(),
                                    fontWeight = FontWeight.Medium,
                                )
                            }
                        }
                        if (staff) {
                            Spacer(Modifier.height(8.dp))
                            Pill(context.tr("communities.newRoom"), { creatingRoom = true }, filled = true)
                        }
                    }
                }
                item(key = "community-announcements") {
                    SectionLabel(context.tr("communities.announcements"))
                    Spacer(Modifier.height(8.dp))
                    SurfaceCard {
                        if (announcements.isEmpty()) {
                            Text(context.tr("discover.empty"), color = LocalPalette.current.mute, fontFamily = commonsSans())
                        } else {
                            announcements.forEachIndexed { i, note ->
                                if (i > 0) Hairline()
                                Text(note.optString("body"), fontFamily = commonsSans(), modifier = Modifier.padding(vertical = 8.dp))
                            }
                        }
                        if (staff) {
                            Spacer(Modifier.height(10.dp))
                            Field(announce, { announce = it }, context.tr("communities.postAnnounce"))
                            Spacer(Modifier.height(8.dp))
                            InkButton(onClick = {
                                val body = announce.trim()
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
                                    announce = ""
                                    reload()
                                }
                            }) { Text(context.tr("communities.postAnnounce")) }
                        }
                    }
                }
                item(key = "community-polls") {
                    SectionLabel(context.tr("communities.polls"))
                    Spacer(Modifier.height(8.dp))
                    if (polls.isEmpty()) EmptyCard(context.tr("communities.polls"), context.tr("discover.empty"))
                }
                itemsIndexed(polls, key = { i, poll -> poll.optString("id").ifBlank { "poll-$i" } }) { _, poll ->
                    SurfaceCard {
                        Text(poll.optString("question"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                        val options = poll.optJSONArray("options")
                        val counts = poll.optJSONArray("counts")
                        val total = pollVoteTotal(counts)
                        if (options != null) for (i in 0 until options.length()) {
                            val votes = pollVoteCount(counts, i)
                            val fraction = if (total <= 0) 0f else votes.toFloat() / total.toFloat()
                            Column(
                                Modifier.fillMaxWidth().clickable {
                                    scope.launch {
                                        withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/polls/${poll.getString("id")}/votes", JSONObject().put("optionIndex", i)) }
                                        reload()
                                    }
                                }.padding(top = 10.dp),
                            ) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(options.getString(i), fontFamily = commonsSans(), modifier = Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    Text(votes.toString(), color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 13.sp)
                                }
                                Spacer(Modifier.height(6.dp))
                                Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(999.dp)).background(LocalPalette.current.ink.copy(alpha = 0.08f))) {
                                    Box(Modifier.fillMaxWidth(fraction).fillMaxHeight().background(commonsInk()))
                                }
                            }
                        }
                    }
                }
                item(key = "community-poll-create") {
                    Pill(context.tr("communities.question"), { creatingPoll = true }, filled = true)
                }
                item(key = "community-events") {
                    SectionLabel(context.tr("communities.events"))
                    Spacer(Modifier.height(8.dp))
                    if (events.isEmpty()) EmptyCard(context.tr("communities.events"), context.tr("discover.empty"))
                }
                itemsIndexed(events, key = { i, event -> event.optString("id").ifBlank { "event-$i" } }) { _, event ->
                    SurfaceCard {
                        Text(event.optString("title"), fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                        Text(DateFormat.getDateTimeInstance().format(Date(event.optLong("startsAt"))), color = LocalPalette.current.mute, fontFamily = commonsSans(), fontSize = 13.sp)
                        val place = event.optString("place")
                        if (place.isNotBlank()) Text(place, fontFamily = commonsSans(), fontSize = 13.sp)
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf("going" to "communities.rsvpGoing", "maybe" to "communities.rsvpMaybe", "no" to "communities.rsvpNo").forEach { (status, key) ->
                                Pill(context.tr(key), {
                                    scope.launch {
                                        withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/events/${event.getString("id")}/rsvp", JSONObject().put("status", status)) }
                                        if (status != "no") scheduleEventReminder(context, event.getString("id"), event.optString("title"), event.optLong("startsAt"))
                                        reload()
                                    }
                                }, filled = event.optString("mine") == status)
                            }
                        }
                    }
                }
                item(key = "community-event-create") {
                    Pill(context.tr("communities.eventTitle"), { creatingEvent = true }, filled = true)
                }
                item(key = "community-members-label") { SectionLabel(context.tr("communities.members")) }
                itemsIndexed(members, key = { i, member ->
                    member.optString("id").ifBlank { member.optString("identityId") }.ifBlank { "member-$i" }
                }) { _, member ->
                    val memberRole = member.optString("role").ifBlank { "member" }
                    val name = member.optString("nickname").ifBlank { member.optString("displayName") }
                    SurfaceCard(Modifier.clickable {
                        val identityId = member.optString("identityId")
                        if (identityId.isBlank()) return@clickable
                        scope.launch {
                            val room = withContext(Dispatchers.IO) {
                                runCatching { context.commonsApp.api.post("/api/v1/chats/dm", JSONObject().put("identityId", identityId)) }.getOrNull()
                            } ?: return@launch
                            val roomId = room.optString("roomId")
                            if (roomId.isNotBlank()) nav.navigate("chat/$roomId")
                        }
                    }) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            AvatarFace(name, member.optString("avatarMediaId"), 44.dp)
                            Column(Modifier.weight(1f)) {
                                Text(name, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                                Text("@" + member.optString("handle"), color = LocalPalette.current.mute, fontSize = 13.sp, fontFamily = commonsSans())
                            }
                            Text(
                                context.tr("communities.$memberRole"),
                                color = LocalPalette.current.mute,
                                fontFamily = commonsSans(),
                                fontSize = 12.sp,
                                modifier = Modifier.clip(RoundedCornerShape(999.dp)).background(commonsPaper()).padding(horizontal = 8.dp, vertical = 4.dp),
                            )
                        }
                        if (staff && memberRole == "member") {
                            Spacer(Modifier.height(8.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                listOf("mute" to "communities.muteUser", "kick" to "communities.kick", "ban" to "communities.ban").forEach { (action, key) ->
                                    Pill(context.tr(key), {
                                        scope.launch {
                                            withContext(Dispatchers.IO) {
                                                context.commonsApp.api.post(
                                                    "/api/v1/moderation",
                                                    JSONObject().put("action", action).put("identityId", member.getString("identityId")).put("communityId", id).put("scope", id),
                                                )
                                            }
                                            reload()
                                        }
                                    })
                                }
                            }
                        }
                    }
                }
                if (staff) {
                    item(key = "community-reports-label") { SectionLabel(context.tr("admin.reports")) }
                    if (reports.isEmpty()) {
                        item(key = "community-reports-empty") { EmptyCard(context.tr("admin.reports"), context.tr("notifications.empty")) }
                    }
                    itemsIndexed(reports, key = { i, report -> report.optString("id").ifBlank { report.optString("messageId") }.ifBlank { "report-$i" } }) { _, report ->
                        SurfaceCard {
                            Text(report.optString("body").ifBlank { report.optString("reason") }, fontFamily = commonsSans())
                            Spacer(Modifier.height(8.dp))
                            Pill(context.tr("admin.restore"), {
                                scope.launch {
                                    withContext(Dispatchers.IO) {
                                        context.commonsApp.api.post("/api/v1/messages/${report.getString("messageId")}", JSONObject().put("action", "restore"))
                                    }
                                    reload()
                                }
                            }, filled = true)
                        }
                    }
                }
            }
        }
    }
    if (creatingRoom) {
        AlertDialog(
            onDismissRequest = { creatingRoom = false },
            confirmButton = {
                TextButton(onClick = {
                    val name = roomName.trim()
                    if (name.isBlank()) return@TextButton
                    creatingRoom = false
                    scope.launch {
                        withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.post("/api/v1/communities/$id/rooms", JSONObject().put("name", name)) } }
                        roomName = ""
                        reload()
                    }
                }) { Text(context.tr("common.save")) }
            },
            dismissButton = { TextButton(onClick = { creatingRoom = false }) { Text(context.tr("common.cancel")) } },
            title = { Text(context.tr("communities.newRoom"), fontFamily = commonsSans()) },
            text = { Field(roomName, { roomName = it }, context.tr("communities.name")) },
        )
    }
    if (creatingPoll) {
        AlertDialog(
            onDismissRequest = { creatingPoll = false },
            confirmButton = {
                TextButton(onClick = {
                    val question = pollQuestion.trim()
                    val options = pollOptions.lines().map { it.trim() }.filter { it.isNotBlank() }
                    if (question.isBlank() || options.size < 2) return@TextButton
                    creatingPoll = false
                    scope.launch {
                        withContext(Dispatchers.IO) {
                            context.commonsApp.api.post(
                                "/api/v1/communities/$id/polls",
                                JSONObject().put("question", question).put("options", JSONArray(options)),
                            )
                        }
                        pollQuestion = ""
                        pollOptions = ""
                        reload()
                    }
                }) { Text(context.tr("common.save")) }
            },
            dismissButton = { TextButton(onClick = { creatingPoll = false }) { Text(context.tr("common.cancel")) } },
            title = { Text(context.tr("communities.polls"), fontFamily = commonsSans()) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Field(pollQuestion, { pollQuestion = it }, context.tr("communities.question"))
                    Field(pollOptions, { pollOptions = it }, context.tr("communities.options"))
                }
            },
        )
    }
    if (creatingEvent) {
        AlertDialog(
            onDismissRequest = { creatingEvent = false },
            confirmButton = {
                TextButton(onClick = {
                    val title = eventTitle.trim()
                    if (title.isBlank()) return@TextButton
                    creatingEvent = false
                    scope.launch {
                        withContext(Dispatchers.IO) {
                            context.commonsApp.api.post(
                                "/api/v1/communities/$id/events",
                                JSONObject()
                                    .put("title", title)
                                    .put("place", eventPlace.trim())
                                    .put("body", title)
                                    .put("startsAt", System.currentTimeMillis() + 86_400_000),
                            )
                        }
                        eventTitle = ""
                        eventPlace = ""
                        reload()
                    }
                }) { Text(context.tr("common.save")) }
            },
            dismissButton = { TextButton(onClick = { creatingEvent = false }) { Text(context.tr("common.cancel")) } },
            title = { Text(context.tr("communities.events"), fontFamily = commonsSans()) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Field(eventTitle, { eventTitle = it }, context.tr("communities.eventTitle"))
                    Field(eventPlace, { eventPlace = it }, context.tr("communities.eventPlace"))
                }
            },
        )
    }
}

private fun pollVoteCount(counts: JSONArray?, option: Int): Int {
    if (counts == null) return 0
    for (i in 0 until counts.length()) {
        val row = counts.optJSONObject(i) ?: continue
        if (row.optInt("option") == option) return row.optInt("count")
    }
    return 0
}

private fun pollVoteTotal(counts: JSONArray?): Int {
    if (counts == null) return 0
    var total = 0
    for (i in 0 until counts.length()) total += counts.optJSONObject(i)?.optInt("count") ?: 0
    return total
}
