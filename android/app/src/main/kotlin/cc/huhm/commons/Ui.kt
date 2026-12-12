package cc.huhm.commons

import android.provider.Settings
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Text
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.google.android.libraries.identity.googleid.GetGoogleIdOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date
import java.util.Locale


@Composable
fun CommonsNav(link: String?) {
    val nav = rememberNavController()
    NavHost(nav, startDestination = "boot") {
        composable("boot") { Boot(nav, link) }
        composable("sign") { Sign(nav) }
        composable("onboarding") { Onboarding(nav) }
        composable("home") { Home(nav) }
        composable("chat/{id}") { entry -> Chat(nav, entry.arguments?.getString("id").orEmpty()) }
        composable("community/{id}") { entry -> Community(nav, entry.arguments?.getString("id").orEmpty()) }
        composable("settings") { Settings(nav) }
        composable("notifications") { Notes(nav) }
        composable("admin") { Admin(nav) }
        composable("legal/{doc}") { entry -> Legal(nav, entry.arguments?.getString("doc").orEmpty()) }
        composable("add/{token}") { entry -> Add(nav, entry.arguments?.getString("token").orEmpty()) }
        composable("new") { NewCommunity(nav) }
    }
}

@Composable
private fun Boot(nav: NavHostController, link: String?) {
    val context = LocalContext.current
    val api = context.commonsApp.api
    val alpha = remember { Animatable(0f) }
    val shift = remember { Animatable(12f) }
    val ease = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
    LaunchedEffect(Unit) {
        val reduced = Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
        if (reduced) {
            alpha.snapTo(1f)
            shift.snapTo(0f)
        } else {
            launch {
                alpha.animateTo(1f, tween(640, easing = ease))
            }
            launch {
                shift.animateTo(0f, tween(640, easing = ease))
            }
        }
        val dest = when {
            api.token.isNullOrBlank() -> "sign"
            else -> runCatching { withContext(Dispatchers.IO) { api.get("/api/v1/me") } }.getOrNull()?.let { me ->
                if (me.optBoolean("needsOnboarding")) "onboarding" else "home"
            } ?: "sign"
        }
        val next = if (link?.startsWith("/add/") == true) "add/${link.removePrefix("/add/")}" else dest
        nav.navigate(next) { popUpTo("boot") { inclusive = true } }
    }
    Box(Modifier.fillMaxSize().background(commonsPaper())) {
        LineWaves(Modifier.fillMaxSize(), commonsInk().copy(alpha = 0.45f))
        Text(
            "Commons",
            modifier = Modifier.align(Alignment.Center).graphicsLayer {
                this.alpha = alpha.value
                translationY = shift.value
            },
            fontFamily = commonsSans(),
            fontWeight = FontWeight.SemiBold,
            fontSize = 48.sp,
            letterSpacing = (-1.4).sp,
            color = commonsInk(),
        )
    }
}

@Composable
private fun Sign(nav: NavHostController) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var error by remember { mutableStateOf("") }
    val t = remember { { key: String -> context.tr(key) } }
    val latin = Locale.getDefault().language == "en"
    Box(Modifier.fillMaxSize().background(commonsPaper())) {
        LineWaves(Modifier.fillMaxSize(), commonsInk().copy(alpha = 0.4f))
        Column(Modifier.padding(28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Spacer(Modifier.height(36.dp))
            Text(t("land_kicker"), fontFamily = commonsSans(), fontSize = 13.sp, letterSpacing = 2.sp, color = LocalPalette.current.mute)
            Text("Commons", fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold, fontSize = 64.sp, letterSpacing = (-1.6).sp, color = commonsInk())
            Text(t("land_tag_before"), fontFamily = commonsSans(), fontSize = 28.sp, color = commonsInk())
            Text(
                t("land_tag_accent"),
                fontFamily = if (latin) commonsAccent() else commonsSans(),
                fontStyle = if (latin) FontStyle.Italic else FontStyle.Normal,
                fontWeight = if (latin) FontWeight.Normal else FontWeight.Medium,
                fontSize = 32.sp,
                color = commonsInk(),
            )
            Spacer(Modifier.height(12.dp))
            InkButton(onClick = {
                scope.launch {
                    val idToken = googleToken(context)
                    if (idToken == null) { error = t("intro.missingGoogle"); return@launch }
                    val res = withContext(Dispatchers.IO) {
                        context.commonsApp.api.post("/api/v1/auth/google", JSONObject().put("idToken", idToken))
                    }
                    context.commonsApp.api.token = res.getString("token")
                    nav.navigate("boot") { popUpTo("sign") { inclusive = true } }
                }
            }) { Text(t("intro.signIn")) }
            if (error.isNotEmpty()) Text(error, color = commonsInk())
        }
    }
}

private suspend fun googleToken(context: android.content.Context): String? {
    if (BuildConfig.GOOGLE_WEB_CLIENT_ID.isBlank()) return null
    return runCatching {
        val option = GetGoogleIdOption.Builder().setFilterByAuthorizedAccounts(false).setServerClientId(BuildConfig.GOOGLE_WEB_CLIENT_ID).build()
        val req = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val result = CredentialManager.create(context).getCredential(context, req)
        val cred = result.credential as? CustomCredential ?: return null
        if (cred.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) return null
        GoogleIdTokenCredential.createFrom(cred.data).idToken
    }.getOrNull()
}

@Composable
private fun Onboarding(nav: NavHostController) {
    val context = LocalContext.current
    val t = { key: String -> context.tr(key) }
    var name by remember { mutableStateOf("") }
    var handle by remember { mutableStateOf("") }
    var age by remember { mutableStateOf("adult") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(24.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(t("onboarding.title"), fontFamily = commonsSans(), fontSize = 28.sp)
        Text(t("onboarding.rules"), fontFamily = commonsSans())
        BasicTextField(name, { name = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        BasicTextField(handle, { handle = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        Row {
            InkButton(onClick = { age = "adult" }) { Text(t("onboarding.adult")) }
            InkButton(onClick = { age = "minor" }) { Text(t("onboarding.minor")) }
        }
        InkButton(onClick = {
            scope.launch {
                withContext(Dispatchers.IO) {
                    val api = context.commonsApp.api
                    api.patch("/api/v1/me", JSONObject().put("displayName", name).put("handle", handle))
                    api.post("/api/v1/me/onboarding", JSONObject().put("rules", true).put("ageGroup", age))
                }
                nav.navigate("home") { popUpTo("onboarding") { inclusive = true } }
            }
        }) { Text(t("onboarding.finish")) }
    }
}

@Composable
private fun Home(nav: NavHostController) {
    val context = LocalContext.current
    val view = LocalView.current
    val pager = rememberPagerState { 5 }
    val scope = rememberCoroutineScope()
    var chats by remember { mutableStateOf(listOf<JSONObject>()) }
    var friends by remember { mutableStateOf(listOf<JSONObject>()) }
    var requests by remember { mutableStateOf(listOf<JSONObject>()) }
    var communities by remember { mutableStateOf(listOf<JSONObject>()) }
    var discover by remember { mutableStateOf(listOf<JSONObject>()) }
    var people by remember { mutableStateOf(listOf<JSONObject>()) }
    var me by remember { mutableStateOf<JSONObject?>(null) }
    val labels = listOf("tabs.chats", "tabs.friends", "tabs.communities", "tabs.discover", "tabs.me").map { context.tr(it) }
    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) {
            val api = context.commonsApp.api
            chats = api.get("/api/v1/chats").arr("chats")
            val fr = api.get("/api/v1/friends")
            friends = fr.arr("friends")
            requests = fr.arr("requests")
            communities = api.get("/api/v1/communities").arr("mine")
            val disc = api.get("/api/v1/discover")
            discover = disc.arr("communities")
            people = disc.arr("people")
            me = api.get("/api/v1/me")
        }
    }
    Box(Modifier.fillMaxSize().background(commonsPaper())) {
        HorizontalPager(pager, Modifier.fillMaxSize().padding(bottom = 96.dp)) { page ->
            when (page) {
                0 -> JsonList(context.tr("tabs.chats"), if (chats.isEmpty()) context.tr("chats.emptyTitle") else null, chats) {
                    nav.navigate("chat/${it.getString("id")}")
                }
                1 -> Column(Modifier.fillMaxSize().padding(16.dp)) {
                    Text(context.tr("tabs.friends"), fontFamily = commonsSans(), fontSize = 28.sp)
                    requests.forEach { req ->
                        Row {
                            Text(req.optString("fromName"), modifier = Modifier.weight(1f))
                            if (req.optBoolean("incoming")) InkButton(onClick = {
                                scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests/${req.getString("id")}/accept") } }
                            }) { Text(context.tr("friends.accept")) }
                        }
                    }
                    people.forEach { person ->
                        Text(person.optString("displayName") + " @" + person.optString("handle"), modifier = Modifier.clickable {
                            scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("toHandle", person.optString("handle"))) } }
                        }.padding(vertical = 8.dp))
                    }
                    friends.filter { !it.optBoolean("hidden") }.forEach { friend ->
                        Text((friend.optString("nickname").ifBlank { friend.optString("displayName") }), modifier = Modifier.clickable {
                            scope.launch {
                                val room = withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/chats/dm", JSONObject().put("identityId", friend.getString("identityId"))) }
                                nav.navigate("chat/${room.getString("roomId")}")
                            }
                        }.padding(vertical = 8.dp), fontFamily = commonsSans())
                    }
                    if (friends.isEmpty()) Text(context.tr("friends.emptyBody"))
                }
                2 -> Column(Modifier.padding(16.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(context.tr("tabs.communities"), fontSize = 28.sp, fontFamily = commonsSans())
                        Text(context.tr("communities.create"), modifier = Modifier.clickable { nav.navigate("new") }, color = commonsInk())
                    }
                    if (communities.isEmpty()) Text(context.tr("communities.emptyBody"))
                    communities.forEach { c ->
                        Text(c.optString("name"), modifier = Modifier.clickable { nav.navigate("community/${c.getString("id")}") }.padding(vertical = 10.dp), fontFamily = commonsSans())
                    }
                }
                3 -> Column(Modifier.padding(16.dp)) {
                    Text(context.tr("discover.trending"), fontSize = 28.sp, fontFamily = commonsSans())
                    discover.forEach { c -> Text(c.optString("name"), modifier = Modifier.clickable { nav.navigate("community/${c.getString("id")}") }.padding(vertical = 8.dp)) }
                    Text(context.tr("discover.people"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 16.dp))
                    people.forEach { Text(it.optString("displayName")) }
                }
                else -> Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(me?.optJSONObject("profile")?.optString("displayName") ?: context.tr("tabs.me"), fontSize = 28.sp, fontFamily = commonsSans())
                    Text("@" + (me?.optJSONObject("profile")?.optString("handle") ?: ""), fontFamily = commonsSans())
                    Text(context.tr("me.settings"), color = commonsInk(), modifier = Modifier.clickable { nav.navigate("settings") })
                    Text(context.tr("me.notifications"), color = commonsInk(), modifier = Modifier.clickable { nav.navigate("notifications") })
                    if (me?.optBoolean("admin") == true) Text(context.tr("admin.title"), color = commonsInk(), modifier = Modifier.clickable { nav.navigate("admin") })
                }
            }
        }
        GlassTabBar(
            labels = labels,
            index = pager.currentPage,
            onSelect = { i ->
                haptic(view)
                scope.launch { pager.animateScrollToPage(i) }
            },
            modifier = Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp).navigationBarsPadding().fillMaxWidth(),
        )
    }
}

private val AvatarTones = listOf(
    Color(0xFF8C7B6A),
    Color(0xFF6F7F86),
    Color(0xFF7E8770),
    Color(0xFF8A7686),
    Color(0xFF9A8068),
    Color(0xFF6C7A8C),
    Color(0xFF8B7A70),
)

private fun avatarTone(name: String): Color {
    var n = 0
    name.forEach { n = (n + it.code) % AvatarTones.size }
    return AvatarTones[n]
}

private fun haptic(view: View) {
    view.performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK)
}

@Composable
private fun JsonList(title: String, empty: String?, rows: List<JSONObject>, onClick: (JSONObject) -> Unit) {
    LazyColumn(Modifier.fillMaxSize().padding(16.dp)) {
        item { Text(title, fontSize = 28.sp, fontFamily = commonsSans()) }
        if (rows.isEmpty() && empty != null) item { Text(empty, modifier = Modifier.padding(top = 12.dp)) }
        items(rows, key = { it.optString("id") }) { row ->
            val title = row.optString("title").ifBlank { row.optString("name") }
            Row(
                Modifier.fillMaxWidth().clickable { onClick(row) }.padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    Modifier.size(48.dp).clip(CircleShape).background(avatarTone(title)),
                    contentAlignment = Alignment.Center,
                ) { Text(title.take(1), color = Color.White, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold) }
                Column(Modifier.weight(1f)) {
                    Text(title, fontFamily = commonsSans(), fontWeight = FontWeight.SemiBold)
                    Text(row.optJSONObject("lastMessage")?.optString("body").orEmpty(), color = LocalPalette.current.mute, fontSize = 14.sp, maxLines = 1)
                }
            }
        }
    }
}

@Composable
private fun Chat(nav: NavHostController, id: String) {
    val context = LocalContext.current
    var messages by remember { mutableStateOf(listOf<JSONObject>()) }
    var text by remember { mutableStateOf("") }
    var meId by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) {
        val api = context.commonsApp.api
        meId = withContext(Dispatchers.IO) { api.get("/api/v1/me").optJSONObject("identity")?.optString("id").orEmpty() }
        messages = withContext(Dispatchers.IO) { api.get("/api/v1/rooms/$id/messages").arr("messages") }
    }
    Column(Modifier.fillMaxSize().background(commonsPaper())) {
        Text(context.tr("common.back"), modifier = Modifier.padding(16.dp).clickable { nav.popBackStack() }, color = commonsInk(), fontFamily = commonsSans())
        LazyColumn(Modifier.weight(1f).padding(horizontal = 16.dp)) {
            items(messages, key = { it.optString("id") }) { msg ->
                val mine = meId.isNotEmpty() && msg.optString("senderId") == meId
                val body = if (msg.optString("state") == "recalled") context.tr("chats.recalled") else msg.optString("body")
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = if (mine) Arrangement.End else Arrangement.Start) {
                    Text(
                        body,
                        modifier = Modifier
                            .fillMaxWidth(0.78f)
                            .background(if (mine) commonsInk() else commonsSurface(), RoundedCornerShape(22.dp))
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        fontFamily = commonsSans(),
                        color = if (mine) LocalPalette.current.onInk else commonsInk(),
                    )
                }
            }
        }
        Row(
            Modifier.padding(12.dp).clip(RoundedCornerShape(28.dp)).background(commonsSurface()).padding(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            BasicTextField(text, { text = it }, modifier = Modifier.weight(1f).padding(12.dp), textStyle = TextStyle(fontFamily = commonsSans(), color = commonsInk(), fontSize = 16.sp))
            InkButton(onClick = {
                val body = text
                text = ""
                scope.launch {
                    withContext(Dispatchers.IO) {
                        context.commonsApp.api.post("/api/v1/rooms/$id/messages", JSONObject().put("kind", "text").put("body", body).put("clientMsgId", java.util.UUID.randomUUID().toString()))
                    }
                    messages = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/rooms/$id/messages").arr("messages") }
                }
            }) { Text(context.tr("common.send")) }
        }
    }
}

@Composable
private fun Community(nav: NavHostController, id: String) {
    val context = LocalContext.current
    var info by remember { mutableStateOf<JSONObject?>(null) }
    var polls by remember { mutableStateOf(listOf<JSONObject>()) }
    var events by remember { mutableStateOf(listOf<JSONObject>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(id) {
        info = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/communities/$id") }
        polls = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/communities/$id/polls").arr("polls") }.getOrDefault(emptyList()) }
        events = withContext(Dispatchers.IO) { runCatching { context.commonsApp.api.get("/api/v1/communities/$id/events").arr("events") }.getOrDefault(emptyList()) }
    }
    val community = info?.optJSONObject("community")
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(community?.optString("name").orEmpty(), fontSize = 28.sp, fontFamily = commonsSans())
        Text(community?.optString("description").orEmpty())
        if (info?.optJSONObject("membership") == null) {
            InkButton(onClick = {
                scope.launch {
                    withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/communities/$id/join", JSONObject().put("acceptRules", true)) }
                    info = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/communities/$id") }
                }
            }) { Text(context.tr("communities.join")) }
        }
        Text(context.tr("communities.polls"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 12.dp))
        polls.forEach { poll ->
            Text(poll.optString("question"), fontFamily = commonsSans())
            val options = poll.optJSONArray("options")
            if (options != null) for (i in 0 until options.length()) {
                Text(options.getString(i), modifier = Modifier.clickable {
                    scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/polls/${poll.getString("id")}/votes", JSONObject().put("optionIndex", i)) } }
                }.padding(vertical = 4.dp))
            }
        }
        Text(context.tr("communities.events"), fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 12.dp))
        events.forEach { event ->
            Text(event.optString("title") + " · " + DateFormat.getDateTimeInstance().format(Date(event.optLong("startsAt"))), fontFamily = commonsSans())
            Row {
                listOf("going" to "communities.rsvpGoing", "maybe" to "communities.rsvpMaybe", "no" to "communities.rsvpNo").forEach { (status, key) ->
                    Text(context.tr(key), modifier = Modifier.clickable {
                        scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/events/${event.getString("id")}/rsvp", JSONObject().put("status", status)) } }
                    }.padding(8.dp), color = commonsInk())
                }
            }
        }
        info?.optJSONArray("rooms")?.let { rooms ->
            for (i in 0 until rooms.length()) {
                val room = rooms.getJSONObject(i)
                Text(room.optString("name"), modifier = Modifier.clickable { nav.navigate("chat/${room.getString("id")}") }.padding(vertical = 6.dp))
            }
        }
    }
}

@Composable
private fun NewCommunity(nav: NavHostController) {
    val context = LocalContext.current
    var name by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("communities.create"), fontSize = 28.sp, fontFamily = commonsSans())
        BasicTextField(name, { name = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp).background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        BasicTextField(description, { description = it }, textStyle = TextStyle(fontFamily = commonsSans(), fontSize = 16.sp, color = commonsInk()), modifier = Modifier.fillMaxWidth().background(commonsSurface(), RoundedCornerShape(22.dp)).padding(12.dp))
        InkButton(onClick = {
            scope.launch {
                val res = withContext(Dispatchers.IO) {
                    context.commonsApp.api.post("/api/v1/communities", JSONObject().put("name", name).put("description", description).put("category", "life"))
                }
                val id = res.optString("communityId")
                if (id.isNotBlank()) nav.navigate("community/$id") else nav.popBackStack()
            }
        }) { Text(context.tr("common.save")) }
    }
}

@Composable
private fun Settings(nav: NavHostController) {
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("me.settings"), fontSize = 28.sp, fontFamily = commonsSans())
        listOf("zh-Hant", "en", "ja", "zh-Hans", "ko").forEach { loc ->
            Text(loc, modifier = Modifier.clickable {
                context.commonsApp.api.locale = loc
                context.commonsApp.api.let { api ->
                    Thread { runCatching { api.patch("/api/v1/me", JSONObject().put("locale", loc)) } }.start()
                }
            }, fontFamily = commonsSans())
        }
        Text(context.tr("settings.export"), modifier = Modifier.clickable {
            Thread { runCatching { context.commonsApp.api.get("/api/v1/me/export") } }.start()
        })
        Text(context.tr("settings.terms"), modifier = Modifier.clickable { nav.navigate("legal/terms") })
        Text(context.tr("settings.privacyPolicy"), modifier = Modifier.clickable { nav.navigate("legal/privacy") })
        Text(context.tr("settings.guidelines"), modifier = Modifier.clickable { nav.navigate("legal/guidelines") })
        Text(BuildConfig.VERSION_NAME, fontFamily = commonsSans())
    }
}

@Composable
private fun Notes(nav: NavHostController) {
    val context = LocalContext.current
    var items by remember { mutableStateOf(listOf<JSONObject>()) }
    LaunchedEffect(Unit) { items = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/notifications").arr("notifications") } }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("notifications.title"), fontSize = 28.sp, fontFamily = commonsSans())
        if (items.isEmpty()) Text(context.tr("notifications.empty"))
        items.forEach { Text(it.optString("title") + " " + it.optString("body"), modifier = Modifier.padding(vertical = 6.dp), fontFamily = commonsSans()) }
    }
}

@Composable
private fun Admin(nav: NavHostController) {
    val context = LocalContext.current
    var realm by remember { mutableStateOf("commons") }
    var rows by remember { mutableStateOf(listOf<JSONObject>()) }
    val scope = rememberCoroutineScope()
    LaunchedEffect(realm) {
        rows = withContext(Dispatchers.IO) { context.commonsApp.api.get("/api/v1/admin?scope=requests&realm=$realm").arr("requests") }
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr("admin.title"), fontSize = 28.sp)
        Row {
            Text("commons", modifier = Modifier.clickable { realm = "commons" }.padding(8.dp))
            Text("splinklez", modifier = Modifier.clickable { realm = "splinklez" }.padding(8.dp))
        }
        rows.forEach { row ->
            Text(row.optString("name"))
            InkButton(onClick = {
                scope.launch { withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/moderation?realm=$realm", JSONObject().put("action", "approve").put("requestId", row.optString("id"))) } }
            }) { Text(context.tr("admin.approve")) }
        }
    }
}

@Composable
private fun Legal(nav: NavHostController, doc: String) {
    val context = LocalContext.current
    val title = when (doc) {
        "terms" -> "safety.termsTitle"
        "privacy" -> "safety.privacyTitle"
        else -> "safety.guidelinesTitle"
    }
    val body = when (doc) {
        "terms" -> "safety.termsBody"
        "privacy" -> "safety.privacyBody"
        else -> "safety.guidelinesBody"
    }
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("common.back"), color = commonsInk(), modifier = Modifier.clickable { nav.popBackStack() })
        Text(context.tr(title), fontSize = 28.sp, fontFamily = commonsSans())
        Text(context.tr(body), fontFamily = commonsSans())
    }
}

@Composable
private fun Add(nav: NavHostController, token: String) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize().background(commonsPaper()).padding(16.dp)) {
        Text(context.tr("friends.add"), fontSize = 28.sp, fontFamily = commonsSans())
        InkButton(onClick = {
            scope.launch {
                withContext(Dispatchers.IO) { context.commonsApp.api.post("/api/v1/friends/requests", JSONObject().put("inviteToken", token)) }
                nav.navigate("home")
            }
        }) { Text(context.tr("friends.accept")) }
    }
}
